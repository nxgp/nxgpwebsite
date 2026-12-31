import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { vetting } from '../../../home/content'
import { metadata as rootMetadata } from '../../layout'
import PublicLayout from '../layout'
import HowVettingWorks, { metadata } from './page'

vi.mock('next/navigation', () => ({ usePathname: () => '/trust' }))

const page = renderToStaticMarkup(<HowVettingWorks />)
const full = renderToStaticMarkup(
  <PublicLayout>
    <HowVettingWorks />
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

const section = (id: string) => page.match(new RegExp(`<section aria-labelledby="${id}".*?</section>`))?.[0] ?? ''
const listItems = (html: string) => [...html.matchAll(/<li\b[^>]*>(.*?)<\/li>/g)].map((m) => text(m[1]))

const stageTitles = [
  'Application',
  'ID and liveness',
  'AI-assisted screen',
  'Build challenge',
  'Live defense',
  'Certified',
]

describe('How vetting works page', () => {
  it('has one h1 and the headings in order, with no level skipped', () => {
    expect(headings).toEqual([
      { level: 1, text: 'Six stages to certification. A person makes the final decision.' },
      { level: 2, text: 'The six stages' },
      ...stageTitles.map((t) => ({ level: 3, text: t })),
      { level: 2, text: 'Where AI helps, and where people decide' },
      { level: 3, text: 'AI helps' },
      { level: 3, text: 'People at NXGP decide' },
      { level: 2, text: 'What the tiers and tool badges mean' },
      { level: 3, text: 'Verified Passed the ID check and skills screen' },
      { level: 3, text: 'Certified Completed all six stages' },
      { level: 3, text: 'Nx Core Proven on the Exchange' },
      { level: 3, text: 'Tool badges Current with a specific tool' },
      { level: 3, text: 'Staying listed' },
    ])
  })

  it('labels every section by its own heading', () => {
    const regions = [...page.matchAll(/<section aria-labelledby="([^"]+)"/g)].map((m) => m[1])
    expect(regions).toEqual(['intro-title', 'stages-title', 'decisions-title', 'badges-title'])
    for (const id of regions) expect(section(id)).toMatch(new RegExp(`<h[12] id="${id}"`))
    expect(page.match(/<(section|aside)\b/g)).toHaveLength(regions.length)
    expect(page).not.toContain('<main')
  })

  it('introduces the process', () => {
    expect(text(section('intro-title'))).toBe(
      'How vetting works Six stages to certification. A person makes the final decision. Every developer applies, ' +
        'then goes through five more stages, from an ID check to a live interview. Some early checks are automatic. ' +
        'A person at NXGP decides who is certified, and makes any decision to reject or remove a developer. Browse talent',
    )
  })

  it('lists the six stages in order, each with who decides and what the profile shows', () => {
    const list = section('stages-title').match(/<ol\b.*<\/ol>/)?.[0] ?? ''
    const items = [...list.matchAll(/<li\b[^>]*>(.*?)<\/li>/g)].map((m) => m[1])
    expect(items.map((item) => text(item.match(/<h3\b[^>]*>(.*?)<\/h3>/)?.[1] ?? ''))).toEqual(stageTitles)
    items.forEach((item, i) => {
      expect(item).toMatch(new RegExp(`<span aria-hidden="true"[^>]*>0${i + 1}</span>`))
      expect([...item.matchAll(/<dt\b[^>]*>(.*?)<\/dt>/g)].map((m) => m[1])).toEqual([
        'Who decides',
        'On the profile',
      ])
    })
    expect(items.map((item) => text(item.match(/<p\b[^>]*>(.*?)<\/p>/)?.[1] ?? ''))).toEqual([
      'Developers pick a track and share their résumé, work history and code. AI helps fill in the form.',
      'An ID document, a matching live selfie and a sanctions check, all before any test. We also check location.',
      'A skills test in their track. Coding agents are allowed and logged. We score the fundamentals and how they use AI.',
      'Ship a feature in a real repo against hidden tests. We also look at code quality, their own tests and a short design note.',
      'Explain their own code, and the trade-offs they made, to an NXGP engineer on camera.',
      'A reviewer at NXGP looks at all the evidence and decides whether to certify the developer.',
    ])
    expect(
      items.map((item) => [...item.matchAll(/<dd\b[^>]*>(.*?)<\/dd>/g)].map((m) => text(m[1]))),
    ).toEqual([
      ['Automatic checks, with spot checks by NXGP.', 'Work history'],
      ['Automatic checks. Anything flagged goes to a person at NXGP.', 'ID verified, location verified'],
      [
        'Scored automatically against a pass line. A person at NXGP makes any decision to reject.',
        'Skills and AI fluency scores',
      ],
      ['Hidden tests, plus a review by a person at NXGP.', 'Build challenge score'],
      ['An NXGP engineer.', 'Interviewed by NXGP, with a summary'],
      ["A person at NXGP. AI doesn't certify or reject anyone.", 'Tier badge and re-certification date'],
    ])
  })

  it('uses the home page step titles for stages 2 to 6', () => {
    const titles = headings.slice(2, 8).map((h) => h.text)
    expect(titles.slice(1)).toEqual(vetting.steps.map((step) => step.title))
  })

  it('separates what AI helps with from what people decide', () => {
    const html = section('decisions-title')
    expect(text(html)).toContain(
      "Some checks are automatic, such as scoring a test against a pass line. They can move a developer forward. They can't reject anyone.",
    )
    const lists = [...html.matchAll(/<ul\b[^>]*list-disc[^>]*>(.*?)<\/ul>/g)].map((m) => listItems(m[1]))
    expect(lists).toEqual([
      [
        'Fill in applications from a résumé and past work',
        'Draft interview notes and a summary of the evidence for reviewers',
        'Check that claims on a profile have a source',
        'Point out what a person should look at',
      ],
      [
        'Who is certified',
        'Any decision to reject or remove a developer',
        'Any decision to lower a tier, or to pause or remove a profile after a review',
        'The result of every live defense',
        'Whether a profile is ready for clients to see',
      ],
    ])
  })

  it('explains the three tiers, the tool badges and how to stay listed', () => {
    expect(listItems(section('badges-title'))).toEqual([
      "Verified Passed the ID check and skills screen Can go on to the build challenge. Not listed, so clients don't see them in search.",
      'Certified Completed all six stages Listed in search, with a Skill Passport that shows the evidence.',
      "Nx Core Proven on the Exchange A Certified developer with a record of paid work here, strong client reviews and no upheld disputes, who has signed NXGP's delivery standards. Can be chosen for NXGP-led work.",
      'Tool badges Current with a specific tool Earned by passing a practical task with that tool. A clear pass can earn the badge automatically, and a person reviews anything else. Badges expire, and developers retake the task to renew them.',
    ])
    expect(text(section('badges-title'))).toContain(
      "Staying listed Certification isn't permanent. Developers repeat the skills and liveness checks on a schedule. " +
        "If one is overdue, their profile is hidden from search automatically until it's done. Low ratings or an " +
        'upheld dispute lead to a review by a person at NXGP. Browse talent',
    )
  })

  it('has one primary button, in the intro, and a secondary one at the end', () => {
    // The primary variant is the only one filled with accent.
    const primary = [...full.matchAll(/<(a|button)\b[^>]*class="[^"]* bg-accent [^"]*"[^>]*>(.*?)<\/\1>/g)]
    expect(primary.map((m) => m[2])).toEqual(['Browse talent'])
    expect(section('intro-title')).toContain(primary[0][0])
    expect(section('badges-title')).toMatch(
      /<a href="\/exchange\/talent" class="[^"]* bg-surface [^"]*">Browse talent<\/a>/,
    )
  })

  it('links only to the allowed places, with no form or inert button', () => {
    const hrefs = [...full.matchAll(/\shref="([^"]*)"/g)].map((m) => m[1])
    expect([...new Set(hrefs)].sort()).toEqual(
      [
        '#content',
        '/exchange',
        '/exchange/talent',
        '/exchange/trust',
        'https://nxgp.io/',
        'https://nxgp.io/privacy',
      ].sort(),
    )
    expect(full).not.toContain('target=')
    expect(page).not.toMatch(/<(form|input|textarea|select|button)\b/)
    // The only button on the whole page is the header's Menu.
    expect([...full.matchAll(/<button\b[^>]*>(.*?)<\/button>/g)].map((m) => text(m[1]))).toEqual(['Menu'])
  })

  it('marks How vetting works as the current page', () => {
    expect([...full.matchAll(/aria-current="page"[^>]*>(.*?)<\/a>/g)].map((m) => m[1])).toEqual([
      'How vetting works',
    ])
  })
})

// What a person can read: the page without the hidden stage numbers, plus the search and social text.
const readable = [
  text(full.replace(/<span aria-hidden="true"[^>]*>\d+<\/span>/g, '')),
  metadata.title as string,
  metadata.description,
].join(' ')

// Each row: what is banned, its pattern, and samples that the pattern must catch.
const banned: [string, RegExp, string[]][] = [
  ['percentages', /%|\bper ?cent\b/i, ['12%', '12 percent', 'per cent']],
  ['figures used as ratings or counts', /\d/, ['rated 3']],
  [
    'durations',
    /\b(hour|day|week|month|minute|year)(s|ly)?\b/i,
    ['an hour', 'three days', 'a week', 'one month', 'a minute', 'a year', 'monthly'],
  ],
  ['guarantee', /guarantee/i, ['guaranteed']],
  ['Scout', /\bscout\b/i, ['Ask Scout']],
  ['"every decision"', /\bevery decision\b/i, ['every decision']],
]

describe('How vetting works copy', () => {
  it.each(banned)('has no %s', (_, pattern) => {
    expect(readable).not.toMatch(pattern)
  })

  it.each(banned)('has a pattern for %s that catches its samples', (_, pattern, samples) => {
    for (const sample of samples) expect(sample).toMatch(pattern)
  })

  it('allows the approved wording', () => {
    for (const allowed of ['Every developer', 'any decision to reject', 'The result of every live defense']) {
      for (const [, pattern] of banned) expect(allowed).not.toMatch(pattern)
    }
  })
})

describe('How vetting works metadata', () => {
  it('has the title, description and social tags with the home page image', () => {
    const title = 'How vetting works | Nx Exchange'
    const description =
      'The six stages developers go through before Nx Growth Partners lists them, where AI helps, what people decide, and what each tier and badge means.'
    const image = { url: 'https://nxgp.io/og.png', width: 1200, height: 630, alt: 'Nx Growth Partners logo' }
    expect(metadata.title).toBe(title)
    expect(metadata.description).toBe(description)
    expect(metadata.openGraph).toEqual({
      type: 'website',
      siteName: 'Nx Exchange',
      title,
      description,
      url: 'https://nxgp.io/exchange/trust',
      locale: 'en_US',
      images: [image],
    })
    expect(metadata.twitter).toEqual({ card: 'summary_large_image', title, description, images: [image] })
  })

  it('leaves robots to the root layout, which keeps the page out of search', () => {
    expect(metadata.robots).toBeUndefined()
    expect(rootMetadata.robots).toEqual({ index: false, follow: false })
  })
})
