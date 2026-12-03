import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { win32 } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { invoiceDocumentKey } from '@shared/invoice-print'
import {
  statementDocumentKey,
  statementPrintPath,
  type StatementInput,
  type StatementKind
} from '@shared/statements'
import { createTempDir, type TempDir } from '../db/test-utils'
import { AppFailure } from '../errors'
import { createCustomer } from './customers.service'
import { createSupplier } from './suppliers.service'
import { createServicesFixture, type ServicesFixture } from './test-utils'

// Test data lives only in temporary databases and folders.

const NOW = new Date(2026, 8, 25, 10, 0, 0)

let temp: TempDir
let fixture: ServicesFixture
let customerId: number
let supplierId: number

beforeEach(async () => {
  temp = createTempDir()
  fixture = await createServicesFixture(temp)
  customerId = createCustomer(
    fixture.db,
    {
      name: 'Ahmad Traders',
      shopName: null,
      phone: null,
      address: null,
      city: null,
      notes: null,
      opening: null,
      currencyMinorDigits: 2
    },
    NOW
  ).id
  supplierId = createSupplier(
    fixture.db,
    {
      name: 'ABC Distributors',
      contactPerson: null,
      phone: null,
      address: null,
      city: null,
      notes: null,
      opening: null,
      currencyMinorDigits: 2
    },
    NOW
  ).id
})

afterEach(() => {
  temp.remove()
})

/** The printer and copies a print preview sends with Print. */
const SETUP = { printerName: 'Shop Printer', copies: 2 }

/** A print request: the statement shown, with its printer and copies. */
function printInput(kind: StatementKind, overrides: Partial<StatementInput> = {}): unknown {
  return { statement: input(kind, overrides), setup: SETUP }
}

function input(kind: StatementKind, overrides: Partial<StatementInput> = {}): StatementInput {
  return {
    accountId: kind === 'CUSTOMER' ? customerId : supplierId,
    dateFrom: '2026-09-01',
    dateTo: '2026-09-30',
    mode: 'COMPACT',
    ...overrides
  }
}

/** The app window shows the print preview of exactly this statement, on A4. */
function showPreview(kind: StatementKind, request: StatementInput = input(kind)): void {
  fixture.printTarget.shown = {
    route: statementPrintPath(kind, request),
    documentKey: statementDocumentKey(kind, request),
    paperSize: 'A4'
  }
}

async function rejection(promise: Promise<unknown>): Promise<AppFailure['error']> {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason
  )
  expect(error).toBeInstanceOf(AppFailure)
  return (error as AppFailure).error
}

function writes(): number {
  return fixture.db.get<{ n: number }>('SELECT total_changes() AS n')!.n
}

describe.each(['CUSTOMER', 'SUPPLIER'] as const)('%s statement printing', (kind) => {
  const name = kind === 'CUSTOMER' ? 'C-00002 Ahmad Traders' : 'SUP-00001 ABC Distributors'
  const fileName =
    kind === 'CUSTOMER'
      ? 'Customer-Statement-Ahmad-Traders-2026-09-01-to-2026-09-30.pdf'
      : 'Supplier-Statement-ABC-Distributors-2026-09-01-to-2026-09-30.pdf'

  it('prints the open preview straight to the chosen printer, on A4 only', async () => {
    showPreview(kind)
    const before = writes()
    await expect(fixture.statementPrinting.print(kind, printInput(kind))).resolves.toEqual({
      status: 'SENT'
    })
    fixture.printTarget.printOutcome = 'CANCELLED'
    await expect(fixture.statementPrinting.print(kind, printInput(kind))).resolves.toEqual({
      status: 'CANCELLED'
    })
    expect(fixture.printTarget.printed).toEqual(['A4', 'A4'])
    expect(fixture.printTarget.setups).toEqual([SETUP, SETUP])
    expect(writes()).toBe(before)
    expect(fixture.ctx.log.entries).toContainEqual({
      level: 'INFO',
      message: '[print] statement sent to the printer',
      context: {
        account: name.split(' ')[0],
        dateFrom: '2026-09-01',
        dateTo: '2026-09-30',
        mode: 'COMPACT',
        paperSize: 'A4',
        copies: 2
      }
    })
  })

  it('saves the open preview as a PDF under a professional name, whole or not at all', async () => {
    showPreview(kind)
    const folder = fixture.documentsDir
    fixture.dialogs.pdfAnswers.push(win32.join(folder, fileName))
    await expect(fixture.statementPrinting.savePdf(kind, input(kind))).resolves.toMatchObject({
      status: 'SAVED',
      fileName
    })
    // The dialog proposed the statement's own name, in Documents.
    expect(fixture.dialogs.pdfRequests).toEqual([win32.join(folder, fileName)])
    expect(fixture.printTarget.pdfs).toEqual(['A4'])
    expect(readFileSync(win32.join(folder, fileName)).toString()).toBe('%PDF-A4')
    expect(readdirSync(folder).filter((file) => file.endsWith('.partial'))).toEqual([])
    // The proposed name carries no database id.
    expect(fixture.dialogs.pdfRequests[0]).not.toMatch(new RegExp(`-${input(kind).accountId}-`))
  })

  it('does nothing when the Save dialog is cancelled', async () => {
    showPreview(kind)
    await expect(fixture.statementPrinting.savePdf(kind, input(kind))).resolves.toEqual({
      status: 'CANCELLED'
    })
    expect(fixture.printTarget.pdfs).toEqual([])
  })

  it('refuses unless the window shows exactly this statement: kind, account, period, mode and A4', async () => {
    const refused = {
      code: 'FORBIDDEN_STATE',
      message: `Open the print preview of the statement of ${name} to print it or save it as a PDF.`
    }
    const request = input(kind)
    const other = kind === 'CUSTOMER' ? 'SUPPLIER' : 'CUSTOMER'
    const cases: Array<ServicesFixture['printTarget']['shown']> = [
      // Another screen.
      { route: '/customers', documentKey: null, paperSize: null },
      // The right route, but the document is not (yet) marked as this statement.
      { route: statementPrintPath(kind, request), documentKey: null, paperSize: 'A4' },
      // Another period, mode or kind shown.
      {
        route: statementPrintPath(kind, { ...request, dateTo: '2026-09-29' }),
        documentKey: statementDocumentKey(kind, { ...request, dateTo: '2026-09-29' }),
        paperSize: 'A4'
      },
      {
        route: statementPrintPath(kind, { ...request, mode: 'DETAILED' }),
        documentKey: statementDocumentKey(kind, { ...request, mode: 'DETAILED' }),
        paperSize: 'A4'
      },
      {
        route: statementPrintPath(kind, request),
        documentKey: statementDocumentKey(other, request),
        paperSize: 'A4'
      },
      // An invoice preview.
      {
        route: '/invoices/1/print',
        documentKey: invoiceDocumentKey('INV-000001'),
        paperSize: 'A4'
      },
      // The right statement on A5.
      {
        route: statementPrintPath(kind, request),
        documentKey: statementDocumentKey(kind, request),
        paperSize: 'A5'
      }
    ]
    const print = { statement: request, setup: SETUP }
    for (const shown of cases) {
      fixture.printTarget.shown = shown
      expect(await rejection(fixture.statementPrinting.print(kind, print))).toEqual(refused)
      expect(await rejection(fixture.statementPrinting.savePdf(kind, request))).toEqual(refused)
    }
    fixture.printTarget.available = false
    expect(await rejection(fixture.statementPrinting.print(kind, print))).toEqual(refused)
    expect(fixture.printTarget.printed).toEqual([])
    expect(fixture.printTarget.pdfs).toEqual([])
    expect(fixture.dialogs.pdfRequests).toEqual([])
  })

  it('refuses an unknown account and an invalid period before anything is opened', async () => {
    showPreview(kind)
    expect(
      (
        await rejection(
          fixture.statementPrinting.print(kind, printInput(kind, { accountId: 9_999 }))
        )
      ).code
    ).toBe('NOT_FOUND')
    // A print names its printer and copies; the statement alone is not a print request.
    expect((await rejection(fixture.statementPrinting.print(kind, input(kind)))).code).toBe(
      'VALIDATION'
    )
    expect(
      (
        await rejection(
          fixture.statementPrinting.savePdf(kind, { ...input(kind), dateFrom: '2026-10-01' })
        )
      ).code
    ).toBe('VALIDATION')
    expect(
      (
        await rejection(
          fixture.statementPrinting.print(kind, { ...(printInput(kind) as object), path: 'C:\\x' })
        )
      ).code
    ).toBe('VALIDATION')
    expect(fixture.printTarget.printed).toEqual([])
  })
})

describe('statements and invoices share one printer', () => {
  it('refuses a second print or PDF while one is still open, whatever document it is for', async () => {
    showPreview('CUSTOMER')
    let release: () => void = () => undefined
    fixture.printTarget.printGate = new Promise<void>((resolve) => {
      release = resolve
    })
    const first = fixture.statementPrinting.print('CUSTOMER', printInput('CUSTOMER'))
    const busy = {
      code: 'FORBIDDEN_STATE',
      message: 'A document is already being printed or saved as a PDF. Finish that first.'
    }
    expect(
      await rejection(fixture.statementPrinting.savePdf('SUPPLIER', input('SUPPLIER')))
    ).toEqual(busy)
    expect(
      await rejection(fixture.printing.print({ id: 1, paperSize: 'A4', setup: SETUP }))
    ).toEqual(busy)
    release()
    await expect(first).resolves.toEqual({ status: 'SENT' })
  })

  it('remembers the last PDF folder across documents', async () => {
    showPreview('CUSTOMER')
    const folder = temp.file('Statements')
    mkdirSync(folder)
    fixture.dialogs.pdfAnswers.push(win32.join(folder, 'first.pdf'))
    await fixture.statementPrinting.savePdf('CUSTOMER', input('CUSTOMER'))
    expect(existsSync(win32.join(folder, 'first.pdf'))).toBe(true)
    showPreview('SUPPLIER')
    await fixture.statementPrinting.savePdf('SUPPLIER', input('SUPPLIER'))
    expect(fixture.dialogs.pdfRequests[1]).toBe(
      win32.join(folder, 'Supplier-Statement-ABC-Distributors-2026-09-01-to-2026-09-30.pdf')
    )
  })
})
