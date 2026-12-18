/**
 * Profile pre-checks (NXGP-35, spec §12).
 *
 * Pure functions: no database, no network, no clock. Given a profile waiting for
 * review, they list what the reviewer should confirm before approving: the rate is
 * inside the band, every claim has a source, and the text holds no contact details.
 * The photo and ID match is not here: it needs identity verification first.
 *
 * They only report. A person approves or asks for changes (EXCHANGE.md, "people
 * decide"), so nothing here approves, rejects or hides a profile. A check that
 * cannot run is a warning, never a pass.
 */

export type RateBand = {
  minCents: number
  maxCents: number
}

/** A piece of profile text, with the label the reviewer knows it by. */
export type ProfileText = {
  /** For example "Headline", "About" or "Case study 1". */
  label: string
  text: string
}

/** A statement the profile makes that needs evidence behind it. */
export type ProfileClaim = {
  /** Label of the text the claim appears in. */
  label: string
  /** Ids of the repos, results or references that back it. */
  sourceIds: readonly string[]
}

export type ProfileForReview = {
  /** Hourly rate in cents, or null when not set. */
  rateCents: number | null
  /** The band that applies to this developer, supplied by the caller. */
  rateBand: RateBand | null
  texts: readonly ProfileText[]
  /** Claims found in the text, or null when nobody has looked for them yet. */
  claims: readonly ProfileClaim[] | null
}

export type PreCheckKind = 'rate' | 'claims' | 'contact'

export type PreCheck = {
  kind: PreCheckKind
  /** "warn" asks the reviewer to look. It is not a decision. */
  status: 'ok' | 'warn'
  title: string
  detail: string
}

export type ContactKind = 'email' | 'phone' | 'link' | 'handle'

const isCents = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0

function dollars(cents: number): string {
  return `$${cents % 100 === 0 ? cents / 100 : (cents / 100).toFixed(2)}`
}

export function checkRate(rateCents: number | null, band: RateBand | null): PreCheck {
  const warn = (title: string, detail: string): PreCheck => ({ kind: 'rate', status: 'warn', title, detail })

  if (!isCents(rateCents)) return warn('Rate not checked', 'No usable hourly rate is set.')
  if (!band || !isCents(band.minCents) || !isCents(band.maxCents) || band.minCents > band.maxCents) {
    return warn('Rate not checked', 'No usable rate band was supplied.')
  }

  const detail = `${dollars(rateCents)}, band ${dollars(band.minCents)} to ${dollars(band.maxCents)}`
  if (rateCents < band.minCents) return warn('Rate below band', detail)
  if (rateCents > band.maxCents) return warn('Rate above band', detail)
  return { kind: 'rate', status: 'ok', title: 'Rate inside band', detail }
}

export function checkClaims(claims: readonly ProfileClaim[] | null): PreCheck {
  if (!claims) {
    return {
      kind: 'claims',
      status: 'warn',
      title: 'Claims not checked',
      detail: 'Nobody has looked for claims in this profile yet.',
    }
  }

  const unsourced = claims.filter((claim) => !claim.sourceIds.some((id) => id.trim() !== ''))
  if (unsourced.length > 0) {
    const labels = [...new Set(unsourced.map((claim) => claim.label))]
    return {
      kind: 'claims',
      status: 'warn',
      title: unsourced.length === 1 ? '1 claim has no source' : `${unsourced.length} claims have no source`,
      detail: `In: ${labels.join(', ')}`,
    }
  }

  return {
    kind: 'claims',
    status: 'ok',
    title: 'Every claim has a source',
    detail: claims.length === 0 ? 'No claims found.' : 'All claims linked.',
  }
}

// Every pattern starts with a lookbehind or a fixed word, so that a long run of
// ordinary characters is scanned once and not once per starting position.
const EMAIL = /(?<![a-z0-9._%+-])[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/
/** "name (at) example (dot) com" and "name@example dot com". */
const DISGUISED_EMAIL =
  /(?<![a-z0-9._%+-])[a-z0-9._%+-]+ ?(?:@|[[({<] ?at ?[\])}>]) ?[a-z0-9-]+ ?(?:[[({<] ?dot ?[\])}>]| dot ) ?[a-z]{2,}/
/**
 * "name at example dot com", all in words. Ordinary sentences look like this too
 * ("good at dot net"), so only the endings an address is most often spelled with count.
 */
const SPELLED_EMAIL =
  /(?<![a-z0-9._%+-])[a-z0-9._%+-]+ at (?!(?:the|a|an) dot )[a-z0-9-]+ dot (?:com|org)(?![a-z0-9])/

const URL_WITH_SCHEME = /(?:https?:\/\/|(?<![a-z0-9])www\.)[a-z0-9]/
/** Anything shaped like a domain; `isLink` decides whether it is one. */
const DOTTED_NAME = /(?<![a-z0-9.-])(?:[a-z0-9-]+\.)+[a-z]{2,}(?![a-z0-9-])/g
const LINK_ENDINGS = new Set(
  (
    'com net org io dev co me app ai in uk de tech xyz info ly gg us ca au nz br pk bd lk eu ' +
    'fr nl es se ch ie sg za jp so design codes site online cloud page work studio blog'
  ).split(' '),
)
/** Technology names that look like domains. */
const NOT_A_LINK = new Set([
  'asp.net',
  'ado.net',
  'vb.net',
  'ml.net',
  'socket.io',
  'draw.io',
  'system.io',
  'system.net',
  'java.io',
  'java.net',
])

function isLink(text: string): boolean {
  if (URL_WITH_SCHEME.test(text)) return true
  return [...text.matchAll(DOTTED_NAME)].some((match) => {
    const [name] = match
    const next = text[match.index + name.length]
    // A path after it makes it a link whatever the ending is.
    if (next === '/') return true
    // "logger.info(" is code.
    if (next === '(' || NOT_A_LINK.has(name)) return false
    return LINK_ENDINGS.has(name.slice(name.lastIndexOf('.') + 1))
  })
}

const APPS = '(?:telegram|whatsapp|skype|discord|wechat)'
const HANDLES = [
  // "skype @jane", "whatsapp: +1", "telegram: jane_99"
  `${APPS}(?: (?:id|handle))? ?(?:[:-]|is)? ?\\(?(?:[@+][a-z0-9_]|[a-z.]*[0-9_])`,
  // "discord: jane#1234", "skype: live:jane"
  `${APPS}(?: (?:id|handle))? ?(?::| -)? ?(?:[a-z0-9_.]+#\\d{4}|live:[a-z0-9_.])`,
  // "telegram: jane", but not "discord: built a bot": the name ends the phrase.
  `${APPS}(?: (?:id|handle))? ?(?::| -) ?[a-z][a-z.]{2,}(?= ?(?:$|[,;|)]|\\.(?: |$)))`,
  // "my skype is jane.doe"
  `${APPS}(?: (?:id|handle))? is [a-z]+\\.[a-z0-9]`,
  // "@jane on telegram"
  `@[a-z0-9_.]+ (?:on|at) ${APPS}`,
].map((pattern) => new RegExp(`(?<![a-z0-9])${pattern}`))

/**
 * "com.Thanks" is the end of one sentence and the start of the next. Only common
 * opening words are split off: phone keyboards also write "gmail.Com", and "In"
 * is left alone because ".in" is a domain ending.
 */
const MISSING_SPACE = /\.(?=(?:Also|And|As|At|I|It|Led|My|Now|Since|Thanks|The|Then|This|We)(?![\p{L}\p{N}]))/gu

/** "12/2019", "15.01.2024" or "2019-01", only ever removed as a range of two. */
const RANGE_END = '(?:(?:\\d\\d?[-./])?\\d\\d?[-./](?:19|20)\\d\\d|(?:19|20)\\d\\d[-./](?:0[1-9]|1[0-2]))'
/** Dates and year ranges are digits with separators too. */
const DATES = new RegExp(
  [
    // "12/2019 - 06/2023". One "03/2012" alone can be the start of a phone number.
    `(?<!\\d)${RANGE_END} ?[-–] ?${RANGE_END}(?!\\d)`,
    // "2024-01-15", "2024-01-15 10:30"
    '(?<!\\d)(?:19|20)\\d\\d[-/.]\\d\\d?[-/.]\\d\\d?(?: \\d\\d?:\\d\\d)?',
    // "2019 - 2023", but not the end of "415 555 2010 - 2015"
    '(?<!\\d|\\d{3}[ .()/-]{1,3}\\d{3}[ .)/-]{1,3})(?:19|20)\\d\\d ?[-–/] ?(?:19|20)\\d\\d(?!\\d)',
    // "in 2020. 1500000 downloads"
    '(?<!\\d[ .()/-]{0,3})(?:19|20)\\d\\d\\. ',
  ].join('|'),
  'g',
)
/** "$50", "$1 200 000". The number after "$50 415-555-0100" is not part of the amount. */
const AMOUNTS = /[$€£₹] ?(?:\d{1,3}(?: \d{3})+(?! ?\d|[-./]\d{3}[-./]|-\d{4})|\d+(?:\.\d+)*)/g
/** A long dash typed for "-" in "415–555–0100" or "555–0100". In other shapes it is a range. */
const LONG_DASH = /(?<=(?<!\d)\d{3})[\p{Pd}\u2212](?=\d{4}(?!\d)|\d{3}[\p{Pd}\u2212]\d{4}(?!\d))/gu

/** Digits with the separators people put in phone numbers. */
const NUMBER_RUN = /(?<![\d+])\+?\(?\d(?:[ .()/-]{0,3}\d)*/g
const IP_ADDRESS = /^(?:\d{1,3}\.){3}\d{1,3}$/
const DECIMAL = /^\d+\.\d+$/
/** Machine addresses inside a longer run; "06.12.34.56.78" is a phone number. */
const IP_IN_RUN = /(?<!\d\.?)(?:\d{1,3}\.){3}\d{1,3}(?!\.?\d)/

/** With a country code 8 digits are enough; without one, ask for 10. */
const isPhoneLength = (digits: number, hasCountryCode: boolean) =>
  digits <= 15 && digits >= (hasCountryCode ? 8 : 10)

/**
 * Two phone numbers side by side read as one run that is too long for either. Any
 * neighbouring groups of digits in it that add up to a phone number count as one,
 * so "(415) 555-1234 (916) 555-9876" is found wherever the first number ends.
 */
function holdsPhone(run: string): boolean {
  const groups = run.match(/\d+/g) ?? []
  return groups.some((_, start) => {
    let digits = 0
    for (let end = start; end < groups.length && digits <= 15; end++) {
      digits += groups[end].length
      if (isPhoneLength(digits, start === 0 && run.startsWith('+'))) return true
    }
    return false
  })
}

function hasPhone(raw: string): boolean {
  const text = raw.replace(LONG_DASH, '-').replace(DATES, ' | ').replace(AMOUNTS, ' | ')
  return [...text.matchAll(NUMBER_RUN)].some(([run]) => {
    // Machine addresses and decimals are not phone numbers.
    if (IP_ADDRESS.test(run) || DECIMAL.test(run)) return false
    const digits = run.replace(/\D/g, '').length
    if (digits > 15) return run.split(IP_IN_RUN).some(holdsPhone)
    return isPhoneLength(digits, run.startsWith('+'))
  })
}

/**
 * Which kinds of contact details a piece of text appears to hold. It looks for
 * common spellings only, so an empty answer is not proof; the reviewer still reads
 * the profile.
 */
export function findContactDetails(raw: string): ContactKind[] {
  const clean = (value: string) => value.toLowerCase().replace(/\s+/g, ' ')
  const plain = raw.normalize('NFKC').replace(/\p{Cf}/gu, '')
  // Emails are looked for in the text as written: an "@" is clear enough, and
  // splitting sentences would cut "jane@example.It" short.
  const asWritten = clean(plain)
  const text = clean(plain.replace(MISSING_SPACE, '. '))
  const found: ContactKind[] = []

  const email = [asWritten, text].some(
    (value) => EMAIL.test(value) || DISGUISED_EMAIL.test(value) || SPELLED_EMAIL.test(value),
  )
  if (email) found.push('email')
  if (hasPhone(text)) found.push('phone')
  // The domain of an email address is not also a link.
  if (isLink(text.replace(new RegExp(EMAIL, 'g'), ' '))) found.push('link')
  if (HANDLES.some((pattern) => pattern.test(text))) found.push('handle')
  return found
}

const CONTACT_NAMES: Record<ContactKind, string> = {
  email: 'email address',
  phone: 'phone number',
  link: 'link',
  handle: 'messaging handle',
}

export function checkContactDetails(texts: readonly ProfileText[]): PreCheck {
  if (texts.every(({ text }) => text.trim() === '')) {
    return {
      kind: 'contact',
      status: 'warn',
      title: 'Contact details not checked',
      detail: 'The profile has no text to check.',
    }
  }

  // The matched value is left out of the answer on purpose; the label says where to look.
  const hits = texts.flatMap(({ label, text }) => {
    const kinds = findContactDetails(text)
    return kinds.length === 0 ? [] : [`${label}: ${kinds.map((kind) => CONTACT_NAMES[kind]).join(', ')}`]
  })

  return hits.length === 0
    ? {
        kind: 'contact',
        status: 'ok',
        title: 'No contact details found',
        detail: 'Checked for emails, phones, links and messaging handles.',
      }
    : { kind: 'contact', status: 'warn', title: 'Possible contact details', detail: hits.join('; ') }
}

/** All pre-checks, always in the same order: rate, claims, contact details. */
export function runProfilePreChecks(profile: ProfileForReview): PreCheck[] {
  return [
    checkRate(profile.rateCents, profile.rateBand),
    checkClaims(profile.claims),
    checkContactDetails(profile.texts),
  ]
}
