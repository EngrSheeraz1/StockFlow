import { describe, expect, it } from 'vitest'
import {
  downloadPercent,
  lastCheckedText,
  progressText,
  restartInstallText,
  updateIndicatorLabel,
  updateStatusText
} from './update-display'
import { NEWER, updateState } from './updates-test-data'

describe('updateStatusText', () => {
  it('says in plain words where the update stands', () => {
    expect(updateStatusText(updateState({ enabled: false }))).toBe(
      'Updates are checked only in the installed StockFlow.'
    )
    expect(updateStatusText(updateState())).toBe('StockFlow has not checked for updates yet.')
    expect(updateStatusText(updateState({ phase: 'CHECKING' }))).toBe('Checking for updates…')
    expect(updateStatusText(updateState({ phase: 'UP_TO_DATE' }))).toBe('StockFlow is up to date.')
    expect(updateStatusText(updateState({ phase: 'AVAILABLE', update: NEWER }))).toBe(
      'StockFlow 1.1.0 is available.'
    )
    expect(
      updateStatusText(
        updateState({
          phase: 'DOWNLOADING',
          update: NEWER,
          progress: { receivedBytes: 42_000_000, totalBytes: NEWER.size }
        })
      )
    ).toBe('Downloading StockFlow 1.1.0… 44%')
    expect(updateStatusText(updateState({ phase: 'READY', update: NEWER }))).toBe(
      'StockFlow 1.1.0 is downloaded and verified. Restart StockFlow to install it.'
    )
    expect(updateStatusText(updateState({ phase: 'INSTALLING', update: NEWER }))).toBe(
      'StockFlow is closing to install the update…'
    )
  })

  it('does not claim "up to date" after a first check that failed', () => {
    const failed = updateState({
      lastCheckedAt: '2026-10-01T09:30:00.000Z',
      error: { code: 'CHECK_FAILED', message: 'StockFlow could not check for updates.' }
    })
    expect(updateStatusText(failed)).toBe('StockFlow could not check for updates.')
  })
})

describe('progress', () => {
  it('rounds the percentage down, so 100% means finished', () => {
    expect(downloadPercent(null)).toBe(0)
    expect(downloadPercent({ receivedBytes: 0, totalBytes: 100 })).toBe(0)
    expect(downloadPercent({ receivedBytes: 999, totalBytes: 1000 })).toBe(99)
    expect(downloadPercent({ receivedBytes: 1000, totalBytes: 1000 })).toBe(100)
    expect(downloadPercent({ receivedBytes: 5, totalBytes: 0 })).toBe(0)
  })

  it('shows the downloaded and total size', () => {
    expect(progressText({ receivedBytes: 45_000_000, totalBytes: NEWER.size })).toBe(
      '42.9 MB of 90.9 MB'
    )
  })
})

describe('lastCheckedText', () => {
  it('shows when StockFlow last checked', () => {
    expect(lastCheckedText(updateState())).toBe('Not yet')
    expect(lastCheckedText(updateState({ lastCheckedAt: '2026-10-01T09:30:00.000Z' }))).not.toBe(
      'Not yet'
    )
  })
})

describe('updateIndicatorLabel (top bar)', () => {
  it('appears only while an update is on offer or under way', () => {
    expect(updateIndicatorLabel(undefined)).toBeNull()
    for (const phase of ['IDLE', 'CHECKING', 'UP_TO_DATE'] as const) {
      expect(updateIndicatorLabel(updateState({ phase })), phase).toBeNull()
    }
    expect(updateIndicatorLabel(updateState({ phase: 'AVAILABLE', update: NEWER }))).toBe(
      'Update 1.1.0 available'
    )
    expect(
      updateIndicatorLabel(
        updateState({
          phase: 'DOWNLOADING',
          update: NEWER,
          progress: { receivedBytes: NEWER.size / 2, totalBytes: NEWER.size }
        })
      )
    ).toBe('Downloading update 50%')
    expect(updateIndicatorLabel(updateState({ phase: 'READY', update: NEWER }))).toBe(
      'Update ready to install'
    )
    expect(updateIndicatorLabel(updateState({ phase: 'INSTALLING', update: NEWER }))).toBe(
      'Installing update…'
    )
  })

  it('never appears when updates are off', () => {
    expect(
      updateIndicatorLabel(updateState({ enabled: false, phase: 'AVAILABLE', update: NEWER }))
    ).toBeNull()
  })
})

describe('restartInstallText', () => {
  it('says what happens before StockFlow closes', () => {
    expect(restartInstallText('1.1.0')).toEqual({
      title: 'Restart and install StockFlow 1.1.0?',
      description:
        'StockFlow will close the same way as when you close it yourself, then the installer opens. Windows will ask for permission to install. When the installer finishes, it can open StockFlow again.'
    })
  })
})
