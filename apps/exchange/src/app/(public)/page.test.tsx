import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { metadata as rootMetadata } from '../layout'
import PublicLayout from './layout'
import Home, { metadata } from './page'

const page = renderToStaticMarkup(<Home />)
const full = renderToStaticMarkup(
  <PublicLayout>
    <Home />
  </PublicLayout>,
)

const text = (html: string) =>
  html
    .replace(/<!--.*?-->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()

const headings = [...full.matchAll(/<(h[1-6])\b[^>]*>(.*?)<\/\1>/g)].map((m) => ({
  level: Number(m[1][1]),
  text: text(m[2]),
}))

const examples = [
  'React Native developer for a patient app',
  'Data engineer who knows dbt',
  'Next.js and TypeScript developer',
  'Terraform and AWS engineer',
]

describe('Exchange home page', () => {
  it('has one h1 and the headings in order, with no level skipped', () => {
    expect(headings.filter((h) => h.level === 1)).toEqual([
      { level: 1, text: 'Vetted contract developers. Backed by NXGP.' },
    ])
    expect(headings.filter((h) => h.level === 2).map((h) => h.text)).toEqual([
      'Example shortlist',
      'Hire developers, buy software, or let NXGP run it.',
      'After the application, five steps before anyone is listed',
      'Evidence behind every developer.',
    ])
    expect(headings[0].level).toBe(1)
    headings.slice(1).forEach((h, i) => expect(h.level - headings[i].level).toBeLessThanOrEqual(1))
  })

  it('labels every section and the aside by its own heading', () => {
    const regions = [...page.matchAll(/<(?:section|aside) aria-labelledby="([^"]+)"/g)].map((m) => m[1])
    expect(regions).toEqual(['hero-title', 'example-shortlist', 'ways-title', 'vetting-title', 'trust-title'])
    for (const id of regions) expect(page).toMatch(new RegExp(`<h[12] id="${id}"`))
    expect(page.match(/<(section|aside)\b/g)).toHaveLength(regions.length)
    expect(page).not.toContain('<main')
  })

  it('shows the sections and their copy', () => {
    const t = text(page)
    for (const copy of [
      'Nx Exchange · by Nx Growth Partners',
      'Tell us who you need and browse senior developers. Each one has test results, a build challenge and an NXGP interview behind them.',
      'Invented people, shown as an example.',
      'Three ways to buy',
      'Hire a contract developer',
      'Have NXGP run it',
      'Not open yet',
      'Reviews from paid work only',
      'Every badge shows its evidence',
      'People make the decisions',
    ]) {
      expect(t).toContain(copy)
    }
    for (const name of ['Maya R.', 'Tomás V.', 'Ade O.']) expect(t).toContain(name)
    expect(page.match(/<ol\b.*?<\/ol>/)?.[0].match(/<li\b/g)).toHaveLength(5)
  })

  it('links from the five steps to the page with all six stages', () => {
    const section = page.match(/<section aria-labelledby="vetting-title".*?<\/section>/)?.[0] ?? ''
    expect(section).toMatch(/<\/ol>.*<a href="\/exchange\/trust"[^>]*>See all six stages, including the application/)
  })

  it('shows exactly the invented shortlist, with no rate or time', () => {
    expect(text(page.match(/<aside\b.*?<\/aside>/)?.[0] ?? '')).toBe(
      'Example shortlist Example MR Maya R. React Native Nx Core TV Tomás V. React Native Nx Core ' +
        'AO Ade O. Full-stack mobile Certified Invented people, shown as an example.',
    )
  })

  it('searches talent with a GET form', () => {
    const form = page.match(/<form\b[^>]*>/)?.[0] ?? ''
    for (const attr of ['role="search"', 'method="get"', 'action="/exchange/talent"']) expect(form).toContain(attr)
    const input = page.match(/<input\b[^>]*>/)?.[0] ?? ''
    for (const attr of ['name="q"', 'type="search"', 'maxLength="200"', 'autoComplete="off"']) {
      expect(input.toLowerCase()).toContain(attr.toLowerCase())
    }
    expect(input).not.toContain('value=')
    const id = input.match(/ id="([^"]+)"/)?.[1]
    expect(page).toContain(`<label for="${id}"`)
    expect(page).toContain('Who are you looking for?')
    expect(page).toMatch(/<button type="submit"[^>]*>Find developers<\/button>/)
  })

  it('has exactly one primary button, the search submit', () => {
    // The primary variant is the only one filled with accent.
    const primary = [...full.matchAll(/<(a|button)\b[^>]*class="[^"]* bg-accent [^"]*"[^>]*>/g)]
    expect(primary).toHaveLength(1)
    expect(primary[0][0]).toContain('type="submit"')
  })

  it('links only to the allowed places', () => {
    const hrefs = [...full.matchAll(/\shref="([^"]*)"/g)].map((m) => m[1])
    const allowed = [
      '#content',
      '/exchange',
      '/exchange/talent',
      '/exchange/trust',
      ...examples.map((q) => `/exchange/talent?q=${encodeURIComponent(q)}`),
      'https://nxgp.io/',
      'https://nxgp.io/discuss-a-project',
      'https://nxgp.io/privacy',
    ]
    expect([...new Set(hrefs)].sort()).toEqual([...allowed].sort())
    expect(full).not.toContain('target=')
  })

  it('sends the links that leave the app to absolute URLs, never under the base path', () => {
    expect(full).toMatch(/<a href="https:\/\/nxgp\.io\/discuss-a-project"[^>]*>Talk to NXGP/)
    expect(full).toMatch(/<a href="https:\/\/nxgp\.io\/privacy"[^>]*>Privacy</)
    expect(full).toMatch(/<a href="https:\/\/nxgp\.io\/"[^>]*>nxgp\.io</)
    expect(full).not.toContain('/exchange/discuss-a-project')
    expect(full).not.toContain('/exchange/privacy')
  })

  it('gives the software card no link', () => {
    const card = page.match(/<li[^>]*>(?:(?!<\/li>).)*Buy certified AI.*?<\/li>/)?.[0] ?? ''
    expect(card).toContain('Not open yet')
    expect(card).not.toMatch(/<a\b|<button\b|href=/)
  })

  it('makes no promise and names nothing that is not built', () => {
    const t = `${text(full)} ${metadata.title as string} ${metadata.description}`
    expect(t).not.toContain('$')
    expect(t).not.toMatch(/(\d+|one|two|three|four|five|forty-eight)[\s-]*(hour|day|week)s?\b/i)
    for (const banned of [
      /guarantee/i,
      /refund/i,
      /\bscout\b/i,
      /coming soon/i,
      /\bper hour\b|\/h\b/i,
      /money back|\breplace(d|ment)?\b/i,
      /\bfortnight\b/i,
      /\b(hours?|days?|weeks?)\b/i,
    ]) {
      expect(t).not.toMatch(banned)
    }
    expect(t.match(/certified ai/gi)).toHaveLength(1)
    expect(headings).toContainEqual({ level: 3, text: 'Buy certified AI' })
  })
})

describe('Exchange home metadata', () => {
  it('has the title, description and social tags with an absolute image', () => {
    const description =
      'Find senior contract developers vetted by Nx Growth Partners through ID checks, skills tests, a build challenge and a live interview.'
    const image = { url: 'https://nxgp.io/og.png', width: 1200, height: 630, alt: 'Nx Growth Partners logo' }
    expect(metadata.title).toBe('Nx Exchange | Vetted contract developers')
    expect(metadata.description).toBe(description)
    expect(metadata.openGraph).toMatchObject({
      type: 'website',
      siteName: 'Nx Exchange',
      url: 'https://nxgp.io/exchange',
      locale: 'en_US',
      images: [image],
    })
    expect(metadata.twitter).toMatchObject({ card: 'summary_large_image', images: [image] })
  })

  it('leaves robots to the root layout, which keeps the page out of search', () => {
    expect(metadata.robots).toBeUndefined()
    expect(rootMetadata.robots).toEqual({ index: false, follow: false })
  })
})
