/**
 * Workroom rules (NXGP-53, spec §09 Workroom, §10 Circumvention, §12 Workroom assistant and
 * §13 Storage).
 *
 * Pure functions: no database, no network, no clock (the caller passes `now`, from the
 * server's clock and never from the request). Every time is an ISO 8601 string with a time
 * zone, as supabase-js returns it. A day, such as the start of a week, is `YYYY-MM-DD`.
 *
 * What it decides:
 * - who may read and post in an engagement's Workroom, and subscribe to its Realtime channel
 *   (`workroomAccess`, `realtimeChannel`). The client's members and the developer read and
 *   post. NXGP staff only read, and only for a dispute or an NXGP-led engagement, with a
 *   reason that is returned for the audit log;
 * - a message, in a thread (`postMessage`). Before a contract is signed, email addresses,
 *   phone numbers, links (payment links among them), messaging and payment handles and bank
 *   account numbers are hidden (`hideContactDetails`), and both sides are told why: the sender
 *   about their message, everyone else that something was hidden (`messageNotice`). When a
 *   person's messages have had something hidden often enough, one signal goes to staff; nothing
 *   here warns or penalizes anyone;
 * - files: who may add one, the private storage path it goes to, the virus scan it waits for,
 *   and who may open it (`addFile`, `recordScan`, `canReadFile`). Files are shared once a
 *   contract is signed;
 * - the repo and tracker links (`setLinks`) and the milestone list (`milestoneList`);
 * - the weekly status note, which Scout drafts only from the messages, commits, pull requests
 *   and milestones it is given, which stays marked as AI-drafted, and which the developer edits
 *   and shares (`draftStatusNote`, `editStatusNote`, `shareStatusNote`, `viewStatusNote`);
 * - which email notifications to send for new messages, batched so a burst sends one email
 *   (`emailsDue`). An email holds counts and threads, never what a person wrote.
 *
 * Hiding contact details is not a decision about a person: it changes what is shown, and a
 * staff member decides whether anything more happens (EXCHANGE.md, "people decide"). Scout
 * only drafts the status note; the developer shares it.
 *
 * Finding contact details looks at the text folded (digits of any script, look-alike letters,
 * wide forms and characters that draw nothing all made plain) and still only knows common
 * spellings, so the profile check runs after it as a safety net and hides the whole message
 * when anything is left. One message at a time is checked: a number typed across several
 * messages is not caught.
 *
 * These checks are not the only guard: the database and storage policies have to enforce the
 * same rules (spec §13). Realtime has to authorize each subscription with the signed-in user,
 * and a file is served only through a short-lived link made after `canReadFile`, as a download.
 */
import { isId, type OrganizationId, type UserId } from '../../server/ids'
import {
  ENGAGEMENT_SOURCES,
  ENGAGEMENT_STATUSES,
  type EngagementSource,
  type EngagementStatus,
} from '../engagements/rules'
import { findContactDetails } from '../profiles/pre-checks'

export const MAX_MESSAGE_LENGTH = 5000
export const MAX_NOTE_LENGTH = 4000
export const MAX_REASON_LENGTH = 1000
export const MAX_FILE_NAME_LENGTH = 200
export const MAX_ATTACHMENTS = 10
export const MAX_CITES = 50
/** What a hidden part of a message reads as. */
export const HIDDEN_TEXT = '[hidden]'
/** What a whole message reads as when the safety net hid it. */
export const HIDDEN_MESSAGE = '[message hidden: it looked like it held contact details]'
const MAX_URL_LENGTH = 2048
const MAX_ROWS = 100_000
const MINUTE_MS = 60 * 1000
/** How far apart two server clocks may be before a time counts as in the future. */
const CLOCK_DRIFT_MS = 5 * 60 * 1000

export type Problem = { field: string; message: string }
export type RuleResult<T> = { ok: true; value: T } | { ok: false; problems: Problem[] }

const fail = (field: string, message: string): { ok: false; problems: Problem[] } => ({
  ok: false,
  problems: [{ field, message }],
})

// --- Settings -----------------------------------------------------------------------------

export type WorkroomSettings = {
  /** The largest file a participant can share, in bytes. */
  maxFileBytes: number
  /** Minutes to wait after the first unread message, so a burst becomes one email. */
  emailDelayMinutes: number
  /** The fewest minutes between two emails to one person. */
  emailGapMinutes: number
  /** After this many messages with something hidden, staff are asked to look. */
  flagAfterHidden: number
}

const isWhole = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max

/** The settings, which the caller passes: a bad one is a bug, so it throws. */
export function checkSettings(settings: WorkroomSettings): void {
  if (typeof settings !== 'object' || settings === null) {
    throw new RangeError('settings are required: the file size, the email timing and the flag')
  }
  const { maxFileBytes, emailDelayMinutes, emailGapMinutes, flagAfterHidden } = settings
  if (!isWhole(maxFileBytes, 1, 5 * 1024 * 1024 * 1024)) {
    throw new RangeError('maxFileBytes must be a whole number of bytes from 1 to 5 GiB')
  }
  if (!isWhole(emailDelayMinutes, 0, 24 * 60)) {
    throw new RangeError('emailDelayMinutes must be a whole number of minutes from 0 to 1440')
  }
  if (!isWhole(emailGapMinutes, 1, 7 * 24 * 60)) {
    throw new RangeError('emailGapMinutes must be a whole number of minutes from 1 to 10080')
  }
  if (!isWhole(flagAfterHidden, 1, 100)) {
    throw new RangeError('flagAfterHidden must be a whole number from 1 to 100')
  }
}

// --- Reading values -----------------------------------------------------------------------

const ID = /^[A-Za-z0-9_-]{1,64}$/
const DATE = /^\d{4}-\d{2}-\d{2}$/
const TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/
const CONTROL = /[\p{Cc}\p{Cs}]/u
/**
 * Characters that change the order or meaning of what is shown: direction overrides and
 * isolates, tag characters, and line and paragraph separators. Joiners and soft hyphens are
 * everyday parts of emoji and many languages, so a chat message keeps them.
 */
const REORDERING = /[\u202a-\u202e\u2066-\u2069\u2028\u2029\u{e0000}-\u{e007f}]/u
/** Hangul and Braille fillers and a musical null notehead: they draw nothing. */
const BLANK_LOOKING = /[\u115f\u1160\u2800\u3164\uffa0\u{1d159}]/gu
const SHOWS = /[\p{L}\p{N}\p{P}\p{S}]/u

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isId64 = (value: unknown): value is string => typeof value === 'string' && ID.test(value)

const isIn = <T extends string>(list: readonly T[], value: unknown): value is T =>
  (list as readonly unknown[]).includes(value)

/** A real day written as `YYYY-MM-DD`. */
function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE.test(value)) return false
  const ms = Date.parse(`${value}T00:00:00Z`)
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(value)
}

/** Milliseconds for a timestamp with a time zone, or null when it isn't one. */
function readTime(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const day = TIMESTAMP.exec(value)?.[1]
  if (!isDate(day)) return null
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : ms
}

/** `now`, which the caller takes from the server clock: a bad one is a bug, so it throws. */
function nowMillis(now: unknown): number {
  const ms = readTime(now)
  if (ms === null) {
    throw new RangeError(`now must be an ISO timestamp string with a time zone, got ${String(now)}`)
  }
  return ms
}

/** A time that reads and is not in the future, or null. */
function pastTime(value: unknown, nowMs: number): number | null {
  const ms = readTime(value)
  return ms === null || ms > nowMs + CLOCK_DRIFT_MS ? null : ms
}

/** Line breaks as one character, whichever kind a form sent. */
const oneKindOfLineBreak = (text: string) => text.replace(/\r\n?/g, '\n')

/** Text a person wrote: something that shows, and nothing that reorders it. */
function textProblem(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return 'must be text.'
  const text = oneKindOfLineBreak(value)
  if (text.length > max) return `must be ${max} characters or fewer.`
  if (CONTROL.test(text.replace(/[\n\t]/g, '')) || REORDERING.test(text)) {
    return 'holds characters that are hidden or that change how the text reads.'
  }
  if (!SHOWS.test(text.replace(BLANK_LOOKING, ''))) return 'is empty.'
  return null
}

const DAY_OF_WEEK_MONDAY = 1

/** A day that is a Monday: weeks run Monday to Sunday. */
const isMonday = (value: unknown): value is string =>
  isDate(value) && new Date(`${value}T00:00:00Z`).getUTCDay() === DAY_OF_WEEK_MONDAY

// --- Hiding contact details ---------------------------------------------------------------

export type HiddenKind = 'email' | 'phone' | 'link' | 'handle' | 'payment'

/**
 * Letters from other alphabets that look like Latin ones, as people use them to slip an address
 * past a check: "gmail.соm" with Cyrillic letters reads as "gmail.com".
 */
const LOOK_ALIKES: Record<string, string> = {
  а: 'a',
  в: 'b',
  е: 'e',
  ё: 'e',
  к: 'k',
  м: 'm',
  н: 'h',
  о: 'o',
  р: 'p',
  с: 'c',
  т: 't',
  у: 'y',
  х: 'x',
  і: 'i',
  ї: 'i',
  ј: 'j',
  ѕ: 's',
  ԁ: 'd',
  ӏ: 'l',
  ԛ: 'q',
  ԝ: 'w',
  ɡ: 'g',
  ı: 'i',
  α: 'a',
  β: 'b',
  ε: 'e',
  η: 'n',
  ι: 'i',
  κ: 'k',
  ν: 'v',
  ο: 'o',
  ρ: 'p',
  τ: 't',
  υ: 'u',
  χ: 'x',
  ω: 'w',
}

/**
 * The text folded for finding things in, with where each folded character came from. Digits of
 * any script become 0 to 9, look-alike letters become Latin, dashes become "-", wide and styled
 * forms become plain (NFKC), letters become lower case, a run of white space or of characters
 * that look like a space becomes one space (or one line break), and characters that draw nothing or only mark another (zero width, variation
 * selectors, accents, the keycap mark) are left out. What is found is hidden in the original
 * text, by the map.
 */
function fold(text: string): { folded: string; from: number[] } {
  let folded = ''
  const from: number[] = []
  let index = 0
  for (const char of text) {
    const at = index
    index += char.length
    if (/[\p{Cf}\p{M}]/u.test(char)) continue
    let out: string
    if (/[\s\u115f\u1160\u2800\u3164\uffa0]/u.test(char)) {
      // A run of white space is one space, or one line break if it holds one.
      const lineBreak = /[\n\r\v\f\u2028\u2029]/u.test(char)
      const last = folded[folded.length - 1]
      if (last === ' ' || last === '\n') {
        if (lineBreak && last === ' ') folded = `${folded.slice(0, -1)}\n`
        continue
      }
      out = lineBreak ? '\n' : ' '
    } else if (/\p{Nd}/u.test(char)) out = String(digitValue(char))
    else if (/[\p{Pd}\u2212]/u.test(char)) out = '-'
    else {
      const plain = char.normalize('NFKC').toLowerCase()
      out = [...plain].map((c) => LOOK_ALIKES[c] ?? c).join('')
    }
    // One entry for each UTF-16 unit, since that is how a match's index counts.
    for (let unit = 0; unit < out.length; unit++) {
      folded += out[unit]
      from.push(at)
    }
  }
  from.push(index)
  return { folded, from }
}

/**
 * The value of a decimal digit of any script. Unicode puts each script's digits 0 to 9 in a
 * row, and rows that touch come in tens, so the value is the place in the run of digits.
 */
function digitValue(char: string): number {
  const code = char.codePointAt(0) as number
  let start = code
  while (start > 0 && /\p{Nd}/u.test(String.fromCodePoint(start - 1))) start--
  return (code - start) % 10
}

const L = '[\\p{L}\\p{N}]'
const LABEL = `${L}[\\p{L}\\p{N}-]*`
const LOCAL = '(?<![\\p{L}\\p{N}._%+-])[\\p{L}\\p{N}._%+-]+'
const LINK_ENDINGS =
  'com|net|org|io|dev|co|me|app|ai|in|uk|de|tech|xyz|info|ly|gg|us|ca|au|nz|br|pk|bd|lk|eu|fr|nl|es|se|ch|ie|sg|za|jp|so|design|codes|site|online|cloud|page|work|studio|blog|link|to|be|cc|tv|ru|cn'
/** Where a phrase ends: the end of the text or a line, or punctuation. */
const PHRASE_ENDS = '(?=[.,;:!?)]*(?:\\s*$|\\s*[\\n,;!?)]|[.:]\\s))'
/** What can't follow an ending. */
const ENDS = '(?![\\p{L}\\p{N}_-])'
/**
 * Package tags, which follow an "@" with no dot ("eslint@latest", "next@canary"), and image
 * digests ("docker@sha256:abc").
 */
const NOT_A_DOMAIN =
  '(?:latest|next|canary|beta|alpha|rc|stable|lts|nightly|experimental|dev|sha\\d+)'
/**
 * A version, also one with a pre-release tag: "15.1.0", "1.2.3-beta.1". A part of the tag after
 * a dot needs a digit, so "2.0-proton.me" is a domain and not a version.
 */
const VERSION =
  '\\d+(?:\\.\\d+)+(?:-[\\p{L}\\p{N}]+(?:\\.[\\p{L}]*\\d[\\p{L}\\p{N}]*)*)?(?:\\+[\\p{L}\\p{N}.]+)?(?![\\p{L}\\p{N}.-])'
/** A machine address: four numbers, "10.0.0.1". An email at one is still an email. */
const IPV4 = '\\d{1,3}(?:\\.\\d{1,3}){3}(?![\\p{L}\\p{N}.-])'
const AT_SPACED = '\\s?@\\s?'
const AT_BRACKETED = '\\s*[[({<]\\s*(?:@|at)\\s*[\\])}>]\\s*'
const DOT_SPACED = '\\s?\\.\\s?'
const DOT_BRACKETED = '\\s*[[({<]\\s*(?:\\.|dot)\\s*[\\])}>]\\s*'
/** "@", also as "[at]" or "(at)". */
const AT = `(?:${AT_SPACED}|${AT_BRACKETED})`
/** ".", also as "[.]", "(dot)" and the like. */
const DOT = `(?:${DOT_SPACED}|${DOT_BRACKETED})`
/**
 * "jane@mail.example.org", "jane.doe@gmail" with no dot, "jane @ gmail . com" and
 * "jane[at]gmail[.]com". A version is not a domain ("next@15.1.0", "pkg@1.2.3-beta.1"), and
 * one with no dot must start with a letter ("react@19", "meet@5pm"). With spaces or brackets
 * round the "@" or a ".", the address must end in a known ending. A full stop before a word
 * that is also an ending reads as one too ("Meet me @ cafe. In an hour" is hidden): phone
 * keyboards write "jane @ proton. Me" the same way, so the two can't be told apart.
 */
const EMAIL = new RegExp(
  [
    `${LOCAL}@(?!(?!${IPV4})${VERSION})(?=[\\p{N}.-]*\\p{L})${LABEL}(?:\\.${LABEL})+`,
    `${LOCAL}@(?!${NOT_A_DOMAIN}(?![\\p{L}\\p{N}-]))\\p{L}[\\p{L}\\p{N}-]*`,
    `${LOCAL}${AT}${LABEL}(?:${DOT}${LABEL})*?${DOT}(?:${LINK_ENDINGS})${ENDS}`,
  ].join('|'),
  'gu',
)
/** The endings of payment ids, such as UPI, that look like an email with no dot. */
const PAYMENT_SUFFIX =
  /@(?:ok[a-z]+|ybl|paytm|pt[a-z]+|upi|apl|ibl|axl|axisbank|icici|sbi|hdfcbank|ikwik)$/
/** "$jane" as a payment handle, but never an amount such as "$50". */
const CASHTAG = /(?<![\p{L}\p{N}_$])\$[a-z][a-z0-9_]{2,19}(?![\p{L}\p{N}_])/gu
/** A bank account number written as an IBAN. */
const IBAN =
  /(?<![\p{L}\p{N}])[a-z]{2}\d{2}(?:\s?[a-z0-9]{4}){2,7}(?:\s?[a-z0-9]{1,3})?(?![\p{L}\p{N}])/gu
const URL_LINK = /(?:https?:\/\/|(?<![\p{L}\p{N}])www\.)[^\s<>"'`]+/gu
/** Endings in other scripts, folded as the text is. */
const OTHER_ENDINGS = [
  'рф',
  'рус',
  'укр',
  'бел',
  'срб',
  'мкд',
  'қаз',
  'ею',
  'ελ',
  '中国',
  '中國',
  '公司',
  '网络',
  '在线',
  '网址',
  '香港',
  '台湾',
  '台灣',
  '日本',
  'コム',
  '한국',
  'भारत',
  'بھارت',
  'مصر',
  'السعودية',
  'امارات',
  'ایران',
]
  .map((ending) => fold(ending).folded)
  .join('|')
/**
 * A bare domain, with any path after it, but not code: what follows the ending can't be "(",
 * "_", a letter or digit, or a dot with more after it ("console.info(x)", "df.to_csv()").
 * Endings in other scripts count when they are real ones ("пример.рф") or a path follows, so a
 * missing space after a full stop ("Merci.Ça marche") is left alone.
 */
const BARE_LINK = new RegExp(
  `(?<![\\p{L}\\p{N}.@/_-])(?:[\\p{L}\\p{N}-]+\\.)+(?:${LINK_ENDINGS}|${OTHER_ENDINGS}|(?=\\p{L}*[^\\x00-\\x7f])\\p{L}{2,}(?=/))(?![\\p{L}\\p{N}_(-])(?!\\.[\\p{L}\\p{N}])(?:/[^\\s<>"'\`]*)?`,
  'gu',
)
/** Words before a spelled-out "dot" that make it a sentence: "a dot in the image". */
const NOT_A_NAME = '(?:a|an|the|at|in|of|on|my|our|your|is|for|to|and|or|with|by|that|this)'
/**
 * A domain written with its dots spelled out or in brackets: "evil[.]com/pay", "jane dot
 * com". Endings that are also English words ("in", "me", "to") count only in brackets, and
 * "dot net" is the language, not a link ("a dot net developer", "the dot com era").
 */
const SPELLED_LINK = new RegExp(
  `(?<![\\p{L}\\p{N}.@/_-])(?:${LABEL}${DOT_BRACKETED}(?:${LINK_ENDINGS})|(?!${NOT_A_NAME}\\s)${LABEL}\\sdot\\s(?:com|org|io|dev|app|ai|xyz|info|gg|tech|online|site))${ENDS}(?:/[^\\s<>"'\`]*)?`,
  'gu',
)
/** An email address with "at" and "dot" spelled out: "jane dot doe at proton dot me". */
const SPELLED_EMAIL = new RegExp(
  `${LOCAL}(?:\\sdot\\s[\\p{L}\\p{N}_%+-]+)*\\sat\\s(?!${NOT_A_NAME}\\sdot\\s)${LABEL}(?:\\sdot\\s${LABEL})*?\\sdot\\s(?:${LINK_ENDINGS})${ENDS}`,
  'gu',
)
/** Mail services whose domain after "at" makes the word before it a name. */
const MAIL_PROVIDERS =
  '(?:gmail|googlemail|yahoo|ymail|outlook|hotmail|live|msn|icloud|aol|proton|protonmail|pm|zoho|yandex|gmx|mail|fastmail|tutanota|tuta|hey|rediffmail)'
/**
 * A local part that reads as a name to write to: letters with a dot or an underscore between
 * them, or letters and digits together ("jane.doe", "j_doe", "jane99"). A number, a time such
 * as "10am", or a word with dots after it ("e.g.", "wait...") is not one.
 */
const NAME_LIKE =
  '(?<![\\p{L}\\p{N}._%+-])(?![\\p{N}]+(?:am|pm)?\\s)(?=[\\p{L}\\p{N}._%+-]*\\p{L})(?=[\\p{L}\\p{N}._%+-]*(?:[\\p{L}\\p{N}][._][\\p{L}\\p{N}]|\\p{L}\\p{N}|\\p{N}\\p{L}))[\\p{L}\\p{N}._%+-]*[\\p{L}\\p{N}]'
/**
 * An email address with only the "@" spelled out: "jane at gmail.com", "jane.doe at
 * work.example". The whole address is hidden, not only the domain, so the name does not show.
 * Only a name-like local part, or a mail service as the domain itself ("outlook.co.uk",
 * "gmail.com.au", not "mail.google.com"), counts, so "we met at google.com" and "stuck at step.in" keep their
 * words (the link in them is still hidden). A domain with a path after it is a link
 * ("jane.doe at example.com/docs").
 */
const SPOKEN_AT_EMAIL = new RegExp(
  `(?:${NAME_LIKE}\\sat\\s${LABEL}(?:\\.${LABEL})*|${LOCAL}\\sat\\s${MAIL_PROVIDERS}(?:\\.com?)?)\\.(?:${LINK_ENDINGS})${ENDS}(?![/.][\\p{L}\\p{N}])`,
  'gu',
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
  'node.js',
  'next.js',
  'vue.js',
])
const APPS =
  '(?:tele\\s?gram|telegrm|telgram|tg|whats\\s?app|watsapp|whatsap|wa|skype|discord|wechat|viber|signal|instagram|insta|ig|linkedin|snapchat|snap|twitter|kakao|facebook|fb)'
const PAY_APPS = '(?:paypal|venmo|cashapp|cash\\sapp|zelle|revolut|payoneer|gpay|phonepe|wise)'
/**
 * A handle after an app's name, in the shapes people write one: "telegram: jane", "venmo @jane",
 * "@jane on telegram", "skype: live:jane", "discord: jane#1234". A plain word counts only after
 * a colon and at the end of a phrase ("telegram: jane."); otherwise the handle must have a
 * digit, dot, _ or @ in it ("my skype is jane.doe", "paypal me jane_doe", "signal: jane.99").
 * So "paypal is fine", "telegram bot", "signal the team" and "Signal: the build passed" stay.
 * A short reply after the colon is not a name ("Signal: received, thanks"), but a handle after
 * one still is ("Telegram: sure, jane_99").
 */
const HANDLE_LABEL = '(?:\\s(?:id|handle|name|me|profile|username|user|account))?'
const REPLY_WORDS =
  '(?:yes|yep|yeah|no|nope|nah|ok|okay|done|sent|received|thanks|thank|sure|fine|great|good|later|soon|today|tomorrow|none|same|agreed)'
/** A short reply, when nothing that a name could hold follows it. */
const REPLY = `${REPLY_WORDS}(?![a-z0-9_#:@-]|\\.[a-z0-9])`
const handleOf = (apps: string, sigil: string) => {
  // A dot only inside a name, so the full stop after "telegram: jane." is not part of it.
  const name = '(?:[a-z0-9_+-]|\\.(?=[a-z0-9_+-]))'
  const special = `(?=${name}*(?:[0-9_+@-]|\\.[a-z0-9_+-]))`
  const label = HANDLE_LABEL
  const replies = `(?:${REPLY}[\\s,.;:!?-]+){0,3}`
  const handle = `(?:${sigil}${name}{2,}|${special}${name}{3,}|live:${name}{2,}|[a-z0-9_.]{2,}#\\d{4})`
  return new RegExp(
    [
      `${apps}${label}\\s?:\\s?${replies}(?:${handle}|(?!${REPLY})[a-z0-9_-]{3,}${PHRASE_ENDS})`,
      `${apps}${label}\\s?(?:-|is|me)?\\s(?:${sigil}${name}{2,}|${special}${name}{3,})`,
      `${apps}\\s${sigil}${name}{2,}`,
      `${sigil}${name}{2,}\\s(?:on|at)\\s${apps}`,
    ]
      .map((p) => `(?<![a-z0-9])${p}(?![a-z0-9])`)
      .join('|'),
    'g',
  )
}
const HANDLE = handleOf(APPS, '@')
const PAY_HANDLE = handleOf(PAY_APPS, '[@$]')
/**
 * Something that can only be a handle: "@jane", a word with letters and a digit, _, ., # or +
 * in it ("jane_99", "jane.doe"), "live:jane" or "jane#1234".
 */
const HANDLE_TOKEN =
  '(?<![a-z0-9_.@#+-])(?:@[a-z0-9_.-]{2,}|live:[a-z0-9_.-]{2,}|(?=[a-z0-9_.#+-]*[a-z])(?=[a-z0-9_.#+-]*[0-9_.#+])[a-z0-9_][a-z0-9_.#+-]*[a-z0-9_])(?![a-z0-9_.@#+-])'
/**
 * An app's name and a handle near each other on the same line, in either order: "add jane_99
 * on whatsapp", "Telegram? jane_99", "@jane_99 (telegram)". From the first to the last is
 * hidden. Ordinary text can look like this ("telegram v2"); it is hidden too.
 */
const nearApp = (apps: string) => {
  const app = `(?<![a-z0-9])${apps}(?![a-z0-9])`
  // "add jane on whatsapp": a verb, one plain word that is not a pronoun, and the app.
  const word = `(?!(?:out|them|him|her|you|us|me|it|back|now|here|there|later|anytime|directly|all|everyone|team)\\s)[a-z0-9_.-]{3,}`
  const asked = `(?<![a-z0-9])(?:add|find|message|msg|text|dm|contact|ping|reach|call|follow|invite)\\s+(?:me\\s+)?(?:as\\s+)?${word}\\s*,?\\s+(?:on|via|in|at|through)\\s+${app}`
  return new RegExp(
    `${app}[^\\n]{0,80}?${HANDLE_TOKEN}|${HANDLE_TOKEN}[^\\n]{0,80}?${app}|${asked}`,
    'g',
  )
}
const NEAR_HANDLE = nearApp(APPS)
const NEAR_PAY_HANDLE = nearApp(PAY_APPS)
/**
 * Digits with what people put between them in a phone number: white space and any punctuation
 * or symbol, up to four in a row, and a comma or "#" right between digits. The letters o, i, l,
 * s, z and b typed for 0, 1, 1, 5, 2 and 8 count as digits.
 */
const SEP_CHAR = '(?:(?![,#])[\\s\\p{P}\\p{S}])'
const SEP = `${SEP_CHAR}{0,4}`
const NUMBER_RUN = new RegExp(
  `(?<![\\d+])\\+?\\(?\\d(?:(?:[,#]|${SEP})(?:\\d|[oilszb]{1,2}(?=${SEP}\\d)))*`,
  'gu',
)
/**
 * Dates (with a time, or as a range), year ranges, times, money and thousands ("1,234,567") are
 * digits with separators too.
 * One that stands apart from other digits is covered over before phone numbers are looked for,
 * keeping every other character where it was. One next to other digits is left, since it could
 * be part of a number ("415 555 10:34", "$415 555 0134"), and so is money or thousands of ten
 * digits or more.
 */
const DAY_WRITTEN =
  '(?:(?:19|20)\\d\\d[-/.]\\d\\d?[-/.]\\d\\d?|\\d\\d?[-/.]\\d\\d?[-/.](?:19|20)\\d\\d)'
/**
 * A time of day: hours 00 to 23, minutes and seconds 00 to 59, and no digit just before it.
 * Only a real time-zone offset is part of it (hours up to 14, minutes 00, 30 or 45):
 * "14:15:55+05:30" is a time, and in "14:15:55+1234" or "21:25:55-12:34" what follows is
 * not an offset.
 */
const TIME_WRITTEN =
  '(?<!\\d)(?:[01]?\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d{1,6}(?!\\d))?)?(?:z|[+-](?:0\\d|1[0-4])(?::?(?:00|30|45))?(?!:?\\d))?'
const NOT_PHONE_PARTS = new RegExp(
  `(?<!\\d${SEP}|\\d[,#])(?:\\d{1,3}(?:,\\d{3})+|${DAY_WRITTEN}(?:\\s?(?:-|to)\\s?${DAY_WRITTEN})?(?:[\\st]${TIME_WRITTEN})?|(?:19|20)\\d\\d\\s?-\\s?(?:19|20)\\d\\d|${TIME_WRITTEN}(?:\\s?-\\s?${TIME_WRITTEN})?|[$€£₹]\\s?\\d[\\d,.]*)(?!${SEP}\\d|[,#]\\d)`,
  'gu',
)
/** A time, or a range of two, with any offset and fraction it has: all of it is counted. */
const TIME_IN_PART = new RegExp(`${TIME_WRITTEN}(?:\\s?-\\s?${TIME_WRITTEN})?`, 'gu')
/**
 * Money and thousands of ten digits or more could be a phone number, and so could a time:
 * a time (or a range of two) whose digits, with its offset and fraction, come to ten or more
 * is read as a number, also after a date ("Call 14:15:55-1200", "21:25:55 - 12:34"). Some
 * real times are then hidden before the contract ("14:15:55+05:30"), which is the safe side.
 */
function coverPart(part: string): string {
  const money = /^(?:[$€£₹]|\d{1,3},)/u.test(part) && part.replace(/\D/g, '').length >= 10
  const longTime = (part.match(TIME_IN_PART) ?? []).some((t) => t.replace(/\D/g, '').length >= 10)
  return money || longTime ? part : 'x'.repeat(part.length)
}
/** A package version after "@", in "typescript@5.4.5" and "pkg@1.2.3-beta.1". */
const VERSION_TAG = new RegExp(`@(?!${IPV4})${VERSION}`, 'gu')
/** Machine addresses and decimals, which a run on its own can be. */
const NOT_PHONE = [/^(?:\d{1,3}\.){3}\d{1,3}$/, /^\d+\.\d+$/]

type Span = { start: number; end: number; kind: HiddenKind }

function spansOf(
  folded: string,
  pattern: RegExp,
  kind: (found: string, at: number) => HiddenKind | null,
) {
  const spans: Span[] = []
  for (const match of folded.matchAll(pattern)) {
    const [found] = match
    const k = kind(found, match.index)
    if (k !== null) spans.push({ start: match.index, end: match.index + found.length, kind: k })
  }
  return spans
}

/** With a country code 8 digits are enough; without one, ask for 10. */
const isPhoneLength = (digits: number, plus: boolean) => digits <= 15 && digits >= (plus ? 8 : 10)

/**
 * A run of digits that holds a phone number: 10 to 15 digits, or 8 or more with a country code.
 * Two numbers side by side read as one run too long for either, so any neighbouring groups of
 * digits in it that add up to a phone number count.
 */
function isPhone(run: string): boolean {
  const trimmed = run.trim()
  if (NOT_PHONE.some((pattern) => pattern.test(trimmed))) return false
  const groups = trimmed.match(/[\doilszb]+/g) ?? []
  return groups.some((_, start) => {
    let digits = 0
    for (let end = start; end < groups.length && digits <= 15; end++) {
      digits += (groups[end] as string).length
      if (isPhoneLength(digits, start === 0 && trimmed.startsWith('+'))) return true
    }
    return false
  })
}

/**
 * Where a find that ends at `end` in the folded text ends in the original. A character can fold
 * to more than one ("⑷" is "(4)"); a find that ends inside one takes all of it.
 */
function endOf(from: readonly number[], end: number): number {
  let at = end
  while (at > 0 && at < from.length - 1 && from[at] === from[at - 1]) at++
  return from[at] as number
}

/**
 * The folded text with the spaces taken out of text spelled one character at a time ("j a n e
 * @ g m a i l . c o m"), and where each character came from. Null when there is none.
 */
function squeeze(
  folded: string,
  from: readonly number[],
): { folded: string; from: number[] } | null {
  const spelled =
    /(?<![\p{L}\p{N}@._:#+/$-])(?:[a-z0-9@._:#+/$-] ){3,}[a-z0-9@._:#+/$-](?![\p{L}\p{N}@._#+/$-])/gu
  const inside = new Set<number>()
  for (const match of folded.matchAll(spelled)) {
    for (let i = 1; i < match[0].length; i += 2) inside.add(match.index + i)
  }
  if (inside.size === 0) return null
  let out = ''
  const map: number[] = []
  for (let i = 0; i < folded.length; i++) {
    if (inside.has(i)) continue
    out += folded[i]
    map.push(from[i] as number)
  }
  map.push(from[folded.length] as number)
  return { folded: out, from: map }
}

export type Hidden = {
  /** The text as it is shown. */
  text: string
  /** What kinds of thing were hidden, each once, in a fixed order. */
  hidden: HiddenKind[]
  /** The whole text was hidden because something was found that could not be pointed at. */
  wholeHidden: boolean
}

const KIND_ORDER: readonly HiddenKind[] = ['email', 'phone', 'link', 'handle', 'payment']

/**
 * Hides contact details and payment details in a text: email addresses, phone numbers, links
 * (a payment link is a link), messaging handles, payment handles and bank account numbers. It
 * looks at the text folded (see `fold`), so digits of any script, look-alike letters, wide
 * forms and characters that draw nothing don't slip past, and replaces what it finds in the
 * original with `[hidden]`. Then the profile check for contact details (NXGP-35) runs on what
 * is left, folded the same way; if it still finds anything, the whole text is hidden.
 */
export function hideContactDetails(raw: string): Hidden {
  if (typeof raw !== 'string') throw new RangeError('text must be a string')
  const { folded, from } = fold(raw)
  const spans: Span[] = [
    ...spansOf(folded, EMAIL, (found) =>
      PAYMENT_SUFFIX.test(found.replace(/\s/g, '')) ? 'payment' : 'email',
    ),
    ...spansOf(folded, SPELLED_EMAIL, () => 'email'),
    ...spansOf(folded, SPOKEN_AT_EMAIL, () => 'email'),
    ...spansOf(folded, CASHTAG, () => 'payment'),
    ...spansOf(folded, IBAN, (found) =>
      (found.match(/\d/g)?.length ?? 0) >= 10 ? 'payment' : null,
    ),
    ...spansOf(folded, URL_LINK, () => 'link'),
    ...spansOf(folded, BARE_LINK, (found) => (NOT_A_LINK.has(found) ? null : 'link')),
    ...spansOf(folded, SPELLED_LINK, () => 'link'),
    ...spansOf(folded, PAY_HANDLE, () => 'payment'),
    ...spansOf(folded, HANDLE, () => 'handle'),
    ...spansOf(folded, NEAR_PAY_HANDLE, () => 'payment'),
    ...spansOf(folded, NEAR_HANDLE, () => 'handle'),
    ...spansOf(folded.replace(NOT_PHONE_PARTS, coverPart), NUMBER_RUN, (found) =>
      isPhone(found) ? 'phone' : null,
    ),
  ].map((span) => ({ ...span, start: from[span.start] as number, end: endOf(from, span.end) }))
  const squeezed = squeeze(folded, from)
  if (squeezed !== null) {
    const again: Span[] = [
      ...spansOf(squeezed.folded, EMAIL, () => 'email'),
      ...spansOf(squeezed.folded, SPELLED_EMAIL, () => 'email'),
      ...spansOf(squeezed.folded, URL_LINK, () => 'link'),
      ...spansOf(squeezed.folded, BARE_LINK, (found) => (NOT_A_LINK.has(found) ? null : 'link')),
      ...spansOf(squeezed.folded, PAY_HANDLE, () => 'payment'),
      ...spansOf(squeezed.folded, HANDLE, () => 'handle'),
      ...spansOf(squeezed.folded, NEAR_PAY_HANDLE, () => 'payment'),
      ...spansOf(squeezed.folded, NEAR_HANDLE, () => 'handle'),
    ]
    for (const span of again) {
      spans.push({
        ...span,
        start: squeezed.from[span.start] as number,
        end: endOf(squeezed.from, span.end),
      })
    }
  }
  spans.sort((a, b) => a.start - b.start || b.end - a.end)

  // Overlapping finds are hidden as one.
  const merged: Span[] = []
  for (const span of spans) {
    const last = merged[merged.length - 1]
    if (last !== undefined && span.start < last.end) {
      if (span.end > last.end) last.end = span.end
      continue
    }
    merged.push({ ...span })
  }
  let out = ''
  let at = 0
  for (const span of merged) {
    out += raw.slice(at, span.start) + HIDDEN_TEXT
    at = span.end
  }
  out += raw.slice(at)

  const kinds = new Set(spans.map((span) => span.kind))
  // The safety net: what the profile check still finds can't be pointed at, so all of it goes.
  // A package version after "@" ("next@15.1.0") is not an address, though the check reads one.
  const left = findContactDetails(
    fold(out.split(HIDDEN_TEXT).join(' ')).folded.replace(VERSION_TAG, ' '),
  )
  if (left.length > 0) {
    for (const kind of left) kinds.add(kind)
    return {
      text: HIDDEN_MESSAGE,
      hidden: KIND_ORDER.filter((k) => kinds.has(k)),
      wholeHidden: true,
    }
  }
  return { text: out, hidden: KIND_ORDER.filter((k) => kinds.has(k)), wholeHidden: false }
}

const KIND_NAMES: Record<HiddenKind, string> = {
  email: 'an email address',
  phone: 'a phone number',
  link: 'a link',
  handle: 'a messaging handle',
  payment: 'payment details',
}

const WHY = 'Contact details and payment links stay hidden until the contract is signed.'

function listOf(hidden: readonly HiddenKind[]): string {
  const names = KIND_ORDER.filter((k) => hidden.includes(k)).map((k) => KIND_NAMES[k])
  return names.length <= 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1] as string}`
}

/** What the sender is told about what was hidden in their message, and why. */
export function hiddenNotice(hidden: readonly HiddenKind[], wholeHidden = false): string {
  if (hidden.length === 0) return ''
  if (wholeHidden) {
    return `We hid your message because it looked like it held ${listOf(hidden)}. ${WHY}`
  }
  return `We hid ${listOf(hidden)} in your message. ${WHY}`
}

/** What everyone else in the Workroom is told about a message with something hidden. */
export function hiddenNoticeForOthers(hidden: readonly HiddenKind[], wholeHidden = false): string {
  if (hidden.length === 0) return ''
  if (wholeHidden)
    return `A message was hidden because it looked like it held contact details. ${WHY}`
  const list = listOf(hidden)
  return `${list.charAt(0).toUpperCase()}${list.slice(1)} in this message ${hidden.length === 1 && !hidden.includes('payment') ? 'was' : 'were'} hidden. ${WHY}`
}

// --- The engagement and who is acting -----------------------------------------------------

/** An engagement as the Workroom reads it. Other fields of the row are ignored. */
export type WorkroomEngagement = {
  id: string
  clientOrgId: OrganizationId
  developerUserId: UserId
  status: EngagementStatus
  source: EngagementSource
  /** When the contract was signed, or null before. */
  contractSignedAt: string | null
  /** Whether a dispute about the engagement is open. */
  disputeOpen: boolean
  repoUrl: string | null
  trackerUrl: string | null
}

export type WorkroomActor =
  | { role: 'client'; userId: UserId; orgId: OrganizationId }
  | { role: 'developer'; userId: UserId }
  | { role: 'staff'; userId: UserId }
  /** An automated process, such as Scout or the email job. */
  | { role: 'system'; id: string }

/** The id Scout acts under when it drafts the weekly note. */
export const SCOUT = 'scout'

type Context = { actor: WorkroomActor; now: string }

/** Events for the outbox and Realtime: ids only, never what a person wrote. */
export type WorkroomEvent = {
  type:
    | 'workroom.message_posted'
    | 'workroom.file_added'
    | 'workroom.links_changed'
    | 'workroom.note_drafted'
    | 'workroom.note_edited'
    | 'workroom.note_shared'
    | 'workroom.staff_viewed'
    | 'workroom.file_scanned'
    | 'trust.flagged'
  engagementId: string
  /** For a trust flag: why, and the person whose messages had something hidden. */
  reason?: 'circumvention'
  userId?: UserId
}

/** An engagement as the Workroom reads it, or null when any part of it does not read. */
export function readEngagement(value: unknown): WorkroomEngagement | null {
  if (!isRecord(value) || !isId64(value.id) || !isId('org', value.clientOrgId)) return null
  if (!isId('usr', value.developerUserId)) return null
  const { status, source, contractSignedAt, disputeOpen, repoUrl, trackerUrl } = value
  if (!isIn(ENGAGEMENT_STATUSES, status) || !isIn(ENGAGEMENT_SOURCES, source)) return null
  if (contractSignedAt !== null && readTime(contractSignedAt) === null) return null
  if (typeof disputeOpen !== 'boolean') return null
  if (repoUrl === undefined || trackerUrl === undefined) return null
  // A contract is signed before work starts, so an engagement that ran has one.
  if (
    (status === 'active' || status === 'paused' || status === 'completed') &&
    contractSignedAt === null
  ) {
    return null
  }
  return {
    id: value.id,
    clientOrgId: value.clientOrgId,
    developerUserId: value.developerUserId,
    status,
    source,
    contractSignedAt: contractSignedAt as string | null,
    disputeOpen,
    // A stored link that no longer passes the link rules is left out, not the whole Workroom.
    repoUrl: repoUrl === null || linkProblem(repoUrl) !== null ? null : (repoUrl as string),
    trackerUrl:
      trackerUrl === null || linkProblem(trackerUrl) !== null ? null : (trackerUrl as string),
  }
}

function checkContext(context: Context): number {
  if (!isRecord(context)) throw new RangeError('context is required: the actor and now')
  return nowMillis(context.now)
}

/**
 * Whether the contract was signed by now. No clock drift is allowed here: a signing time
 * even a moment ahead counts as not signed, so details stay hidden.
 */
const signed = (e: WorkroomEngagement, nowMs: number): boolean => {
  const at = readTime(e.contractSignedAt)
  return at !== null && at <= nowMs
}

export type Access = {
  canRead: boolean
  canPost: boolean
  /** Which side the person is on. */
  side: 'client' | 'developer' | 'staff'
  /** Staff only: what to write to the audit log. */
  audit: { userId: UserId; reason: string; at: string } | null
  event: WorkroomEvent | null
}

/**
 * Who may read and post in a Workroom. The client's members and the developer read and post,
 * except in a cancelled engagement, which they can still read. NXGP staff read, and never post,
 * only while a dispute is open or for an NXGP-led engagement, and only with a reason, which
 * comes back for the audit log. Scout and other processes have no access of their own.
 */
export function workroomAccess(
  engagement: unknown,
  context: Context & { staffReason?: unknown },
): RuleResult<Access> {
  const nowMs = checkContext(context)
  const e = readEngagement(engagement)
  if (e === null) return fail('engagement', 'The engagement could not be read.')
  const { actor } = context
  if (!isRecord(actor)) return fail('actor', 'Who is acting could not be read.')
  if (actor.role === 'system') {
    return fail('actor', 'Scout and other automated jobs have no access of their own.')
  }
  const canPost = e.status !== 'cancelled'
  if (actor.role === 'client') {
    if (!isId('usr', actor.userId) || actor.orgId !== e.clientOrgId) {
      return fail('actor', 'Only people on this engagement can open its Workroom.')
    }
    return { ok: true, value: { canRead: true, canPost, side: 'client', audit: null, event: null } }
  }
  if (actor.role === 'developer') {
    if (actor.userId !== e.developerUserId) {
      return fail('actor', 'Only people on this engagement can open its Workroom.')
    }
    return {
      ok: true,
      value: { canRead: true, canPost, side: 'developer', audit: null, event: null },
    }
  }
  if (actor.role !== 'staff' || !isId('usr', actor.userId)) {
    return fail('actor', 'Only people on this engagement can open its Workroom.')
  }
  if (!e.disputeOpen && e.source !== 'nxgp_led') {
    return fail('actor', 'Staff can open a Workroom for a dispute or an NXGP-led engagement only.')
  }
  const problem = textProblem(context.staffReason, MAX_REASON_LENGTH)
  if (problem !== null) return fail('staffReason', `The reason ${problem}`)
  return {
    ok: true,
    value: {
      canRead: true,
      canPost: false,
      side: 'staff',
      audit: {
        userId: actor.userId,
        reason: oneKindOfLineBreak(context.staffReason as string),
        at: new Date(nowMs).toISOString(),
      },
      event: { type: 'workroom.staff_viewed', engagementId: e.id },
    },
  }
}

/**
 * The Realtime channel for an engagement's Workroom. Whoever subscribes has to pass
 * `workroomAccess` first, checked with their own session.
 */
export function realtimeChannel(engagementId: string): string {
  if (!isId64(engagementId)) throw new RangeError('engagementId does not read')
  return `workroom:${engagementId}`
}

/** A participant who may post now, or why not. */
function asPoster(
  engagement: unknown,
  context: Context,
): RuleResult<{ e: WorkroomEngagement; userId: UserId; nowMs: number }> {
  const nowMs = checkContext(context)
  if (isRecord(context.actor) && context.actor.role === 'staff') {
    return fail('actor', 'Staff can read this Workroom but not post in it.')
  }
  const access = workroomAccess(engagement, context)
  if (!access.ok) return access
  if (!access.value.canPost) {
    return fail(
      'engagement',
      'The engagement was cancelled, so the Workroom can be read but not posted in.',
    )
  }
  const e = readEngagement(engagement) as WorkroomEngagement
  return { ok: true, value: { e, userId: (context.actor as { userId: UserId }).userId, nowMs } }
}

// --- Messages -----------------------------------------------------------------------------

export type Message = {
  id: string
  engagementId: string
  authorId: UserId
  /** The text as it is shown, with anything hidden already taken out. */
  body: string
  /** The message it replies to, or null for a new thread. */
  parentId: string | null
  /** The first message of the thread, which is itself for a new thread. */
  threadId: string | null
  attachmentIds: string[]
  /** What was hidden before the contract was signed. */
  hidden: HiddenKind[]
  /** The whole message was hidden, by the safety net or because hiding made it too long. */
  wholeHidden: boolean
  createdAt: string
}

export type MessageInput = { body: unknown; parentId: unknown; attachmentIds: unknown }

function readMessage(value: unknown): Message | null {
  if (!isRecord(value) || !isId64(value.id) || !isId64(value.engagementId)) return null
  if (!isId('usr', value.authorId) || typeof value.body !== 'string') return null
  const { parentId, threadId, attachmentIds, hidden, createdAt } = value
  if (parentId !== null && !isId64(parentId)) return null
  if (!isId64(threadId) || readTime(createdAt) === null) return null
  if (!Array.isArray(attachmentIds) || !attachmentIds.every(isId64)) return null
  if (!Array.isArray(hidden) || !hidden.every((k) => isIn(KIND_ORDER, k))) return null
  if (typeof value.wholeHidden !== 'boolean') return null
  return value as Message
}

/**
 * A participant posts a message, as a new thread or as a reply. A reply to a reply joins the
 * same thread. Attachments are files already in this Workroom. Before the contract is signed,
 * contact details and payment links are hidden and the sender is told why, and once someone's
 * messages have had something hidden `flagAfterHidden` times a signal goes to staff, once. The
 * message to save comes back without an id; the database gives it one.
 */
export function postMessage(
  engagement: unknown,
  thread: {
    messages: readonly unknown[]
    files: readonly unknown[]
    /** How many of this person's messages in this Workroom had something hidden before. */
    hiddenBefore: number
    /** Whether this person was flagged for it in this Workroom already. */
    flaggedBefore: boolean
  },
  input: MessageInput,
  context: Context,
  settings: WorkroomSettings,
): RuleResult<{
  message: Omit<Message, 'id' | 'threadId'> & { threadId: string | null }
  /** What the sender is told, when something was hidden. */
  notice: string | null
  /**
   * What was written, when something was hidden, for staff to look at if it is flagged. Store
   * it only where staff alone can read it, and never show it in the Workroom.
   */
  hiddenOriginal: string | null
  flag: WorkroomEvent | null
  event: WorkroomEvent
}> {
  checkSettings(settings)
  const poster = asPoster(engagement, context)
  if (!poster.ok) return poster
  const { e, userId, nowMs } = poster.value
  if (!isRecord(thread) || !Array.isArray(thread.messages) || !Array.isArray(thread.files)) {
    return fail('thread', 'The Workroom could not be read.')
  }
  if (!isWhole(thread.hiddenBefore, 0, Number.MAX_SAFE_INTEGER)) {
    return fail(
      'hiddenBefore',
      'How often this person’s messages had something hidden could not be read.',
    )
  }
  if (typeof thread.flaggedBefore !== 'boolean') {
    return fail('flaggedBefore', 'Whether this person was flagged already could not be read.')
  }
  if (!isRecord(input)) return fail('message', 'The message could not be read.')

  const problems: Problem[] = []
  const body = textProblem(input.body, MAX_MESSAGE_LENGTH)
  if (body !== null) problems.push({ field: 'body', message: `The message ${body}` })

  let threadId: string | null = null
  const { parentId } = input
  if (parentId !== null) {
    if (!isId64(parentId)) {
      problems.push({ field: 'parentId', message: 'The message to reply to could not be read.' })
    } else {
      const parent = thread.messages
        .map(readMessage)
        .find((m) => m !== null && m.id === parentId && m.engagementId === e.id)
      if (parent === undefined || parent === null) {
        problems.push({
          field: 'parentId',
          message: 'The message to reply to is not in this Workroom.',
        })
      } else threadId = parent.threadId
    }
  }

  const { attachmentIds } = input
  const ids: string[] = []
  if (!Array.isArray(attachmentIds) || attachmentIds.length > MAX_ATTACHMENTS) {
    problems.push({
      field: 'attachmentIds',
      message: `attachmentIds must list ${MAX_ATTACHMENTS} files or fewer.`,
    })
  } else {
    const files = thread.files.map(readFile).filter((f): f is WorkroomFile => f !== null)
    for (const [i, id] of (attachmentIds as unknown[]).entries()) {
      if (!isId64(id) || ids.includes(id)) {
        problems.push({
          field: `attachmentIds[${i}]`,
          message: 'This file is listed twice or does not read.',
        })
      } else {
        const found = files.find((f) => f.id === id && f.engagementId === e.id)
        if (found === undefined) {
          problems.push({
            field: `attachmentIds[${i}]`,
            message: 'This file is not in this Workroom.',
          })
        } else if (found.scan === 'infected') {
          problems.push({
            field: `attachmentIds[${i}]`,
            message: 'This file failed the virus check, so it can’t be attached.',
          })
        } else ids.push(id)
      }
    }
  }
  if (problems.length > 0) return { ok: false, problems }

  const text = oneKindOfLineBreak(input.body as string)
  let shown: Hidden = signed(e, nowMs)
    ? { text, hidden: [], wholeHidden: false }
    : hideContactDetails(text)
  // "[hidden]" can be longer than what it replaces: a message that grows past the limit is
  // hidden whole, so what is saved always fits.
  if (shown.text.length > MAX_MESSAGE_LENGTH) {
    shown = { text: HIDDEN_MESSAGE, hidden: shown.hidden, wholeHidden: true }
  }
  const hiddenNow = shown.hidden.length > 0
  // One signal, once the count reaches the setting (also if the setting was lowered since);
  // staff take it from there.
  const flag =
    hiddenNow && !thread.flaggedBefore && thread.hiddenBefore + 1 >= settings.flagAfterHidden
      ? ({
          type: 'trust.flagged',
          reason: 'circumvention',
          engagementId: e.id,
          userId,
        } as WorkroomEvent)
      : null
  return {
    ok: true,
    value: {
      message: {
        engagementId: e.id,
        authorId: userId,
        body: shown.text,
        parentId: parentId as string | null,
        threadId,
        attachmentIds: ids,
        hidden: shown.hidden,
        wholeHidden: shown.wholeHidden,
        createdAt: new Date(nowMs).toISOString(),
      },
      notice: hiddenNow ? hiddenNotice(shown.hidden, shown.wholeHidden) : null,
      hiddenOriginal: hiddenNow ? text : null,
      flag,
      event: { type: 'workroom.message_posted', engagementId: e.id },
    },
  }
}

/**
 * The notice shown with a message that had something hidden, for whoever is looking: the
 * sender is told what of theirs was hidden, and everyone else that something was. Null when
 * nothing was hidden.
 */
export function messageNotice(message: unknown, viewerUserId: UserId): string | null {
  const read = readMessage(message)
  if (read === null) throw new RangeError('message does not read')
  if (read.hidden.length === 0) return null
  return read.authorId === viewerUserId
    ? hiddenNotice(read.hidden, read.wholeHidden)
    : hiddenNoticeForOthers(read.hidden, read.wholeHidden)
}

// --- Files --------------------------------------------------------------------------------

export type WorkroomFile = {
  id: string
  engagementId: string
  uploadedBy: UserId
  name: string
  sizeBytes: number
  contentType: string
  /** Where it is stored: a private path under the engagement. */
  storagePath: string
  addedAt: string
  /** The virus scan: nobody can open a file until it is `clean` (spec §13). */
  scan: FileScan
}

export const FILE_SCANS = ['pending', 'clean', 'infected'] as const
export type FileScan = (typeof FILE_SCANS)[number]
/** The job that records a file's virus scan. Nothing else can. */
export const SCAN_JOB = 'file-scan'

const CONTENT_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/
/** A storage key the caller makes, such as a UUID. */
const KEY = /^[A-Za-z0-9_-]{8,64}$/
/** Names a person can't tell apart from a folder, or that storage treats in a special way. */
const BAD_NAME = /^\.+$|[\\/:*?"<>|]/

function readFile(value: unknown): WorkroomFile | null {
  if (!isRecord(value) || !isId64(value.id) || !isId64(value.engagementId)) return null
  if (!isId('usr', value.uploadedBy) || typeof value.name !== 'string') return null
  if (!isWhole(value.sizeBytes, 1, Number.MAX_SAFE_INTEGER)) return null
  if (typeof value.contentType !== 'string' || typeof value.storagePath !== 'string') return null
  // Exactly the path `addFile` makes, so a stored path can't point at another engagement.
  const path = /^workroom\/([A-Za-z0-9_-]{1,64})\/([A-Za-z0-9_-]{8,64})$/.exec(value.storagePath)
  if (path === null || path[1] !== value.engagementId) return null
  if (readTime(value.addedAt) === null || !isIn(FILE_SCANS, value.scan)) return null
  return value as WorkroomFile
}

export type FileInput = { name: unknown; sizeBytes: unknown; contentType: unknown; key: unknown }

/**
 * A participant adds a file. Files are shared once the contract is signed: before it, what is
 * inside a file can't be checked for contact details. The name must be a plain file name, the
 * size within the setting, and the type a media type. It is stored under a private path for the
 * engagement, made from a key the caller gives; nobody outside it can read it. It waits for the
 * virus scan before anyone can open it.
 */
export function addFile(
  engagement: unknown,
  input: FileInput,
  context: Context,
  settings: WorkroomSettings,
): RuleResult<{ file: Omit<WorkroomFile, 'id'>; event: WorkroomEvent }> {
  checkSettings(settings)
  const poster = asPoster(engagement, context)
  if (!poster.ok) return poster
  const { e, userId, nowMs } = poster.value
  if (!signed(e, nowMs)) {
    return fail('file', 'Files can be shared once the contract is signed.')
  }
  if (!isRecord(input)) return fail('file', 'The file could not be read.')
  const problems: Problem[] = []
  const { name, sizeBytes, contentType, key } = input
  const nameProblem = textProblem(name, MAX_FILE_NAME_LENGTH)
  if (nameProblem !== null) {
    problems.push({ field: 'name', message: `The file name ${nameProblem}` })
  } else if (BAD_NAME.test(name as string) || /[\r\n\t]/.test(name as string)) {
    problems.push({
      field: 'name',
      message:
        'The file name must be a plain name, without slashes, line breaks, tabs or the characters :*?"<>|.',
    })
  } else if ((name as string).trim() !== name) {
    problems.push({ field: 'name', message: 'The file name must not start or end with a space.' })
  }
  if (!isWhole(sizeBytes, 1, settings.maxFileBytes)) {
    problems.push({
      field: 'sizeBytes',
      message: `The file must be 1 to ${settings.maxFileBytes} bytes.`,
    })
  }
  if (typeof contentType !== 'string' || !CONTENT_TYPE.test(contentType)) {
    problems.push({
      field: 'contentType',
      message: 'The file type must be a media type such as application/pdf.',
    })
  }
  if (typeof key !== 'string' || !KEY.test(key)) {
    problems.push({
      field: 'key',
      message: 'The storage key must be 8 to 64 letters, digits, _ or -.',
    })
  }
  if (problems.length > 0) return { ok: false, problems }
  return {
    ok: true,
    value: {
      file: {
        engagementId: e.id,
        uploadedBy: userId,
        name: name as string,
        sizeBytes: sizeBytes as number,
        contentType: contentType as string,
        storagePath: `workroom/${e.id}/${key as string}`,
        addedAt: new Date(nowMs).toISOString(),
        scan: 'pending',
      },
      event: { type: 'workroom.file_added', engagementId: e.id },
    },
  }
}

/**
 * Records a file's virus scan, once. Only the scan job can, and a file that is not clean can
 * never be opened.
 */
export function recordScan<T extends WorkroomFile>(
  file: T,
  result: unknown,
  context: Context,
): RuleResult<{ file: T; event: WorkroomEvent }> {
  checkContext(context)
  const { actor } = context
  if (!isRecord(actor) || actor.role !== 'system' || actor.id !== SCAN_JOB) {
    return fail('actor', 'Only the virus scan job records a scan.')
  }
  const read = readFile(file)
  if (read === null) return fail('file', 'The file could not be read.')
  if (read.scan !== 'pending') return fail('file', 'This file was scanned already.')
  if (result !== 'clean' && result !== 'infected') {
    return fail('result', 'The scan result must be "clean" or "infected".')
  }
  return {
    ok: true,
    value: {
      file: { ...file, scan: result },
      event: { type: 'workroom.file_scanned', engagementId: read.engagementId },
    },
  }
}

/**
 * Whether this person may open this file: only the engagement's participants, and staff who
 * may open the Workroom (with their reason), and only once the virus scan found it clean. A
 * file of another engagement is refused.
 */
export function canReadFile(
  file: unknown,
  engagement: unknown,
  context: Context & { staffReason?: unknown },
): RuleResult<Access> {
  const read = readFile(file)
  if (read === null) return fail('file', 'The file could not be read.')
  const e = readEngagement(engagement)
  if (e === null || read.engagementId !== e.id) {
    return fail('file', 'This file is not in this Workroom.')
  }
  const access = workroomAccess(engagement, context)
  if (!access.ok) return access
  if (read.scan === 'pending') return fail('file', 'This file is still being checked for viruses.')
  if (read.scan === 'infected')
    return fail('file', 'This file failed the virus check and can’t be opened.')
  return access
}

// --- Links and milestones -----------------------------------------------------------------

/** Names for a private network, and top-level names that are reserved and never public. */
const NOT_PUBLIC =
  /(?:^|\.)(?:localhost|local|localdomain|internal|intranet|private|corp|home|lan|test|example|invalid|onion|arpa)$/
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/** The link as the browser reads it, or why a repo or tracker link can't be used. */
function readLink(value: unknown): { href: string } | { problem: string } {
  if (typeof value !== 'string' || value.length > MAX_URL_LENGTH)
    return { problem: 'must be a link.' }
  if (!/^https:\/\//i.test(value)) return { problem: 'must start with https://.' }
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return { problem: 'must be a link.' }
  }
  const host = url.hostname
  if (url.username !== '' || url.password !== '') {
    return { problem: 'must not hold a name or password.' }
  }
  if (!HOST.test(host) || NOT_PUBLIC.test(host) || url.port !== '') {
    return { problem: 'must point at a public site.' }
  }
  return { href: url.href }
}

/** Why a repo or tracker link can't be used, or null. */
function linkProblem(value: unknown): string | null {
  const read = readLink(value)
  return 'problem' in read ? read.problem : null
}

/**
 * A participant sets the repo and tracker links, or clears one with null. Links can be set once
 * the contract is signed, since before it a link can lead off the platform.
 */
export function setLinks<T extends WorkroomEngagement>(
  engagement: T,
  links: { repoUrl: unknown; trackerUrl: unknown },
  context: Context,
): RuleResult<{ engagement: T; event: WorkroomEvent }> {
  const poster = asPoster(engagement, context)
  if (!poster.ok) return poster
  const { e, nowMs } = poster.value
  if (!signed(e, nowMs)) return fail('links', 'Links can be added once the contract is signed.')
  if (!isRecord(links)) return fail('links', 'The links could not be read.')
  const problems: Problem[] = []
  const saved: Record<'repoUrl' | 'trackerUrl', string | null> = { repoUrl: null, trackerUrl: null }
  for (const field of ['repoUrl', 'trackerUrl'] as const) {
    const value = links[field]
    if (value === null) continue
    const read = readLink(value)
    if ('problem' in read) problems.push({ field, message: `The link ${read.problem}` })
    // Saved as the browser reads it, such as with the scheme and host in lower case.
    else saved[field] = read.href
  }
  if (problems.length > 0) return { ok: false, problems }
  const { repoUrl, trackerUrl } = saved
  if (repoUrl === e.repoUrl && trackerUrl === e.trackerUrl) {
    return fail('links', 'Nothing in the links changed.')
  }
  return {
    ok: true,
    value: {
      engagement: { ...engagement, repoUrl, trackerUrl },
      event: { type: 'workroom.links_changed', engagementId: e.id },
    },
  }
}

/** A milestone's states (spec §14), and the state of one the client sent back (NXGP-54). */
export const MILESTONE_STATUSES = [
  'draft',
  'funded',
  'submitted',
  'changes_requested',
  'approved',
  'released',
  'disputed',
] as const
export type MilestoneStatus = (typeof MILESTONE_STATUSES)[number]

export type MilestoneRow = {
  id: string
  title: string
  status: MilestoneStatus
  /** Its place in the plan, from 1. */
  position: number
  /** When it is due, `YYYY-MM-DD`, or null when no date was set. */
  dueDate: string | null
}

/**
 * The milestones of an engagement in the order of the plan, with how many are in each status.
 * A row that does not read, or comes twice, makes the list fail rather than show it wrong.
 */
export function milestoneList(
  engagementId: string,
  rows: readonly unknown[],
): RuleResult<{ milestones: MilestoneRow[]; counts: Record<string, number> }> {
  if (!isId64(engagementId)) throw new RangeError('engagementId does not read')
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) {
    return fail('milestones', 'The milestones could not be read.')
  }
  const milestones: MilestoneRow[] = []
  const problems: Problem[] = []
  const ids = new Set<string>()
  const positions = new Set<number>()
  rows.forEach((value, i) => {
    if (
      !isRecord(value) ||
      !isId64(value.id) ||
      value.engagementId !== engagementId ||
      textProblem(value.title, 200) !== null ||
      !isIn(MILESTONE_STATUSES, value.status) ||
      !isWhole(value.position, 1, MAX_ROWS) ||
      (value.dueDate !== null && !isDate(value.dueDate)) ||
      ids.has(value.id) ||
      positions.has(value.position)
    ) {
      problems.push({ field: `milestones[${i}]`, message: 'This milestone could not be read.' })
      return
    }
    ids.add(value.id)
    positions.add(value.position)
    milestones.push({
      id: value.id,
      title: value.title as string,
      status: value.status,
      position: value.position,
      dueDate: value.dueDate as string | null,
    })
  })
  if (problems.length > 0) return { ok: false, problems }
  milestones.sort((a, b) => a.position - b.position)
  const counts: Record<string, number> = {}
  for (const m of milestones) counts[m.status] = (counts[m.status] ?? 0) + 1
  return { ok: true, value: { milestones, counts } }
}

// --- The weekly status note ---------------------------------------------------------------

export const SOURCE_KINDS = ['message', 'commit', 'pull_request', 'milestone'] as const
export type SourceKind = (typeof SOURCE_KINDS)[number]
export type NoteSource = { kind: SourceKind; id: string }

/** How many of each the note was drafted from, as the note shows it. */
export type SourceCounts = {
  messages: number
  commits: number
  pullRequests: number
  milestones: number
}

export type StatusNote = {
  engagementId: string
  /** The Monday the week starts. */
  weekStart: string
  text: string
  /** The messages, commits, pull requests and milestones the note cites. */
  cites: NoteSource[]
  /** How many of each Scout was given for the week: "From N commits and M pull requests". */
  sourceCounts: SourceCounts
  /** Scout drafted it. This stays true however much the developer changes. */
  aiDrafted: true
  draftedAt: string
  /** The developer, once they have edited it. */
  editedBy: UserId | null
  editedAt: string | null
  /** The developer shared it with the client, which fixes it. */
  sharedBy: UserId | null
  sharedAt: string | null
}

const COMMIT = /^[0-9a-f]{7,40}$/

const sourceKey = (s: NoteSource) => `${s.kind}:${s.id}`

/** The sources Scout was given for the week: what a note may cite. */
export type WeekSources = {
  messages: string[]
  commits: string[]
  pullRequests: string[]
  milestones: string[]
}

/** A pull request as the repo names it: a number, or an id. */
const PULL_REQUEST = /^[A-Za-z0-9_-]{1,64}$/

function readSources(value: unknown): { keys: Set<string>; counts: SourceCounts } | null {
  if (!isRecord(value)) return null
  const { messages, commits, pullRequests, milestones } = value
  if (!Array.isArray(messages) || !messages.every(isId64)) return null
  if (!Array.isArray(commits) || !commits.every((c) => typeof c === 'string' && COMMIT.test(c))) {
    return null
  }
  if (
    !Array.isArray(pullRequests) ||
    !pullRequests.every((p) => typeof p === 'string' && PULL_REQUEST.test(p))
  ) {
    return null
  }
  if (!Array.isArray(milestones) || !milestones.every(isId64)) return null
  const unique = (list: string[]) => [...new Set(list)]
  const m = unique(messages)
  const c = unique(commits)
  const p = unique(pullRequests)
  const s = unique(milestones)
  return {
    keys: new Set([
      ...m.map((id) => `message:${id}`),
      ...c.map((id) => `commit:${id}`),
      ...p.map((id) => `pull_request:${id}`),
      ...s.map((id) => `milestone:${id}`),
    ]),
    counts: { messages: m.length, commits: c.length, pullRequests: p.length, milestones: s.length },
  }
}

/** The problems with a note's text and citations, against the sources given for the week. */
function noteProblems(text: unknown, cites: unknown, sources: Set<string>): Problem[] {
  const problems: Problem[] = []
  const t = textProblem(text, MAX_NOTE_LENGTH)
  if (t !== null) problems.push({ field: 'text', message: `The note ${t}` })
  if (!Array.isArray(cites) || cites.length === 0 || cites.length > MAX_CITES) {
    problems.push({
      field: 'cites',
      message: `The note must cite 1 to ${MAX_CITES} messages, commits, pull requests or milestones.`,
    })
    return problems
  }
  const seen = new Set<string>()
  ;(cites as unknown[]).forEach((cite, i) => {
    const at = `cites[${i}]`
    if (!isCite(cite)) {
      problems.push({
        field: at,
        message: 'This must be a message, a commit, a pull request or a milestone.',
      })
      return
    }
    const key = sourceKey(cite)
    if (seen.has(key)) problems.push({ field: at, message: 'This is cited already.' })
    else if (!sources.has(key)) {
      problems.push({
        field: at,
        message: 'This is not one of the week’s messages, commits, pull requests or milestones.',
      })
    }
    seen.add(key)
  })
  return problems
}

const isCite = (cite: unknown): cite is NoteSource =>
  isRecord(cite) &&
  isIn(SOURCE_KINDS, cite.kind) &&
  typeof cite.id === 'string' &&
  cite.id.length >= 1 &&
  cite.id.length <= 64 &&
  Object.keys(cite).length === 2

const isCounts = (value: unknown): value is SourceCounts =>
  isRecord(value) &&
  isWhole(value.messages, 0, MAX_ROWS) &&
  isWhole(value.commits, 0, MAX_ROWS) &&
  isWhole(value.pullRequests, 0, MAX_ROWS) &&
  isWhole(value.milestones, 0, MAX_ROWS)

function readNote(value: unknown): StatusNote | null {
  if (!isRecord(value) || !isId64(value.engagementId) || !isMonday(value.weekStart)) return null
  if (textProblem(value.text, MAX_NOTE_LENGTH) !== null || value.aiDrafted !== true) return null
  const { cites } = value
  if (!Array.isArray(cites) || cites.length < 1 || cites.length > MAX_CITES) return null
  if (!cites.every(isCite) || new Set(cites.map(sourceKey)).size !== cites.length) return null
  if (!isCounts(value.sourceCounts) || readTime(value.draftedAt) === null) return null
  if ((value.editedBy === null) !== (value.editedAt === null)) return null
  if (
    value.editedBy !== null &&
    (!isId('usr', value.editedBy) || readTime(value.editedAt) === null)
  ) {
    return null
  }
  if ((value.sharedBy === null) !== (value.sharedAt === null)) return null
  if (
    value.sharedBy !== null &&
    (!isId('usr', value.sharedBy) || readTime(value.sharedAt) === null)
  ) {
    return null
  }
  return value as StatusNote
}

/** The Monday of the week a time falls in, in UTC. */
function mondayOf(ms: number): string {
  const day = new Date(ms)
  const back = (day.getUTCDay() + 6) % 7
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() - back))
    .toISOString()
    .slice(0, 10)
}

/**
 * The engagement for a note: the contract is signed, and it is not cancelled, since a cancelled
 * Workroom can be read but not written in.
 */
function checkNoteEngagement(engagement: unknown, nowMs: number): RuleResult<WorkroomEngagement> {
  const e = readEngagement(engagement)
  if (e === null) return fail('engagement', 'The engagement could not be read.')
  if (!signed(e, nowMs))
    return fail('engagement', 'A weekly note starts once the contract is signed.')
  if (e.status === 'cancelled') {
    return fail('engagement', 'The engagement was cancelled, so no more weekly notes are written.')
  }
  return { ok: true, value: e }
}

/**
 * Scout drafts the weekly note for a week that has started, no earlier than the week the
 * contract was signed, citing only the messages, commits, pull requests and milestones it was
 * given for that week. Only Scout drafts. It can draft again over its own draft, but never over
 * a note the developer has edited or shared: pass the week's note when there is one. The note
 * is marked as AI-drafted.
 */
export function draftStatusNote(
  engagement: unknown,
  weekStart: unknown,
  sources: WeekSources,
  draft: { text: unknown; cites: unknown },
  existing: unknown,
  context: Context,
): RuleResult<{ note: StatusNote; event: WorkroomEvent }> {
  const nowMs = checkContext(context)
  const { actor } = context
  if (!isRecord(actor) || actor.role !== 'system' || actor.id !== SCOUT) {
    return fail('actor', 'Only Scout drafts the weekly note. The developer edits it.')
  }
  const checked = checkNoteEngagement(engagement, nowMs)
  if (!checked.ok) return checked
  const e = checked.value
  if (!isMonday(weekStart)) {
    return fail('weekStart', 'weekStart must be a Monday, such as 2027-03-01.')
  }
  if (Date.parse(`${weekStart}T00:00:00Z`) > nowMs) {
    return fail('weekStart', 'This week has not started yet.')
  }
  if (weekStart < mondayOf(readTime(e.contractSignedAt) as number)) {
    return fail('weekStart', 'This week is before the contract was signed.')
  }
  if (existing !== null) {
    const before = readNote(existing)
    if (before === null || before.engagementId !== e.id || before.weekStart !== weekStart) {
      return fail('existing', 'The week’s note could not be read.')
    }
    if (before.sharedAt !== null || before.editedBy !== null) {
      return fail(
        'existing',
        'The developer has edited or shared this week’s note, so Scout doesn’t replace it.',
      )
    }
  }
  const known = readSources(sources)
  if (known === null) {
    return fail(
      'sources',
      'The week’s messages, commits, pull requests and milestones could not be read.',
    )
  }
  if (!isRecord(draft)) return fail('note', 'The note could not be read.')
  const problems = noteProblems(draft.text, draft.cites, known.keys)
  if (problems.length > 0) return { ok: false, problems }
  const at = new Date(nowMs).toISOString()
  return {
    ok: true,
    value: {
      note: {
        engagementId: e.id,
        weekStart,
        text: oneKindOfLineBreak(draft.text as string),
        cites: (draft.cites as NoteSource[]).map((c) => ({ kind: c.kind, id: c.id })),
        sourceCounts: known.counts,
        aiDrafted: true,
        draftedAt: at,
        editedBy: null,
        editedAt: null,
        sharedBy: null,
        sharedAt: null,
      },
      event: { type: 'workroom.note_drafted', engagementId: e.id },
    },
  }
}

/** Checks a note, its engagement and that the developer of the engagement is acting. */
function asNoteDeveloper(
  note: unknown,
  engagement: unknown,
  context: Context,
): RuleResult<{ note: StatusNote; e: WorkroomEngagement; nowMs: number; userId: UserId }> {
  const nowMs = checkContext(context)
  const { actor } = context
  if (!isRecord(actor) || actor.role !== 'developer' || !isId('usr', actor.userId)) {
    return fail('actor', 'Only the developer edits and shares the weekly note.')
  }
  const read = readNote(note)
  if (read === null) return fail('note', 'The note could not be read.')
  const checked = checkNoteEngagement(engagement, nowMs)
  if (!checked.ok) return checked
  const e = checked.value
  if (read.engagementId !== e.id) return fail('note', 'This note is not about this engagement.')
  if (actor.userId !== e.developerUserId) {
    return fail('actor', 'Only the developer edits and shares the weekly note.')
  }
  if (read.sharedAt !== null)
    return fail('note', 'This note was shared, so it can no longer change.')
  return { ok: true, value: { note: read, e, nowMs, userId: actor.userId } }
}

/**
 * The developer changes the note's words or citations, still only from the week's sources, and
 * the counts of those sources are taken again. It stays marked as AI-drafted.
 */
export function editStatusNote<T extends StatusNote>(
  note: T,
  engagement: unknown,
  sources: WeekSources,
  change: { text: unknown; cites: unknown },
  context: Context,
): RuleResult<{ note: T; event: WorkroomEvent }> {
  const checked = asNoteDeveloper(note, engagement, context)
  if (!checked.ok) return checked
  const known = readSources(sources)
  if (known === null) {
    return fail(
      'sources',
      'The week’s messages, commits, pull requests and milestones could not be read.',
    )
  }
  if (!isRecord(change)) return fail('note', 'The change could not be read.')
  const problems = noteProblems(change.text, change.cites, known.keys)
  if (problems.length > 0) return { ok: false, problems }
  const text = oneKindOfLineBreak(change.text as string)
  const cites = (change.cites as NoteSource[]).map((c) => ({ kind: c.kind, id: c.id }))
  if (
    text === checked.value.note.text &&
    cites.map(sourceKey).join() === checked.value.note.cites.map(sourceKey).join()
  ) {
    return fail('note', 'Nothing in the note changed.')
  }
  const at = new Date(checked.value.nowMs).toISOString()
  return {
    ok: true,
    value: {
      note: {
        ...note,
        text,
        cites,
        sourceCounts: known.counts,
        editedBy: checked.value.userId,
        editedAt: at,
      },
      event: { type: 'workroom.note_edited', engagementId: checked.value.e.id },
    },
  }
}

/** The developer shares the note with the client, edited or as drafted. It is then fixed. */
export function shareStatusNote<T extends StatusNote>(
  note: T,
  engagement: unknown,
  context: Context,
): RuleResult<{ note: T; event: WorkroomEvent }> {
  const checked = asNoteDeveloper(note, engagement, context)
  if (!checked.ok) return checked
  const at = new Date(checked.value.nowMs).toISOString()
  return {
    ok: true,
    value: {
      note: { ...note, sharedBy: checked.value.userId, sharedAt: at },
      event: { type: 'workroom.note_shared', engagementId: checked.value.e.id },
    },
  }
}

export type NoteView = {
  weekStart: string
  text: string
  cites: NoteSource[]
  /** How many of each it was drafted from, for "From N commits and M pull requests". */
  sourceCounts: SourceCounts
  /** Always shown with the note: "Marked as Scout-drafted". */
  aiDrafted: true
  /** The developer edited it before sharing: "edited by" the developer. */
  edited: boolean
  shared: boolean
}

/**
 * A note as someone on the engagement sees it. The client sees it only once the developer has
 * shared it; the developer sees the draft too. Staff who may open the Workroom see what the
 * client sees. It always says it was drafted by Scout. For staff, the audit record and the
 * `workroom.staff_viewed` event come back with it, to be written with the read.
 */
export function viewStatusNote(
  note: unknown,
  engagement: unknown,
  context: Context & { staffReason?: unknown },
): RuleResult<{ note: NoteView; audit: Access['audit']; event: WorkroomEvent | null }> {
  const read = readNote(note)
  if (read === null) return fail('note', 'The note could not be read.')
  const access = workroomAccess(engagement, context)
  if (!access.ok) return access
  const e = readEngagement(engagement) as WorkroomEngagement
  if (read.engagementId !== e.id) return fail('note', 'This note is not about this engagement.')
  if (read.sharedAt === null && access.value.side !== 'developer') {
    return fail('note', 'The developer has not shared this note yet.')
  }
  return {
    ok: true,
    value: {
      note: {
        weekStart: read.weekStart,
        text: read.text,
        cites: read.cites.map((c) => ({ kind: c.kind, id: c.id })),
        sourceCounts: { ...read.sourceCounts },
        aiDrafted: true,
        edited: read.editedBy !== null,
        shared: read.sharedAt !== null,
      },
      // A staff read is written to the audit log with its reason, as for a file.
      audit: access.value.audit,
      event: access.value.event,
    },
  }
}

// --- Email notifications ------------------------------------------------------------------

export type Recipient = {
  userId: UserId
  /** They want email for new messages. */
  emailOn: boolean
  /** When they last read the Workroom, or null if never. */
  lastReadAt: string | null
  /** When they were last emailed about it, or null if never. */
  lastEmailedAt: string | null
}

export type EmailDue = {
  userId: UserId
  engagementId: string
  /** How many unread messages from others, and in how many threads. */
  unread: number
  threads: number
  firstAt: string
  lastAt: string
}

/**
 * Which people on an engagement to email about new messages now. A person gets an email when
 * they have unread messages from someone else, the first of those is at least
 * `emailDelayMinutes` old (so a burst becomes one email, and someone reading along gets none),
 * and they were not emailed in the last `emailGapMinutes`. Only messages after both the last
 * read and the last email count. The email holds counts, never what anyone wrote. A recipient
 * or message that does not read is listed in `failures`.
 */
export function emailsDue(
  engagement: unknown,
  messages: readonly unknown[],
  recipients: readonly unknown[],
  now: string,
  settings: WorkroomSettings,
): { due: EmailDue[]; failures: { field: string; index: number }[] } {
  checkSettings(settings)
  const nowMs = nowMillis(now)
  const e = readEngagement(engagement)
  if (e === null) throw new RangeError('engagement does not read')
  if (!Array.isArray(messages) || messages.length > MAX_ROWS)
    throw new RangeError('messages must be a list')
  if (!Array.isArray(recipients) || recipients.length > MAX_ROWS) {
    throw new RangeError('recipients must be a list')
  }
  const failures: { field: string; index: number }[] = []
  const read: Message[] = []
  messages.forEach((value, index) => {
    const m = readMessage(value)
    if (m === null || m.engagementId !== e.id || pastTime(m.createdAt, nowMs) === null) {
      failures.push({ field: 'messages', index })
    } else read.push(m)
  })
  const due: EmailDue[] = []
  const seen = new Set<string>()
  recipients.forEach((value, index) => {
    if (
      !isRecord(value) ||
      !isId('usr', value.userId) ||
      typeof value.emailOn !== 'boolean' ||
      (value.lastReadAt !== null && readTime(value.lastReadAt) === null) ||
      (value.lastEmailedAt !== null && readTime(value.lastEmailedAt) === null) ||
      seen.has(value.userId)
    ) {
      failures.push({ field: 'recipients', index })
      return
    }
    seen.add(value.userId)
    if (!value.emailOn) return
    const lastEmailed = readTime(value.lastEmailedAt)
    if (lastEmailed !== null && nowMs - lastEmailed < settings.emailGapMinutes * MINUTE_MS) return
    const since = Math.max(readTime(value.lastReadAt) ?? -Infinity, lastEmailed ?? -Infinity)
    const unread = read.filter(
      (m) => m.authorId !== value.userId && (readTime(m.createdAt) as number) > since,
    )
    if (unread.length === 0) return
    const times = unread.map((m) => readTime(m.createdAt) as number)
    const first = Math.min(...times)
    if (nowMs - first < settings.emailDelayMinutes * MINUTE_MS) return
    due.push({
      userId: value.userId,
      engagementId: e.id,
      unread: unread.length,
      threads: new Set(unread.map((m) => m.threadId)).size,
      firstAt: new Date(first).toISOString(),
      lastAt: new Date(Math.max(...times)).toISOString(),
    })
  })
  return { due, failures }
}
