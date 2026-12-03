import { z } from 'zod'
import { wholeNumber } from './validation'

/*
 * Printing straight from a print preview: the preview itself shows what prints, so there is no system print dialog
 * (whose preview pane cannot show an Electron document). The preview names the printer, chosen from the list the main
 * process gave it, and the number of copies; the main process prints only to a printer installed on this computer.
 */

export const PRINTER_NAME_MAX = 256
export const MAX_PRINT_COPIES = 10

/** A printer installed on this computer. */
export interface PrinterInfo {
  /** The name Windows knows it by: what a print request names. */
  readonly name: string
  /** The name to show. */
  readonly displayName: string
}

/** Where a document prints and how many copies: a null printer is the Windows default printer. */
export const PrintSetupSchema = z.strictObject({
  printerName: z.string().min(1).max(PRINTER_NAME_MAX).nullable(),
  copies: wholeNumber(1, MAX_PRINT_COPIES)
})
export type PrintSetup = z.output<typeof PrintSetupSchema>
