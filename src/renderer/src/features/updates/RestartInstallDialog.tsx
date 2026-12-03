import { LoaderCircle } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle
} from '@renderer/components/ui/alert-dialog'
import { Button } from '@renderer/components/ui/button'
import { restartInstallText } from './update-display'

export interface RestartInstallDialogProps {
  readonly version: string
  readonly open: boolean
  /** Restart & Install was sent: StockFlow is about to close. */
  readonly installing: boolean
  readonly onCancel: () => void
  readonly onConfirm: () => void
}

/** Asks before Restart & Install closes StockFlow. */
export function RestartInstallDialog({
  version,
  open,
  installing,
  onCancel,
  onConfirm
}: RestartInstallDialogProps): React.JSX.Element {
  const text = restartInstallText(version)
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !installing) onCancel()
      }}
    >
      <AlertDialogContent
        onEscapeKeyDown={(event) => {
          if (installing) event.preventDefault()
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{text.title}</AlertDialogTitle>
          <AlertDialogDescription>{text.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <RestartInstallConfirmation
          installing={installing}
          onCancel={onCancel}
          onConfirm={onConfirm}
        />
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function RestartInstallConfirmation({
  installing,
  onCancel,
  onConfirm
}: Pick<RestartInstallDialogProps, 'installing' | 'onCancel' | 'onConfirm'>): React.JSX.Element {
  return (
    <div className="flex justify-end gap-2">
      <Button variant="outline" onClick={onCancel} disabled={installing}>
        Cancel
      </Button>
      <Button onClick={onConfirm} disabled={installing}>
        {installing && <LoaderCircle className="animate-spin" aria-hidden />}
        {installing ? 'Closing StockFlow…' : 'Restart & Install'}
      </Button>
    </div>
  )
}
