import type {
  StatementInput,
  StatementPdfResult,
  StatementPrintInput,
  StatementPrintResult
} from '@shared/statements'
import type { Result } from '@shared/types/result'
import type { InvoiceNotifier } from '../invoices/invoice-history'

/*
 * Print and Save as PDF of the statement shown in its preview. The main process prints it to the printer chosen on the
 * preview, or opens the Save dialog, and checks that the preview really shows this statement; the renderer only says
 * which statement it means and where it prints.
 */

interface StatementPrintApi {
  print(input: StatementPrintInput): Promise<Result<StatementPrintResult>>
  savePdf(input: StatementInput): Promise<Result<StatementPdfResult>>
}

/** Prints the statement shown in the preview. Null when it was refused or failed (the message is shown). */
export async function submitStatementPrint(
  api: Pick<StatementPrintApi, 'print'>,
  input: StatementPrintInput,
  notify: InvoiceNotifier
): Promise<StatementPrintResult['status'] | null> {
  let result: Result<StatementPrintResult>
  try {
    result = await api.print(input)
  } catch {
    notify.error('The statement could not be printed. Try again.')
    return null
  }
  if (!result.ok) {
    notify.error(result.error.message)
    return null
  }
  if (result.data.status === 'SENT') notify.success('The statement was sent to the printer.')
  return result.data.status
}

/** Saves the statement shown in the preview as a PDF. Null when it was refused or failed (the message is shown). */
export async function submitStatementPdf(
  api: Pick<StatementPrintApi, 'savePdf'>,
  input: StatementInput,
  notify: InvoiceNotifier
): Promise<StatementPdfResult['status'] | null> {
  let result: Result<StatementPdfResult>
  try {
    result = await api.savePdf(input)
  } catch {
    notify.error('The PDF could not be saved. Try again.')
    return null
  }
  if (!result.ok) {
    notify.error(result.error.message)
    return null
  }
  if (result.data.status === 'SAVED') {
    notify.success(`Saved ${result.data.fileName} in ${result.data.location}.`)
  }
  return result.data.status
}
