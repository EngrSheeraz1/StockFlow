import { Outlet } from 'react-router'
import { Sidebar } from './Sidebar'
import { useSidebarCollapsed } from './sidebar-state'
import { TopBar } from './TopBar'

export function AppShell(): React.JSX.Element {
  const [sidebarCollapsed, toggleSidebar] = useSidebarCollapsed()
  return (
    <div className="flex h-full overflow-hidden">
      <Sidebar collapsed={sidebarCollapsed} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar sidebarCollapsed={sidebarCollapsed} onToggleSidebar={toggleSidebar} />
        {/* `relative` keeps stray absolutely positioned bits — the hidden inputs Radix renders beside a radio or a
            checkbox — inside the one box that scrolls, instead of letting them stretch the document itself. */}
        <main className="relative flex-1 overflow-auto p-6">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
