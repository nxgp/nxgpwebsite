import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import PublicLayout from './layout'

const html = renderToStaticMarkup(<PublicLayout>hello</PublicLayout>)

describe('PublicLayout', () => {
  it('shows the three entry points above the page', () => {
    for (const label of ['Apply as a developer', 'Sign in', 'Post a brief']) {
      expect(html).toMatch(new RegExp(`<a href="/exchange"[^>]*>${label}</a>`))
    }
    expect(html.indexOf('Post a brief')).toBeLessThan(html.indexOf('hello'))
  })

  it('starts with the skip link and wraps the page in the one main region', () => {
    expect(html.match(/<(a|button|input)\b[^>]*>/)?.[0]).toContain('href="#content"')
    expect(html.match(/<main\b/g)).toHaveLength(1)
    expect(html).toContain('<main id="content" tabindex="-1">hello</main>')
  })

  it('names the Talent nav', () => {
    expect(html).toMatch(/<nav aria-label="Exchange"[^>]*><a href="\/exchange\/talent"[^>]*>Talent<\/a>/)
  })

  it('has How vetting works after Talent, not marked as current here', () => {
    expect(html).toMatch(/>Talent<\/a><a href="\/exchange\/trust"[^>]*>How vetting works<\/a><\/nav>/)
    expect(html).not.toContain('aria-current')
  })

  it.each(['header', 'footer'])('puts the logo in the named home link of the %s', (tag) => {
    const slice = html.slice(html.indexOf(`<${tag}`), html.indexOf(`</${tag}>`))
    expect(slice).toMatch(
      /<a href="\/exchange" aria-label="[^"]*Nx Exchange home"[^>]*><svg viewBox="0 0 130\.17 28"[^>]*aria-hidden="true"/,
    )
  })

  it('has a footer with Talent, How vetting works, nxgp.io and Privacy, and none of the entry points', () => {
    const foot = html.slice(html.indexOf('<footer'))
    const links = [...foot.matchAll(/<a href="([^"]*)"/g)].map((m) => m[1])
    expect(links).toEqual([
      '/exchange',
      '/exchange/talent',
      '/exchange/trust',
      'https://nxgp.io/',
      'https://nxgp.io/privacy',
    ])
    expect(foot).not.toContain('Post a brief')
  })
})
