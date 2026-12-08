import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

// next/navigation's notFound() throws; model that so the layout's behaviour
// (render vs 404) can be asserted without a running server.
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND')
  },
}))
vi.mock('next/server', () => ({ connection: async () => {} }))

import RootLayout, { metadata } from './layout'

afterEach(() => vi.unstubAllEnvs())

describe('RootLayout and the exchange flag', () => {
  it('404s every route when the flag is off', async () => {
    vi.stubEnv('EXCHANGE_ENABLED', undefined)
    await expect(RootLayout({ children: null })).rejects.toThrow('NEXT_NOT_FOUND')
  })

  it('renders when the flag is on', async () => {
    vi.stubEnv('EXCHANGE_ENABLED', 'true')
    const tree = await RootLayout({ children: 'hello' })
    expect(tree.type).toBe('html')
  })

  it('shows the three entry points above the page when the flag is on', async () => {
    vi.stubEnv('EXCHANGE_ENABLED', 'true')
    const html = renderToStaticMarkup(await RootLayout({ children: 'hello' }))
    for (const label of ['Apply as a developer', 'Sign in', 'Post a brief']) {
      expect(html).toMatch(new RegExp(`<a href="/exchange"[^>]*>${label}</a>`))
    }
    expect(html.indexOf('Post a brief')).toBeLessThan(html.indexOf('hello'))
  })

  it('stays noindex either way', () => {
    expect(metadata.robots).toEqual({ index: false, follow: false })
  })
})
