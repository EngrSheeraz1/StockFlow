import { z } from 'zod'
import type { LedgerEntryType } from './customers'
import type { InvoiceBusinessDetails } from './invoices'
import type { InvoicePdfResult, InvoicePrintResult, PaperSize } from './invoice-print'
import type { PaymentMethod, PaymentStatus } from './payments'
import { PrintSetupSchema } from './printing'
import type { SupplierLedgerType } from './suppliers'
import { DateSchema, IdSchema } from './validation'

/*
 * Customer and supplier account statements (read-only). A statement is built from the account's own ledger, which stays
 * the single source of truth: nothing is recalculated and nothing is written.
 *
 * - The opening balance is Σ of every entry dated before the first day, the rows are the entries of the period in
 *   (entry date, id) order, and the closing balance is the opening balance plus the movements of the period. The running
 *   balance stays the account's lifetime balance, so the last row's running balance is the closing balance.
 * - Voids keep the date they were recorded on (that is when the money moved back), so a void can fall in a later period
 *   than the document it reverses. The statement says so in its footnote.
 * - The header shows the shop as it is now (Settings), because the statement is made today. Invoice and receipt details
 *   inside it keep what was saved with those documents.
 * - Statements always print on A4: the Settings paper size is for invoices.
 */

export const STATEMENT_MODES = ['COMPACT', 'DETAILED'] as const
export type StatementMode = (typeof STATEMENT_MODES)[number]

export const STATEMENT_KINDS = ['CUSTOMER', 'SUPPLIER'] as const
export type StatementKind = (typeof STATEMENT_KINDS)[number]

/** Statements are printed on A4 only: the rows are too wide for A5. */
export const STATEMENT_PAPER_SIZE: PaperSize = 'A4'

/** Above this many documents, Detailed mode warns that it may take longer. Nothing is ever left out. */
export const DETAILED_STATEMENT_WARNING = 300

/** Printed under the rows, because a void carries the date it was recorded. */
export const VOID_DATE_FOOTNOTE = 'Voids appear on the date they were recorded.'

/** `window.api.customerStatements.*` and `.supplierStatements.*`: one account, one period, one mode. */
export const StatementInputSchema = z
  .strictObject({
    accountId: IdSchema,
    dateFrom: DateSchema,
    dateTo: DateSchema,
    mode: z.enum(STATEMENT_MODES, { error: 'Choose Statement or Detailed Statement.' })
  })
  .refine((input) => input.dateFrom <= input.dateTo, {
    path: ['dateTo'],
    message: 'The end date cannot be before the start date.'
  })
export type StatementInput = z.output<typeof StatementInputSchema>

/** `window.api.customerStatements.print(...)` and `.supplierStatements.print(...)`: and the printer and copies. */
export const StatementPrintInputSchema = z.strictObject({
  statement: StatementInputSchema,
  setup: PrintSetupSchema
})
export type StatementPrintInput = z.output<typeof StatementPrintInputSchema>

/** The account the statement is for. */
export interface StatementAccount {
  readonly id: number
  readonly code: string
  readonly name: string
  /** The customer's shop name, or the supplier's contact person. */
  readonly subtitle: string | null
  readonly phone: string | null
  readonly address: string | null
  readonly city: string | null
}

/** One product line of an invoice or receipt, in Detailed mode. */
export interface StatementDocumentLine {
  readonly productName: string
  /** The quantity with the unit it was saved in ('2 Box', '10 Kg'), several rows joined by ' + '. */
  readonly quantityText: string
  /** The price (invoice) or cost (receipt) of one unit of each quantity, in the order of quantityText. */
  readonly unitAmountsMinor: readonly number[]
  /** The line's net amount (invoice) or line cost (receipt). */
  readonly lineAmountMinor: number
}

/** The invoice or receipt behind a charge row, in Detailed mode. Only business figures, never internal fields. */
export interface StatementDocument {
  readonly lines: readonly StatementDocumentLine[]
  /** The invoice's net amount, or the receipt's total cost. */
  readonly netMinor: number
  /** Shown only when there is one (invoices). */
  readonly discountMinor: number | null
  readonly schemeMinor: number | null
  readonly freightMinor: number | null
  /** The invoice total, or the receipt total. */
  readonly totalMinor: number
  /** The supplier's own bill number and the receipt's reference. */
  readonly billNo: string | null
  readonly reference: string | null
}

interface StatementRowBase {
  readonly entryDate: string
  /** Signed, as in the ledger: positive is a charge, negative a payment or credit. */
  readonly amountMinor: number
  /** The account's lifetime balance after this entry (opening balance included). */
  readonly runningBalanceMinor: number
  /** An adjustment's reason, or a void's reason. */
  readonly note: string | null
  /**
   * The row's invoice or receipt (a charge row) or payment (a payment row) has since been voided. The reversal is its own
   * row, dated the day it was recorded, possibly in a later period, and is never marked itself.
   */
  readonly voided: boolean
  /** The invoice or receipt behind the row; null unless the statement is Detailed and the row is a charge. */
  readonly document: StatementDocument | null
}

export interface CustomerStatementRow extends StatementRowBase {
  readonly type: LedgerEntryType
  readonly invoiceNo: string | null
  readonly paymentNo: string | null
  readonly paymentMethod: PaymentMethod | null
  /** The payment's status now: a receipt whose payment was voided later shows VOID. */
  readonly paymentStatus: PaymentStatus | null
}

export interface SupplierStatementRow extends StatementRowBase {
  readonly type: SupplierLedgerType
  readonly receiptNo: string | null
  readonly supplierBillNo: string | null
  readonly paymentNo: string | null
  readonly paymentMethod: PaymentMethod | null
  readonly paymentStatus: PaymentStatus | null
}

/** The four summary figures. Opening + charges − payments + other = closing, always. */
export interface StatementTotals {
  readonly openingMinor: number
  /** Invoices (customer) or stock purchases (supplier) in the period. */
  readonly chargesMinor: number
  /** Payments in the period, as a positive amount. */
  readonly paymentsMinor: number
  /** Everything else in the period: voids, adjustments and an opening balance dated inside it. */
  readonly otherMinor: number
  readonly closingMinor: number
}

export interface Statement<Row> {
  readonly kind: StatementKind
  readonly mode: StatementMode
  readonly account: StatementAccount
  /** The shop as it is now: a statement is made today (invoice snapshots stay untouched). */
  readonly business: InvoiceBusinessDetails
  readonly currency: {
    readonly code: string
    readonly symbol: string
    readonly minorDigits: number
  }
  readonly dateFrom: string
  readonly dateTo: string
  /** The day the statement was made, from the main process's clock. */
  readonly generatedOn: string
  readonly totals: StatementTotals
  readonly rows: readonly Row[]
  /** How many rows carry a document in Detailed mode (for the "this may take longer" warning). */
  readonly documentCount: number
  /** The name the Save as PDF dialog proposes. */
  readonly pdfFileName: string
  /** What the preview must show before it can be printed or saved: kind, account, period and mode. */
  readonly documentKey: string
}

export type CustomerStatement = Statement<CustomerStatementRow>
export type SupplierStatement = Statement<SupplierStatementRow>

export type StatementPrintResult = InvoicePrintResult
export type StatementPdfResult = InvoicePdfResult

/** The preview route of a statement: the only screen the main process prints for it. */
export function statementPrintPath(kind: StatementKind, input: StatementInput): string {
  const account = kind === 'CUSTOMER' ? 'customers' : 'suppliers'
  return `/${account}/${input.accountId}/statement?from=${input.dateFrom}&to=${input.dateTo}&mode=${input.mode}`
}

/** The statement a preview says it is showing (`data-document-key`): kind, account, period and mode. */
export function statementDocumentKey(kind: StatementKind, input: StatementInput): string {
  return `${kind}:${input.accountId}:${input.dateFrom}:${input.dateTo}:${input.mode}`
}

/** Characters Windows refuses in a file name, and control characters. */
// eslint-disable-next-line no-control-regex
const UNSAFE_FILE_NAME = /[<>:"/\\|?*\x00-\x1f]/g
const NAME_MAX = 40

/**
 * "Customer-Statement-Ahmad-Traders-2026-09-01-to-2026-09-30.pdf": the account's name, made safe as a Windows file
 * name, with the period. It never carries a database id.
 */
export function statementFileName(
  kind: StatementKind,
  accountName: string,
  dateFrom: string,
  dateTo: string
): string {
  const safe = accountName
    .replace(UNSAFE_FILE_NAME, ' ')
    .replace(/[.]+/g, ' ')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-{2,}/g, '-')
    .slice(0, NAME_MAX)
    .replace(/^[-\s]+|[-\s]+$/g, '')
  const title = kind === 'CUSTOMER' ? 'Customer-Statement' : 'Supplier-Statement'
  return `${title}-${safe === '' ? 'Account' : safe}-${dateFrom}-to-${dateTo}.pdf`
}
