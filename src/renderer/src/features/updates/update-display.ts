import type { UpdateProgress, UpdateState } from '@shared/updates'
import { formatDateTime, formatSize } from '@renderer/lib/format'

/** The download's progress in whole percent, rounded down: 100% only when every byte has arrived. */
export function downloadPercent(progress: UpdateProgress | null): number {
  if (progress === null || progress.totalBytes <= 0) return 0
  return Math.floor((progress.receivedBytes / progress.totalBytes) * 100)
}

/** "42.9 MB of 90.9 MB". */
export function progressText(progress: UpdateProgress): string {
  return `${formatSize(progress.receivedBytes)} of ${formatSize(progress.totalBytes)}`
}

/** Where the update stands, in one sentence (Settings → Updates). */
export function updateStatusText(state: UpdateState): string {
  if (!state.enabled) return 'Updates are checked only in the installed StockFlow.'
  const version = state.update?.version
  switch (state.phase) {
    case 'IDLE':
      return state.error?.code === 'CHECK_FAILED'
        ? state.error.message
        : 'StockFlow has not checked for updates yet.'
    case 'CHECKING':
      return 'Checking for updates…'
    case 'UP_TO_DATE':
      return 'StockFlow is up to date.'
    case 'AVAILABLE':
      return `StockFlow ${version} is available.`
    case 'DOWNLOADING':
      return `Downloading StockFlow ${version}… ${downloadPercent(state.progress)}%`
    case 'READY':
      return `StockFlow ${version} is downloaded and verified. Restart StockFlow to install it.`
    case 'INSTALLING':
      return 'StockFlow is closing to install the update…'
  }
}

export function lastCheckedText(state: UpdateState): string {
  return state.lastCheckedAt === null ? 'Not yet' : formatDateTime(state.lastCheckedAt)
}

/** The top bar's update link, while an update is on offer or under way; otherwise nothing is shown. */
export function updateIndicatorLabel(state: UpdateState | undefined): string | null {
  if (state === undefined || !state.enabled) return null
  switch (state.phase) {
    case 'AVAILABLE':
      return `Update ${state.update?.version} available`
    case 'DOWNLOADING':
      return `Downloading update ${downloadPercent(state.progress)}%`
    case 'READY':
      return 'Update ready to install'
    case 'INSTALLING':
      return 'Installing update…'
    default:
      return null
  }
}

/** The question before Restart & Install. */
export function restartInstallText(version: string): { title: string; description: string } {
  return {
    title: `Restart and install StockFlow ${version}?`,
    description:
      'StockFlow will close the same way as when you close it yourself, then the installer opens. Windows will ask ' +
      'for permission to install. When the installer finishes, it can open StockFlow again.'
  }
}
