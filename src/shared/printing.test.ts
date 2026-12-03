import { describe, expect, it } from 'vitest'
import { MAX_PRINT_COPIES, PrintSetupSchema } from './printing'

describe('PrintSetupSchema', () => {
  it('takes a printer name or null for the Windows default printer, and 1 to 10 copies', () => {
    expect(PrintSetupSchema.parse({ printerName: 'Shop Printer', copies: 2 })).toEqual({
      printerName: 'Shop Printer',
      copies: 2
    })
    expect(PrintSetupSchema.parse({ printerName: null, copies: 1 })).toEqual({
      printerName: null,
      copies: 1
    })
    expect(PrintSetupSchema.parse({ printerName: 'X', copies: MAX_PRINT_COPIES }).copies).toBe(10)
  })

  it('refuses an empty or overlong printer name, odd copies and anything else', () => {
    for (const input of [
      { printerName: '', copies: 1 },
      { printerName: 'x'.repeat(257), copies: 1 },
      { printerName: 'X', copies: 0 },
      { printerName: 'X', copies: MAX_PRINT_COPIES + 1 },
      { printerName: 'X', copies: 1.5 },
      { printerName: 'X', copies: '2' },
      { printerName: 'X' },
      { copies: 1 },
      // Only the main process decides whether a dialog shows: never a print option from the renderer.
      { printerName: 'X', copies: 1, silent: true },
      { printerName: 'X', copies: 1, deviceName: 'Y' },
      'Shop Printer',
      null
    ]) {
      expect(PrintSetupSchema.safeParse(input).success).toBe(false)
    }
  })
})
