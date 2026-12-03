import { describe, expect, it } from 'vitest'
import { availablePrinter } from './print-setup'

const installed = [
  { name: 'Shop Printer', displayName: 'Shop Printer' },
  { name: 'Microsoft Print to PDF', displayName: 'Microsoft Print to PDF' }
]

describe('availablePrinter', () => {
  it('keeps the chosen printer while it is installed', () => {
    expect(availablePrinter('Shop Printer', installed)).toBe('Shop Printer')
  })

  it('falls back to the Windows default printer once the chosen one is gone', () => {
    expect(availablePrinter('Old Printer', installed)).toBeNull()
    expect(availablePrinter('Shop Printer', [])).toBeNull()
  })

  it('keeps the choice while the list is still loading, and the default when none was chosen', () => {
    expect(availablePrinter('Shop Printer', undefined)).toBe('Shop Printer')
    expect(availablePrinter(null, installed)).toBeNull()
    expect(availablePrinter(null, undefined)).toBeNull()
  })
})
