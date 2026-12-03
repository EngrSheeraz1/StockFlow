import { describe, expect, it } from 'vitest'
import {
  STATEMENT_MODES,
  StatementInputSchema,
  statementDocumentKey,
  statementFileName,
  statementPrintPath
} from './statements'

const INPUT = {
  accountId: 2,
  dateFrom: '2026-09-01',
  dateTo: '2026-09-30',
  mode: 'COMPACT' as const
}

function messages(overrides: Record<string, unknown>): Record<string, string[]> {
  const result = StatementInputSchema.safeParse({ ...INPUT, ...overrides })
  if (result.success) return {}
  const errors: Record<string, string[]> = {}
  for (const issue of result.error.issues) {
    ;(errors[issue.path.join('.') || 'root'] ??= []).push(issue.message)
  }
  return errors
}

describe('StatementInputSchema', () => {
  it('accepts an account, a date range and either mode', () => {
    expect(StatementInputSchema.parse(INPUT)).toEqual(INPUT)
    expect(StatementInputSchema.parse({ ...INPUT, mode: 'DETAILED' }).mode).toBe('DETAILED')
    // One day is a valid range.
    expect(StatementInputSchema.safeParse({ ...INPUT, dateTo: INPUT.dateFrom }).success).toBe(true)
    expect(STATEMENT_MODES).toEqual(['COMPACT', 'DETAILED'])
  })

  it('refuses an end date before the start date', () => {
    expect(messages({ dateFrom: '2026-09-30', dateTo: '2026-09-01' })).toEqual({
      dateTo: ['The end date cannot be before the start date.']
    })
  })

  it('refuses dates that are not real days, an unknown mode, a bad account and extra keys', () => {
    expect(messages({ dateFrom: '2026-02-30' })).toHaveProperty('dateFrom')
    expect(messages({ dateTo: 'yesterday' })).toHaveProperty('dateTo')
    expect(messages({ mode: 'SUMMARY' })).toHaveProperty('mode')
    expect(messages({ accountId: 0 })).toHaveProperty('accountId')
    expect(messages({ accountId: 1.5 })).toHaveProperty('accountId')
    expect(StatementInputSchema.safeParse({ ...INPUT, customerId: 2 }).success).toBe(false)
  })

  it('allows a future date, like the report periods do (This Year runs to 31 December)', () => {
    expect(StatementInputSchema.safeParse({ ...INPUT, dateTo: '2099-12-31' }).success).toBe(true)
  })
})

describe('statementPrintPath and statementDocumentKey', () => {
  it('builds the preview route of each kind, with the range and mode', () => {
    expect(statementPrintPath('CUSTOMER', INPUT)).toBe(
      '/customers/2/statement?from=2026-09-01&to=2026-09-30&mode=COMPACT'
    )
    expect(statementPrintPath('SUPPLIER', { ...INPUT, accountId: 7, mode: 'DETAILED' })).toBe(
      '/suppliers/7/statement?from=2026-09-01&to=2026-09-30&mode=DETAILED'
    )
  })

  it('identifies exactly one statement: kind, account, range and mode', () => {
    expect(statementDocumentKey('CUSTOMER', INPUT)).toBe('CUSTOMER:2:2026-09-01:2026-09-30:COMPACT')
    expect(statementDocumentKey('SUPPLIER', { ...INPUT, mode: 'DETAILED' })).toBe(
      'SUPPLIER:2:2026-09-01:2026-09-30:DETAILED'
    )
    // Every part matters: no two different statements share a key.
    const keys = new Set([
      statementDocumentKey('CUSTOMER', INPUT),
      statementDocumentKey('SUPPLIER', INPUT),
      statementDocumentKey('CUSTOMER', { ...INPUT, accountId: 3 }),
      statementDocumentKey('CUSTOMER', { ...INPUT, dateFrom: '2026-09-02' }),
      statementDocumentKey('CUSTOMER', { ...INPUT, dateTo: '2026-10-01' }),
      statementDocumentKey('CUSTOMER', { ...INPUT, mode: 'DETAILED' })
    ])
    expect(keys.size).toBe(6)
  })
})

describe('statementFileName', () => {
  it('names the file after the account and the period', () => {
    expect(statementFileName('CUSTOMER', 'Ahmad Traders', '2026-09-01', '2026-09-30')).toBe(
      'Customer-Statement-Ahmad-Traders-2026-09-01-to-2026-09-30.pdf'
    )
    expect(statementFileName('SUPPLIER', 'ABC Distributors', '2026-09-01', '2026-09-30')).toBe(
      'Supplier-Statement-ABC-Distributors-2026-09-01-to-2026-09-30.pdf'
    )
  })

  it('makes any account name safe as a Windows file name', () => {
    expect(statementFileName('CUSTOMER', 'A/B: "C" <D>|E*?\\F', '2026-09-01', '2026-09-30')).toBe(
      'Customer-Statement-A-B-C-D-E-F-2026-09-01-to-2026-09-30.pdf'
    )
    // Spaces, dots and repeated separators collapse; nothing ends in a dot or space.
    expect(statementFileName('CUSTOMER', '  Ali   &  Sons.  ', '2026-09-01', '2026-09-30')).toBe(
      'Customer-Statement-Ali-&-Sons-2026-09-01-to-2026-09-30.pdf'
    )
    expect(statementFileName('SUPPLIER', '...', '2026-09-01', '2026-09-30')).toBe(
      'Supplier-Statement-Account-2026-09-01-to-2026-09-30.pdf'
    )
  })

  it('keeps a very long name within a safe length, and never exposes a database id', () => {
    const name = statementFileName('CUSTOMER', 'X'.repeat(200), '2026-09-01', '2026-09-30')
    expect(name.length).toBeLessThanOrEqual(120)
    expect(name.endsWith('-2026-09-01-to-2026-09-30.pdf')).toBe(true)
  })
})
