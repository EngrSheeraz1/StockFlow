import type { BrowserWindow } from 'electron'
import type { PaperSize } from '@shared/invoice-print'
import type { PrintSetup, PrinterInfo } from '@shared/printing'
import type { PrintTarget, PrintTargetView } from './services/document-print'

/*
 * The Electron side of printing invoices and statements: the app window's own webContents and the printers installed
 * on this computer. The print preview's stylesheet sets the page size and margins (@page) and hides everything but the
 * document when printing, so the output is the preview itself.
 * Only the main process calls these; the renderer reaches them only through the print and savePdf calls of invoices and
 * of customer and supplier statements.
 */

/** Reads the route and the print document's marks. Runs in the page; returns plain strings or nulls. */
const INSPECT_SCRIPT = `(() => {
  const document_ = document.querySelector('[data-print-document]')
  return {
    hash: location.hash,
    documentKey: document_ ? document_.getAttribute('data-document-key') : null,
    paperSize: document_ ? document_.getAttribute('data-paper-size') : null
  }
})()`

/**
 * The result of webContents.print: sent, or cancelled (a printer such as Microsoft Print to PDF asks where to save, and
 * that can be cancelled). Electron documents the cancel as "cancelled"; Windows reports "Print job canceled". Any other
 * failure throws.
 */
export function printOutcome(success: boolean, failureReason: string): 'SENT' | 'CANCELLED' {
  if (success) return 'SENT'
  if (/cancel/i.test(failureReason)) return 'CANCELLED'
  throw new Error(`Printing failed: ${failureReason}`)
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

/** The window to print, while it exists. */
export function createPrintTarget(getWindow: () => BrowserWindow | null): () => PrintTarget | null {
  return () => {
    const window = getWindow()
    if (window === null || window.isDestroyed()) return null
    const contents = window.webContents
    return {
      async inspect(): Promise<PrintTargetView> {
        const found: unknown = await contents.executeJavaScript(INSPECT_SCRIPT)
        const view = (typeof found === 'object' && found !== null ? found : {}) as Record<
          string,
          unknown
        >
        return {
          route: (text(view.hash) ?? '').replace(/^#/, ''),
          documentKey: text(view.documentKey),
          paperSize: text(view.paperSize)
        }
      },
      async printers(): Promise<PrinterInfo[]> {
        const printers = await contents.getPrintersAsync()
        return printers.map((printer) => ({
          name: printer.name,
          displayName: printer.displayName || printer.name
        }))
      },
      print(paperSize: PaperSize, setup: PrintSetup): Promise<'SENT' | 'CANCELLED'> {
        return new Promise((resolve, reject) => {
          // Silent: the printer and copies were chosen on the print preview, which shows what prints. The Windows print
          // dialog would only add a preview pane that cannot show an Electron document. No device name prints to the
          // Windows default printer.
          contents.print(
            {
              silent: true,
              printBackground: false,
              pageSize: paperSize,
              copies: setup.copies,
              ...(setup.printerName === null ? {} : { deviceName: setup.printerName })
            },
            (success, failureReason) => {
              try {
                resolve(printOutcome(success, failureReason))
              } catch (error) {
                reject(error)
              }
            }
          )
        })
      },
      printToPdf(paperSize: PaperSize): Promise<Uint8Array> {
        // The page size and margins come from the preview's @page rule.
        return contents.printToPDF({
          pageSize: paperSize,
          preferCSSPageSize: true,
          printBackground: false,
          margins: { top: 0, bottom: 0, left: 0, right: 0 }
        })
      }
    }
  }
}
