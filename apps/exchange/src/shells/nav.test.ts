import { describe, expect, it } from 'vitest'
import { SHELLS, findPage, navItemsFor, pageHref } from './nav'

describe('shell navigation', () => {
  it('lists the nav items from board 22, in order', () => {
    expect(SHELLS.client.items.map((i) => i.label)).toEqual(['Home', 'Talent', 'Software', 'How vetting works'])
    expect(SHELLS.developer.items.map((i) => i.label)).toEqual([
      'Onboarding',
      'Opportunities',
      'Profile',
      'Credentials',
      'Engagements',
      'Earnings',
    ])
    expect(SHELLS.ops.items.map((i) => i.label)).toEqual([
      'Vetting',
      'Profile review',
      'Briefs and shortlists',
      'Placements',
      'Trust and safety',
    ])
  })

  it('marks Earnings "Later" in the developer sidebar, as on board 07', () => {
    expect(SHELLS.developer.items.find((i) => i.slug === 'earnings')?.meta).toBe('Later')
  })

  it('keeps every page under its own /exchange/shells/<kind> base, with unique slugs', () => {
    for (const [kind, shell] of Object.entries(SHELLS)) {
      expect(shell.base).toBe(`/exchange/shells/${kind}`)
      const slugs = [...shell.items, ...(shell.extraPages ?? [])].map((p) => p.slug)
      expect(new Set(slugs).size).toBe(slugs.length)
      for (const slug of slugs) expect(slug).toMatch(/^[a-z]+(-[a-z]+)*$/)
    }
  })

  it('puts the first item at the base URL and the others under it', () => {
    expect(pageHref('developer', 'onboarding')).toBe('/exchange/shells/developer')
    expect(pageHref('developer', 'opportunities')).toBe('/exchange/shells/developer/opportunities')
    expect(pageHref('client', 'new-brief')).toBe('/exchange/shells/client/new-brief')
  })

  it('links Talent in the nav to its real route, and leaves the preview page URL alone', () => {
    expect(navItemsFor('client', 'talent').map((i) => i.href)).toEqual([
      '/exchange/shells/client',
      '/exchange/talent',
      '/exchange/shells/client/software',
      '/exchange/shells/client/how-vetting-works',
    ])
    expect(pageHref('client', 'talent')).toBe('/exchange/shells/client/talent')
    expect(findPage('client', 'talent')?.label).toBe('Talent')
  })

  it('finds the page for a segment: null is the first item, the first slug is not a second URL', () => {
    expect(findPage('ops', null)?.label).toBe('Vetting')
    expect(findPage('ops', 'placements')?.label).toBe('Placements')
    expect(findPage('ops', 'vetting')).toBeUndefined()
    expect(findPage('client', 'new-brief')?.label).toBe('New brief')
    expect(findPage('developer', 'new-brief')).toBeUndefined()
    expect(findPage('developer', 'nope')).toBeUndefined()
  })

  it('marks exactly one nav item current, or none for a page outside the nav', () => {
    expect(navItemsFor('developer', 'profile').filter((i) => i.current).map((i) => i.label)).toEqual(['Profile'])
    expect(navItemsFor('client', 'new-brief').some((i) => i.current)).toBe(false)
  })
})
