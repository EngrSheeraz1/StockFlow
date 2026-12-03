import { describe, expect, it, vi } from 'vitest'
import { fail, ok } from '@shared/types/result'
import type { UpdateState } from '@shared/updates'
import { createUpdateActions, type UpdatesApi } from './update-actions'
import { NEWER, updateState } from './updates-test-data'

function api(answer: UpdateState): UpdatesApi & Record<keyof UpdatesApi, ReturnType<typeof vi.fn>> {
  return {
    check: vi.fn(async () => ok(answer)),
    download: vi.fn(async () => ok(answer)),
    cancelDownload: vi.fn(async () => ok(answer)),
    install: vi.fn(async () => ok(answer))
  }
}

describe('createUpdateActions', () => {
  it('sends each action with no input and shows the state that comes back', async () => {
    const answer = updateState({ phase: 'AVAILABLE', update: NEWER })
    const updates = api(answer)
    const shown: UpdateState[] = []
    const actions = createUpdateActions(updates, (state) => shown.push(state), { error: vi.fn() })
    for (const action of ['check', 'download', 'cancelDownload', 'install'] as const) {
      await expect(actions[action]()).resolves.toBe(true)
      expect(updates[action]).toHaveBeenCalledWith()
    }
    expect(shown).toEqual([answer, answer, answer, answer])
  })

  it('shows a refusal as a message and keeps the state', async () => {
    const updates = api(updateState())
    updates.install.mockResolvedValueOnce(
      fail({ code: 'FORBIDDEN_STATE', message: 'The update is not ready to install.' })
    )
    const onState = vi.fn()
    const notify = { error: vi.fn() }
    await expect(createUpdateActions(updates, onState, notify).install()).resolves.toBe(false)
    expect(notify.error).toHaveBeenCalledWith('The update is not ready to install.')
    expect(onState).not.toHaveBeenCalled()
  })

  it('shows a failed call without its technical detail', async () => {
    const updates = api(updateState())
    updates.check.mockRejectedValueOnce(new Error('IPC channel closed'))
    const notify = { error: vi.fn() }
    await createUpdateActions(updates, vi.fn(), notify).check()
    expect(notify.error).toHaveBeenCalledWith('The request could not be completed.')
  })
})
