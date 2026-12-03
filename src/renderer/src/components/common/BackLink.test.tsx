import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { BackLink } from './BackLink'

describe('BackLink', () => {
  it('is a solid button that says where it goes', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <BackLink to="/invoices" label="Invoice History" className="self-start" />
      </MemoryRouter>
    )
    expect(html).toMatch(/<a[^>]*href="\/invoices"[^>]*>.*Back to Invoice History<\/a>/)
    // The solid primary button, not the faint ghost one, and the caller's placement.
    expect(html).toMatch(/class="[^"]*bg-primary text-primary-foreground[^"]*self-start/)
    expect(html).not.toContain('hover:bg-accent dark:hover:bg-accent/50"')
  })

  it('takes a formatted label, such as an invoice number', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <BackLink to="/invoices/1" label={<span className="font-mono">INV-000001</span>} />
      </MemoryRouter>
    )
    expect(html).toContain('Back to <span class="font-mono">INV-000001</span>')
  })
})
