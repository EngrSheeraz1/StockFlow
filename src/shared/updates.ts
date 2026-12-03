/*
 * In-app updates: what the main process's update service tells the renderer (Settings → Updates and the top bar).
 * The main process alone talks to the update service, downloads the installer, checks its SHA-256 and starts it; the
 * renderer only shows this state and asks for the fixed actions of the `updates` IPC calls. No URL, file path or
 * command ever reaches the renderer.
 */

/**
 * - IDLE: not checked yet.
 * - CHECKING: asking the update service for the latest version.
 * - UP_TO_DATE: this is the latest version.
 * - AVAILABLE: a newer version exists; the user may download it.
 * - DOWNLOADING: the installer is being downloaded (see `progress`).
 * - READY: the installer is downloaded and its SHA-256 matched; the user may restart and install.
 * - INSTALLING: StockFlow is closing; the installer opens once the database is closed.
 */
export type UpdatePhase =
  'IDLE' | 'CHECKING' | 'UP_TO_DATE' | 'AVAILABLE' | 'DOWNLOADING' | 'READY' | 'INSTALLING'

/**
 * - CHECK_FAILED: the update service could not be reached, or its answer was not understood.
 * - DOWNLOAD_FAILED: the download stopped (network, timeout, a refused redirect); nothing was kept.
 * - VERIFY_FAILED: the downloaded installer's size or SHA-256 did not match; it was deleted.
 * - DISK_FULL: not enough free disk space for the installer.
 * - BUSY: a backup or restore is running, so StockFlow cannot close yet.
 * - INSTALL_FAILED: the installer could not be started.
 */
export type UpdateErrorCode =
  'CHECK_FAILED' | 'DOWNLOAD_FAILED' | 'VERIFY_FAILED' | 'DISK_FULL' | 'BUSY' | 'INSTALL_FAILED'

export interface UpdateError {
  readonly code: UpdateErrorCode
  /** Safe to show to the user. */
  readonly message: string
}

/** The newer version the update service offers. */
export interface AvailableUpdate {
  /** Without the tag's "v": 1.1.0. */
  readonly version: string
  /** The release title, e.g. "StockFlow 1.1.0". */
  readonly name: string
  /** The release notes: plain text, shown as text, never as HTML. */
  readonly notes: string
  /** The installer's size in bytes. */
  readonly size: number
}

export interface UpdateProgress {
  readonly receivedBytes: number
  readonly totalBytes: number
}

export interface UpdateState {
  /** False in development and in tests: only the installed StockFlow checks for updates. */
  readonly enabled: boolean
  /** The running version, e.g. 1.0.0. */
  readonly currentVersion: string
  readonly phase: UpdatePhase
  /** The newer version, while one is known (AVAILABLE, DOWNLOADING, READY, INSTALLING). */
  readonly update: AvailableUpdate | null
  /** While DOWNLOADING. */
  readonly progress: UpdateProgress | null
  /** When the last check finished (ISO 8601), successful or not. */
  readonly lastCheckedAt: string | null
  /** The last action's failure; cleared when the next action starts. */
  readonly error: UpdateError | null
}
