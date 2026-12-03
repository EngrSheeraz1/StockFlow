import { useCallback, useEffect, useState } from 'react'

/** Kept on this computer only, like the window's size: it is a preference, not shop data. */
const STORAGE_KEY = 'stockflow.sidebar.collapsed'

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'true'
  } catch {
    // Storage can be unavailable; the sidebar then simply starts open.
    return false
  }
}

function writeCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(collapsed))
  } catch {
    // Not remembering the choice is harmless: the sidebar opens again next time.
  }
}

/** Whether the sidebar is folded down to its icons, and the toggle; the choice is remembered across restarts. */
export function useSidebarCollapsed(): readonly [collapsed: boolean, toggle: () => void] {
  const [collapsed, setCollapsed] = useState(readCollapsed)
  useEffect(() => writeCollapsed(collapsed), [collapsed])
  const toggle = useCallback(() => setCollapsed((current) => !current), [])
  return [collapsed, toggle] as const
}
