import { InvoiceIdSchema } from '@shared/invoices'
import {
  InvoicePdfInputSchema,
  InvoicePrintInputSchema,
  invoiceAmountInWords,
  invoiceDocumentKey,
  invoicePdfFileName,
  invoicePrintPath,
  type InvoicePdfResult,
  type InvoicePrintResult,
  type PaperSize,
  type PrintableInvoice
} from '@shared/invoice-print'
import type { Db } from '../db/adapter'
import { parseInput } from '../errors'
import type { DocumentPrinter, PrintDocument } from './document-print'
import { readInvoice } from './invoices.service'
import type { LiveDatabase } from './live-database'
import { readSettings } from './settings.service'

/*
 * Invoice printing and PDF (Phase 9B). Read-only: nothing here writes to the database.
 *
 * The renderer shows the print preview of one invoice (its route and a document marked INVOICE:<invoice no> on its
 * paper). Print and Save as PDF go through the shared DocumentPrinter (document-print.ts): the main process reads the
 * invoice itself, and the printer checks that the window really shows its print preview on the requested paper before
 * it prints it to the printer chosen on the preview, or opens its own Save dialog and uses printToPDF. The renderer
 * never names a file or a folder.
 */

/**
 * The printed invoice, from the saved invoice (one synchronous read, so it cannot mix two states), with the shop and
 * salesman saved with it, and the current currency and paper settings, which only change its presentation. An invoice
 * posted before the shop and salesman were kept prints the current shop name, as it always did, and no address or
 * salesman: nothing is invented for it.
 */
export function readPrintableInvoice(db: Db, id: unknown): PrintableInvoice {
  const invoice = readInvoice(db, parseInput(InvoiceIdSchema, id))
  const settings = readSettings(db)
  const { business } = invoice
  const currency = {
    code: settings['currency.code'],
    symbol: settings['currency.symbol'],
    minorDigits: settings['currency.minorDigits']
  }
  return {
    id: invoice.id,
    invoiceNo: invoice.invoiceNo,
    invoiceDate: invoice.invoiceDate,
    status: invoice.status,
    voidDate: invoice.voidDate,
    voidReason: invoice.voidReason,
    businessName: business?.shopName ?? settings['business.name'],
    businessAddress: business?.shopAddress ?? null,
    salesman:
      business === null
        ? null
        : {
            name: business.salesmanName,
            phone1: business.salesmanPhone1,
            phone2: business.salesmanPhone2
          },
    currency,
    paperSize: settings['invoice.paperSize'],
    customer: {
      name: invoice.customerName,
      shopName: invoice.customerShopName,
      phone: invoice.customerPhone,
      address: invoice.customerAddress,
      city: invoice.customerCity
    },
    dispatch: {
      biltyNo: invoice.biltyNo,
      transportName: invoice.transportName,
      addaName: invoice.addaName
    },
    checkedBy: invoice.checkedBy,
    lines: invoice.lines.map((line) => ({
      lineNo: line.lineNo,
      productName: line.productName,
      packingLabel: line.packingLabel,
      quantities: line.quantities.map((row) => ({
        unitName: row.unitName,
        unitBaseQty: row.unitBaseQty,
        quantity: row.quantity,
        unitPriceMinor: row.unitPriceMinor,
        amountMinor: row.amountMinor
      })),
      schemeQtyBase: line.schemeQtyBase,
      grossMinor: line.grossMinor,
      discountBps: line.discountBps,
      discountMinor: line.discountMinor,
      schemeMinor: line.schemeMinor,
      netMinor: line.netMinor
    })),
    totals: {
      grossMinor: invoice.grossMinor,
      lineDiscountMinor: invoice.lineDiscountMinor,
      lineSchemeMinor: invoice.lineSchemeMinor,
      extraDiscountMinor: invoice.extraDiscountMinor,
      netMinor: invoice.netMinor,
      freightMinor: invoice.freightMinor,
      totalMinor: invoice.totalMinor,
      previousBalanceMinor: invoice.previousBalanceMinor,
      receivedMinor: invoice.receivedMinor,
      netOutstandingMinor: invoice.netOutstandingMinor
    },
    amountInWords: invoiceAmountInWords(invoice.totalMinor, currency),
    pdfFileName: invoicePdfFileName(invoice.invoiceNo)
  }
}

/** Invoice Print and Save as PDF: the invoice shown in its print preview, through the shared document printer. */
export interface InvoicePrintServiceDeps {
  readonly database: LiveDatabase
  readonly printer: DocumentPrinter
}

export class InvoicePrintService {
  readonly #deps: InvoicePrintServiceDeps

  constructor(deps: InvoicePrintServiceDeps) {
    this.#deps = deps
  }

  /** The invoice shown in the print preview, straight to the printer chosen on it. */
  async print(input: unknown): Promise<InvoicePrintResult> {
    const { id, paperSize, setup } = parseInput(InvoicePrintInputSchema, input)
    return this.#deps.printer.print(() => this.#document(id, paperSize), setup)
  }

  /**
   * Save as PDF: the main process's Save dialog proposes "<invoice no>.pdf" (in the last PDF folder, or Documents), then
   * the preview is written there as a PDF. The file appears whole or not at all.
   */
  async savePdf(input: unknown): Promise<InvoicePdfResult> {
    const { id, paperSize } = parseInput(InvoicePdfInputSchema, input)
    return this.#deps.printer.savePdf(() => this.#document(id, paperSize))
  }

  /** The invoice as the main process reads it, and the preview that must show it. */
  #document(id: number, paperSize: PaperSize): PrintDocument {
    const invoice = readPrintableInvoice(this.#deps.database.get(), id)
    return {
      route: invoicePrintPath(id),
      documentKey: invoiceDocumentKey(invoice.invoiceNo),
      paperSize,
      fileName: invoice.pdfFileName,
      title: invoice.invoiceNo,
      logName: 'invoice',
      logContext: { invoiceNo: invoice.invoiceNo }
    }
  }
}
