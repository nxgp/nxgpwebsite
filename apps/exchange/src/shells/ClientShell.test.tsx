import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

const segment = vi.hoisted(() => ({ value: null as string | null }))
vi.mock('next/navigation', () => ({ useSelectedLayoutSegment: () => segment.value }))

import { ClientShell } from './ClientShell'
import { count, firstFocusable } from './testing'

afterEach(() => {
  segment.value = null
})

const render = () => renderToStaticMarkup(<ClientShell>page body</ClientShell>)

describe('ClientShell', () => {
  it('makes the skip link the first Tab stop, pointing at the one main region', () => {
    const html = render()
    expect(firstFocusable(html)).toMatch(/href="#content"/)
    expect(html).toContain('Skip to content')
    expect(count(html, '<main')).toBe(1)
    expect(html).toMatch(/<main id="content" tabindex="-1"[^>]*>page body<\/main>/)
  })

  it('has the top header with the client nav and a text brand', () => {
    const html = render()
    expect(html).toContain('aria-label="Exchange"')
    for (const label of ['Home', 'Talent', 'Software', 'How vetting works']) expect(html).toContain(`>${label}</a>`)
    expect(html).toMatch(/<a href="\/exchange\/shells\/client"[^>]*>Nx Exchange<\/a>/)
  })

  it('marks Home current on the index and Talent current on /talent', () => {
    expect(render()).toMatch(/<a href="\/exchange\/shells\/client" aria-current="page"[^>]*>Home<\/a>/)
    segment.value = 'talent'
    const html = render()
    expect(html).toMatch(/<a href="\/exchange\/shells\/client\/talent" aria-current="page"[^>]*>Talent<\/a>/)
    expect(count(html, 'aria-current="page"')).toBe(1)
  })

  it('carries the Ask Scout launcher, which opens a dialog about the current page', () => {
    segment.value = 'software'
    const html = render()
    expect(html).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*>/)
    expect(html).toContain('Ask Scout')
    expect(html).toMatch(/<dialog[^>]*aria-labelledby/)
    expect(html).toContain('Looking at: <strong class="font-medium text-navy">Software</strong>')
  })

  it('links "New brief" to its placeholder page, and marks no nav item current there', () => {
    segment.value = 'new-brief'
    const html = render()
    expect(html).toMatch(/<a [^>]*href="\/exchange\/shells\/client\/new-brief"[^>]*>New brief<\/a>/)
    expect(html).not.toContain('aria-current="page"')
  })
})
