import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import type { UpdateState } from '@shared/updates'
import { RestartInstallConfirmation } from './RestartInstallDialog'
import { UpdateLink } from './UpdateIndicator'
import { UpdatesCardView, type UpdatesCardViewProps } from './UpdatesCard'
import { NEWER, updateState } from './updates-test-data'

const noop = (): void => undefined

function card(
  state: UpdateState | undefined,
  overrides: Partial<UpdatesCardViewProps> = {}
): string {
  return renderToStaticMarkup(
    <UpdatesCardView
      state={state}
      loadError={null}
      pending={null}
      onCheck={noop}
      onDownload={noop}
      onCancel={noop}
      onRestartInstall={noop}
      {...overrides}
    />
  )
}

function text(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The buttons' labels, and whether each is disabled. */
function buttons(html: string): string[] {
  return [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(
    ([, attributes, label]) =>
      `${text(label)}${/\sdisabled=""/.test(attributes) ? ' (disabled)' : ''}`
  )
}

describe('Settings → Updates', () => {
  it('shows the version and, in development, that updates are off', () => {
    const html = card(updateState({ enabled: false }))
    expect(text(html)).toContain('Updates')
    expect(text(html)).toContain('Current version 1.0.0')
    expect(text(html)).toContain('Updates are checked only in the installed StockFlow.')
    expect(buttons(html)).toEqual([])
  })

  it('offers Check for Updates before the first check', () => {
    const html = card(updateState())
    expect(text(html)).toContain('StockFlow has not checked for updates yet.')
    expect(text(html)).toContain('Last checked Not yet')
    expect(buttons(html)).toEqual(['Check for Updates'])
  })

  it('disables the button while checking', () => {
    expect(buttons(card(updateState({ phase: 'CHECKING' })))).toEqual(['Checking… (disabled)'])
    expect(buttons(card(updateState(), { pending: 'check' }))).toEqual(['Checking… (disabled)'])
  })

  it('says when StockFlow is up to date', () => {
    const html = card(
      updateState({ phase: 'UP_TO_DATE', lastCheckedAt: '2026-10-01T09:30:00.000Z' })
    )
    expect(text(html)).toContain('StockFlow is up to date.')
    expect(text(html)).not.toContain('Not yet')
    expect(buttons(html)).toEqual(['Check for Updates'])
  })

  it('shows a newer version with its notes and size, and Download Update', () => {
    const html = card(updateState({ phase: 'AVAILABLE', update: NEWER }))
    const shown = text(html)
    expect(shown).toContain('StockFlow 1.1.0 is available.')
    expect(shown).toContain('StockFlow 1.1.0')
    expect(shown).toContain('Size 90.9 MB')
    expect(shown).toContain('Faster reports. - Statements show the salesman.')
    expect(buttons(html)).toEqual(['Download Update', 'Check for Updates'])
    // Never installs by itself: there is no install button before the download.
    expect(shown).not.toContain('Restart & Install')
  })

  it('shows release notes as text, never as HTML', () => {
    const html = card(
      updateState({
        phase: 'AVAILABLE',
        update: { ...NEWER, notes: '<img src=x onerror=alert(1)>' }
      })
    )
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })

  it('shows the download progress and Cancel Download', () => {
    const html = card(
      updateState({
        phase: 'DOWNLOADING',
        update: NEWER,
        progress: { receivedBytes: 42_000_000, totalBytes: NEWER.size }
      })
    )
    expect(text(html)).toContain('Downloading StockFlow 1.1.0… 44%')
    expect(text(html)).toContain('40.1 MB of 90.9 MB')
    expect(html).toContain('role="progressbar"')
    expect(html).toContain('aria-valuenow="44"')
    expect(buttons(html)).toEqual(['Cancel Download'])
  })

  it('offers Restart & Install only once the installer is verified', () => {
    const html = card(updateState({ phase: 'READY', update: NEWER }))
    expect(text(html)).toContain(
      'StockFlow 1.1.0 is downloaded and verified. Restart StockFlow to install it.'
    )
    expect(buttons(html)).toEqual(['Restart & Install', 'Check for Updates'])
  })

  it('says why Restart & Install did not go ahead, and offers it again', () => {
    const message =
      'StockFlow could not check the downloaded update, so nothing was installed. Wait a moment, then click Restart & Install again.'
    const html = card(
      updateState({ phase: 'READY', update: NEWER, error: { code: 'INSTALL_FAILED', message } })
    )
    expect(html).toContain('role="alert"')
    expect(text(html).split(message)).toHaveLength(2)
    expect(buttons(html)).toEqual(['Restart & Install', 'Check for Updates'])
  })

  it('shows no buttons while StockFlow closes to install', () => {
    const html = card(updateState({ phase: 'INSTALLING', update: NEWER }))
    expect(text(html)).toContain('StockFlow is closing to install the update…')
    expect(buttons(html)).toEqual([])
  })

  it('shows the last failure in plain words, once', () => {
    const message =
      'The downloaded update did not pass the security check, so it was deleted. Try downloading it again.'
    const html = card(
      updateState({ phase: 'AVAILABLE', update: NEWER, error: { code: 'VERIFY_FAILED', message } })
    )
    expect(text(html)).toContain(message)
    const failedCheck =
      'StockFlow could not check for updates. Check the internet connection and try again.'
    const first = text(
      card(
        updateState({
          lastCheckedAt: '2026-10-01T09:30:00.000Z',
          error: { code: 'CHECK_FAILED', message: failedCheck }
        })
      )
    )
    expect(first.split(failedCheck)).toHaveLength(2)
  })

  it('shows a state that could not be read', () => {
    expect(text(card(undefined, { loadError: 'The request could not be completed.' }))).toContain(
      'The request could not be completed.'
    )
    expect(text(card(undefined))).toContain('Loading…')
  })
})

describe('the Restart & Install question', () => {
  it('says what happens and asks before closing', () => {
    const html = renderToStaticMarkup(
      <RestartInstallConfirmation installing={false} onCancel={noop} onConfirm={noop} />
    )
    expect(buttons(html)).toEqual(['Cancel', 'Restart & Install'])
    const busy = renderToStaticMarkup(
      <RestartInstallConfirmation installing onCancel={noop} onConfirm={noop} />
    )
    expect(buttons(busy)).toEqual(['Cancel (disabled)', 'Closing StockFlow… (disabled)'])
  })
})

describe('the top bar update link', () => {
  function link(state: UpdateState | undefined): string {
    return renderToStaticMarkup(
      <MemoryRouter>
        <UpdateLink state={state} />
      </MemoryRouter>
    )
  }

  it('appears only while an update is on offer or under way, and opens Settings', () => {
    expect(link(undefined)).toBe('')
    expect(link(updateState({ phase: 'UP_TO_DATE' }))).toBe('')
    const html = link(updateState({ phase: 'AVAILABLE', update: NEWER }))
    expect(text(html)).toBe('Update 1.1.0 available')
    expect(html).toContain('href="/settings"')
    expect(text(link(updateState({ phase: 'READY', update: NEWER })))).toBe(
      'Update ready to install'
    )
  })
})
