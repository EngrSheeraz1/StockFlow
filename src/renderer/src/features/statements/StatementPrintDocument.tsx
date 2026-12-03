import '../invoices/invoice-print.css'
import './statement-print.css'

import { formatDisplayDate } from '@shared/dates'
import { salesmanPhoneText } from '@shared/invoices'
import {
  STATEMENT_PAPER_SIZE,
  VOID_DATE_FOOTNOTE,
  type CustomerStatement,
  type StatementDocument,
  type StatementKind,
  type SupplierStatement
} from '@shared/statements'
import { documentPageCss } from '../invoices/invoice-print'
import {
  STATEMENT_COLUMN_NOTES,
  STATEMENT_MODE_LABELS,
  STATEMENT_TITLES,
  statementLine,
  statementMoney,
  statementRunningBalance,
  statementSummary
} from './statement-display'

export interface StatementPrintDocumentProps {
  readonly statement: CustomerStatement | SupplierStatement
}

/**
 * A customer or supplier account statement as printed and saved as PDF: always A4, in the invoice's plain black-on-white
 * style. The header shows the shop as it is now; the rows are the account's ledger for the period between its opening
 * and closing balance, and, in Detailed mode, each invoice's or receipt's lines under its row. The main process prints
 * this element's page only while it is marked as this statement (data-document-key).
 */
export function StatementPrintDocument({
  statement
}: StatementPrintDocumentProps): React.JSX.Element {
  const { business, account, currency, kind } = statement
  const money = (minor: number): string => statementMoney(minor, currency)
  const balance = (minor: number): string => statementRunningBalance(minor, currency)
  const phones = salesmanPhoneText(business.salesmanPhone1, business.salesmanPhone2)
  const period = `${formatDisplayDate(statement.dateFrom)} to ${formatDisplayDate(statement.dateTo)}`
  const place = [account.address, account.city].filter((part) => part !== null).join(', ')
  const rows = statement.rows.map((row) => ({ row, line: statementLine(kind, row) }))

  return (
    <article
      className="ip-sheet st-sheet"
      data-print-document=""
      data-document-key={statement.documentKey}
      data-paper-size={STATEMENT_PAPER_SIZE}
      data-statement-mode={statement.mode}
    >
      <style>{documentPageCss(STATEMENT_PAPER_SIZE, `${account.code} Statement ${period}`)}</style>

      <header className="ip-head">
        <div className="ip-seller">
          <p className="ip-business">{business.shopName}</p>
          {business.shopAddress !== null && <p className="ip-address">{business.shopAddress}</p>}
          <p className="ip-salesman">
            Salesman: <span className="ip-strong">{business.salesmanName}</span>
          </p>
          {phones !== null && <p className="ip-salesman">{`Phone: ${phones}`}</p>}
        </div>
        <div className="ip-doc">
          <h1 className="ip-title st-title">{STATEMENT_TITLES[kind]}</h1>
          <dl className="ip-meta">
            <Detail label="Period" value={period} />
            <Detail label="Type" value={STATEMENT_MODE_LABELS[statement.mode]} />
            <Detail label="Printed" value={formatDisplayDate(statement.generatedOn)} />
          </dl>
        </div>
      </header>

      <section className="ip-parties">
        <div className="ip-box">
          <h2 className="ip-box-title">{kind === 'CUSTOMER' ? 'Customer' : 'Supplier'}</h2>
          <dl className="ip-fields">
            <Detail label="Name" value={account.name} strong />
            <Detail label="Code" value={account.code} />
            <OptionalDetail
              label={kind === 'CUSTOMER' ? 'Shop' : 'Contact'}
              value={account.subtitle}
            />
            <OptionalDetail label="Phone" value={account.phone} />
            <OptionalDetail label="Address" value={place === '' ? null : place} />
          </dl>
        </div>
        <div className="ip-box">
          <h2 className="ip-box-title">Summary</h2>
          <table className="st-summary">
            <tbody>
              {statementSummary(statement).map((item) => (
                <tr key={item.label} className={item.strong ? 'ip-strong' : undefined}>
                  <th scope="row">{item.label}</th>
                  <td>{item.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="ip-note st-note">{`Amounts in ${currency.symbol}. ${STATEMENT_COLUMN_NOTES[kind]}`}</p>
      <table className="ip-items st-rows">
        <thead>
          <tr>
            <th className="ip-text st-date">Date</th>
            <th className="ip-text">Particulars</th>
            <th className="ip-text">Reference</th>
            <th className="ip-num">Debit</th>
            <th className="ip-num">Credit</th>
            <th className="ip-num">Balance</th>
          </tr>
        </thead>
        <tbody className="st-edge">
          <tr className="st-opening">
            <td className="ip-text ip-nowrap">{formatDisplayDate(statement.dateFrom)}</td>
            <td className="ip-text ip-strong">Opening Balance</td>
            <td className="ip-text" />
            <td className="ip-num st-debit" />
            <td className="ip-num st-credit" />
            <td className="ip-num ip-strong">{balance(statement.totals.openingMinor)}</td>
          </tr>
        </tbody>
        {rows.length === 0 ? (
          <tbody>
            <tr>
              <td className="ip-text st-empty" colSpan={6}>
                No account activity in this period.
              </td>
            </tr>
          </tbody>
        ) : (
          rows.map(({ row, line }, index) => (
            <tbody key={index} className="st-entry">
              <tr>
                <td className="ip-text ip-nowrap">{formatDisplayDate(row.entryDate)}</td>
                <td className="ip-text">
                  {line.particulars}
                  {line.voided && <span className="st-void">VOID</span>}
                  {line.note !== null && <div className="ip-sub">{line.note}</div>}
                </td>
                <td className="ip-text">{line.reference}</td>
                <td className="ip-num st-debit">
                  {line.debitMinor === null ? '' : money(line.debitMinor)}
                </td>
                <td className="ip-num st-credit">
                  {line.creditMinor === null ? '' : money(line.creditMinor)}
                </td>
                <td className="ip-num">{balance(line.balanceMinor)}</td>
              </tr>
              {row.document !== null && (
                <DocumentLines kind={kind} document={row.document} money={money} />
              )}
            </tbody>
          ))
        )}
        <tbody className="st-edge">
          <tr className="st-closing">
            <td className="ip-text ip-nowrap">{formatDisplayDate(statement.dateTo)}</td>
            <td className="ip-text">Closing Balance</td>
            <td className="ip-text" />
            <td className="ip-num st-debit" />
            <td className="ip-num st-credit" />
            <td className="ip-num">{balance(statement.totals.closingMinor)}</td>
          </tr>
        </tbody>
      </table>

      <p className="st-footnote">{VOID_DATE_FOOTNOTE}</p>
      <p className="ip-brand">Generated with StockFlow</p>
    </article>
  )
}

/** An invoice's or receipt's lines and totals, under its row: business figures only. */
function DocumentLines({
  kind,
  document,
  money
}: {
  kind: StatementKind
  document: StatementDocument
  money: (minor: number) => string
}): React.JSX.Element {
  const customer = kind === 'CUSTOMER'
  const totals: string[] = customer
    ? [
        `Net ${money(document.netMinor)}`,
        ...(document.discountMinor === null ? [] : [`Discount ${money(document.discountMinor)}`]),
        ...(document.schemeMinor === null ? [] : [`Scheme ${money(document.schemeMinor)}`]),
        ...(document.freightMinor === null ? [] : [`Freight ${money(document.freightMinor)}`]),
        `Invoice Total ${money(document.totalMinor)}`
      ]
    : [
        ...(document.billNo === null ? [] : [`Bill No ${document.billNo}`]),
        ...(document.reference === null ? [] : [`Reference ${document.reference}`]),
        `Receipt Total ${money(document.totalMinor)}`
      ]
  return (
    <tr className="st-detail">
      <td />
      <td colSpan={5}>
        <table className="st-lines">
          <thead>
            <tr>
              <th className="ip-text">Product</th>
              <th className="ip-text">Quantity</th>
              <th className="ip-num">{customer ? 'Price' : 'Unit Cost'}</th>
              <th className="ip-num">{customer ? 'Amount' : 'Line Cost'}</th>
            </tr>
          </thead>
          <tbody>
            {document.lines.map((line, index) => (
              <tr key={index}>
                <td className="ip-text">{line.productName}</td>
                <td className="ip-text ip-nowrap">{line.quantityText}</td>
                <td className="ip-num">{line.unitAmountsMinor.map(money).join(' / ')}</td>
                <td className="ip-num">{money(line.lineAmountMinor)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="st-doc-totals">{totals.join(' · ')}</p>
      </td>
    </tr>
  )
}

function Detail({
  label,
  value,
  strong
}: {
  label: string
  value: string
  strong?: boolean
}): React.JSX.Element {
  return (
    <div className="ip-field">
      <dt>{label}</dt>
      <dd className={strong ? 'ip-strong' : undefined}>{value}</dd>
    </div>
  )
}

/** Left out when empty. */
function OptionalDetail({
  label,
  value
}: {
  label: string
  value: string | null
}): React.JSX.Element | null {
  return value === null ? null : <Detail label={label} value={value} />
}
