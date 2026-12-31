import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

const segment = vi.hoisted(() => ({ value: null as string | null }))
vi.mock('next/navigation', () => ({ useSelectedLayoutSegment: () => segment.value }))

import { DeveloperShell, OpsShell } from './SidebarShell'
import { count, firstFocusable } from './testing'

afterEach(() => {
  segment.value = null
})

const shells = [
  { name: 'DeveloperShell', Shell: DeveloperShell, navLabel: 'Developer app', tone: 'bg-navy', first: 'Onboarding' },
  { name: 'OpsShell', Shell: OpsShell, navLabel: 'Nx Ops', tone: 'bg-ops', first: 'Vetting' },
] as const

describe.each(shells)('$name', ({ Shell, navLabel, tone, first }) => {
  const render = () => renderToStaticMarkup(<Shell>page body</Shell>)

  it('makes the skip link the first Tab stop, pointing at the one main region', () => {
    const html = render()
    expect(firstFocusable(html)).toMatch(/href="#content"/)
    expect(count(html, '<main')).toBe(1)
    expect(html).toMatch(/<main id="content" tabindex="-1"[^>]*>page body<\/main>/)
  })

  it('is the dark sidebar, with the peri focus ring for everything inside it', () => {
    const html = render()
    expect(html).toMatch(new RegExp(`<header class="[^"]*focus-ring-on-dark[^"]*${tone}`))
    expect(html).toContain(`aria-label="${navLabel}"`)
  })

  it(`marks ${first} current on the index`, () => {
    expect(render()).toMatch(new RegExp(`aria-current="page"[^>]*>${first}</a>`))
  })

  it('carries the dark Ask Scout launcher', () => {
    const html = render()
    expect(html).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*class="[^"]*focus-ring-on-dark/)
    expect(html).toContain('Ask Scout')
  })

  it('has no footer until it has a real destination', () => {
    const html = render()
    expect(html).not.toContain('Contact vetting')
    expect(html).not.toContain('mt-auto')
    expect(html).not.toContain('border-bg/12 pt-3.5')
  })
})

describe('DeveloperShell', () => {
  it('lists the developer nav with Earnings marked "Later", and marks the page being shown', () => {
    segment.value = 'credentials'
    const html = renderToStaticMarkup(<DeveloperShell>x</DeveloperShell>)
    for (const label of ['Onboarding', 'Opportunities', 'Profile', 'Credentials', 'Engagements']) {
      expect(html).toContain(label)
    }
    expect(html).toMatch(/>Earnings <span[^>]*>Later<\/span><\/a>/)
    expect(html).toMatch(/href="\/exchange\/shells\/developer\/credentials" aria-current="page"/)
  })
})

describe('OpsShell', () => {
  it('shows the "Nx Ops" label under the brand', () => {
    expect(renderToStaticMarkup(<OpsShell>x</OpsShell>)).toMatch(/>Nx Exchange<\/a><span class="label-app text-peri">Nx Ops<\/span>/)
  })
})

describe('a page below the first item', () => {
  it.each(shells)('$name keeps $first current', ({ Shell, first }) => {
    segment.value = first.toLowerCase()
    const html = renderToStaticMarkup(<Shell>x</Shell>)
    expect(html).toMatch(new RegExp(`aria-current="page"[^>]*>${first}</a>`))
    expect(count(html, 'aria-current="page"')).toBe(1)
  })
})
