import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Eye, LoaderCircle, TriangleAlert } from 'lucide-react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { localDateString } from '@shared/dates'
import {
  STATEMENT_MODES,
  statementPrintPath,
  type StatementInput,
  type StatementKind,
  type StatementMode
} from '@shared/statements'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@renderer/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { customerStatementQuery, supplierStatementQuery } from '@renderer/lib/app-queries'
import {
  PERIOD_PRESETS,
  PERIOD_PRESET_LABELS,
  periodError,
  presetPeriod,
  type PeriodPreset
} from '../reports/report-period'
import { STATEMENT_MODE_LABELS, detailedStatementWarning } from './statement-display'

/** What the Export Statement dialog asks for. */
export interface StatementExportValue {
  readonly preset: PeriodPreset
  readonly dateFrom: string
  readonly dateTo: string
  readonly mode: StatementMode
}

const MODE_HINTS: Readonly<Record<StatementMode, string>> = Object.freeze({
  COMPACT: 'Date, particulars, reference, debit, credit and balance.',
  DETAILED: 'Also the product lines of each invoice or purchase.'
})

/** This month, compact: what the dialog starts with. */
function initialValue(today: string): StatementExportValue {
  return { preset: 'THIS_MONTH', ...presetPeriod('THIS_MONTH', today)!, mode: 'COMPACT' }
}

export interface StatementExportDialogProps {
  readonly open: boolean
  readonly kind: StatementKind
  readonly accountId: number
  /** 'C-00002 Ahmad Traders'. */
  readonly accountLabel: string
  readonly onClose: () => void
}

/**
 * Customer or Supplier Detail → Export Statement: the period and Statement or Detailed Statement, then Preview, which
 * opens the statement exactly as it prints (with Print and Save as PDF). A Detailed statement of very many documents
 * asks first, because it may take longer; nothing is ever left out. The question is asked inside this dialog: a second
 * modal stacked on it left the dialog unable to take a click after Cancel.
 */
export function StatementExportDialog({
  open,
  kind,
  accountId,
  accountLabel,
  onClose
}: StatementExportDialogProps): React.JSX.Element {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [today] = useState(() => localDateString(new Date()))
  const [value, setValue] = useState(() => initialValue(today))
  const [attempted, setAttempted] = useState(false)
  const [checking, setChecking] = useState(false)
  const [warning, setWarning] = useState<string | null>(null)

  const error = periodError(value.dateFrom, value.dateTo)
  const input: StatementInput = {
    accountId,
    dateFrom: value.dateFrom,
    dateTo: value.dateTo,
    mode: value.mode
  }

  const change = (next: StatementExportValue): void => {
    const period = presetPeriod(next.preset, today)
    setValue(period === null ? next : { ...next, ...period })
  }

  const close = (): void => {
    setWarning(null)
    onClose()
  }

  const openPreview = (): void => {
    close()
    navigate(statementPrintPath(kind, input))
  }

  const preview = async (): Promise<void> => {
    setAttempted(true)
    if (error !== null || checking) return
    if (value.mode === 'DETAILED') {
      // Count the documents first (a compact read is quick); a very long Detailed statement asks before it starts.
      setChecking(true)
      try {
        const compact = { ...input, mode: 'COMPACT' as const }
        const documentCount =
          kind === 'CUSTOMER'
            ? (await queryClient.fetchQuery(customerStatementQuery(compact))).documentCount
            : (await queryClient.fetchQuery(supplierStatementQuery(compact))).documentCount
        const message = detailedStatementWarning('DETAILED', documentCount)
        if (message !== null) {
          setWarning(message)
          return
        }
      } catch (failure) {
        toast.error(failure instanceof Error ? failure.message : 'The statement could not be read.')
        return
      } finally {
        setChecking(false)
      }
    }
    openPreview()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Export Statement</DialogTitle>
          <DialogDescription>{accountLabel}</DialogDescription>
        </DialogHeader>
        {warning === null ? (
          <>
            <StatementExportForm value={value} error={attempted ? error : null} onChange={change} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={close}>
                Cancel
              </Button>
              <Button type="button" disabled={checking} onClick={() => void preview()}>
                {checking ? (
                  <LoaderCircle className="animate-spin" aria-hidden />
                ) : (
                  <Eye aria-hidden />
                )}
                Preview
              </Button>
            </div>
          </>
        ) : (
          <StatementLongWarning
            message={warning}
            onCancel={() => setWarning(null)}
            onContinue={openPreview}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

export interface StatementExportFormProps {
  readonly value: StatementExportValue
  /** Why the period cannot be used; null when it can (or before the first Preview). */
  readonly error: string | null
  readonly onChange: (value: StatementExportValue) => void
}

/** The period (a report preset or Custom dates) and the kind of statement. */
export function StatementExportForm({
  value,
  error,
  onChange
}: StatementExportFormProps): React.JSX.Element {
  const custom = value.preset === 'CUSTOM'
  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="grid gap-1.5">
          <Label className="text-xs text-muted-foreground">Period</Label>
          <Select
            value={value.preset}
            onValueChange={(next) => {
              // Radix reports '' while a new value's option is not mounted yet; a user never picks ''.
              if (next !== '') onChange({ ...value, preset: next as PeriodPreset })
            }}
          >
            <SelectTrigger aria-label="Statement period" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PERIOD_PRESETS.map((item) => (
                <SelectItem key={item} value={item}>
                  {PERIOD_PRESET_LABELS[item]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="statement-from" className="text-xs text-muted-foreground">
            From
          </Label>
          <Input
            id="statement-from"
            type="date"
            value={value.dateFrom}
            disabled={!custom}
            onChange={(event) => onChange({ ...value, dateFrom: event.target.value })}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="statement-to" className="text-xs text-muted-foreground">
            To
          </Label>
          <Input
            id="statement-to"
            type="date"
            value={value.dateTo}
            disabled={!custom}
            onChange={(event) => onChange({ ...value, dateTo: event.target.value })}
          />
        </div>
      </div>
      {error !== null && <p className="text-sm text-destructive">{error}</p>}

      <RadioGroup
        aria-label="Kind of statement"
        value={value.mode}
        onValueChange={(next) => onChange({ ...value, mode: next as StatementMode })}
        className="grid gap-2"
      >
        {STATEMENT_MODES.map((mode) => (
          <div key={mode} className="flex items-start gap-2">
            <RadioGroupItem id={`statement-mode-${mode}`} value={mode} className="mt-0.5" />
            <Label htmlFor={`statement-mode-${mode}`} className="grid gap-0.5 font-normal">
              <span className="font-medium">{STATEMENT_MODE_LABELS[mode]}</span>
              <span className="text-xs text-muted-foreground">{MODE_HINTS[mode]}</span>
            </Label>
          </div>
        ))}
      </RadioGroup>
    </div>
  )
}

export interface StatementLongWarningProps {
  /** detailedStatementWarning's message: how many documents, and that it may take longer. */
  readonly message: string
  /** Back to the period and mode. */
  readonly onCancel: () => void
  readonly onContinue: () => void
}

/** The question before a very long Detailed statement, in place of the form: nothing is left out either way. */
export function StatementLongWarning({
  message,
  onCancel,
  onContinue
}: StatementLongWarningProps): React.JSX.Element {
  return (
    <div className="grid gap-4">
      <div
        role="alert"
        className="flex gap-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
      >
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
        <div className="grid gap-1">
          <p className="font-medium">A long statement</p>
          <p>{message}</p>
          <p>Every document is included.</p>
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" onClick={onContinue}>
          Continue
        </Button>
      </div>
    </div>
  )
}
