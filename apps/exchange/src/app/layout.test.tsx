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

  it('leaves the entry points to the public pages, so the app shells do not get them', async () => {
    vi.stubEnv('EXCHANGE_ENABLED', 'true')
    const html = renderToStaticMarkup(await RootLayout({ children: 'hello' }))
    expect(html).toContain('hello')
    expect(html).not.toContain('Apply as a developer')
  })

  it('stays noindex either way', () => {
    expect(metadata.robots).toEqual({ index: false, follow: false })
  })
})
