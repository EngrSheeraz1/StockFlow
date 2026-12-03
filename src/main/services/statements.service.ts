import { localDateString } from '@shared/dates'
import { invoiceBusinessDetails } from '@shared/invoices'
import {
  StatementInputSchema,
  statementDocumentKey,
  statementFileName,
  type CustomerStatement,
  type CustomerStatementRow,
  type Statement,
  type StatementAccount,
  type StatementDocument,
  type StatementDocumentLine,
  type StatementInput,
  type StatementKind,
  type StatementTotals,
  type SupplierStatement,
  type SupplierStatementRow
} from '@shared/statements'
import type { Db } from '../db/adapter'
import { parseInput } from '../errors'
import { customerBalanceBefore, customerLedgerBetween, getCustomer } from './customers.service'
import { placeholders } from './inventory'
import { readSettings } from './settings.service'
import { getSupplier, supplierBalanceBefore, supplierLedgerBetween } from './suppliers.service'

/*
 * Customer and supplier account statements: a read-only view of one account over one period. Nothing is written and no
 * balance is recalculated - every figure comes from the account's ledger, which stays the single source of truth.
 *
 *   opening balance (Σ of every entry before the first day)
 *   + the entries of the period, in (entry date, id) order, each with the account's lifetime running balance
 *   = closing balance, which is also the running balance of the last row.
 *
 * A void keeps the date it was recorded on, so it can appear in a later period than the document it reverses; the
 * printed statement says so. The header shows the shop as it is now (Settings), because the statement is made today,
 * while the invoice and receipt details inside it keep what was saved with those documents.
 *
 * Detailed mode adds the product lines of each invoice or purchase. They are loaded in bulk - one query for the
 * documents, one for their lines and one for the line quantities - so a statement of hundreds of documents costs the
 * same number of queries as a statement of one.
 */

/**
 * Ids are read in batches, so a very long period cannot exceed SQLite's limit on query parameters. Exported for the
 * test that proves a history longer than one batch keeps every document.
 */
export const STATEMENT_ID_BATCH = 400
const CHUNK = STATEMENT_ID_BATCH

export function customerStatement(db: Db, input: unknown, now: Date): CustomerStatement {
  const request = parseInput(StatementInputSchema, input)
  const customer = getCustomer(db, request.accountId)
  const entries = customerLedgerBetween(db, customer.id, request.dateFrom, request.dateTo)
  const openingMinor = customerBalanceBefore(db, customer.id, request.dateFrom)
  const charges = entries.filter((entry) => entry.type === 'INVOICE' && entry.invoiceId !== null)
  const invoiceIds = unique(charges.map((entry) => entry.invoiceId!))
  const voided = voidedDocuments(db, 'invoices', invoiceIds)
  const documents =
    request.mode === 'DETAILED'
      ? invoiceDocuments(db, invoiceIds)
      : new Map<number, StatementDocument>()
  const rows = entries.map((entry): CustomerStatementRow => ({
    entryDate: entry.entryDate,
    type: entry.type,
    amountMinor: entry.amountMinor,
    runningBalanceMinor: entry.runningBalanceMinor,
    note: entry.note,
    invoiceNo: entry.invoiceNo,
    paymentNo: entry.paymentNo,
    paymentMethod: entry.paymentMethod as CustomerStatementRow['paymentMethod'],
    paymentStatus: entry.paymentStatus,
    // The payment or invoice this row records was voided later; its reversal row is not marked.
    voided:
      (entry.type === 'PAYMENT' && entry.paymentStatus === 'VOID') ||
      (entry.type === 'INVOICE' && entry.invoiceId !== null && voided.has(entry.invoiceId)),
    document: documentOf(documents, entry.type === 'INVOICE' ? entry.invoiceId : null)
  }))
  return {
    ...common(db, 'CUSTOMER', request, now, account(customer, customer.shopName)),
    totals: totalsOf(openingMinor, entries, 'INVOICE'),
    rows,
    documentCount: charges.length
  }
}

export function supplierStatement(db: Db, input: unknown, now: Date): SupplierStatement {
  const request = parseInput(StatementInputSchema, input)
  const supplier = getSupplier(db, request.accountId)
  const entries = supplierLedgerBetween(db, supplier.id, request.dateFrom, request.dateTo)
  const openingMinor = supplierBalanceBefore(db, supplier.id, request.dateFrom)
  const charges = entries.filter((entry) => entry.type === 'PURCHASE' && entry.receiptId !== null)
  const receiptIds = unique(charges.map((entry) => entry.receiptId!))
  const voided = voidedDocuments(db, 'stock_receipts', receiptIds)
  const documents =
    request.mode === 'DETAILED'
      ? receiptDocuments(db, receiptIds)
      : new Map<number, StatementDocument>()
  const rows = entries.map((entry): SupplierStatementRow => ({
    entryDate: entry.entryDate,
    type: entry.type,
    amountMinor: entry.amountMinor,
    runningBalanceMinor: entry.runningBalanceMinor,
    note: entry.note,
    receiptNo: entry.receiptNo,
    supplierBillNo: entry.supplierBillNo,
    paymentNo: entry.paymentNo,
    paymentMethod: entry.paymentMethod,
    paymentStatus: entry.paymentStatus,
    // The payment or purchase this row records was voided later; its reversal row is not marked.
    voided:
      (entry.type === 'PAYMENT' && entry.paymentStatus === 'VOID') ||
      (entry.type === 'PURCHASE' && entry.receiptId !== null && voided.has(entry.receiptId)),
    document: documentOf(documents, entry.type === 'PURCHASE' ? entry.receiptId : null)
  }))
  return {
    ...common(db, 'SUPPLIER', request, now, account(supplier, supplier.contactPerson)),
    totals: totalsOf(openingMinor, entries, 'PURCHASE'),
    rows,
    documentCount: charges.length
  }
}

// --- The statement around the rows ------------------------------------------------------------------------------

interface AccountRecord {
  readonly id: number
  readonly code: string
  readonly name: string
  readonly phone: string | null
  readonly address: string | null
  readonly city: string | null
}

/** The account as the statement prints it: the customer's shop name, or the supplier's contact person. */
function account(record: AccountRecord, subtitle: string | null): StatementAccount {
  return {
    id: record.id,
    code: record.code,
    name: record.name,
    subtitle,
    phone: record.phone,
    address: record.address,
    city: record.city
  }
}

/** Everything a statement carries besides its rows: the shop of today, the currency, the period and its names. */
function common(
  db: Db,
  kind: StatementKind,
  request: StatementInput,
  now: Date,
  statementAccount: StatementAccount
): Omit<Statement<never>, 'totals' | 'rows' | 'documentCount'> {
  const settings = readSettings(db)
  return {
    kind,
    mode: request.mode,
    account: statementAccount,
    business: invoiceBusinessDetails(settings),
    currency: {
      code: settings['currency.code'],
      symbol: settings['currency.symbol'],
      minorDigits: settings['currency.minorDigits']
    },
    dateFrom: request.dateFrom,
    dateTo: request.dateTo,
    generatedOn: localDateString(now),
    pdfFileName: statementFileName(kind, statementAccount.name, request.dateFrom, request.dateTo),
    documentKey: statementDocumentKey(kind, request)
  }
}

/**
 * The summary: the opening balance, the charges and payments of the period, and everything else (voids, adjustments
 * and an opening balance dated inside the period). Opening + charges - payments + other is always the closing balance.
 */
function totalsOf(
  openingMinor: number,
  entries: ReadonlyArray<{ readonly type: string; readonly amountMinor: number }>,
  chargeType: 'INVOICE' | 'PURCHASE'
): StatementTotals {
  let chargesMinor = 0
  let paymentsMinor = 0
  let otherMinor = 0
  for (const entry of entries) {
    if (entry.type === chargeType) chargesMinor += entry.amountMinor
    else if (entry.type === 'PAYMENT') paymentsMinor -= entry.amountMinor
    else otherMinor += entry.amountMinor
  }
  return {
    openingMinor,
    chargesMinor,
    paymentsMinor,
    otherMinor,
    closingMinor: openingMinor + chargesMinor - paymentsMinor + otherMinor
  }
}

function documentOf(
  documents: Map<number, StatementDocument>,
  id: number | null
): StatementDocument | null {
  return id === null ? null : (documents.get(id) ?? null)
}

function unique(ids: readonly number[]): number[] {
  return [...new Set(ids)]
}

/** Reads `ids` in batches, so the number of query parameters stays within SQLite's limit. */
function inBatches<T>(ids: readonly number[], read: (batch: number[]) => T[]): T[] {
  const rows: T[] = []
  for (let start = 0; start < ids.length; start += CHUNK) {
    rows.push(...read(ids.slice(start, start + CHUNK)))
  }
  return rows
}

function groupBy<T>(rows: readonly T[], key: (row: T) => number): Map<number, T[]> {
  const groups = new Map<number, T[]>()
  for (const row of rows) {
    const group = groups.get(key(row))
    if (group === undefined) groups.set(key(row), [row])
    else group.push(row)
  }
  return groups
}

// --- Invoice and receipt details (bulk) --------------------------------------------------------------------------

/** Which of these invoices or receipts have since been voided: one query for any number of them. */
function voidedDocuments(
  db: Db,
  table: 'invoices' | 'stock_receipts',
  ids: readonly number[]
): Set<number> {
  const rows = inBatches(ids, (batch) =>
    db.all<{ id: number }>(
      `SELECT id FROM ${table} WHERE status = 'VOID' AND id IN (${placeholders(batch)})`,
      batch
    )
  )
  return new Set(rows.map((row) => row.id))
}

interface InvoiceHeaderRow {
  id: number
  net_minor: number
  freight_minor: number
  total_minor: number
  line_discount_minor: number
  line_scheme_minor: number
  extra_discount_minor: number
}

interface InvoiceItemRow {
  id: number
  invoice_id: number
  prod_name: string
  net_minor: number
}

interface InvoiceQuantityRow {
  invoice_item_id: number
  unit_name: string
  quantity: number
  unit_price_minor: number
}

/**
 * The invoices behind the charge rows, with their saved lines: three queries for any number of invoices. Only what the
 * statement prints is read - no ids of other records, no costs and no request ids.
 */
function invoiceDocuments(db: Db, ids: readonly number[]): Map<number, StatementDocument> {
  if (ids.length === 0) return new Map()
  const headers = inBatches(ids, (batch) =>
    db.all<InvoiceHeaderRow>(
      `SELECT id, net_minor, freight_minor, total_minor, line_discount_minor, line_scheme_minor,
              extra_discount_minor
       FROM invoices WHERE id IN (${placeholders(batch)})`,
      batch
    )
  )
  const items = inBatches(ids, (batch) =>
    db.all<InvoiceItemRow>(
      `SELECT id, invoice_id, prod_name, net_minor FROM invoice_items
       WHERE invoice_id IN (${placeholders(batch)}) ORDER BY invoice_id, line_no`,
      batch
    )
  )
  const quantities = inBatches(ids, (batch) =>
    db.all<InvoiceQuantityRow>(
      `SELECT q.invoice_item_id, q.unit_name, q.quantity, q.unit_price_minor
       FROM invoice_item_quantities AS q
       JOIN invoice_items AS ii ON ii.id = q.invoice_item_id
       WHERE ii.invoice_id IN (${placeholders(batch)}) ORDER BY q.id`,
      batch
    )
  )
  const byItem = groupBy(quantities, (row) => row.invoice_item_id)
  const byInvoice = groupBy(items, (row) => row.invoice_id)
  return new Map(
    headers.map((header) => [
      header.id,
      {
        lines: (byInvoice.get(header.id) ?? []).map((item): StatementDocumentLine => {
          const rows = byItem.get(item.id) ?? []
          return {
            productName: item.prod_name,
            quantityText: quantityText(
              rows.map((row) => ({
                quantity: row.quantity,
                unitName: row.unit_name
              }))
            ),
            unitAmountsMinor: rows.map((row) => row.unit_price_minor),
            lineAmountMinor: item.net_minor
          }
        }),
        netMinor: header.net_minor,
        discountMinor: positive(header.line_discount_minor + header.extra_discount_minor),
        schemeMinor: positive(header.line_scheme_minor),
        freightMinor: positive(header.freight_minor),
        totalMinor: header.total_minor,
        billNo: null,
        reference: null
      } satisfies StatementDocument
    ])
  )
}

interface ReceiptHeaderRow {
  id: number
  supplier_bill_no: string | null
  reference: string | null
  total_cost_minor: number
}

interface ReceiptItemRow {
  receipt_id: number
  product_name: string
  unit_name: string
  quantity: number
  unit_cost_minor: number
  line_cost_minor: number
}

/** The receipts behind the purchase rows, with their saved lines: two queries for any number of receipts. */
function receiptDocuments(db: Db, ids: readonly number[]): Map<number, StatementDocument> {
  if (ids.length === 0) return new Map()
  const headers = inBatches(ids, (batch) =>
    db.all<ReceiptHeaderRow>(
      `SELECT id, supplier_bill_no, reference, total_cost_minor FROM stock_receipts
       WHERE id IN (${placeholders(batch)})`,
      batch
    )
  )
  // Receipt lines keep no copy of the product name, so it is read from the product, as the receipt screen shows it.
  const items = inBatches(ids, (batch) =>
    db.all<ReceiptItemRow>(
      `SELECT ri.receipt_id, p.name AS product_name, ri.unit_name, ri.quantity, ri.unit_cost_minor,
              ri.line_cost_minor
       FROM stock_receipt_items AS ri
       JOIN products AS p ON p.id = ri.product_id
       WHERE ri.receipt_id IN (${placeholders(batch)}) ORDER BY ri.receipt_id, ri.line_no`,
      batch
    )
  )
  const byReceipt = groupBy(items, (row) => row.receipt_id)
  return new Map(
    headers.map((header) => [
      header.id,
      {
        lines: (byReceipt.get(header.id) ?? []).map((item): StatementDocumentLine => ({
          productName: item.product_name,
          quantityText: quantityText([{ quantity: item.quantity, unitName: item.unit_name }]),
          unitAmountsMinor: [item.unit_cost_minor],
          lineAmountMinor: item.line_cost_minor
        })),
        netMinor: header.total_cost_minor,
        discountMinor: null,
        schemeMinor: null,
        freightMinor: null,
        totalMinor: header.total_cost_minor,
        billNo: header.supplier_bill_no,
        reference: header.reference
      } satisfies StatementDocument
    ])
  )
}

/** '2 Box + 5 Pc': every quantity row of a line in the unit it was saved in. */
function quantityText(
  rows: ReadonlyArray<{ readonly quantity: number; readonly unitName: string }>
): string {
  return rows.map((row) => `${row.quantity.toLocaleString('en-US')} ${row.unitName}`).join(' + ')
}

function positive(amountMinor: number): number | null {
  return amountMinor > 0 ? amountMinor : null
}
