import 'server-only'
import { MATCHABLE_TIERS } from '../lib/matching/rules'
import { BADGE_ALIASES, SKILL_ALIASES, TRACK_ALIASES } from './aliases'
import { sharedMinutes } from './hours'
import { hasRateError } from './query'
import { readDetails } from './unapplied'
import {
  AVAILABILITY,
  BADGES,
  LISTED_TIERS,
  SKILLS,
  TRACKS,
  type BadgeId,
  type SkillId,
  type TalentMatch,
  type TalentProfile,
  type TalentQuery,
  type TrackId,
} from './types'

// Keyword search, filtering, ranking and each card's "Matches:" line. Pure: the caller passes
// the profiles and `now`.

type Term =
  | { kind: 'skill'; id: SkillId }
  | { kind: 'badge'; id: BadgeId }
  | { kind: 'track'; id: TrackId }

/** Straight apostrophes, without contraction and possessive endings: "we’re" is "we". */
function plain(text: string): string {
  return text
    .replace(/[’‘ʼ′`´]/g, "'")
    .replace(/\bcan't\b/gi, 'can')
    .replace(/\bwon't\b/gi, 'will')
    .replace(/n't(?![\p{L}\p{N}])/giu, '')
    .replace(/'(s|re|ve|ll|d|m)(?![\p{L}\p{N}])/giu, '')
}

/**
 * Words as written. "+", "#", inner "." and inner apostrophes stay, for names such as Node.js,
 * C++ and O'Brien.
 */
function tokens(text: string): string[] {
  return plain(text)
    .split(/[^\p{L}\p{N}+#.']+/u)
    .map((word) => word.replace(/^[.']+|[.']+$/g, ''))
    .filter(Boolean)
}

/** Lowercase words. */
export const words = (text: string): string[] => tokens(text.toLowerCase())

// A phrase never runs across these: "We use React. Native speaker" is not React Native. A "."
// only ends a sentence before a space, so "Node.js" stays whole.
const BREAKS = /\.(?=\s|$)|[,;:!?()[\]{}|•\n]|\s[-–—]+\s/

export const PHRASES: ReadonlyArray<{ tokens: string[]; term: Term }> = [
  ...SKILLS.flatMap((s) =>
    [s.label, ...(SKILL_ALIASES[s.id] ?? [])].map((p) => ({ tokens: words(p), term: { kind: 'skill', id: s.id } as Term })),
  ),
  ...BADGES.flatMap((b) =>
    [b.label, ...(BADGE_ALIASES[b.id] ?? [])].map((p) => ({ tokens: words(p), term: { kind: 'badge', id: b.id } as Term })),
  ),
  ...TRACKS.flatMap((t) =>
    [t.label, ...TRACK_ALIASES[t.id]].map((p) => ({ tokens: words(p), term: { kind: 'track', id: t.id } as Term })),
  ),
].sort((a, b) => b.tokens.length - a.tokens.length) // longest first: "React Native" before "React"

// Words that say nothing about who to show, so they never match on their own. Known skills,
// badges and tracks are read before this list, so it can't swallow one. Words that describe
// the work, such as "healthcare" or "billing", stay out of it.
const FILLER_GROUPS = [
  // Roles and who is hiring
  `developer developers dev devs engineer engineers engineering development programmer programmers
  coder coders software web specialist specialists architect architects consultant consultants
  consultancy agency agencies freelance freelancer freelancers contract contractor contractors
  expert experts senior junior mid principal staff level lead leads manager managers candidate
  candidates client clients talent person people someone somebody team teams company companies startup startups
  role roles job jobs position positions app apps application applications product products
  project projects stack remote experience experienced`,
  // Pronouns and common verbs
  `i we you he she they them their his her him it its me my our us your am is are was were be been
  being do does did done doing get gets got join joins joined led leading has have had having can
  could should would will may might must need needs needed needing want wants wanted wanting look
  looks looked looking find finding seek seeks seeking hire hires hired hiring ship ships shipped
  shipping build builds building built work works worked working start starts started starting help
  helps helped helping make makes made know knows use uses used using like likes love`,
  // Time and money
  `day days daily week weeks weekly month months monthly year years yearly yr yrs hour hours hourly
  hr hrs today tonight tomorrow morning mornings afternoon afternoons evening evenings next soon
  asap immediately now later date time times timezone zone zones overlap available availability
  full part long short term eastern central mountain pacific usa dollar dollars usd buck
  bucks rate rates budget cost price pay per max maximum min minimum`,
  // Joining words
  `a an the and or nor but if so no not yes into onto in on at to of by from as with without within
  for under over below above than then that this these those there here who whom whose which what
  when where why how all any some more less most least very also too just only plus such about
  around between up down out off other another one two three four five six new thing things
  something anything good great strong solid please thanks hello hi let got after based really
  e.g i.e etc`,
  // How people describe the hire or themselves
  `skilled skill skills talented reliable tech technical small big business idea turn verified
  vetted tool tools badge badges track tier im ive youre theyre weve dont cant wont doesnt isnt`,
  // Dates and places. "may" is above.
  `january february march april june july august september october november december jan feb mar
  apr jun jul aug sep sept oct nov dec monday tuesday wednesday thursday friday saturday sunday
  mondays tuesdays wednesdays thursdays fridays saturdays sundays weekend weekends mon tue tues
  wed thu thur thurs fri sat sun uk eu europe european america american americas u.s u.k u.s.a`,
  // The state of things and soft requirements
  `urgent urgently sort set add take takes ownership end first before again still yet even only
  existing current fix fixes fixed fixing slow site sites website websites online fluent english
  speaker speaking communication`,
  `best top anyone anybody everyone everybody nobody seven eight nine ten eleven twelve couple few
  within free`,
  `rated amazing rockstar show highly same similar early late beginning end`,
  `during till overlaps overlapping able ready preferred right possible near nearby flexible
  rather ideally urgently cheap affordable between`,
]
const FILLER = new Set(FILLER_GROUPS.join(' ').split(/\s+/))

/** Bare numbers, money, times and amounts such as "5+", "10yrs", "9am" or "100k". */
const isNumber = (word: string) => /^\d+(\.\d+)?\+?(k|m|h|hr|hrs|yr|yrs|year|years|am|pm|st|nd|rd|th|x)?\+?$/.test(word)

export type Keywords = {
  terms: Term[]
  /** Words left after the known terms, filler and numbers. */
  rest: string[]
  /** Something was typed, but none of it can match anybody. */
  nothingSpecific: boolean
}

export function parseKeywords(q: string): Keywords {
  const terms: Term[] = []
  const rest: string[] = []
  // Prices, hours, dates and time zones aren't searched: the page says so instead.
  for (const part of readDetails(q).rest.split(BREAKS)) {
    const found = words(part)
    for (let i = 0; i < found.length; ) {
      const phrase = PHRASES.find((p) => p.tokens.every((t, j) => found[i + j] === t))
      if (phrase) {
        if (!terms.some((t) => t.kind === phrase.term.kind && t.id === phrase.term.id)) terms.push(phrase.term)
        i += phrase.tokens.length
        continue
      }
      const word = found[i++]
      if (word.length < 2 || FILLER.has(word) || isNumber(word) || rest.includes(word)) continue
      rest.push(word)
    }
  }
  return { terms, rest, nothingSpecific: q.trim() !== '' && terms.length === 0 && rest.length === 0 }
}

/** What the page says about the search itself, above the list. */
export function searchNotes(q: string): string[] {
  const notes: string[] = []
  if (parseKeywords(q).nothingSpecific) {
    notes.push('Your search had nothing specific to match on. Try a skill, a tool or a kind of work.')
  }
  if (readDetails(q).found) {
    notes.push("Rates, dates and hours in your search aren't applied yet. Use the filters.")
  }
  return notes
}

/** The same word, or its simple plural. Never a prefix: "intern" is not "internal". */
function sameWord(a: string, b: string): boolean {
  const [x, y] = [a, b].map((word) => word.toLowerCase().replaceAll("'", ''))
  const [short, long] = x.length <= y.length ? [x, y] : [y, x]
  return short === long || (short.length >= 3 && (long === `${short}s` || long === `${short}es`))
}

const hasWord = (text: string, word: string) => tokens(text).some((token) => sameWord(token, word))

type Found = {
  skills: SkillId[]
  badges: BadgeId[]
  track: boolean
  tier: boolean
  /** The profile's own word, from the name, headline, city or credentials. */
  text: string | undefined
}

/** Where a searched word is in what the card prints: its labels, then its own text. */
function findWord(profile: TalentProfile, word: string): Found {
  return {
    skills: SKILLS.filter((s) => skillOf(profile, s.id) && hasWord(s.label, word)).map((s) => s.id),
    badges: BADGES.filter((b) => profile.toolBadges.includes(b.id) && hasWord(b.label, word)).map((b) => b.id),
    track: TRACKS.some((t) => t.id === profile.track && hasWord(t.label, word)),
    tier: LISTED_TIERS.some((t) => t.id === profile.tier && hasWord(t.label, word)),
    text: tokens([profile.name, profile.headline, profile.location, ...profile.credentials].join(' ')).find((token) =>
      sameWord(token, word),
    ),
  }
}

const inLabel = (found: Found) => found.skills.length > 0 || found.badges.length > 0 || found.track || found.tier

const skillOf = (profile: TalentProfile, id: SkillId) => profile.skills.find((s) => s.id === id)

function hasTerm(profile: TalentProfile, term: Term): boolean {
  if (term.kind === 'skill') return skillOf(profile, term.id) !== undefined
  if (term.kind === 'badge') return profile.toolBadges.includes(term.id)
  return profile.track === term.id
}

/** Only these profiles are ever shown, whatever is asked. */
export function isListed(profile: TalentProfile): boolean {
  return profile.published && profile.inMatching && (MATCHABLE_TIERS as readonly string[]).includes(profile.tier)
}

const DAY_MS = 24 * 60 * 60 * 1000

/** The UTC day `days` after `now`, as YYYY-MM-DD. */
export function dayFrom(now: Date, days = 0): string {
  return new Date(now.getTime() + days * DAY_MS).toISOString().slice(0, 10)
}

function passesFilters(profile: TalentProfile, query: TalentQuery, now: Date): boolean {
  if (query.tracks.length && !query.tracks.includes(profile.track)) return false
  if (query.tiers.length && !(query.tiers as string[]).includes(profile.tier)) return false
  if (!query.skills.every((id) => skillOf(profile, id))) return false
  if (!query.badges.every((id) => profile.toolBadges.includes(id))) return false
  const window = AVAILABILITY.find((a) => a.id === query.available)
  if (window && profile.availability.from > dayFrom(now, window.days)) return false
  if (query.overlap && sharedMinutes(profile, query.tz, now) < query.overlap * 60) return false
  if (!hasRateError(query)) {
    const dollars = profile.rate.cents / 100
    if (query.min !== null && dollars < query.min) return false
    if (query.max !== null && dollars > query.max) return false
  }
  return true
}

const unique = <T>(items: T[]) => [...new Set(items)]

/** The "Matches:" parts: only what was searched or filtered and is on the profile. */
function describe(profile: TalentProfile, query: TalentQuery, keywords: Keywords): string[] {
  const parts: string[] = []
  const searched = <K extends Term['kind']>(kind: K) =>
    keywords.terms.filter((t): t is Extract<Term, { kind: K }> => t.kind === kind).map((t) => t.id)
  const found = keywords.rest.map((word) => findWord(profile, word))

  for (const id of [...searched('skill'), ...query.skills, ...found.flatMap((f) => f.skills)] as SkillId[]) {
    const skill = skillOf(profile, id)
    const label = SKILLS.find((s) => s.id === id)!.label
    if (skill) parts.push(`${label} (${skill.evidence === null ? 'mentioned' : 'verified'})`)
  }
  for (const id of [...searched('badge'), ...query.badges, ...found.flatMap((f) => f.badges)] as BadgeId[]) {
    if (profile.toolBadges.includes(id)) parts.push(`${BADGES.find((b) => b.id === id)!.label} tool badge`)
  }
  if ([...searched('track'), ...query.tracks].includes(profile.track) || found.some((f) => f.track)) {
    parts.push(`${TRACKS.find((t) => t.id === profile.track)!.label} track`)
  }
  // A word already shown as one of the labels above isn't quoted again.
  for (const f of found) {
    if (f.text && !inLabel(f)) parts.push(`“${f.text}” in profile`)
  }
  const tier = LISTED_TIERS.find((t) => t.id === profile.tier)
  if (tier && (query.tiers.includes(tier.id) || found.some((f) => f.tier))) parts.push(`${tier.label} tier`)
  const window = AVAILABILITY.find((a) => a.id === query.available)
  if (window) parts.push(window.days === 0 ? 'available now' : `available ${window.label.toLowerCase()}`)
  if ((query.min !== null || query.max !== null) && !hasRateError(query)) parts.push('within your rate')
  return unique(parts)
}

/**
 * The listed profiles that pass the filters and the search, ranked. Best match: searched skills
 * the person has verified, then terms matched, then who is free soonest. Tier never orders.
 */
export function searchTalent(
  profiles: readonly TalentProfile[],
  query: TalentQuery,
  now: Date,
): { total: number; matches: TalentMatch[] } {
  const keywords = parseKeywords(query.q)
  const { terms, rest } = keywords
  const wanted = unique([
    ...terms.flatMap((t) => (t.kind === 'skill' ? [t.id] : [])),
    ...query.skills,
  ])
  const today = dayFrom(now)

  const ranked = profiles
    .filter((p) => isListed(p) && passesFilters(p, query, now))
    .flatMap((profile) => {
      const termsHit = terms.filter((t) => hasTerm(profile, t)).length
      const found = rest.map((word) => findWord(profile, word))
      const wordsHit = found.filter((f) => inLabel(f) || f.text !== undefined).length
      // A known term narrows the list; other words only do when there is no known term.
      if (terms.length ? termsHit === 0 : rest.length > 0 && wordsHit === 0) return []
      const filterOnlySkills = query.skills.filter((id) => !terms.some((t) => t.kind === 'skill' && t.id === id))
      return [
        {
          profile,
          verified: unique([...wanted, ...found.flatMap((f) => f.skills)]).filter(
            (id) => skillOf(profile, id)?.evidence != null,
          ).length,
          matched: termsHit + wordsHit + filterOnlySkills.length,
          // Anyone already free ties.
          free: profile.availability.from > today ? profile.availability.from : today,
        },
      ]
    })

  type Ranked = (typeof ranked)[number]
  const byFree = (a: Ranked, b: Ranked) => a.free.localeCompare(b.free)
  const byMatch = (a: Ranked, b: Ranked) => b.verified - a.verified || b.matched - a.matched
  const byId = (a: Ranked, b: Ranked) => a.profile.id.localeCompare(b.profile.id)
  ranked.sort((a, b) =>
    query.sort === 'soonest'
      ? byFree(a, b) || byMatch(a, b) || byId(a, b)
      : byMatch(a, b) || byFree(a, b) || byId(a, b),
  )

  return {
    total: ranked.length,
    matches: ranked.map(({ profile }) => ({
      profile,
      overlapMinutes: sharedMinutes(profile, query.tz, now),
      matches: describe(profile, query, keywords),
    })),
  }
}
