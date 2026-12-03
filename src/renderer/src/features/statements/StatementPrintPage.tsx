import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { FileDown, Printer } from 'lucide-react'
import { useParams, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import {
  STATEMENT_PAPER_SIZE,
  StatementInputSchema,
  statementDocumentKey,
  type StatementInput,
  type StatementKind
} from '@shared/statements'
import type { PrintSetup, PrinterInfo } from '@shared/printing'
import { NotFoundPage } from '@renderer/app/NotFoundPage'
import { BackLink } from '@renderer/components/common/BackLink'
import { Button } from '@renderer/components/ui/button'
import { customerStatementQuery, supplierStatementQuery } from '@renderer/lib/app-queries'
import { singleFlight } from '@renderer/lib/single-flight'
import type { InvoiceNotifier } from '../invoices/invoice-history'
import { usePrintSetup } from '../invoices/print-setup'
import { PrintSetupFields } from '../invoices/PrintSetupFields'
import { submitStatementPdf, submitStatementPrint } from './statement-actions'
import { StatementPrintDocument } from './StatementPrintDocument'

const notify: InvoiceNotifier = {
  success: (message) => toast.success(message),
  error: (message) => toast.error(message)
}

type PrintAction = 'print' | 'pdf'

/** The account detail page a statement belongs to. */
function accountPath(kind: StatementKind, accountId: number): string {
  return `/${kind === 'CUSTOMER' ? 'customers' : 'suppliers'}/${accountId}`
}

/**
 * Customer or Supplier Detail → Export Statement → Preview: the statement exactly as it prints, outside the app shell,
 * with the printer and copies, Save as PDF and Print. Print sends it straight to the printer, with no Windows print
 * dialog. The route names the account, the period and the mode, and the main process prints only while this page shows
 * that statement. Always A4.
 */
export function StatementPrintPage({ kind }: { kind: StatementKind }): React.JSX.Element {
  const params = useParams()
  const [search] = useSearchParams()
  const accountId = Number(kind === 'CUSTOMER' ? params.customerId : params.supplierId)
  if (!Number.isSafeInteger(accountId) || accountId <= 0) return <NotFoundPage />
  const parsed = StatementInputSchema.safeParse({
    accountId,
    dateFrom: search.get('from') ?? '',
    dateTo: search.get('to') ?? '',
    mode: search.get('mode') ?? ''
  })
  if (!parsed.success) {
    return (
      <StatementProblem
        backTo={accountPath(kind, accountId)}
        message={parsed.error.issues[0]?.message ?? 'This statement cannot be shown.'}
      />
    )
  }
  return (
    <StatementPrintScreen
      key={statementDocumentKey(kind, parsed.data)}
      kind={kind}
      input={parsed.data}
    />
  )
}

function StatementPrintScreen({
  kind,
  input
}: {
  kind: StatementKind
  input: StatementInput
}): React.JSX.Element {
  // One of the two reads runs: the one for this kind of account.
  const customer = useQuery({ ...customerStatementQuery(input), enabled: kind === 'CUSTOMER' })
  const supplier = useQuery({ ...supplierStatementQuery(input), enabled: kind === 'SUPPLIER' })
  const statement = kind === 'CUSTOMER' ? customer : supplier
  const printing = usePrintSetup()
  const [busy, setBusy] = useState<PrintAction | null>(null)
  // One print or PDF at a time: a double click sends it once.
  const [run] = useState(() =>
    singleFlight(async (action: PrintAction, setup: PrintSetup) => {
      const api =
        kind === 'CUSTOMER' ? window.api.customerStatements : window.api.supplierStatements
      setBusy(action)
      try {
        if (action === 'print') await submitStatementPrint(api, { statement: input, setup }, notify)
        else await submitStatementPdf(api, input, notify)
      } finally {
        setBusy(null)
      }
    })
  )

  if (statement.error) {
    return (
      <StatementProblem
        backTo={accountPath(kind, input.accountId)}
        message={statement.error.message}
      />
    )
  }
  if (!statement.data) {
    return <p className="p-6 text-sm text-muted-foreground">Preparing the statement…</p>
  }
  const current = statement.data
  return (
    <div className="ip-page">
      <StatementPrintToolbar
        kind={kind}
        accountId={input.accountId}
        accountLabel={`${current.account.code} ${current.account.name}`}
        printers={printing.printers}
        printSetup={printing.setup}
        busy={busy}
        onPrintSetup={printing.onChange}
        onPrint={() => void run('print', printing.setup)}
        onSavePdf={() => void run('pdf', printing.setup)}
      />
      <div className="ip-canvas">
        <StatementPrintDocument statement={current} />
      </div>
    </div>
  )
}

function StatementProblem({
  backTo,
  message
}: {
  backTo: string
  message: string
}): React.JSX.Element {
  return (
    <div className="flex flex-col items-start gap-4 p-6">
      <BackLink to={backTo} label="Account" />
      <p className="text-sm text-destructive">{message}</p>
    </div>
  )
}

export interface StatementPrintToolbarProps {
  readonly kind: StatementKind
  readonly accountId: number
  readonly accountLabel: string
  /** The printers installed on this computer; undefined while they load. */
  readonly printers: readonly PrinterInfo[] | undefined
  readonly printSetup: PrintSetup
  readonly busy: PrintAction | null
  readonly onPrintSetup: (setup: PrintSetup) => void
  readonly onPrint: () => void
  readonly onSavePdf: () => void
}

/** The preview's bar: never printed. Statements have one paper size, so there is no paper choice. */
export function StatementPrintToolbar({
  kind,
  accountId,
  accountLabel,
  printers,
  printSetup,
  busy,
  onPrintSetup,
  onPrint,
  onSavePdf
}: StatementPrintToolbarProps): React.JSX.Element {
  const disabled = busy !== null
  return (
    <div className="sticky top-0 z-10 flex flex-wrap items-center gap-x-4 gap-y-2 border-b bg-card px-4 py-2.5 shadow-xs print:hidden">
      <BackLink to={accountPath(kind, accountId)} label={accountLabel} />
      <h1 className="text-base font-semibold">Statement Preview</h1>
      <p className="text-sm text-muted-foreground">
        Paper <span className="font-medium text-foreground">{STATEMENT_PAPER_SIZE}</span>
      </p>

      <PrintSetupFields
        printers={printers}
        setup={printSetup}
        disabled={disabled}
        onChange={onPrintSetup}
      />

      <div className="ml-auto flex items-center gap-2">
        <Button variant="outline" disabled={disabled} onClick={onSavePdf}>
          <FileDown aria-hidden />
          {busy === 'pdf' ? 'Saving PDF…' : 'Save as PDF…'}
        </Button>
        <Button disabled={disabled} onClick={onPrint}>
          <Printer aria-hidden />
          {busy === 'print' ? 'Printing…' : 'Print'}
        </Button>
      </div>
    </div>
  )
}
