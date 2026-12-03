import type { UpdateState } from '@shared/updates'

/** An update state for the tests: installed StockFlow 1.0.0, with any field replaced. */
export function updateState(overrides: Partial<UpdateState> = {}): UpdateState {
  return {
    enabled: true,
    currentVersion: '1.0.0',
    phase: 'IDLE',
    update: null,
    progress: null,
    lastCheckedAt: null,
    error: null,
    ...overrides
  }
}

/** StockFlow 1.1.0, about 90.9 MB. */
export const NEWER = {
  version: '1.1.0',
  name: 'StockFlow 1.1.0',
  notes: 'Faster reports.\r\n- Statements show the salesman.',
  size: 95_275_566
} as const
