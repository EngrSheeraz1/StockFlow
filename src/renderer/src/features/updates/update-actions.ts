import type { StockFlowApi } from '@shared/ipc-contract'
import type { UpdateState } from '@shared/updates'
import { unwrap } from '@renderer/lib/api'

export type UpdateAction = 'check' | 'download' | 'cancelDownload' | 'install'

/** The update calls of `window.api` (none of them takes input). */
export type UpdatesApi = Pick<StockFlowApi['updates'], UpdateAction>

/**
 * The buttons of Settings → Updates. Each sends its call and shows the state the main process answers with; a refusal
 * (for example Restart & Install while nothing is ready) is shown as a message. Each resolves to true on success.
 */
export function createUpdateActions(
  api: UpdatesApi,
  onState: (state: UpdateState) => void,
  notify: { error(message: string): void }
): Record<UpdateAction, () => Promise<boolean>> {
  const run = (action: UpdateAction) => async (): Promise<boolean> => {
    try {
      onState(await unwrap(api[action]()))
      return true
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'The request could not be completed.')
      return false
    }
  }
  return {
    check: run('check'),
    download: run('download'),
    cancelDownload: run('cancelDownload'),
    install: run('install')
  }
}
