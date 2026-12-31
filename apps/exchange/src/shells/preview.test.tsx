import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND')
  },
}))

import ClientIndex from '../app/shells/client/page'
import ClientGuard from '../app/shells/client/[page]/layout'
import DeveloperGuard from '../app/shells/developer/[page]/layout'
import OpsGuard from '../app/shells/ops/[page]/layout'
import DeveloperItem from '../app/shells/developer/[page]/page'
import { PreviewPage, parseState } from './preview'
import { count } from './testing'

describe('parseState', () => {
  it('reads empty, loading and error, and falls back to empty', () => {
    expect(parseState('loading')).toBe('loading')
    expect(parseState('error')).toBe('error')
    expect(parseState(['error', 'loading'])).toBe('error')
    expect(parseState(undefined)).toBe('empty')
    expect(parseState('<script>')).toBe('empty')
  })
})

describe('PreviewPage', () => {
  it('has one h1, the page name, and the empty state by default', () => {
    const html = renderToStaticMarkup(<PreviewPage kind="developer" slug="opportunities" state="empty" />)
    expect(count(html, '<h1')).toBe(1)
    expect(html).toMatch(/<h1[^>]*>Opportunities<\/h1>/)
    expect(html).toContain('Nothing here yet')
  })

  // Every placeholder sub-page leads back to its shell's first page; the index has no button,
  // since a link to the page you're on goes nowhere.
  it.each([
    ['client', 'talent', 'Home', '/exchange/shells/client'],
    ['client', 'new-brief', 'Home', '/exchange/shells/client'],
    ['developer', 'opportunities', 'Onboarding', '/exchange/shells/developer'],
    ['developer', 'earnings', 'Onboarding', '/exchange/shells/developer'],
    ['ops', 'placements', 'Vetting', '/exchange/shells/ops'],
    ['ops', 'trust-and-safety', 'Vetting', '/exchange/shells/ops'],
  ] as const)('%s/%s: the empty state links back to %s at %s', (kind, slug, label, href) => {
    const html = renderToStaticMarkup(<PreviewPage kind={kind} slug={slug} state="empty" />)
    expect(count(html, '>Back to ')).toBe(1)
    expect(html).toMatch(new RegExp(`<a [^>]*href="${href}"[^>]*>Back to ${label}</a>`))
    expect(html).not.toContain('>Go to ')
  })

  it.each(['client', 'developer', 'ops'] as const)('%s index: the empty state has no action button', (kind) => {
    const html = renderToStaticMarkup(<PreviewPage kind={kind} slug={null} state="empty" />)
    expect(html).toContain('Nothing here yet')
    expect(html).not.toContain('>Back to ')
    expect(html).not.toContain('>Go to ')
    // The only links on the page are the three preview-state links.
    expect(count(html, '<a ')).toBe(3)
  })

  it('shows the loading state', () => {
    const html = renderToStaticMarkup(<PreviewPage kind="ops" slug="placements" state="loading" />)
    expect(html).toContain('role="status"')
    expect(html).toContain('animate-pulse')
    expect(html).not.toContain('Nothing here yet')
  })

  it('shows the error state inline, with Try again back to the page', () => {
    const html = renderToStaticMarkup(<PreviewPage kind="client" slug={null} state="error" />)
    expect(html).toContain('This page didn&#x27;t load')
    expect(html).toMatch(/<a [^>]*href="\/exchange\/shells\/client"[^>]*>Try again<\/a>/)
  })

  it('uses the bar header on Nx Ops pages and the stacked header elsewhere', () => {
    expect(renderToStaticMarkup(<PreviewPage kind="ops" slug={null} state="empty" />)).toMatch(/<h1 class="[^"]*text-app-h2/)
    expect(renderToStaticMarkup(<PreviewPage kind="client" slug={null} state="empty" />)).toMatch(/<h1 class="[^"]*text-app-h1/)
  })

  it('links to the three states, marking the one shown', () => {
    const html = renderToStaticMarkup(<PreviewPage kind="client" slug="talent" state="loading" />)
    expect(html).toContain('aria-label="Preview states"')
    expect(html).toMatch(/href="\/exchange\/shells\/client\/talent"[^>]*>Empty</)
    expect(html).toMatch(/href="\/exchange\/shells\/client\/talent\?state=loading" aria-current="true"[^>]*>Loading</)
    expect(html).toMatch(/href="\/exchange\/shells\/client\/talent\?state=error"[^>]*>Error</)
  })

  it('404s an unknown slug, the first item under its own slug, and another shell’s page', () => {
    expect(() => PreviewPage({ kind: 'developer', slug: 'nope', state: 'empty' })).toThrow('NEXT_NOT_FOUND')
    expect(() => PreviewPage({ kind: 'developer', slug: 'onboarding', state: 'empty' })).toThrow('NEXT_NOT_FOUND')
    expect(() => PreviewPage({ kind: 'ops', slug: 'new-brief', state: 'empty' })).toThrow('NEXT_NOT_FOUND')
  })
})

describe('preview routes', () => {
  it('index page reads ?state', async () => {
    const tree = await ClientIndex({ searchParams: Promise.resolve({ state: 'error' }) })
    expect(renderToStaticMarkup(tree)).toContain('This page didn&#x27;t load')
  })

  it('[page] route passes the slug and 404s an unknown one', async () => {
    const tree = await DeveloperItem({
      params: Promise.resolve({ page: 'earnings' }),
      searchParams: Promise.resolve({}),
    })
    expect(renderToStaticMarkup(tree)).toMatch(/<h1[^>]*>Earnings<\/h1>/)
    const unknown = await DeveloperItem({ params: Promise.resolve({ page: 'nope' }), searchParams: Promise.resolve({}) })
    expect(() => renderToStaticMarkup(unknown)).toThrow('NEXT_NOT_FOUND')
  })
})

describe('[page] layouts', () => {
  // They reject an unknown page before anything streams, so the response is a real 404 (the
  // built server is checked too, by scripts/check-flag.mjs).
  it.each([
    ['client', ClientGuard, 'talent', 'onboarding'],
    ['developer', DeveloperGuard, 'earnings', 'new-brief'],
    ['ops', OpsGuard, 'placements', 'vetting'],
  ] as const)('%s: passes its own pages through and 404s anything else', async (_kind, Guard, known, unknown) => {
    expect(await Guard({ children: 'page', params: Promise.resolve({ page: known }) })).toBe('page')
    await expect(Guard({ children: 'page', params: Promise.resolve({ page: unknown }) })).rejects.toThrow(
      'NEXT_NOT_FOUND',
    )
  })
})
