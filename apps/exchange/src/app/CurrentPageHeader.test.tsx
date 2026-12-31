import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const usePathname = vi.hoisted(() => vi.fn<() => string | null>())
vi.mock('next/navigation', () => ({ usePathname }))

import { ExchangeHeader } from './ExchangeHeader'

// Each link with aria-current, as [href, value, text].
const current = () =>
  [...renderToStaticMarkup(<ExchangeHeader />).matchAll(/<a href="([^"]*)" aria-current="([^"]*)"[^>]*>(.*?)<\/a>/g)].map(
    (m) => m.slice(1),
  )

beforeEach(() => usePathname.mockReset())

describe('public header current page', () => {
  it('marks only How vetting works on /trust, which usePathname gives without the base path', () => {
    usePathname.mockReturnValue('/trust')
    expect(current()).toEqual([['/exchange/trust', 'page', 'How vetting works']])
    expect(renderToStaticMarkup(<ExchangeHeader />).match(/aria-current/g)).toHaveLength(1)
  })

  it.each(['/', '/talent', '/exchange/trust', null])('marks nothing when the path is %s', (path) => {
    usePathname.mockReturnValue(path)
    expect(renderToStaticMarkup(<ExchangeHeader />)).not.toContain('aria-current')
  })
})
