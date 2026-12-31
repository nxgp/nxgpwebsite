// Reads a price, hours, a date or a time zone out of a search. The keyword search can't apply
// them, so the page says so and points at the filters, and searches only the words around them.
// This is the one place that knows such wording. Pure. Matching is on lowercased text.
//
// Each rule is built from the named parts below, so a part's variants reach every rule that
// uses it. Where a phrase could go either way, it reads as a hiring client would likely mean it.

import { BADGE_ALIASES, SKILL_ALIASES, TRACK_ALIASES } from './aliases'
import { BADGES, SKILLS, TRACKS } from './types'

const oneOf = (...parts: string[]) => `(?:${parts.join('|')})`
const words = (list: string) => oneOf(...list.split(' '))
const rule = (...parts: string[]) => new RegExp(parts.join(''))

// --- Numbers ------------------------------------------------------------------------------

/** A whole number as written ("95", "1,500", "90k"), never just the start of one. */
const AMOUNT = String.raw`\d+(?:[.,]\d+)*(?!\d|[.,]\d)k?`
const RANGE = String.raw`(?:\s?(?:-|–|to)\s?)`
/** A count in digits or words. */
const COUNT = oneOf(String.raw`\d+\+?`, words('one two three four five six seven eight nine ten eleven twelve an a'), '(?:a )?couple(?: of)?', 'few', 'a few')

// --- Price --------------------------------------------------------------------------------

const CURRENCY = words('dollars? usd bucks euros? eur gbp pounds?')
/** "$5M raised" is funding, not a rate. */
const NOT_MILLIONS = String.raw`(?!\s?(?:m|mm|b|bn|million|billion)\b)`
const PER = String.raw`\s?(?:\/|per |an |a |each )\s?`
const PAY_PERIOD = words('h hr hrs hour day week month') + String.raw`\b`
/** The first word of every skill, badge and track, and of the other ways to say them. */
const KNOWN_WORD = oneOf(
  ...[...SKILLS, ...BADGES, ...TRACKS]
    .map((o): string => o.label)
    .concat(...[SKILL_ALIASES, BADGE_ALIASES, TRACK_ALIASES].flatMap((all) => Object.values(all)))
    .map((phrase) => phrase.toLowerCase().split(/[\s-]+/)[0].replace(/[.+#/]/g, '\\$&')),
)
/** Words that carry a sentence on after a price. */
const CLAUSE_WORD = words('per an a or and please max min usd dollars? in for with from near based on at preferred ideally only')

/**
 * After a bare number: nothing that turns it into a count of something, as in "max 500 users".
 * A skill may follow a number of two digits or more ("under 90 React"): no rate is one digit.
 */
const NOT_A_COUNT = String.raw`(?!\s*(?!(?:${CLAUSE_WORD}|(?<=\d\dk?\s*)${KNOWN_WORD})(?![a-z0-9]))[a-z%])`

const PRICE = [
  rule(String.raw`[$€£]\s?`, AMOUNT, NOT_MILLIONS),
  rule(AMOUNT, String.raw`\s?`, CURRENCY, String.raw`\b`),
  rule(String.raw`\busd\s?`, AMOUNT, NOT_MILLIONS),
  rule(AMOUNT, PER, PAY_PERIOD),
  rule(
    String.raw`\b`,
    oneOf(words('rate rates budget max maximum min minimum under below'), 'no more than', 'at most'),
    String.raw`(?:\s+(?:of|is|under|below|up to|around|about))?\s*:?\s*`,
    `(?:${AMOUNT}${RANGE})?`,
    AMOUNT,
    NOT_A_COUNT,
  ),
  rule(String.raw`\bup to\s+`, AMOUNT, NOT_A_COUNT),
  // "100 max".
  rule(AMOUNT, String.raw`\s?(?:max|maximum)\b`, NOT_A_COUNT),
  /\bhourly (rate|budget)\b/,
  rule(AMOUNT, String.raw`\s?hourly\b`),
  rule(String.raw`\b(?:rate|budget)\s+(?:of\s+)?between\s+`, AMOUNT, String.raw`\s?(?:and|to|-)\s?`, AMOUNT),
  // "100 or less". One digit is more likely a head count.
  rule(String.raw`(?<![\d.,])\d{2,}k?\s+or\s+(?:less|under|below)\b`),
]

// --- Time zones ---------------------------------------------------------------------------

const ZONE_NAME = words('eastern central mountain pacific atlantic')
/** Short forms that are only zones. "est. 2010" is a founding year. */
const ZONE_CODE =
  oneOf(words('edt cst cdt mst mdt pst pdt cet cest gmt bst ist aest aedt utc'), String.raw`est(?!\.?\s*(?:19|20)\d\d)`) +
  String.raw`(?:\s?[+-]\s?\d{1,2}(?::\d\d)?)?`
const PLACE = words('us u\\.s\\. uk eu europe european india london berlin paris chicago denver sydney') + '|new york|los angeles|san francisco|east coast|west coast'
const ZONE = oneOf(ZONE_NAME, ZONE_CODE, PLACE)

/** Software about time zones is the work, not where the client is. */
const NOT_SOFTWARE = String.raw`(?!\s+(?:conversion|converter|library|handling|support|issues?|problems?|bugs?|database|data|api|picker|logic|feature))`

const TIME_ZONE = [
  rule(String.raw`\b`, ZONE_CODE, String.raw`\b`),
  rule(String.raw`\b`, oneOf(ZONE_NAME, PLACE), String.raw`[\s-](?:(?:standard|daylight)\s)?(?:time|zone)\b`),
  rule(String.raw`\bu\.?s\.?[\s-]`, ZONE_NAME, String.raw`\b`),
  rule(String.raw`\btime[\s-]?zones?\b`, NOT_SOFTWARE),
  rule(String.raw`\boverlap(?:s|ping)?\s+with\s+(?:the\s+)?`, ZONE, String.raw`\b`),
  rule(String.raw`\b`, ZONE, String.raw`\s+overlap(?:s|ping)?\b`),
]

// --- Hours --------------------------------------------------------------------------------

const HOUR_UNIT = words('hours? hrs? h')
const DAY_PART = words('morning afternoon evening weekend')
/** "office hours booking app" is the work, not when someone does it. */
const NOT_A_FEATURE = String.raw`(?!\s+(?:booking|widget|calculator|app|tracker|tracking|page|feature|software|tool|system))`
const CLOCK = String.raw`\b\d{1,2}(?::\d{2})?\s?(?:am|pm|a\.m\.|p\.m\.)`
const CLOCK_24 = String.raw`\b(?:[01]?\d|2[0-3]):[0-5]\d`

const HOURS = [
  rule(String.raw`(?<!\d)\d+\+?\s?`, HOUR_UNIT, PER, words('week wk day month'), String.raw`\b`),
  rule(String.raw`\b`, COUNT, String.raw`\s?(?:days?|hours?|hrs?)`, PER, words('week wk month'), String.raw`\b`),
  rule(String.raw`\bflexible\s+(?:working\s+)?(?:hours|schedule)\b`, NOT_A_FEATURE),
  // "nightly builds" is the work; several nights are when someone does it.
  /\b(weekdays|weeknights|nights)\b/,
  // "40h".
  /(?<![\w.])(?!24h)\d+\+?h\b/,
  // "24 hour support" and "24 hours" describe a service.
  rule(String.raw`(?<!\d)(?!24\b)\d+\+?\s?(?:hours|hrs)\b`),
  rule(String.raw`(?<!\d)\d+\+?\s?`, HOUR_UNIT, String.raw`\s+(?:of\s+)?overlap`),
  rule(
    String.raw`\b`,
    oneOf(ZONE, words('american my our their your business working office core local same daytime overlapping')),
    String.raw`\s+(?:working\s+)?hours\b`,
    NOT_A_FEATURE,
  ),
  /\bhours\s+(of\s+)?overlap/,
  // "full time series" is a kind of data.
  /\b(part|full)[\s-]?time\b(?!\s+series)/,
  // One "morning" may be a product ("a morning briefing app"); several are when someone works.
  rule(String.raw`\b`, DAY_PART, String.raw`s\b`),
  rule(String.raw`\b(?:in the|every|on)\s+`, DAY_PART, String.raw`\b`),
  rule(String.raw`\b`, DAY_PART, String.raw`\s+(?:availability|overlap|shift|hours)\b`),
  rule(CLOCK),
  rule(CLOCK_24, RANGE, CLOCK_24),
  // The office day written bare: "9-5", "8 to 4".
  rule(String.raw`(?<![\d.])\b(?:8|9|10)`, RANGE, String.raw`(?:4|5|6)\b(?![.\d]|\s*(?:years|yrs|people|developers|devs))`),
]

// --- Dates --------------------------------------------------------------------------------

const DAY_NUMBER = String.raw`(?:3[01]|[12]\d|0?[1-9])(?:st|nd|rd|th)?`
const YEAR = String.raw`(?:19|20)\d\d`
const MONTH = words(
  'january february march april may june july august september october november december jan feb mar apr jun jul aug sept sep oct nov dec',
)
/** Months that are not also a common name or verb, so they mean a date on their own. */
const PLAIN_MONTH = words('january february june july august september october november december')
const WEEKDAY = words('monday tuesday wednesday thursday friday saturday sunday')
const SHORT_DAY = words('mon tues tue wed thurs thur thu fri sat sun')
/** Words that make a date of the month or weekday after them. */
const DATE_LEAD = words('in from by before after until till since on starting starts start available needed early late mid next this every')
/** "monday.com" is a product. */
const NOT_DOMAIN = String.raw`(?!\.[a-z])`

const DATE = [
  rule(String.raw`\b`, MONTH, String.raw`\.?\s+`, oneOf(DAY_NUMBER, YEAR), String.raw`\b`),
  rule(String.raw`\b`, DAY_NUMBER, String.raw`\s+(?:of\s+)?`, MONTH, String.raw`\b`),
  rule(String.raw`\b`, DATE_LEAD, String.raw`[\s-]+`, MONTH, String.raw`\b`),
  rule(String.raw`\b`, PLAIN_MONTH, String.raw`\b`),
  rule(String.raw`\b`, DATE_LEAD, String.raw`\s+`, WEEKDAY, String.raw`\b`, NOT_DOMAIN),
  rule(String.raw`\b`, WEEKDAY, String.raw`s\b`),
  rule(String.raw`\b`, WEEKDAY, oneOf(RANGE, String.raw`\s+through\s+`), WEEKDAY, String.raw`\b`),
  rule(String.raw`\b`, WEEKDAY, String.raw`\s+`, DAY_PART),
  rule(String.raw`\b(?:in|within|over)\s+(?:the\s+)?(?:(?:next|coming)\s+)?`, COUNT, String.raw`\s+(?:days?|weeks?|months?)\b`),
  // "this year we are building" says when the work is, not when someone starts.
  /\b(next\s+(week|month|quarter|year)|(this|coming)\s+(week|month|quarter))\b/,
  /\b(end|start|beginning|middle)\s+of\s+(the\s+|this\s+|next\s+)?(week|month|quarter|year)\b/,
  /\bin\s+the\s+new\s+year\b/,
  rule(String.raw`\b(?:early|late|mid|beginning of|start of|end of)[\s-]+`, MONTH, String.raw`\b`),
  rule(String.raw`\b`, DATE_LEAD, String.raw`\s+(?:the\s+)?(?:3[01]|[12]\d|[1-9])(?:st|nd|rd|th)\b`),
  rule(String.raw`\b`, DATE_LEAD, String.raw`\s+(?:1[0-2]|0?[1-9])\/(?:3[01]|[12]\d|0?[1-9])\b`),
  /\bimmediate\s+start\b/,
  /\b(right|straight)\s+away\b/,
  /\b(asap|immediately|today|tonight|tomorrow|q[1-4])\b/,
  /\b(available|availability|start|starts|starting|ready)\s+(right\s+)?(now|soon)\b/,
  /\bas\s+soon\s+as\s+possible\b/,
  rule(String.raw`\b`, SHORT_DAY, RANGE, SHORT_DAY, String.raw`\b`),
  /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b/,
]

const RULES = [...PRICE, ...TIME_ZONE, ...HOURS, ...DATE].map((r) => new RegExp(r.source, 'g'))

/** "ET" and "PT" are zones only in capitals. A "PT clinic" is physical therapy. */
const CAPITAL_ZONE = /\b(ET|PT)\b(?!\s+(?:clinic|practice|therapy|therapist|software|app))/g

export type SearchDetails = {
  /** The search holds a price, hours, a date or a time zone. */
  found: boolean
  /** The search in lowercase, each of those replaced by a line break so no phrase joins across it. */
  rest: string
}

export function readDetails(q: string): SearchDetails {
  const zoneless = q.replace(CAPITAL_ZONE, '\n')
  const text = zoneless.toLowerCase()
  // Every rule reads the same text, so one rule's removal can't hide a phrase from another.
  const spans = RULES.flatMap((pattern) => [...text.matchAll(pattern)].map((m) => [m.index, m.index + m[0].length]))
  spans.sort(([a], [b]) => a - b)
  let rest = ''
  let end = 0
  for (const [from, to] of spans) {
    if (from >= end) rest += `${text.slice(end, from)}\n`
    end = Math.max(end, to)
  }
  return { found: zoneless !== q || spans.length > 0, rest: rest + text.slice(end) }
}
