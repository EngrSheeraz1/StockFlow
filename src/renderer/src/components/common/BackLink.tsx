import { ArrowLeft } from 'lucide-react'
import { Link } from 'react-router'
import { Button } from '@renderer/components/ui/button'
import { cn } from '@renderer/lib/utils'

/**
 * The way back from a detail or preview page to the screen it came from. A solid, full-size button that always says
 * where it goes ("Back to Invoice History"), so it reads as a button and not as a faint heading.
 */
export function BackLink({
  to,
  label,
  className
}: {
  readonly to: string
  /** The screen it goes back to, as the button names it after "Back to". */
  readonly label: React.ReactNode
  readonly className?: string
}): React.JSX.Element {
  return (
    <Button className={cn('font-semibold', className)} asChild>
      <Link to={to}>
        <ArrowLeft className="size-5" aria-hidden />
        Back to {label}
      </Link>
    </Button>
  )
}
