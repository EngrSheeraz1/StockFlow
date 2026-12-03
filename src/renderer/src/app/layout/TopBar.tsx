import { CalendarDays, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { useLocation } from 'react-router'
import { Button } from '@renderer/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { BackupStatusIndicator } from '@renderer/features/backup/BackupStatusIndicator'
import { UpdateIndicator } from '@renderer/features/updates/UpdateIndicator'
import { findSectionItem } from '../navigation'
import { SIDEBAR_ID } from './Sidebar'

const dateFormat = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric'
})

export function TopBar({
  sidebarCollapsed,
  onToggleSidebar
}: {
  sidebarCollapsed: boolean
  onToggleSidebar: () => void
}): React.JSX.Element {
  const { pathname } = useLocation()
  const title = findSectionItem(pathname)?.label ?? 'StockFlow'
  const toggleLabel = sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'
  const ToggleIcon = sidebarCollapsed ? PanelLeftOpen : PanelLeftClose

  return (
    <header className="flex h-14 shrink-0 items-center justify-between border-b bg-card px-6">
      <div className="flex min-w-0 items-center gap-3">
        {/*
          Only from lg up: below it the sidebar is always the icon rail, so there is nothing to fold. Solid and full
          size so it is easy to spot; the icon shows which way the sidebar will move.
        */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon"
              className="hidden lg:inline-flex"
              aria-label={toggleLabel}
              aria-controls={SIDEBAR_ID}
              aria-expanded={!sidebarCollapsed}
              onClick={onToggleSidebar}
            >
              <ToggleIcon className="size-5" aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{toggleLabel}</TooltipContent>
        </Tooltip>
        <h1 className="truncate text-base font-semibold">{title}</h1>
      </div>
      <div className="flex items-center gap-4">
        <UpdateIndicator />
        <BackupStatusIndicator />
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <CalendarDays className="size-4" aria-hidden />
          <span>{dateFormat.format(new Date())}</span>
        </div>
      </div>
    </header>
  )
}
