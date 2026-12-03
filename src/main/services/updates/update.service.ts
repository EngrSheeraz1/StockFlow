import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readdir, rename, rm, stat, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { Transform, type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { AvailableUpdate, UpdateErrorCode, UpdateState } from '@shared/updates'
import { APP_NAME } from '../../app-identity'
import { AppFailure } from '../../errors'
import type { Logger } from '../../logging'
import {
  UPDATE_FEED_MAX_BYTES,
  compareVersions,
  installerFileName,
  isAllowedDownloadHost,
  isNewerVersion,
  parseVersion,
  readUpdateFeed,
  type FeedRelease
} from './update-feed'

/** The automatic check runs this long after startup, once the window is up and the launch backup has started. */
export const UPDATE_CHECK_DELAY_MS = 10_000
/** A check that gets no complete answer within this time fails (StockFlow keeps working). */
export const UPDATE_CHECK_TIMEOUT_MS = 20_000
/** A download that receives nothing for this long is stopped. */
export const DOWNLOAD_IDLE_TIMEOUT_MS = 60_000
/** Free space required on top of the installer itself. */
export const DISK_SPACE_MARGIN_BYTES = 64 * 1024 * 1024

/** The network side (Electron's `net` in the app, fakes in the tests). */
export interface UpdateHttp {
  /** GETs a small text answer. Rejects on a network failure, a status other than 200, a redirect, a timeout, or more than `maxBytes`. */
  getText(
    url: string,
    options: { readonly maxBytes: number; readonly timeoutMs: number }
  ): Promise<string>
  /**
   * GETs a download and resolves with its body once the response starts (status 200). Every redirect must pass
   * `allowRedirect`, otherwise it rejects; aborting `signal` stops the request.
   */
  download(
    url: string,
    options: { readonly allowRedirect: (url: URL) => boolean; readonly signal: AbortSignal }
  ): Promise<Readable>
}

/** Starts an installer (desktop.ts in the app). */
export interface InstallerLauncher {
  /** False when this copy of StockFlow cannot start one (the elevation helper is missing, as in unpacked builds). */
  available(): boolean
  /** Starts the installer in its own process with its normal, visible wizard. Throws when it could not be started. */
  launch(installerPath: string): void
}

export interface UpdateTimers {
  setTimeout(callback: () => void, ms: number): unknown
  clear(handle: unknown): void
}

export interface UpdateServiceDeps {
  /** Only the installed (packaged, production) StockFlow checks for updates. */
  readonly enabled: boolean
  /** app.getVersion(), e.g. 1.0.0. */
  readonly appVersion: string
  readonly feedUrl: string
  /** `<data root>\updates`: the downloaded installer, and nothing else. */
  readonly folder: string
  readonly http: UpdateHttp
  readonly installer: InstallerLauncher
  readonly log: Pick<Logger, 'info' | 'warn' | 'error'>
  readonly now: () => Date
  /** Why StockFlow cannot close for an install right now (a backup or restore is running), or null. */
  readonly busyReason: () => string | null
  /** Starts StockFlow's normal quit: the unsaved-invoice question, the shutdown backup, then the database is closed. */
  readonly quit: () => void
  readonly freeBytes?: (folder: string) => Promise<number>
  readonly idleTimeoutMs?: number
  readonly timers?: UpdateTimers
}

const MESSAGES = {
  CHECK_FAILED:
    'StockFlow could not check for updates. Check the internet connection and try again.',
  DOWNLOAD_FAILED:
    'The download stopped before it finished. Check the internet connection and try again.',
  VERIFY_FAILED:
    'The downloaded update did not pass the security check, so it was deleted. Try downloading it again.',
  INSTALLER_CHANGED:
    'The downloaded update is missing or has changed, so it was deleted. Download it again.',
  INSTALLER_UNCHECKED:
    'StockFlow could not check the downloaded update, so nothing was installed. Wait a moment, then click Restart & Install again.',
  INSTALL_FAILED: 'StockFlow could not start the installer. Restart StockFlow and try again.'
} as const

const SYSTEM_TIMERS: UpdateTimers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)
}

/** An installer of a version (`StockFlow-1.2.3-setup.exe`), or an unfinished download of one (`….partial`). */
const INSTALLER_FILE = new RegExp(
  `^${APP_NAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+\\.\\d+\\.\\d+)-setup\\.exe(\\.partial)?$`
)

/** A failed step, with the code and message the renderer shows. Its own message is for the log. */
class UpdateStepError extends Error {
  constructor(
    readonly code: UpdateErrorCode,
    readonly userMessage: string,
    detail: string
  ) {
    super(detail)
    this.name = 'UpdateStepError'
  }
}

class DownloadCancelled extends Error {}

/**
 * In-app updates, owned by the main process (plan: "Restart & Install" updates, never silent, never forced).
 *
 * 1. check(): asks the update service for the latest release and compares it with the running version. Only a strictly
 *    newer version is offered; nothing is downloaded.
 * 2. download() (the user's "Download Update"): streams the installer into `<data root>\updates`, hashing it on the way;
 *    only a file whose size and SHA-256 match the service's answer is kept. Anything else is deleted.
 * 3. install() (the user's "Restart & Install"): checks the file once more, then starts StockFlow's normal quit. The
 *    installer is started only by launchPendingInstaller(), which the quit calls after the shutdown backup and after
 *    the database is closed. The installer shows its own wizard and asks Windows for administrator rights; when it
 *    finishes it reopens StockFlow, and the new version runs its migrations the usual way.
 *
 * Failures never stop StockFlow: they become a plain message in the state, and the current version keeps running.
 */
export class UpdateService {
  readonly #deps: UpdateServiceDeps
  readonly #timers: UpdateTimers
  #state: UpdateState
  /** The newer release, with its link and SHA-256 (these never leave the main process). */
  #release: FeedRelease | null = null
  #checking: Promise<UpdateState> | null = null
  #download: AbortController | null = null
  /** The verified installer to start once StockFlow has closed its database. */
  #pendingInstaller: string | null = null
  #startTimer: unknown = null

  constructor(deps: UpdateServiceDeps) {
    this.#deps = deps
    this.#timers = deps.timers ?? SYSTEM_TIMERS
    this.#state = Object.freeze({
      enabled: deps.enabled,
      currentVersion: deps.appVersion,
      phase: 'IDLE',
      update: null,
      progress: null,
      lastCheckedAt: null,
      error: null
    })
  }

  state(): UpdateState {
    return this.#state
  }

  /** At startup: removes leftovers of earlier updates, then checks once, UPDATE_CHECK_DELAY_MS later. */
  start(): void {
    if (!this.#deps.enabled) return
    void this.cleanUp().finally(() => {
      this.#startTimer = this.#timers.setTimeout(() => void this.check(), UPDATE_CHECK_DELAY_MS)
    })
  }

  stop(): void {
    if (this.#startTimer !== null) this.#timers.clear(this.#startTimer)
    this.#startTimer = null
  }

  /** Asks the update service for the latest version. Overlapping calls share one request. */
  check(): Promise<UpdateState> {
    if (!this.#deps.enabled) return Promise.resolve(this.state())
    if (this.#checking !== null) return this.#checking
    if (this.#state.phase === 'DOWNLOADING' || this.#state.phase === 'INSTALLING') {
      return Promise.resolve(this.state())
    }
    this.#checking = this.#runCheck().finally(() => {
      this.#checking = null
    })
    return this.#checking
  }

  /** "Download Update": starts the download and returns at once; the state then shows its progress. */
  download(): UpdateState {
    const release = this.#release
    if (this.#state.phase !== 'AVAILABLE' || release === null) {
      throw forbidden('There is no update to download right now.')
    }
    const controller = new AbortController()
    this.#download = controller
    this.#set({
      phase: 'DOWNLOADING',
      error: null,
      progress: { receivedBytes: 0, totalBytes: release.size }
    })
    void this.#runDownload(release, controller)
    return this.state()
  }

  /** Stops a running download; the unfinished file is deleted. */
  cancelDownload(): UpdateState {
    if (this.#state.phase === 'DOWNLOADING') this.#download?.abort(new DownloadCancelled())
    return this.state()
  }

  /**
   * "Restart & Install": refused while a backup or restore runs; checks the downloaded installer again, then starts
   * StockFlow's normal quit. Nothing is started yet (see launchPendingInstaller).
   */
  async install(): Promise<UpdateState> {
    const release = this.#release
    if (this.#state.phase !== 'READY' || release === null) {
      throw forbidden('The update is not ready to install.')
    }
    const busy = this.#deps.busyReason()
    if (busy !== null) {
      this.#set({ error: { code: 'BUSY', message: busy } })
      return this.state()
    }
    if (!this.#deps.installer.available()) {
      this.#deps.log.warn(
        '[update] this copy of StockFlow cannot start an installer (no elevation helper)'
      )
      this.#set({ error: { code: 'INSTALL_FAILED', message: MESSAGES.INSTALL_FAILED } })
      return this.state()
    }
    this.#set({ phase: 'INSTALLING', error: null })
    const installer = this.#installerPath(release)
    let verified: boolean
    try {
      verified = await this.#isVerified(release, installer)
    } catch (error) {
      // The file could not be read or deleted (for example, another program holds it). Nothing is installed; the
      // update stays ready, and Restart & Install checks the file again.
      this.#deps.log.warn(
        '[update] the downloaded installer could not be checked before installing',
        { version: release.version, reason: messageOf(error) }
      )
      this.#set({
        phase: 'READY',
        error: { code: 'INSTALL_FAILED', message: MESSAGES.INSTALLER_UNCHECKED }
      })
      return this.state()
    }
    if (!verified) {
      this.#set({
        phase: 'AVAILABLE',
        error: { code: 'VERIFY_FAILED', message: MESSAGES.INSTALLER_CHANGED }
      })
      return this.state()
    }
    this.#pendingInstaller = installer
    this.#deps.log.info('[update] Restart & Install: StockFlow closes, then the installer starts', {
      version: release.version
    })
    this.#deps.quit()
    return this.state()
  }

  /** The quit was cancelled (the user kept an unsaved invoice open): nothing is installed. */
  cancelInstall(): void {
    if (this.#pendingInstaller === null) return
    this.#pendingInstaller = null
    this.#set({ phase: 'READY' })
    this.#deps.log.info('[update] Restart & Install was cancelled: StockFlow stays open')
  }

  /**
   * Called by the quit after the shutdown backup and once the database is closed: starts the installer asked for by
   * install(). True when it was started (the installer then reopens StockFlow).
   */
  launchPendingInstaller(): boolean {
    const installer = this.#pendingInstaller
    if (installer === null) return false
    this.#pendingInstaller = null
    const version = this.#release?.version ?? null
    try {
      this.#deps.installer.launch(installer)
      this.#deps.log.info(
        '[update] the installer was started; it reopens StockFlow when it finishes',
        {
          version
        }
      )
      return true
    } catch (error) {
      this.#deps.log.error('[update] the installer could not be started', error, { version })
      this.#set({
        phase: 'READY',
        error: { code: 'INSTALL_FAILED', message: MESSAGES.INSTALL_FAILED }
      })
      return false
    }
  }

  /**
   * Deletes unfinished downloads and the installers of this version or older ones (left after a successful update).
   * Only StockFlow's own installer files are touched. Never throws.
   */
  async cleanUp(): Promise<void> {
    let names: string[]
    try {
      names = await readdir(this.#deps.folder)
    } catch {
      return
    }
    const running = parseVersion(this.#deps.appVersion)
    for (const name of names) {
      const match = INSTALLER_FILE.exec(name)
      if (match === null) continue
      const version = parseVersion(match[1])
      const obsolete =
        match[2] !== undefined ||
        (version !== null && running !== null && compareVersions(version, running) <= 0)
      if (!obsolete) continue
      try {
        await rm(join(this.#deps.folder, name), { force: true, maxRetries: 3 })
      } catch (error) {
        this.#deps.log.warn('[update] an old update file could not be deleted', {
          file: name,
          code: (error as NodeJS.ErrnoException).code ?? 'UNKNOWN'
        })
      }
    }
  }

  async #runCheck(): Promise<UpdateState> {
    const before = this.#state
    const { http, feedUrl, appVersion, log } = this.#deps
    this.#set({ phase: 'CHECKING', error: null })
    try {
      const text = await http.getText(feedUrl, {
        maxBytes: UPDATE_FEED_MAX_BYTES,
        timeoutMs: UPDATE_CHECK_TIMEOUT_MS
      })
      const release = readUpdateFeed(text, feedUrl)
      if (!isNewerVersion(release.version, appVersion)) {
        this.#release = null
        this.#set({ phase: 'UP_TO_DATE', update: null, lastCheckedAt: this.#now() })
        log.info('[update] StockFlow is up to date', {
          current: appVersion,
          latest: release.version
        })
      } else {
        const downloaded = await this.#isVerified(release, this.#installerPath(release))
        this.#release = release
        this.#set({
          phase: downloaded ? 'READY' : 'AVAILABLE',
          update: availableUpdate(release),
          lastCheckedAt: this.#now()
        })
        log.info('[update] a newer version is available', {
          current: appVersion,
          latest: release.version,
          downloaded
        })
      }
    } catch (error) {
      log.warn('[update] the update check failed', { reason: messageOf(error) })
      this.#set({
        phase: before.phase,
        update: before.update,
        error: { code: 'CHECK_FAILED', message: MESSAGES.CHECK_FAILED },
        lastCheckedAt: this.#now()
      })
    }
    return this.state()
  }

  async #runDownload(release: FeedRelease, controller: AbortController): Promise<void> {
    const { folder, http, feedUrl, log } = this.#deps
    const target = this.#installerPath(release)
    const partial = `${target}.partial`
    const idleMs = this.#deps.idleTimeoutMs ?? DOWNLOAD_IDLE_TIMEOUT_MS
    let idle: unknown = null
    const resetIdle = (): void => {
      this.#timers.clear(idle)
      idle = this.#timers.setTimeout(() => {
        controller.abort(
          new UpdateStepError(
            'DOWNLOAD_FAILED',
            MESSAGES.DOWNLOAD_FAILED,
            `no data for ${idleMs} ms`
          )
        )
      }, idleMs)
    }
    try {
      await mkdir(folder, { recursive: true })
      const needed = release.size + DISK_SPACE_MARGIN_BYTES
      const free = await (this.#deps.freeBytes ?? freeDiskBytes)(folder)
      if (free < needed) {
        const megabytes = Math.ceil(needed / (1024 * 1024))
        throw new UpdateStepError(
          'DISK_FULL',
          `There is not enough free disk space for the update. Free at least ${megabytes} MB and try again.`,
          `${free} bytes free, ${needed} needed`
        )
      }
      resetIdle()
      const body = await http.download(release.downloadUrl, {
        allowRedirect: (url) => isAllowedDownloadHost(url, feedUrl),
        signal: controller.signal
      })
      const hash = createHash('sha256')
      let received = 0
      const meter = new Transform({
        transform: (chunk: Buffer, _encoding, done) => {
          received += chunk.length
          if (received > release.size) {
            done(verifyFailed(`more than the announced ${release.size} bytes`))
            return
          }
          hash.update(chunk)
          resetIdle()
          this.#set({ progress: { receivedBytes: received, totalBytes: release.size } })
          done(null, chunk)
        }
      })
      // On any failure the pipeline destroys every stream and settles only once the file is closed, so the unfinished
      // download below can be deleted (Windows cannot delete an open file).
      await pipeline(body, meter, createWriteStream(partial), { signal: controller.signal })
      if (received !== release.size) {
        throw verifyFailed(`${received} of the announced ${release.size} bytes`)
      }
      const sha256 = hash.digest('hex')
      if (sha256 !== release.sha256) {
        throw verifyFailed(`SHA-256 ${sha256} is not ${release.sha256}`)
      }
      await rename(partial, target)
      this.#set({ phase: 'READY', progress: null })
      log.info('[update] the installer was downloaded and its SHA-256 matched', {
        version: release.version,
        size: release.size
      })
    } catch (error) {
      await rm(partial, { force: true, maxRetries: 3 }).catch(() => undefined)
      const reason: unknown = controller.signal.aborted ? controller.signal.reason : error
      if (reason instanceof DownloadCancelled) {
        this.#set({ phase: 'AVAILABLE', progress: null, error: null })
        log.info('[update] the download was cancelled', { version: release.version })
      } else {
        const failure =
          reason instanceof UpdateStepError
            ? reason
            : new UpdateStepError('DOWNLOAD_FAILED', MESSAGES.DOWNLOAD_FAILED, messageOf(reason))
        this.#set({
          phase: 'AVAILABLE',
          progress: null,
          error: { code: failure.code, message: failure.userMessage }
        })
        log.warn('[update] the download failed', { code: failure.code, reason: failure.message })
      }
    } finally {
      this.#timers.clear(idle)
      if (this.#download === controller) this.#download = null
    }
  }

  /** True when `path` holds exactly the release's installer; a file that does not match is deleted. */
  async #isVerified(release: FeedRelease, path: string): Promise<boolean> {
    let size: number
    try {
      size = (await stat(path)).size
    } catch {
      return false
    }
    if (size === release.size && (await sha256Of(path)) === release.sha256) return true
    await rm(path, { force: true, maxRetries: 3 })
    this.#deps.log.warn('[update] a downloaded installer did not match and was deleted', {
      version: release.version
    })
    return false
  }

  #installerPath(release: FeedRelease): string {
    return join(this.#deps.folder, installerFileName(release.version))
  }

  #now(): string {
    return this.#deps.now().toISOString()
  }

  #set(patch: Partial<Omit<UpdateState, 'enabled' | 'currentVersion'>>): void {
    this.#state = Object.freeze({ ...this.#state, ...patch })
  }
}

function availableUpdate(release: FeedRelease): AvailableUpdate {
  return { version: release.version, name: release.name, notes: release.notes, size: release.size }
}

function verifyFailed(detail: string): UpdateStepError {
  return new UpdateStepError('VERIFY_FAILED', MESSAGES.VERIFY_FAILED, detail)
}

function forbidden(message: string): AppFailure {
  return new AppFailure({ code: 'FORBIDDEN_STATE', message })
}

async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

async function freeDiskBytes(folder: string): Promise<number> {
  const disk = await statfs(folder)
  return disk.bavail * disk.bsize
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
