import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import {
  UNSAVED_INVOICE_CLOSE_DIALOG,
  allowCloseWithUnsavedWork,
  guardUnsavedWorkOnClose
} from './unsaved-close'

describe('closing the window with an unsaved invoice', () => {
  it('asks with Stay as the default and cancel button', () => {
    expect(UNSAVED_INVOICE_CLOSE_DIALOG).toEqual({
      type: 'warning',
      title: 'Unsaved invoice',
      message: 'You have an unsaved invoice. Close StockFlow and discard it?',
      detail: 'The invoice has not been posted. Closing now discards it.',
      buttons: ['Stay', 'Close and Discard'],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    })
  })

  it('closes only when the user chooses Close and Discard', () => {
    const shown: unknown[] = []
    expect(allowCloseWithUnsavedWork((options) => (shown.push(options), 1))).toBe(true)
    expect(allowCloseWithUnsavedWork((options) => (shown.push(options), 0))).toBe(false)
    // Escape or closing the message box answers cancelId (Stay).
    expect(allowCloseWithUnsavedWork(() => UNSAVED_INVOICE_CLOSE_DIALOG.cancelId)).toBe(false)
    expect(shown).toEqual([UNSAVED_INVOICE_CLOSE_DIALOG, UNSAVED_INVOICE_CLOSE_DIALOG])
  })

  it('lets the page unload on Close and Discard, and reports Stay (a Restart & Install is then cancelled)', () => {
    const webContents = new EventEmitter()
    const window = { webContents } as unknown as BrowserWindow
    let answer = 0
    const keptOpen = vi.fn()
    guardUnsavedWorkOnClose(window, () => answer, keptOpen)

    const stay = { preventDefault: vi.fn() }
    webContents.emit('will-prevent-unload', stay)
    expect(stay.preventDefault).not.toHaveBeenCalled()
    expect(keptOpen).toHaveBeenCalledTimes(1)

    answer = 1
    const close = { preventDefault: vi.fn() }
    webContents.emit('will-prevent-unload', close)
    expect(close.preventDefault).toHaveBeenCalledTimes(1)
    expect(keptOpen).toHaveBeenCalledTimes(1)
  })

  it('works without a Stay callback', () => {
    const webContents = new EventEmitter()
    guardUnsavedWorkOnClose({ webContents } as unknown as BrowserWindow, () => 0)
    expect(() => webContents.emit('will-prevent-unload', { preventDefault: vi.fn() })).not.toThrow()
  })
})
