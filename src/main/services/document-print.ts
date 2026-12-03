import { randomBytes } from 'node:crypto'
import { existsSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { win32 } from 'node:path'
import type { InvoicePdfResult, InvoicePrintResult, PaperSize } from '@shared/invoice-print'
import type { PrintSetup, PrinterInfo } from '@shared/printing'
import { toDisplayLocation } from '../data-paths'
import { AppFailure } from '../errors'
import type { LogContext, Logger } from '../logging'

/*
 * Printing and PDF of the documents the app window previews: invoices (Phase 9B) and account statements. Read-only:
 * nothing here writes to the database.
 *
 * The renderer shows one document's print preview: a route of its own, outside the app shell, and a document element
 * marked with what it is (data-document-key) and its paper (data-paper-size). Print and Save as PDF are main-process
 * operations on that window: the caller says which document it means, the printer checks that the window really shows
 * exactly that document on that paper, then prints it straight to the printer chosen on the preview (only one installed
 * on this computer; no print dialog, since the preview already shows what prints), or opens its own Save dialog and
 * uses printToPDF. The renderer never names a file or a folder. One document is printed or saved at a time.
 */

/** What the app window shows: its route and, on a print preview, what its document is and the paper it is on. */
export interface PrintTargetView {
  readonly route: string
  readonly documentKey: string | null
  readonly paperSize: string | null
}

/** The app window, as printing needs it (Electron's webContents in the app; a fake in tests). */
export interface PrintTarget {
  inspect(): Promise<PrintTargetView>
  /** The printers installed on this computer. */
  printers(): Promise<PrinterInfo[]>
  /** Sends the document to the printer `setup` names, with no print dialog. Throws when printing fails. */
  print(paperSize: PaperSize, setup: PrintSetup): Promise<'SENT' | 'CANCELLED'>
  /** The document as a PDF. Throws when it cannot be created. */
  printToPdf(paperSize: PaperSize): Promise<Uint8Array>
}

export interface PdfDialogs {
  /** The Save dialog of a PDF, opened at `defaultPath`; it asks before replacing a file. Null when cancelled. */
  choosePdfFile(defaultPath: string): Promise<string | null>
}

/** The document a print or PDF request is for, as the main process read it (never as the renderer describes it). */
export interface PrintDocument {
  /** The print preview route that shows it. */
  readonly route: string
  /** What its preview must say it is (data-document-key). */
  readonly documentKey: string
  readonly paperSize: PaperSize
  /** The name the Save as PDF dialog proposes. */
  readonly fileName: string
  /** How messages name it: 'INV-000001', 'the statement of C-00002 Ali Raza'. */
  readonly title: string
  /** How the log names it: 'invoice', 'statement'. */
  readonly logName: string
  readonly logContext: LogContext
}

export interface DocumentPrinterDeps {
  readonly log: Pick<Logger, 'info' | 'error'>
  /** The app window; null when there is none. */
  readonly target: () => PrintTarget | null
  readonly dialogs: PdfDialogs
  /** Where the first Save dialog opens. */
  readonly documentsDir: string
  /** Absolute AppData and profile folders, only to shorten the folder shown in the renderer. */
  readonly appDataPath: string
  readonly homePath: string
}

const BUSY_MESSAGE = 'A document is already being printed or saved as a PDF. Finish that first.'

/** Print and Save as PDF of whatever the print preview shows: one document at a time, for every kind of document. */
export class DocumentPrinter {
  readonly #deps: DocumentPrinterDeps
  #busy = false
  /** The folder of the last saved PDF, for this session. */
  #lastFolder: string | null = null

  constructor(deps: DocumentPrinterDeps) {
    this.#deps = deps
  }

  /** The printers installed on this computer, by name; none while there is no app window. */
  async printers(): Promise<PrinterInfo[]> {
    const target = this.#deps.target()
    if (target === null) return []
    const printers = await target.printers()
    return [...printers].sort((a, b) => a.displayName.localeCompare(b.displayName))
  }

  /**
   * Prints the document `read` returns, once its preview is shown, straight to the printer `setup` names (the Windows
   * default when it names none), `setup.copies` times.
   */
  async print(read: () => PrintDocument, setup: PrintSetup): Promise<InvoicePrintResult> {
    return this.#exclusive(async () => {
      const { log } = this.#deps
      const document = read()
      const target = await this.#previewOf(document)
      if (
        setup.printerName !== null &&
        !(await target.printers()).some((printer) => printer.name === setup.printerName)
      ) {
        throw printFailed('That printer is not on this computer any more. Choose another printer.')
      }
      let outcome: 'SENT' | 'CANCELLED'
      try {
        outcome = await target.print(document.paperSize, setup)
      } catch (error) {
        log.error(
          `[print] the ${document.logName} could not be printed`,
          error,
          document.logContext
        )
        throw printFailed(
          `${sentence(document.title)} could not be printed. Check the printer and try again.`
        )
      }
      if (outcome === 'CANCELLED') return { status: 'CANCELLED' }
      log.info(`[print] ${document.logName} sent to the printer`, {
        ...document.logContext,
        paperSize: document.paperSize,
        copies: setup.copies
      })
      return { status: 'SENT' }
    })
  }

  /**
   * Save as PDF: the main process's Save dialog proposes the document's file name (in the last PDF folder, or
   * Documents), then the preview is written there as a PDF. The file appears whole or not at all.
   */
  async savePdf(read: () => PrintDocument): Promise<InvoicePdfResult> {
    return this.#exclusive(async () => {
      const { log, dialogs, documentsDir, appDataPath, homePath } = this.#deps
      const document = read()
      await this.#previewOf(document)
      const folder = this.#lastFolder ?? documentsDir
      const chosen = await dialogs.choosePdfFile(win32.join(folder, document.fileName))
      if (chosen === null) return { status: 'CANCELLED' }
      if (!win32.isAbsolute(chosen)) {
        throw printFailed('This location cannot be used. Choose another folder.')
      }
      let file = chosen
      if (!/\.pdf$/i.test(file)) {
        file = `${file}.pdf`
        // The dialog asked about the name without .pdf, not about this one.
        if (existsSync(file)) {
          throw printFailed(
            `${win32.basename(file)} already exists. Save the PDF again and choose another name.`
          )
        }
      }
      const fileName = win32.basename(file)

      // The preview must still be there (the dialog is modal, but the window may have closed meanwhile).
      const target = await this.#previewOf(document)
      let pdf: Uint8Array
      try {
        pdf = await target.printToPdf(document.paperSize)
      } catch (error) {
        log.error(
          `[print] the ${document.logName} PDF could not be created`,
          error,
          document.logContext
        )
        throw printFailed(`The PDF of ${document.title} could not be created. Try again.`)
      }
      try {
        writeWholeFile(file, pdf)
      } catch (error) {
        log.error(`[print] the ${document.logName} PDF could not be written`, error, {
          file: fileName
        })
        throw printFailed(
          `${fileName} could not be saved. Check that the folder can be written to and that the file is not open in another program, then try again.`
        )
      }
      this.#lastFolder = win32.dirname(file)
      log.info(`[print] ${document.logName} PDF saved`, { ...document.logContext, file: fileName })
      return {
        status: 'SAVED',
        fileName,
        location: toDisplayLocation(win32.dirname(file), appDataPath, homePath)
      }
    })
  }

  /** The app window, if it shows the print preview of exactly this document on its paper. */
  async #previewOf(document: PrintDocument): Promise<PrintTarget> {
    const target = this.#deps.target()
    const view = target === null ? null : await target.inspect()
    if (
      target === null ||
      view === null ||
      view.route !== document.route ||
      view.documentKey !== document.documentKey ||
      view.paperSize !== document.paperSize
    ) {
      throw new AppFailure({
        code: 'FORBIDDEN_STATE',
        message: `Open the print preview of ${document.title} to print it or save it as a PDF.`
      })
    }
    return target
  }

  async #exclusive<T>(operation: () => Promise<T>): Promise<T> {
    if (this.#busy) throw new AppFailure({ code: 'FORBIDDEN_STATE', message: BUSY_MESSAGE })
    this.#busy = true
    try {
      return await operation()
    } finally {
      this.#busy = false
    }
  }
}

function printFailed(message: string): AppFailure {
  return new AppFailure({ code: 'PRINT_FAILED', message })
}

/** 'the statement of …' → 'The statement of …' at the start of a sentence. */
function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** Writes a temporary file next to `file`, then renames it into place; the temporary file is removed on failure. */
function writeWholeFile(file: string, data: Uint8Array): void {
  const partial = `${file}.${randomBytes(4).toString('hex')}.partial`
  try {
    writeFileSync(partial, data, { flag: 'wx' })
    renameSync(partial, file)
  } catch (error) {
    rmSync(partial, { force: true })
    throw error
  }
}
