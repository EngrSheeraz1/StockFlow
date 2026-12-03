import { useQuery } from '@tanstack/react-query'
import { CircleArrowUp } from 'lucide-react'
import { Link } from 'react-router'
import type { UpdateState } from '@shared/updates'
import { updateStateQuery } from '@renderer/lib/app-queries'
import { updateIndicatorLabel } from './update-display'

/** The top bar's update link: it appears only while a newer version is on offer or being installed. */
export function UpdateIndicator(): React.JSX.Element | null {
  const { data } = useQuery(updateStateQuery)
  return <UpdateLink state={data} />
}

export function UpdateLink({
  state
}: {
  state: UpdateState | undefined
}): React.JSX.Element | null {
  const label = updateIndicatorLabel(state)
  if (label === null) return null
  return (
    <Link
      to="/settings"
      title="Open Settings to download or install the update."
      className="inline-flex items-center gap-1.5 rounded-md border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/15"
    >
      <CircleArrowUp className="size-3.5" aria-hidden />
      {label}
    </Link>
  )
}
