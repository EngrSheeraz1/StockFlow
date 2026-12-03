import { Boxes } from 'lucide-react'
import { NavLink, useLocation } from 'react-router'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { cn } from '@renderer/lib/utils'
import { findNavItem, mainNavSections, settingsNavItem, type NavItem } from '../navigation'

/** The sidebar's id, for the top bar button that folds it. */
export const SIDEBAR_ID = 'app-sidebar'

// Full width from the lg breakpoint (1024px); an icon rail with tooltips below it, or at every width once folded
// with the top bar button. Header and Settings stay fixed; only the navigation list scrolls when the window is too
// short.
export function Sidebar({ collapsed = false }: { collapsed?: boolean }): React.JSX.Element {
  // The lg classes that open the full sidebar apply only while it is not folded.
  const wide = (classes: string): string => (collapsed ? '' : classes)
  return (
    <aside
      id={SIDEBAR_ID}
      className={cn(
        'flex w-16 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-200',
        wide('lg:w-56')
      )}
    >
      <div
        className={cn(
          'flex h-14 shrink-0 items-center justify-center gap-2.5 border-b border-sidebar-border',
          wide('lg:justify-start lg:px-5')
        )}
      >
        <Boxes className="size-5 shrink-0 text-sidebar-primary" aria-hidden />
        <span className={cn('hidden text-[15px] font-semibold tracking-tight', wide('lg:inline'))}>
          StockFlow
        </span>
      </div>

      <nav
        aria-label="Main navigation"
        className="scrollbar-subtle min-h-0 flex-1 overflow-y-auto px-2 py-3 [--scrollbar-thumb-hover:var(--sidebar-muted-foreground)] [--scrollbar-thumb:var(--sidebar-accent)]"
      >
        {mainNavSections.map((section, index) => (
          <div key={section.title ?? index} className="mt-3 first:mt-0">
            {section.title && (
              <>
                <p
                  className={cn(
                    'hidden px-3 pb-1 text-[11px] leading-4 font-semibold tracking-wider text-sidebar-muted-foreground uppercase',
                    wide('lg:block')
                  )}
                >
                  {section.title}
                </p>
                <div
                  className={cn('mx-auto mb-3 h-px w-8 bg-sidebar-border', wide('lg:hidden'))}
                  aria-hidden
                />
              </>
            )}
            <ul className="space-y-0.5">
              {section.items.map((item) => (
                <li key={item.path}>
                  <SidebarLink item={item} collapsed={collapsed} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="shrink-0 border-t border-sidebar-border p-2">
        <SidebarLink item={settingsNavItem} collapsed={collapsed} />
      </div>
    </aside>
  )
}

// The className must be a plain string: TooltipTrigger's Radix Slot joins classNames as strings,
// so NavLink's className function would be stringified. Active styling keys off the
// aria-current="page" attribute that NavLink sets on the current route.
const linkClassName = [
  'relative flex h-9 items-center justify-center gap-3 rounded-md px-3 text-sm font-medium',
  'text-sidebar-foreground/70 transition-colors outline-none',
  'hover:bg-sidebar-accent/60 hover:text-sidebar-foreground',
  'focus-visible:ring-2 focus-visible:ring-sidebar-ring',
  'aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground',
  'before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-full before:bg-sidebar-primary before:opacity-0 aria-[current=page]:before:opacity-100'
].join(' ')

function SidebarLink({
  item,
  collapsed
}: {
  item: NavItem
  collapsed: boolean
}): React.JSX.Element {
  const Icon = item.icon
  const { pathname } = useLocation()
  // A section owns the pages below its path, except those that are sections themselves (/invoices/new).
  const ownsPage = item.matchChildren === true && (findNavItem(pathname) ?? item) === item
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <NavLink
          to={item.path}
          end={!ownsPage}
          className={collapsed ? linkClassName : `${linkClassName} lg:justify-start`}
        >
          <Icon className="size-4 shrink-0" aria-hidden />
          <span className={collapsed ? 'hidden' : 'hidden truncate lg:inline'}>{item.label}</span>
        </NavLink>
      </TooltipTrigger>
      {/* The name shows on hover whenever only the icon does. */}
      <TooltipContent side="right" className={collapsed ? undefined : 'lg:hidden'}>
        {item.label}
      </TooltipContent>
    </Tooltip>
  )
}
