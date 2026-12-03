import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { PrintSetup, PrinterInfo } from '@shared/printing'
import { printersQuery } from '@renderer/lib/app-queries'

/*
 * The printer and copies of a print preview (invoices and statements). The preview prints straight to the chosen
 * printer, so it is chosen here, from the printers installed on this computer, instead of in a Windows print dialog.
 */

/** Kept on this computer only, like the window's size: which printer it prints to is a preference, not shop data. */
const STORAGE_KEY = 'stockflow.print.printer'

function readPrinter(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY) || null
  } catch {
    // Storage can be unavailable; printing then simply starts on the Windows default printer.
    return null
  }
}

function writePrinter(printerName: string | null): void {
  try {
    if (printerName === null) window.localStorage.removeItem(STORAGE_KEY)
    else window.localStorage.setItem(STORAGE_KEY, printerName)
  } catch {
    // Not remembering the choice is harmless: the Windows default printer is offered next time.
  }
}

/**
 * The printer to print to: the one chosen while it is still installed, otherwise the Windows default printer (null).
 * While the list is still loading, the choice stands; the main process checks it again before printing.
 */
export function availablePrinter(
  chosen: string | null,
  printers: readonly PrinterInfo[] | undefined
): string | null {
  if (chosen === null || printers === undefined) return chosen
  return printers.some((printer) => printer.name === chosen) ? chosen : null
}

export interface PrintSetupState {
  /** The printers installed on this computer; undefined while they load. */
  readonly printers: readonly PrinterInfo[] | undefined
  readonly setup: PrintSetup
  readonly onChange: (setup: PrintSetup) => void
}

/** The preview's printer, remembered on this computer, and its number of copies, which starts at one each time. */
export function usePrintSetup(): PrintSetupState {
  const printers = useQuery(printersQuery()).data
  const [chosen, setChosen] = useState(readPrinter)
  const [copies, setCopies] = useState(1)
  return {
    printers,
    setup: { printerName: availablePrinter(chosen, printers), copies },
    onChange: (next) => {
      setChosen(next.printerName)
      writePrinter(next.printerName)
      setCopies(next.copies)
    }
  }
}
