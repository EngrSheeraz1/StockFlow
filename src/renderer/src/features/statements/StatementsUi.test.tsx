import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it } from 'vitest'
import {
  DETAILED_STATEMENT_WARNING,
  VOID_DATE_FOOTNOTE,
  type CustomerStatement,
  type StatementKind,
  type SupplierStatement
} from '@shared/statements'
import { queryKeys } from '@renderer/lib/query-keys'
import {
  detailedStatementWarning,
  statementBalanceText,
  statementLine,
  statementSummary
} from './statement-display'
import {
  StatementExportForm,
  StatementLongWarning,
  type StatementExportValue
} from './StatementExportDialog'
import { StatementPrintDocument } from './StatementPrintDocument'
import { StatementPrintPage, StatementPrintToolbar } from './StatementPrintPage'
import {
  customerStatementData,
  detailedCustomerStatementData,
  supplierStatementData
} from './statement-test-data'

const noop = (): void => undefined
const CURRENCY = { minorDigits: 2 }

function text(html: string): string {
  return html
    .replace(/<style>[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

function printed(statement: CustomerStatement | SupplierStatement): {
  html: string
  shown: string
} {
  const html = renderToStaticMarkup(<StatementPrintDocument statement={statement} />)
  return { html, shown: text(html) }
}

/** The whole <input> tag with this id. */
function inputTag(html: string, id: string): string {
  const tag = new RegExp(`<input[^>]*id="${id}"[^>]*>`).exec(html)
  if (tag === null) throw new Error(`No input ${id}`)
  return tag[0]
}

/** The cells of the table row whose text contains `marker`. */
function rowCells(html: string, marker: string): string[] {
  const rows = html.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) ?? []
  const row = rows.find((candidate) => text(candidate).includes(marker))
  if (row === undefined) throw new Error(`No row with ${marker}`)
  return (row.match(/<td[^>]*>[\s\S]*?<\/td>/g) ?? []).map((cell) => text(cell))
}

// --- Display rules --------------------------------------------------------------------------------------------

describe('statement display rules', () => {
  it('puts a customer charge under Debit and a payment under Credit', () => {
    const [invoice, payment] = customerStatementData().rows
    expect(statementLine('CUSTOMER', invoice)).toMatchObject({
      particulars: 'Invoice',
      reference: 'INV-000001',
      debitMinor: 675_000,
      creditMinor: null,
      balanceMinor: 775_000,
      voided: false
    })
    expect(statementLine('CUSTOMER', payment)).toMatchObject({
      particulars: 'Payment received · Bank',
      reference: 'RCP-000001',
      debitMinor: null,
      creditMinor: 20_000,
      voided: true
    })
  })

  it('puts a supplier purchase under Credit and a payment under Debit, as in the shop’s books', () => {
    const [purchase, payment] = supplierStatementData().rows
    expect(statementLine('SUPPLIER', purchase)).toMatchObject({
      particulars: 'Stock purchase',
      reference: 'GRN-000002 · Bill ABC-909',
      debitMinor: null,
      creditMinor: 630_000
    })
    expect(statementLine('SUPPLIER', payment)).toMatchObject({
      particulars: 'Payment · Cash',
      reference: 'SPAY-000001',
      debitMinor: 100_000,
      creditMinor: null
    })
  })

  it('says Due, Advance or Settled for a balance', () => {
    expect(statementBalanceText(100_000, CURRENCY)).toBe('1,000.00 Due')
    expect(statementBalanceText(-170_000, CURRENCY)).toBe('1,700.00 Advance')
    expect(statementBalanceText(0, CURRENCY)).toBe('Settled')
  })

  it('sums up each kind of account in its own words, showing voids and adjustments only when there are any', () => {
    expect(statementSummary(customerStatementData())).toEqual([
      { label: 'Opening Balance', value: '1,000.00 Due', strong: false },
      { label: 'Total Invoices', value: '6,750.00', strong: false },
      { label: 'Total Payments Received', value: '200.00', strong: false },
      { label: 'Voids and Adjustments', value: '220.00', strong: false },
      { label: 'Closing Balance', value: '7,770.00 Due', strong: true }
    ])
    expect(statementSummary(supplierStatementData()).map((item) => item.label)).toEqual([
      'Opening Balance',
      'Total Purchases',
      'Total Payments Made',
      'Closing Balance'
    ])
    const negative = customerStatementData({
      totals: {
        openingMinor: 242_000,
        chargesMinor: 0,
        paymentsMinor: 0,
        otherMinor: -140_000,
        closingMinor: 102_000
      }
    })
    expect(statementSummary(negative)[3]).toEqual({
      label: 'Voids and Adjustments',
      value: '−1,400.00',
      strong: false
    })
  })

  it('warns before a Detailed statement of very many documents, and never limits it', () => {
    expect(DETAILED_STATEMENT_WARNING).toBe(300)
    expect(detailedStatementWarning('DETAILED', 301)).toBe(
      'This statement contains many documents (301) and may take longer to generate.'
    )
    expect(detailedStatementWarning('DETAILED', 300)).toBeNull()
    expect(detailedStatementWarning('COMPACT', 5_000)).toBeNull()
  })
})

// --- The printed statement ------------------------------------------------------------------------------------

describe('the printed customer statement', () => {
  it('prints the current shop, salesman and phones, the title, the period and the account', () => {
    const { shown } = printed(customerStatementData())
    expect(shown).toContain(
      'Iftikhar and Arshad Traders Shop 12, Main Bazar, Mingora Salesman: Mansoor Iqbal ' +
        'Phone: 03179927633 / 03463820629 ' +
        'CUSTOMER ACCOUNT STATEMENT Period 01-Sep-2026 to 30-Sep-2026 Type Statement Printed 29-Sep-2026'
    )
    expect(shown).toContain(
      'Customer Name Ahmad Traders Code C-00002 Shop Ahmad Kiryana Phone 0300-1234567 Address Main Bazar, Lahore'
    )
  })

  it('prints the summary with Due, Advance or Settled', () => {
    const { shown } = printed(customerStatementData())
    expect(shown).toContain(
      'Summary Opening Balance 1,000.00 Due Total Invoices 6,750.00 Total Payments Received 200.00 ' +
        'Voids and Adjustments 220.00 Closing Balance 7,770.00 Due'
    )
  })

  it('opens with the opening balance, lists the period in Debit and Credit, and closes with the closing balance', () => {
    const { html, shown } = printed(customerStatementData())
    expect(shown).toContain('Date Particulars Reference Debit Credit Balance')
    expect(rowCells(html, '01-Sep-2026 Opening Balance')).toEqual([
      '01-Sep-2026',
      'Opening Balance',
      '',
      '',
      '',
      '1,000.00'
    ])
    expect(rowCells(html, 'INV-000001')).toEqual([
      '05-Sep-2026',
      'Invoice',
      'INV-000001',
      '6,750.00',
      '',
      '7,750.00'
    ])
    expect(rowCells(html, 'Agreed price difference')).toEqual([
      '12-Sep-2026',
      'Balance adjustment Agreed price difference',
      '',
      '20.00',
      '',
      '7,570.00'
    ])
    expect(rowCells(html, '30-Sep-2026 Closing Balance')).toEqual([
      '30-Sep-2026',
      'Closing Balance',
      '',
      '',
      '',
      '7,770.00'
    ])
    expect(html).toMatch(/<tr class="st-closing">/)
    // The closing row comes last.
    expect(shown.lastIndexOf('Closing Balance')).toBeGreaterThan(shown.indexOf('Payment voided'))
  })

  it('marks a payment that was voided later, and prints the void with its reason on its own date', () => {
    const { html } = printed(customerStatementData())
    expect(rowCells(html, '10-Sep-2026')).toEqual([
      '10-Sep-2026',
      'Payment received · Bank VOID',
      'RCP-000001',
      '',
      '200.00',
      '7,550.00'
    ])
    expect(rowCells(html, 'Cheque bounced')).toEqual([
      '18-Sep-2026',
      'Payment voided Cheque bounced',
      'RCP-000001',
      '200.00',
      '',
      '7,770.00'
    ])
    expect(text(html)).toContain(VOID_DATE_FOOTNOTE)
  })

  it('explains Debit and Credit for the customer, and shows the currency', () => {
    expect(printed(customerStatementData()).shown).toContain(
      'Amounts in Rs. Debit: invoices and other amounts the customer owes. Credit: payments and credits.'
    )
  })

  it('prints a compact statement without document lines', () => {
    const { html, shown } = printed(customerStatementData())
    expect(shown).not.toContain('Tea 950g')
    expect(html).not.toContain('st-detail')
  })

  it('prints an empty period as the opening and closing balance only', () => {
    const { shown } = printed(
      customerStatementData({
        rows: [],
        totals: {
          openingMinor: 100_000,
          chargesMinor: 0,
          paymentsMinor: 0,
          otherMinor: 0,
          closingMinor: 100_000
        }
      })
    )
    expect(shown).toContain(
      'Opening Balance 1,000.00 No account activity in this period. 30-Sep-2026 Closing Balance 1,000.00'
    )
    expect(shown).not.toContain('Voids and Adjustments')
  })

  it('is marked as this statement on A4 only, with a page footer', () => {
    const { html } = printed(customerStatementData())
    expect(html).toContain('data-print-document=""')
    expect(html).toContain('data-document-key="CUSTOMER:2:2026-09-01:2026-09-30:COMPACT"')
    expect(html).toContain('data-paper-size="A4"')
    expect(html).toContain('size: A4 portrait;')
    expect(html).not.toContain('A5')
    expect(html).toContain('@bottom-right { content: "Page " counter(page) " of " counter(pages);')
    expect(html).toContain('@bottom-left { content: "C-00002 Statement')
    // The table's column headings repeat on every page.
    expect(html).toMatch(/<table class="ip-items st-rows"><thead>/)
  })

  it('prints no internal fields', () => {
    const { shown } = printed(detailedCustomerStatementData())
    for (const internal of ['CUSTOMER:', 'request', 'created', 'undefined', 'null', 'NaN']) {
      expect(shown).not.toContain(internal)
    }
  })
})

describe('the printed Detailed statement', () => {
  it('prints each invoice’s lines and totals under its row, with the discount, scheme and freight it had', () => {
    const { html, shown } = printed(detailedCustomerStatementData())
    expect(shown).toContain('Type Detailed Statement')
    expect(html).toContain('class="st-detail"')
    expect(shown).toContain(
      'Product Quantity Price Amount ' +
        'Tea 950g 2 Box + 5 Pc 2,400.00 / 110.00 4,982.50 ' +
        'Sugar 10 Kg 160.00 1,600.00 ' +
        'Net 6,550.00 · Discount 300.00 · Scheme 100.00 · Freight 200.00 · Invoice Total 6,750.00'
    )
    // Payments, adjustments and voids stay single rows.
    expect(html.match(/class="st-detail"/g)).toHaveLength(1)
  })

  it('leaves out a discount, scheme or freight the invoice did not have', () => {
    const statement = detailedCustomerStatementData()
    const plain: CustomerStatement = {
      ...statement,
      rows: statement.rows.map((row) =>
        row.document === null
          ? row
          : {
              ...row,
              document: {
                ...row.document,
                discountMinor: null,
                schemeMinor: null,
                freightMinor: null,
                netMinor: 675_000
              }
            }
      )
    }
    const { shown } = printed(plain)
    expect(shown).toContain('Net 6,750.00 · Invoice Total 6,750.00')
    expect(shown).not.toMatch(/Discount|Scheme|Freight/)
  })

  it('marks an invoice that was voided later', () => {
    const statement = detailedCustomerStatementData()
    const voided: CustomerStatement = {
      ...statement,
      rows: statement.rows.map((row) => (row.type === 'INVOICE' ? { ...row, voided: true } : row))
    }
    const { html } = printed(voided)
    expect(rowCells(html, 'INV-000001')[1]).toBe('Invoice VOID')
    expect(html).toContain('class="st-void"')
  })

  it('prints each receipt’s lines under its purchase, with the bill number, reference and total', () => {
    const { html, shown } = printed(supplierStatementData())
    expect(shown).toContain(
      'Product Quantity Unit Cost Line Cost Tea 950g 3 Box 2,100.00 6,300.00 ' +
        'Bill No ABC-909 · Reference Truck 12 · Receipt Total 6,300.00'
    )
    expect(rowCells(html, 'GRN-000002')).toEqual([
      '06-Sep-2026',
      'Stock purchase',
      'GRN-000002 · Bill ABC-909',
      '',
      '6,300.00',
      '11,300.00'
    ])
  })
})

describe('the printed supplier statement', () => {
  it('prints the supplier, its contact and an advance balance', () => {
    const { html, shown } = printed(supplierStatementData())
    expect(shown).toContain('SUPPLIER ACCOUNT STATEMENT')
    expect(shown).toContain(
      'Supplier Name ABC Distributors Code SUP-00001 Contact Bilal Khan Phone 0321-7654321 ' +
        'Address Wholesale Market, Karachi'
    )
    expect(shown).toContain(
      'Opening Balance 5,000.00 Due Total Purchases 6,300.00 Total Payments Made 13,000.00 ' +
        'Closing Balance 1,700.00 Advance'
    )
    expect(rowCells(html, 'SPAY-000002')).toEqual([
      '12-Sep-2026',
      'Payment · Bank',
      'SPAY-000002',
      '12,000.00',
      '',
      '1,700.00 Advance'
    ])
    expect(shown).toContain(
      'Amounts in Rs. Credit: purchases and other amounts owed to the supplier. Debit: payments and credits.'
    )
  })

  it('leaves out contact details the account does not have', () => {
    const statement = supplierStatementData({
      account: {
        id: 1,
        code: 'SUP-00001',
        name: 'ABC Distributors',
        subtitle: null,
        phone: null,
        address: null,
        city: null
      },
      business: {
        shopName: 'Iftikhar and Arshad Traders',
        shopAddress: null,
        salesmanName: 'Mansoor Iqbal',
        salesmanPhone1: null,
        salesmanPhone2: null
      }
    })
    const { shown } = printed(statement)
    expect(shown).toContain('Supplier Name ABC Distributors Code SUP-00001 Summary')
    expect(shown).toContain('Iftikhar and Arshad Traders Salesman: Mansoor Iqbal SUPPLIER')
    expect(shown).not.toContain('Phone')
  })
})

// --- Screens --------------------------------------------------------------------------------------------------

describe('the statement preview', () => {
  function toolbar(kind: StatementKind, busy: 'print' | 'pdf' | null = null): string {
    return renderToStaticMarkup(
      <MemoryRouter>
        <StatementPrintToolbar
          kind={kind}
          accountId={2}
          accountLabel="C-00002 Ahmad Traders"
          printers={[]}
          printSetup={{ printerName: null, copies: 1 }}
          busy={busy}
          onPrintSetup={noop}
          onPrint={noop}
          onSavePdf={noop}
        />
      </MemoryRouter>
    )
  }

  it('offers the printer and copies, Save as PDF, Print and a way back to the account, on A4 only', () => {
    const html = toolbar('CUSTOMER')
    const shown = text(html)
    expect(html).toContain('href="/customers/2"')
    expect(shown).toContain('Back to C-00002 Ahmad Traders Statement Preview')
    expect(shown).toContain('Paper A4')
    expect(shown).toContain('Printer')
    expect(shown).toContain('Copies')
    expect(shown).toContain('Save as PDF…')
    expect(shown).not.toContain('Print…')
    expect(shown).not.toContain('A5')
    expect(html).toContain('print:hidden')
    expect(toolbar('SUPPLIER')).toContain('href="/suppliers/2"')
  })

  it('disables every action while printing or saving', () => {
    const html = toolbar('CUSTOMER', 'pdf')
    expect(text(html)).toContain('Saving PDF…')
    // The printer, the copies, Save as PDF and Print.
    expect(html.match(/<button[^>]*disabled=""/g)).toHaveLength(4)
    expect(text(toolbar('CUSTOMER', 'print'))).toContain('Printing…')
  })

  it('shows the statement named by its route, outside the app shell', () => {
    const queryClient = new QueryClient()
    const input = {
      accountId: 2,
      dateFrom: '2026-09-01',
      dateTo: '2026-09-30',
      mode: 'COMPACT' as const
    }
    queryClient.setQueryData(queryKeys.statements.customer(input), customerStatementData())
    const html = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter
          initialEntries={['/customers/2/statement?from=2026-09-01&to=2026-09-30&mode=COMPACT']}
        >
          <Routes>
            <Route
              path="/customers/:customerId/statement"
              element={<StatementPrintPage kind="CUSTOMER" />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
    expect(html).toContain('data-document-key="CUSTOMER:2:2026-09-01:2026-09-30:COMPACT"')
    expect(text(html)).toContain('CUSTOMER ACCOUNT STATEMENT')
    expect(html).not.toContain('<aside')
    expect(html).not.toContain('<nav')
  })

  it('explains a statement route with an invalid period instead of loading it', () => {
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter
          initialEntries={['/suppliers/1/statement?from=2026-09-30&to=2026-09-01&mode=COMPACT']}
        >
          <Routes>
            <Route
              path="/suppliers/:supplierId/statement"
              element={<StatementPrintPage kind="SUPPLIER" />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
    expect(text(html)).toContain('The end date cannot be before the start date.')
    expect(html).toContain('href="/suppliers/1"')
  })
})

describe('the Export Statement form', () => {
  function form(value: Partial<StatementExportValue> = {}, error: string | null = null): string {
    return renderToStaticMarkup(
      <StatementExportForm
        value={{
          preset: 'THIS_MONTH',
          dateFrom: '2026-09-01',
          dateTo: '2026-09-30',
          mode: 'COMPACT',
          ...value
        }}
        error={error}
        onChange={noop}
      />
    )
  }

  it('asks for the period (with the report presets) and the kind of statement', () => {
    const html = form()
    const shown = text(html)
    for (const expected of ['Period', 'From', 'To', 'Statement', 'Detailed Statement']) {
      expect(shown).toContain(expected)
    }
    expect(html).toContain('aria-label="Statement period"')
    const from = inputTag(html, 'statement-from')
    const to = inputTag(html, 'statement-to')
    expect(from).toContain('type="date"')
    expect(from).toContain('value="2026-09-01"')
    expect(to).toContain('type="date"')
    expect(to).toContain('value="2026-09-30"')
    expect(html).toMatch(
      /aria-checked="true"[^>]*value="COMPACT"|value="COMPACT"[^>]*aria-checked="true"/
    )
    expect(html).toMatch(
      /aria-checked="false"[^>]*value="DETAILED"|value="DETAILED"[^>]*aria-checked="false"/
    )
    // A preset fills the dates; Custom lets them be typed.
    expect(from).toContain('disabled=""')
    expect(inputTag(form({ preset: 'CUSTOM' }), 'statement-from')).not.toContain('disabled=""')
  })

  it('asks inside the same dialog before a very long Detailed statement: Cancel or Continue', () => {
    const html = renderToStaticMarkup(
      <StatementLongWarning
        message="This statement contains many documents (306) and may take longer to generate."
        onCancel={noop}
        onContinue={noop}
      />
    )
    expect(html).toContain('role="alert"')
    expect(text(html)).toBe(
      'A long statement This statement contains many documents (306) and may take longer to generate. ' +
        'Every document is included. Cancel Continue'
    )
    // No second modal is stacked on the dialog.
    expect(html).not.toContain('alertdialog')
  })

  it('shows why a period cannot be used', () => {
    expect(text(form({}, 'The end date cannot be before the start date.'))).toContain(
      'The end date cannot be before the start date.'
    )
  })
})
