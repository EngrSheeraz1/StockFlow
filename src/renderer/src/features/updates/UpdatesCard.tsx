import { Fragment, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleCheck, Download, LoaderCircle, RefreshCw, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import type { AvailableUpdate, UpdateProgress, UpdateState } from '@shared/updates'
import { Button } from '@renderer/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@renderer/components/ui/card'
import { Separator } from '@renderer/components/ui/separator'
import { updateStateQuery } from '@renderer/lib/app-queries'
import { errorMessage, formatSize } from '@renderer/lib/format'
import { queryKeys } from '@renderer/lib/query-keys'
import { RestartInstallDialog } from './RestartInstallDialog'
import { createUpdateActions, type UpdateAction } from './update-actions'
import { downloadPercent, lastCheckedText, progressText, updateStatusText } from './update-display'

/**
 * Settings → Updates. The main process checks, downloads, verifies and installs; this shows where that stands and
 * sends the user's choices: Check for Updates, Download Update, Cancel Download, Restart & Install. Nothing is
 * downloaded or installed without a click here.
 */
export function UpdatesCard(): React.JSX.Element {
  const queryClient = useQueryClient()
  const { data: state, error } = useQuery(updateStateQuery)
  const [pending, setPending] = useState<UpdateAction | null>(null)
  const [confirming, setConfirming] = useState(false)

  const actions = useMemo(
    () =>
      createUpdateActions(
        window.api.updates,
        (next) => queryClient.setQueryData(queryKeys.updates.state, next),
        { error: (message) => toast.error(message) }
      ),
    [queryClient]
  )

  const run = async (action: UpdateAction): Promise<void> => {
    setPending(action)
    try {
      await actions[action]()
    } finally {
      setPending(null)
    }
  }

  return (
    <>
      <UpdatesCardView
        state={state}
        loadError={error ? errorMessage(error) : null}
        pending={pending}
        onCheck={() => void run('check')}
        onDownload={() => void run('download')}
        onCancel={() => void run('cancelDownload')}
        onRestartInstall={() => setConfirming(true)}
      />
      <RestartInstallDialog
        version={state?.update?.version ?? ''}
        open={confirming}
        installing={pending === 'install'}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void run('install').finally(() => setConfirming(false))}
      />
    </>
  )
}

export interface UpdatesCardViewProps {
  readonly state: UpdateState | undefined
  /** The state could not be read. */
  readonly loadError: string | null
  /** The action being sent, if any (its button shows it and the others wait). */
  readonly pending: UpdateAction | null
  readonly onCheck: () => void
  readonly onDownload: () => void
  readonly onCancel: () => void
  /** Opens the Restart & Install question. */
  readonly onRestartInstall: () => void
}

export function UpdatesCardView(props: UpdatesCardViewProps): React.JSX.Element {
  const { state, loadError } = props
  let content: React.JSX.Element
  if (state) content = <UpdateDetails {...props} state={state} />
  else if (loadError) content = <p className="text-destructive">{loadError}</p>
  else content = <p className="text-muted-foreground">Loading…</p>

  return (
    <Card>
      <CardHeader>
        <CardTitle>Updates</CardTitle>
        <CardDescription>
          StockFlow looks for a newer version when it starts. Nothing is downloaded or installed
          until you choose to.
        </CardDescription>
      </CardHeader>
      <Separator />
      <CardContent className="grid gap-4 text-sm">{content}</CardContent>
    </Card>
  )
}

function UpdateDetails({
  state,
  pending,
  onCheck,
  onDownload,
  onCancel,
  onRestartInstall
}: UpdatesCardViewProps & { readonly state: UpdateState }): React.JSX.Element {
  const status = updateStatusText(state)
  // A failed first check is already the status line; any other failure is shown under it.
  const failure =
    state.error !== null && state.error.message !== status ? state.error.message : null
  const rows: Array<[label: string, value: string]> = [['Current version', state.currentVersion]]
  if (state.enabled) rows.push(['Last checked', lastCheckedText(state)])
  const checking = state.phase === 'CHECKING' || pending === 'check'
  const canCheck = state.enabled && state.phase !== 'DOWNLOADING' && state.phase !== 'INSTALLING'
  const working =
    state.phase === 'CHECKING' || state.phase === 'DOWNLOADING' || state.phase === 'INSTALLING'

  return (
    <>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2">
        {rows.map(([label, value]) => (
          <Fragment key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium">{value}</dd>
          </Fragment>
        ))}
      </dl>
      <p className="flex items-center gap-2">
        {working && (
          <LoaderCircle className="size-4 animate-spin text-muted-foreground" aria-hidden />
        )}
        {(state.phase === 'UP_TO_DATE' || state.phase === 'READY') && (
          <CircleCheck className="size-4 text-emerald-600" aria-hidden />
        )}
        {status}
      </p>
      {failure !== null && (
        <p role="alert" className="flex items-start gap-2 text-destructive">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {failure}
        </p>
      )}
      {state.update !== null && <NewVersion update={state.update} />}
      {state.phase === 'DOWNLOADING' && state.progress !== null && (
        <DownloadProgress progress={state.progress} />
      )}
      <div className="flex flex-wrap gap-2">
        {state.phase === 'AVAILABLE' && (
          <Button onClick={onDownload} disabled={pending !== null}>
            <Download aria-hidden />
            Download Update
          </Button>
        )}
        {state.phase === 'DOWNLOADING' && (
          <Button variant="outline" onClick={onCancel} disabled={pending === 'cancelDownload'}>
            Cancel Download
          </Button>
        )}
        {state.phase === 'READY' && (
          <Button onClick={onRestartInstall} disabled={pending !== null}>
            <RefreshCw aria-hidden />
            Restart &amp; Install
          </Button>
        )}
        {canCheck && (
          <Button variant="outline" onClick={onCheck} disabled={checking || pending !== null}>
            {checking && <LoaderCircle className="animate-spin" aria-hidden />}
            {checking ? 'Checking…' : 'Check for Updates'}
          </Button>
        )}
      </div>
    </>
  )
}

/** The newer version: its title, size and release notes (plain text). */
function NewVersion({ update }: { readonly update: AvailableUpdate }): React.JSX.Element {
  const notes = update.notes.trim()
  return (
    <div className="grid gap-3 rounded-md border bg-muted/40 p-3">
      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5">
        <dt className="text-muted-foreground">New version</dt>
        <dd className="font-medium">{update.name}</dd>
        <dt className="text-muted-foreground">Size</dt>
        <dd className="font-medium">{formatSize(update.size)}</dd>
      </dl>
      {notes !== '' && (
        <div className="grid gap-1">
          <p className="font-medium">Release notes</p>
          <p className="max-h-48 overflow-auto whitespace-pre-wrap text-muted-foreground">
            {notes}
          </p>
        </div>
      )}
    </div>
  )
}

function DownloadProgress({ progress }: { readonly progress: UpdateProgress }): React.JSX.Element {
  const percent = downloadPercent(progress)
  return (
    <div className="grid gap-1.5">
      <div
        role="progressbar"
        aria-label="Download progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
      </div>
      <p className="text-xs text-muted-foreground">{progressText(progress)}</p>
    </div>
  )
}
