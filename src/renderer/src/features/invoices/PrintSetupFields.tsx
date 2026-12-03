import { MAX_PRINT_COPIES, type PrintSetup, type PrinterInfo } from '@shared/printing'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'

/** The Windows default printer's option. Each installed printer's option is its name after PRINTER_VALUE. */
const DEFAULT_VALUE = 'default'
const PRINTER_VALUE = 'printer:'

const COPIES = Array.from({ length: MAX_PRINT_COPIES }, (_, index) => index + 1)

export interface PrintSetupFieldsProps {
  /** The printers installed on this computer; undefined while they load. */
  readonly printers: readonly PrinterInfo[] | undefined
  readonly setup: PrintSetup
  readonly disabled: boolean
  readonly onChange: (setup: PrintSetup) => void
}

/** A print preview's Printer and Copies: Print sends the document straight there, with no Windows print dialog. */
export function PrintSetupFields({
  printers,
  setup,
  disabled,
  onChange
}: PrintSetupFieldsProps): React.JSX.Element {
  // While the list loads, the remembered printer is still offered, so the choice shows at once.
  const offered =
    printers ??
    (setup.printerName === null
      ? []
      : [{ name: setup.printerName, displayName: setup.printerName }])
  return (
    <div className="flex items-center gap-2">
      <span id="print-printer-label" className="text-sm text-muted-foreground">
        Printer
      </span>
      <Select
        value={setup.printerName === null ? DEFAULT_VALUE : `${PRINTER_VALUE}${setup.printerName}`}
        disabled={disabled}
        onValueChange={(value) => {
          // Radix reports '' while a new value's option is not mounted yet; a user never picks ''.
          if (value === '') return
          onChange({
            ...setup,
            printerName: value === DEFAULT_VALUE ? null : value.slice(PRINTER_VALUE.length)
          })
        }}
      >
        <SelectTrigger size="sm" aria-labelledby="print-printer-label" className="w-56">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={DEFAULT_VALUE}>Default printer</SelectItem>
          {offered.map((printer) => (
            <SelectItem key={printer.name} value={`${PRINTER_VALUE}${printer.name}`}>
              {printer.displayName}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <span id="print-copies-label" className="text-sm text-muted-foreground">
        Copies
      </span>
      <Select
        value={String(setup.copies)}
        disabled={disabled}
        onValueChange={(value) => {
          if (value !== '') onChange({ ...setup, copies: Number(value) })
        }}
      >
        <SelectTrigger size="sm" aria-labelledby="print-copies-label" className="w-16">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {COPIES.map((copies) => (
            <SelectItem key={copies} value={String(copies)}>
              {copies}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
