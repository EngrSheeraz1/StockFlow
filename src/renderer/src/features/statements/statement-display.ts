import { balanceState } from '@shared/customers'
import {
  DETAILED_STATEMENT_WARNING,
  type CustomerStatement,
  type CustomerStatementRow,
  type StatementKind,
  type StatementMode,
  type SupplierStatement,
  type SupplierStatementRow
} from '@shared/statements'
import { ledgerAmounts, ledgerReference, ledgerTypeLabel } from '../customers/customer-display'
import { printMoney } from '../invoices/invoice-print'
import { supplierLedgerLabel, supplierLedgerReference } from '../suppliers/supplier-display'

/*
 * How a statement reads. The wording of each entry comes from the customer and supplier ledger screens, so a statement
 * says exactly what the account screen says. Amounts are printed as the invoice prints them: grouped digits and the
 * currency decimal places, without the symbol (the statement names the currency once).
 *
 * Debit and Credit follow the shop's books: a customer owes the shop, so a charge is a Debit and a payment a Credit; the
 * shop owes a supplier, so a purchase is a Credit and a payment a Debit. The ledger's own sign rule is unchanged:
 * a positive amount always increases the balance.
 */

interface PrintCurrency {
  readonly minorDigits: number
}

/** One statement row as printed. */
export interface StatementLineView {
  readonly particulars: string
  readonly reference: string
  readonly debitMinor: number | null
  readonly creditMinor: number | null
  readonly balanceMinor: number
  /** The row's invoice, receipt or payment has since been voided. */
  readonly voided: boolean
  /** An adjustment's or a void's reason. */
  readonly note: string | null
}

/** A ledger row in the statement's words and columns. */
export function statementLine(
  kind: StatementKind,
  row: CustomerStatementRow | SupplierStatementRow
): StatementLineView {
  const { increaseMinor, decreaseMinor } = ledgerAmounts(row)
  const customer = kind === 'CUSTOMER'
  return {
    particulars: customer
      ? ledgerTypeLabel(row as CustomerStatementRow)
      : supplierLedgerLabel(row as SupplierStatementRow),
    reference: customer
      ? ledgerReference(row as CustomerStatementRow)
      : supplierLedgerReference(row as SupplierStatementRow),
    debitMinor: customer ? increaseMinor : decreaseMinor,
    creditMinor: customer ? decreaseMinor : increaseMinor,
    balanceMinor: row.runningBalanceMinor,
    voided: row.voided,
    note: row.note
  }
}

/** An amount as the statement prints it: '6,750.00'. */
export function statementMoney(minor: number, currency: PrintCurrency): string {
  return printMoney(minor, currency)
}

/** A running balance in its column: what is owed as a plain amount, an advance as '1,700.00 Advance'. */
export function statementRunningBalance(minor: number, currency: PrintCurrency): string {
  return minor < 0 ? `${printMoney(-minor, currency)} Advance` : printMoney(minor, currency)
}

/** '1,000.00 Due', '1,700.00 Advance' or 'Settled': what a balance means, for both kinds of account. */
export function statementBalanceText(minor: number, currency: PrintCurrency): string {
  switch (balanceState(minor)) {
    case 'DUE':
      return `${printMoney(minor, currency)} Due`
    case 'ADVANCE':
      return `${printMoney(-minor, currency)} Advance`
    default:
      return 'Settled'
  }
}

export const STATEMENT_TITLES: Readonly<Record<StatementKind, string>> = Object.freeze({
  CUSTOMER: 'CUSTOMER ACCOUNT STATEMENT',
  SUPPLIER: 'SUPPLIER ACCOUNT STATEMENT'
})

export const STATEMENT_MODE_LABELS: Readonly<Record<StatementMode, string>> = Object.freeze({
  COMPACT: 'Statement',
  DETAILED: 'Detailed Statement'
})

/** What Debit and Credit mean on this kind of statement, printed above the rows. */
export const STATEMENT_COLUMN_NOTES: Readonly<Record<StatementKind, string>> = Object.freeze({
  CUSTOMER: 'Debit: invoices and other amounts the customer owes. Credit: payments and credits.',
  SUPPLIER: 'Credit: purchases and other amounts owed to the supplier. Debit: payments and credits.'
})

export interface StatementSummaryItem {
  readonly label: string
  readonly value: string
  readonly strong: boolean
}

/**
 * The summary: opening balance, the period's charges and payments, voids and adjustments (only when there are any),
 * and the closing balance. Opening + charges − payments ± voids and adjustments = closing.
 */
export function statementSummary(
  statement: CustomerStatement | SupplierStatement
): StatementSummaryItem[] {
  const { totals, currency } = statement
  const customer = statement.kind === 'CUSTOMER'
  const items: StatementSummaryItem[] = [
    {
      label: 'Opening Balance',
      value: statementBalanceText(totals.openingMinor, currency),
      strong: false
    },
    {
      label: customer ? 'Total Invoices' : 'Total Purchases',
      value: printMoney(totals.chargesMinor, currency),
      strong: false
    },
    {
      label: customer ? 'Total Payments Received' : 'Total Payments Made',
      value: printMoney(totals.paymentsMinor, currency),
      strong: false
    }
  ]
  if (totals.otherMinor !== 0) {
    items.push({
      label: 'Voids and Adjustments',
      value:
        totals.otherMinor < 0
          ? `−${printMoney(-totals.otherMinor, currency)}`
          : printMoney(totals.otherMinor, currency),
      strong: false
    })
  }
  items.push({
    label: 'Closing Balance',
    value: statementBalanceText(totals.closingMinor, currency),
    strong: true
  })
  return items
}

/**
 * The soft warning before a Detailed statement of very many documents: it may take longer, and nothing is left out.
 * Null when no warning is needed.
 */
export function detailedStatementWarning(
  mode: StatementMode,
  documentCount: number
): string | null {
  if (mode !== 'DETAILED' || documentCount <= DETAILED_STATEMENT_WARNING) return null
  return `This statement contains many documents (${documentCount.toLocaleString('en-US')}) and may take longer to generate.`
}
