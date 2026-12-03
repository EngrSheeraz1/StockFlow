import { createHash, randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { AppFailure } from '../../errors'
import type { Logger } from '../../logging'
import {
  DISK_SPACE_MARGIN_BYTES,
  UPDATE_CHECK_DELAY_MS,
  UpdateService,
  type InstallerLauncher,
  type UpdateHttp,
  type UpdateServiceDeps
} from './update.service'

const FEED = 'https://updates.example.workers.dev/'
const LINK = 'https://updates.example.workers.dev/download/v1.1.0/StockFlow-1.1.0-setup.exe'

let folder: string
let installer: Buffer
let sha: string
let feed: Record<string, unknown>
let feedFailure: Error | null
let body: () => Readable
let http: { getText: Mock<UpdateHttp['getText']>; download: Mock<UpdateHttp['download']> }
let launcher: { available: () => boolean; launch: Mock<InstallerLauncher['launch']> }
let quit: Mock<() => void>
let busy: string | null
let log: { info: Mock<Logger['info']>; warn: Mock<Logger['warn']>; error: Mock<Logger['error']> }

beforeEach(() => {
  folder = join(mkdtempSync(join(tmpdir(), 'stockflow-updates-')), 'updates')
  installer = randomBytes(200_000)
  sha = createHash('sha256').update(installer).digest('hex')
  feed = {
    version: 'v1.1.0',
    name: 'StockFlow 1.1.0',
    notes: 'Faster reports.',
    download: LINK,
    sha256: sha,
    size: installer.length
  }
  feedFailure = null
  body = () => Readable.from(chunks(installer))
  http = {
    getText: vi.fn<UpdateHttp['getText']>(async () => {
      if (feedFailure) throw feedFailure
      return JSON.stringify(feed)
    }),
    download: vi.fn<UpdateHttp['download']>(async () => body())
  }
  launcher = { available: () => true, launch: vi.fn<InstallerLauncher['launch']>() }
  quit = vi.fn<() => void>()
  busy = null
  log = {
    info: vi.fn<Logger['info']>(),
    warn: vi.fn<Logger['warn']>(),
    error: vi.fn<Logger['error']>()
  }
})

afterEach(() => {
  rmSync(join(folder, '..'), { recursive: true, force: true })
})

function chunks(bytes: Buffer, size = 16_384): Buffer[] {
  const parts: Buffer[] = []
  for (let offset = 0; offset < bytes.length; offset += size)
    parts.push(bytes.subarray(offset, offset + size))
  return parts
}

function service(overrides: Partial<UpdateServiceDeps> = {}): UpdateService {
  return new UpdateService({
    enabled: true,
    appVersion: '1.0.0',
    feedUrl: FEED,
    folder,
    http,
    installer: launcher,
    log,
    now: () => new Date('2026-10-01T09:30:00.000Z'),
    busyReason: () => busy,
    quit,
    freeBytes: async () => 50 * 1024 ** 3,
    ...overrides
  })
}

const installerPath = (): string => join(folder, 'StockFlow-1.1.0-setup.exe')

async function readyService(overrides: Partial<UpdateServiceDeps> = {}): Promise<UpdateService> {
  const updates = service(overrides)
  await updates.check()
  updates.download()
  await vi.waitFor(() => expect(updates.state().phase).toBe('READY'))
  return updates
}

function forbidden(action: () => unknown): Promise<AppFailure> {
  return Promise.resolve()
    .then(action)
    .then(
      () => {
        throw new Error('the action was allowed')
      },
      (error: unknown) => {
        expect(error).toBeInstanceOf(AppFailure)
        expect((error as AppFailure).error.code).toBe('FORBIDDEN_STATE')
        return error as AppFailure
      }
    )
}

describe('UpdateService: disabled (development and tests)', () => {
  it('never contacts the update service and offers nothing', async () => {
    const updates = service({ enabled: false })
    expect(await updates.check()).toEqual({
      enabled: false,
      currentVersion: '1.0.0',
      phase: 'IDLE',
      update: null,
      progress: null,
      lastCheckedAt: null,
      error: null
    })
    expect(http.getText).not.toHaveBeenCalled()
    await forbidden(() => updates.download())
    await forbidden(() => updates.install())
  })

  it('schedules no check at startup', () => {
    const timers = { setTimeout: vi.fn(), clear: vi.fn() }
    service({ enabled: false, timers }).start()
    expect(timers.setTimeout).not.toHaveBeenCalled()
  })
})

describe('UpdateService.check', () => {
  it('asks the update service, with a size limit, and offers a newer version', async () => {
    const state = await service().check()
    expect(http.getText).toHaveBeenCalledWith(FEED, { maxBytes: 64 * 1024, timeoutMs: 20_000 })
    expect(state).toEqual({
      enabled: true,
      currentVersion: '1.0.0',
      phase: 'AVAILABLE',
      update: {
        version: '1.1.0',
        name: 'StockFlow 1.1.0',
        notes: 'Faster reports.',
        size: installer.length
      },
      progress: null,
      lastCheckedAt: '2026-10-01T09:30:00.000Z',
      error: null
    })
    expect(log.info).toHaveBeenCalledWith('[update] a newer version is available', {
      current: '1.0.0',
      latest: '1.1.0',
      downloaded: false
    })
  })

  it('says up to date for the same version and for an older one', async () => {
    for (const version of ['v1.0.0', 'v0.9.9']) {
      feed.version = version
      feed.download = LINK.replace(/v1\.1\.0/, version)
      const state = await service().check()
      expect(state.phase, version).toBe('UP_TO_DATE')
      expect(state.update).toBeNull()
    }
  })

  it('reports a failed check in plain words and keeps working', async () => {
    feedFailure = new Error('net::ERR_INTERNET_DISCONNECTED')
    const updates = service()
    const state = await updates.check()
    expect(state.phase).toBe('IDLE')
    expect(state.lastCheckedAt).toBe('2026-10-01T09:30:00.000Z')
    expect(state.error).toEqual({
      code: 'CHECK_FAILED',
      message: 'StockFlow could not check for updates. Check the internet connection and try again.'
    })
    expect(log.warn).toHaveBeenCalledWith('[update] the update check failed', {
      reason: 'net::ERR_INTERNET_DISCONNECTED'
    })
  })

  it('refuses an answer it cannot trust', async () => {
    feed.download = 'https://evil.example/download/v1.1.0/StockFlow-1.1.0-setup.exe'
    const state = await service().check()
    expect(state.error?.code).toBe('CHECK_FAILED')
    expect(state.update).toBeNull()
  })

  it('keeps a known update when a later check fails', async () => {
    const updates = service()
    await updates.check()
    feedFailure = new Error('offline')
    const state = await updates.check()
    expect(state.phase).toBe('AVAILABLE')
    expect(state.update?.version).toBe('1.1.0')
    expect(state.error?.code).toBe('CHECK_FAILED')
  })

  it('makes one request for checks that overlap', async () => {
    const updates = service()
    const [first, second] = await Promise.all([updates.check(), updates.check()])
    expect(http.getText).toHaveBeenCalledTimes(1)
    expect(second).toEqual(first)
  })

  it('does not check while a download or an install is under way', async () => {
    const stalled = new PassThrough()
    body = () => stalled
    const updates = service()
    await updates.check()
    updates.download()
    await updates.check()
    expect(http.getText).toHaveBeenCalledTimes(1)
    updates.cancelDownload()
    await vi.waitFor(() => expect(updates.state().phase).toBe('AVAILABLE'))
  })

  it('finds an installer that was already downloaded and verified', async () => {
    mkdirSync(folder, { recursive: true })
    writeFileSync(installerPath(), installer)
    const state = await service().check()
    expect(state.phase).toBe('READY')
    expect(http.download).not.toHaveBeenCalled()
  })

  it('deletes an earlier download that no longer matches', async () => {
    mkdirSync(folder, { recursive: true })
    writeFileSync(installerPath(), randomBytes(installer.length))
    const state = await service().check()
    expect(state.phase).toBe('AVAILABLE')
    expect(existsSync(installerPath())).toBe(false)
  })

  it('never shows the renderer a link or a checksum', async () => {
    const text = JSON.stringify(await service().check())
    expect(text).not.toMatch(/https?:|workers\.dev|download\/|[0-9a-f]{64}/)
  })
})

describe('UpdateService.download', () => {
  it('downloads the installer, checks its SHA-256 and gets ready to install', async () => {
    const updates = service()
    await updates.check()
    const started = updates.download()
    expect(started.phase).toBe('DOWNLOADING')
    expect(started.progress).toEqual({ receivedBytes: 0, totalBytes: installer.length })
    await vi.waitFor(() => expect(updates.state().phase).toBe('READY'))
    expect(updates.state()).toMatchObject({ progress: null, error: null })
    expect(readFileSync(installerPath()).equals(installer)).toBe(true)
    expect(readdirSync(folder)).toEqual(['StockFlow-1.1.0-setup.exe'])
    expect(http.download).toHaveBeenCalledWith(
      LINK,
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(log.info).toHaveBeenCalledWith(
      '[update] the installer was downloaded and its SHA-256 matched',
      {
        version: '1.1.0',
        size: installer.length
      }
    )
  })

  it('reports progress while downloading', async () => {
    const stream = new PassThrough()
    body = () => stream
    const updates = service()
    await updates.check()
    updates.download()
    await vi.waitFor(() => expect(http.download).toHaveBeenCalled())
    stream.write(installer.subarray(0, 50_000))
    await vi.waitFor(() =>
      expect(updates.state().progress).toEqual({
        receivedBytes: 50_000,
        totalBytes: installer.length
      })
    )
    stream.end(installer.subarray(50_000))
    await vi.waitFor(() => expect(updates.state().phase).toBe('READY'))
  })

  it('lets the download follow redirects to the update service and GitHub only', async () => {
    const updates = service()
    await updates.check()
    updates.download()
    await vi.waitFor(() => expect(http.download).toHaveBeenCalled())
    const { allowRedirect } = http.download.mock.calls[0][1] as {
      allowRedirect: (url: URL) => boolean
    }
    expect(allowRedirect(new URL('https://release-assets.githubusercontent.com/x?sig=1'))).toBe(
      true
    )
    expect(allowRedirect(new URL('https://evil.example/x.exe'))).toBe(false)
    expect(allowRedirect(new URL('http://release-assets.githubusercontent.com/x'))).toBe(false)
    await vi.waitFor(() => expect(updates.state().phase).toBe('READY'))
  })

  it.each([
    ['a different SHA-256', () => (feed.sha256 = 'cd'.repeat(32))],
    ['fewer bytes than announced', () => (feed.size = installer.length + 1)],
    ['more bytes than announced', () => (feed.size = installer.length - 1)]
  ])('deletes a download with %s', async (_label, change) => {
    change()
    const updates = service()
    await updates.check()
    updates.download()
    await vi.waitFor(() => expect(updates.state().phase).toBe('AVAILABLE'))
    expect(updates.state().error).toEqual({
      code: 'VERIFY_FAILED',
      message:
        'The downloaded update did not pass the security check, so it was deleted. Try downloading it again.'
    })
    expect(readdirSync(folder)).toEqual([])
  })

  it('deletes a download that stops half way', async () => {
    body = () =>
      new Readable({
        read() {
          this.push(installer.subarray(0, 10_000))
          this.destroy(new Error('net::ERR_CONNECTION_RESET'))
        }
      })
    const updates = service()
    await updates.check()
    updates.download()
    await vi.waitFor(() => expect(updates.state().phase).toBe('AVAILABLE'))
    expect(updates.state().error).toEqual({
      code: 'DOWNLOAD_FAILED',
      message:
        'The download stopped before it finished. Check the internet connection and try again.'
    })
    expect(readdirSync(folder)).toEqual([])
    expect(log.warn).toHaveBeenCalledWith('[update] the download failed', {
      code: 'DOWNLOAD_FAILED',
      reason: 'net::ERR_CONNECTION_RESET'
    })
  })

  it('reports a refused redirect or a network failure before any byte arrives', async () => {
    http.download.mockRejectedValueOnce(new Error('redirect to evil.example refused'))
    const updates = service()
    await updates.check()
    updates.download()
    await vi.waitFor(() => expect(updates.state().error?.code).toBe('DOWNLOAD_FAILED'))
    expect(updates.state().phase).toBe('AVAILABLE')
  })

  it("reads the disk's real free space when none is given", async () => {
    const updates = service({ freeBytes: undefined })
    await updates.check()
    updates.download()
    await vi.waitFor(() => expect(updates.state().phase).toBe('READY'))
  })

  it('does not start without enough free disk space', async () => {
    const updates = service({
      freeBytes: async () => installer.length + DISK_SPACE_MARGIN_BYTES - 1
    })
    await updates.check()
    updates.download()
    await vi.waitFor(() => expect(updates.state().error?.code).toBe('DISK_FULL'))
    expect(updates.state().error?.message).toBe(
      'There is not enough free disk space for the update. Free at least 65 MB and try again.'
    )
    expect(http.download).not.toHaveBeenCalled()
  })

  it('can be cancelled; nothing is kept and no error is shown', async () => {
    const stream = new PassThrough()
    body = () => stream
    const updates = service()
    await updates.check()
    updates.download()
    await vi.waitFor(() => expect(http.download).toHaveBeenCalled())
    stream.write(installer.subarray(0, 1000))
    updates.cancelDownload()
    await vi.waitFor(() => expect(updates.state().phase).toBe('AVAILABLE'))
    expect(updates.state()).toMatchObject({ progress: null, error: null })
    expect(readdirSync(folder)).toEqual([])
  })

  it('gives up when no data arrives for a while', async () => {
    body = () => new PassThrough()
    const updates = service({ idleTimeoutMs: 30 })
    await updates.check()
    updates.download()
    await vi.waitFor(() => expect(updates.state().error?.code).toBe('DOWNLOAD_FAILED'))
    expect(readdirSync(folder)).toEqual([])
  })

  it('is refused when there is nothing to download, or a download is already running', async () => {
    const updates = service()
    await forbidden(() => updates.download())
    await updates.check()
    body = () => new PassThrough()
    updates.download()
    await forbidden(() => updates.download())
    updates.cancelDownload()
  })

  it('cancelling without a download changes nothing', async () => {
    const updates = service()
    await updates.check()
    expect(updates.cancelDownload().phase).toBe('AVAILABLE')
  })
})

describe('UpdateService.install (Restart & Install)', () => {
  it('checks the installer again, then closes StockFlow the normal way', async () => {
    const updates = await readyService()
    const state = await updates.install()
    expect(state.phase).toBe('INSTALLING')
    expect(quit).toHaveBeenCalledTimes(1)
    // Nothing is started while StockFlow is still running: the installer starts after the database is closed.
    expect(launcher.launch).not.toHaveBeenCalled()
    expect(updates.launchPendingInstaller()).toBe(true)
    expect(launcher.launch).toHaveBeenCalledWith(installerPath())
    expect(updates.launchPendingInstaller()).toBe(false)
    expect(launcher.launch).toHaveBeenCalledTimes(1)
  })

  it('is refused unless an installer is ready', async () => {
    const updates = service()
    await updates.check()
    await forbidden(() => updates.install())
    expect(quit).not.toHaveBeenCalled()
  })

  it('waits for a running backup or restore', async () => {
    const updates = await readyService()
    busy = 'A backup or restore is running. Try again when it has finished.'
    const state = await updates.install()
    expect(state.phase).toBe('READY')
    expect(state.error).toEqual({ code: 'BUSY', message: busy })
    expect(quit).not.toHaveBeenCalled()
  })

  it('refuses an installer that changed after it was verified', async () => {
    const updates = await readyService()
    writeFileSync(installerPath(), randomBytes(installer.length))
    const state = await updates.install()
    expect(state.phase).toBe('AVAILABLE')
    expect(state.error).toEqual({
      code: 'VERIFY_FAILED',
      message:
        'The downloaded update is missing or has changed, so it was deleted. Download it again.'
    })
    expect(existsSync(installerPath())).toBe(false)
    expect(quit).not.toHaveBeenCalled()
  })

  it('goes back to Ready with a message when the installer cannot be checked again', async () => {
    const updates = await readyService()
    // The final check cannot read or delete the file (here a folder in its place; in real life, for example, another
    // program holding it).
    rmSync(installerPath())
    mkdirSync(installerPath())
    const state = await updates.install()
    expect(state.phase).toBe('READY')
    expect(state.error).toEqual({
      code: 'INSTALL_FAILED',
      message:
        'StockFlow could not check the downloaded update, so nothing was installed. Wait a moment, then click Restart & Install again.'
    })
    expect(log.warn).toHaveBeenCalledWith(
      '[update] the downloaded installer could not be checked before installing',
      { version: '1.1.0', reason: expect.any(String) }
    )
    expect(quit).not.toHaveBeenCalled()
    expect(updates.launchPendingInstaller()).toBe(false)
    expect(launcher.launch).not.toHaveBeenCalled()

    // Once the file can be read again, Restart & Install works as usual.
    rmSync(installerPath(), { recursive: true })
    writeFileSync(installerPath(), installer)
    expect((await updates.install()).phase).toBe('INSTALLING')
    expect(quit).toHaveBeenCalledTimes(1)
  })

  it('says so when this copy of StockFlow cannot start an installer', async () => {
    const updates = await readyService({ installer: { available: () => false, launch: vi.fn() } })
    const state = await updates.install()
    expect(state.phase).toBe('READY')
    expect(state.error?.code).toBe('INSTALL_FAILED')
    expect(quit).not.toHaveBeenCalled()
  })

  it('accepts one Restart & Install at a time', async () => {
    const updates = await readyService()
    const first = updates.install()
    await forbidden(() => updates.install())
    await first
    expect(quit).toHaveBeenCalledTimes(1)
  })

  it('is cancelled when the user keeps StockFlow open (an unsaved invoice)', async () => {
    const updates = await readyService()
    await updates.install()
    updates.cancelInstall()
    expect(updates.state().phase).toBe('READY')
    expect(updates.launchPendingInstaller()).toBe(false)
    expect(launcher.launch).not.toHaveBeenCalled()
    expect(log.info).toHaveBeenCalledWith(
      '[update] Restart & Install was cancelled: StockFlow stays open'
    )
  })

  it('reports an installer that could not be started', async () => {
    launcher.launch.mockImplementation(() => {
      throw new Error('spawn UNKNOWN')
    })
    const updates = await readyService()
    await updates.install()
    expect(updates.launchPendingInstaller()).toBe(false)
    expect(updates.state()).toMatchObject({ phase: 'READY', error: { code: 'INSTALL_FAILED' } })
    expect(log.error).toHaveBeenCalledWith(
      '[update] the installer could not be started',
      expect.any(Error),
      {
        version: '1.1.0'
      }
    )
  })

  it('starts nothing when no install was asked for', () => {
    expect(service().launchPendingInstaller()).toBe(false)
    service().cancelInstall()
    expect(launcher.launch).not.toHaveBeenCalled()
  })
})

describe('UpdateService.cleanUp and start', () => {
  it('removes unfinished downloads and installers of this or older versions, and nothing else', async () => {
    mkdirSync(folder, { recursive: true })
    for (const name of [
      'StockFlow-0.9.0-setup.exe',
      'StockFlow-1.0.0-setup.exe',
      'StockFlow-1.1.0-setup.exe',
      'StockFlow-1.2.0-setup.exe.partial',
      'notes.txt',
      'StockFlow-latest-setup.exe'
    ]) {
      writeFileSync(join(folder, name), 'x')
    }
    await service().cleanUp()
    expect(readdirSync(folder).sort()).toEqual([
      'StockFlow-1.1.0-setup.exe',
      'StockFlow-latest-setup.exe',
      'notes.txt'
    ])
  })

  it('logs a leftover it cannot delete and carries on', async () => {
    mkdirSync(join(folder, 'StockFlow-0.9.0-setup.exe'), { recursive: true })
    writeFileSync(join(folder, 'StockFlow-0.8.0-setup.exe'), 'x')
    await service().cleanUp()
    expect(log.warn).toHaveBeenCalledWith('[update] an old update file could not be deleted', {
      file: 'StockFlow-0.9.0-setup.exe',
      code: expect.any(String)
    })
    expect(readdirSync(folder)).toEqual(['StockFlow-0.9.0-setup.exe'])
  })

  it('is fine without an updates folder', async () => {
    await expect(service().cleanUp()).resolves.toBeUndefined()
    expect(log.warn).not.toHaveBeenCalled()
  })

  it('cleans up, then checks once shortly after startup', async () => {
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'StockFlow-1.0.0-setup.exe'), 'x')
    let scheduled: (() => void) | null = null
    const timers = {
      setTimeout: vi.fn((callback: () => void) => {
        scheduled = callback
        return 1
      }),
      clear: vi.fn()
    }
    const updates = service({ timers })
    updates.start()
    await vi.waitFor(() =>
      expect(timers.setTimeout).toHaveBeenCalledWith(expect.any(Function), UPDATE_CHECK_DELAY_MS)
    )
    expect(readdirSync(folder)).toEqual([])
    expect(http.getText).not.toHaveBeenCalled()
    scheduled!()
    await vi.waitFor(() => expect(updates.state().phase).toBe('AVAILABLE'))
    updates.stop()
    expect(timers.clear).toHaveBeenCalledWith(1)
  })
})
