import {
  STATEMENT_PAPER_SIZE,
  StatementInputSchema,
  StatementPrintInputSchema,
  statementDocumentKey,
  statementFileName,
  statementPrintPath,
  type StatementInput,
  type StatementKind,
  type StatementPdfResult,
  type StatementPrintResult
} from '@shared/statements'
import { parseInput } from '../errors'
import { getCustomer } from './customers.service'
import type { DocumentPrinter, PrintDocument } from './document-print'
import type { LiveDatabase } from './live-database'
import { getSupplier } from './suppliers.service'

/*
 * Print and Save as PDF of a customer or supplier statement, through the shared document printer (document-print.ts):
 * the same checks, dialogs and one-at-a-time rule as invoices. The statement's preview route and document mark carry
 * its kind, account, period and mode, so a request is refused unless the window shows exactly that statement. Always
 * A4. Read-only: nothing here writes to the database.
 */

export interface StatementPrintServiceDeps {
  readonly database: LiveDatabase
  readonly printer: DocumentPrinter
}

export class StatementPrintService {
  readonly #deps: StatementPrintServiceDeps

  constructor(deps: StatementPrintServiceDeps) {
    this.#deps = deps
  }

  /** The statement shown in the print preview, straight to the printer chosen on it. */
  async print(kind: StatementKind, input: unknown): Promise<StatementPrintResult> {
    const { statement, setup } = parseInput(StatementPrintInputSchema, input)
    return this.#deps.printer.print(() => this.#document(kind, statement), setup)
  }

  /** Save as PDF: the main process's Save dialog proposes the statement's file name, then writes the preview there. */
  async savePdf(kind: StatementKind, input: unknown): Promise<StatementPdfResult> {
    const request = parseInput(StatementInputSchema, input)
    return this.#deps.printer.savePdf(() => this.#document(kind, request))
  }

  /** The statement as the main process names it (the account must exist), and the preview that must show it. */
  #document(kind: StatementKind, request: StatementInput): PrintDocument {
    const db = this.#deps.database.get()
    const account =
      kind === 'CUSTOMER' ? getCustomer(db, request.accountId) : getSupplier(db, request.accountId)
    return {
      route: statementPrintPath(kind, request),
      documentKey: statementDocumentKey(kind, request),
      paperSize: STATEMENT_PAPER_SIZE,
      fileName: statementFileName(kind, account.name, request.dateFrom, request.dateTo),
      title: `the statement of ${account.code} ${account.name}`,
      logName: 'statement',
      logContext: {
        account: account.code,
        dateFrom: request.dateFrom,
        dateTo: request.dateTo,
        mode: request.mode
      }
    }
  }
}
