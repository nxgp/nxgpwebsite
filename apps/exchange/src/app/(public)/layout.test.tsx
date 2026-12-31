import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import PublicLayout from './layout'

describe('PublicLayout', () => {
  it('shows the three entry points above the page', () => {
    const html = renderToStaticMarkup(<PublicLayout>hello</PublicLayout>)
    for (const label of ['Apply as a developer', 'Sign in', 'Post a brief']) {
      expect(html).toMatch(new RegExp(`<a href="/exchange"[^>]*>${label}</a>`))
    }
    expect(html.indexOf('Post a brief')).toBeLessThan(html.indexOf('hello'))
  })
})
