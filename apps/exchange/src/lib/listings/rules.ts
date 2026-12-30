/**
 * Listing and manifest rules for publishers (NXGP-63, spec §07 Manifest review and §14 Catalog).
 *
 * Pure functions: no database, no network, no clock (the caller passes `now`, from the
 * server's clock and never from the request). Every time is an ISO 8601 string with a time
 * zone, as supabase-js returns it.
 *
 * What it decides:
 * - whether an `nx-listing.json` manifest is valid, with every failing field named
 *   (`validateManifest`, `parseManifest`);
 * - whether a listing's details are valid and complete enough to submit
 *   (`validateListingDraft`, `checkListingForSubmit`);
 * - who may publish: a member of a publisher organization that accepted the current
 *   publisher terms (`checkPublishAccess`, `acceptPublisherTerms`). The check looks at the
 *   user and the membership only, so a certified developer publishes from the same account
 *   as any other member, with no second account;
 * - whether a manifest may be stored as a new version of a listing (`checkVersionUpload`) and
 *   whether a draft version may be submitted, which creates the certification queue item
 *   (`submitVersion`);
 * - a listing's version history with each version's status, for its publisher
 *   (`versionHistory`);
 * - who may create a listing or change its details (`createListing`, `updateListing`);
 * - what changed between two manifests, as facts for the reviewer (`manifestChanges`).
 *
 * It decides nothing about certification itself. A person certifies or rejects (EXCHANGE.md,
 * "people decide"), and nothing here records either. Scout may explain an error or write the
 * "what changed" summary, but only from these results, and the publisher applies any fix.
 *
 * The manifest is read strictly: a field the schema doesn't know is an error, a duplicate key
 * in the file is an error (the reviewer and the parser must read the same permissions), and
 * what is returned is built field by field, never the object that came in. Anything that is
 * missing, null or of the wrong type is refused rather than read as a default.
 *
 * These checks are not the only guard: the database has to enforce the same rules (spec §13),
 * and the version number order and the one submission of a version have to hold under a lock.
 * The URLs a manifest points at are checked for form only. Whatever fetches them later has to
 * resolve the host and refuse a private address. A screenshot given as a path is a path in the
 * publisher's own storage: the caller resolves it under the organization, never as it is.
 */
import { isId, type OrganizationId, type UserId } from '../../server/ids'
import type { MembershipRole, OrgKind } from '../../server/db/types'

export const LISTING_KINDS = ['agent', 'mcp_server', 'component', 'blueprint'] as const
export type ListingKind = (typeof LISTING_KINDS)[number]

export const PRICING_MODELS = ['subscription', 'usage', 'outcome', 'license'] as const
export type PricingModel = (typeof PRICING_MODELS)[number]

export const DATA_CLASSES = ['PII', 'PHI', 'PCI', 'financial', 'credentials'] as const
export type DataClass = (typeof DATA_CLASSES)[number]

export const SOC2_LEVELS = ['none', 'type1', 'type2'] as const
export type Soc2Level = (typeof SOC2_LEVELS)[number]

export const STEWARD_PLANS = ['setup', 'care', 'operate'] as const
export type StewardPlan = (typeof STEWARD_PLANS)[number]

/** Roles that may create listings, upload manifests and submit versions for a publisher. */
export const PUBLISHER_ROLES = ['owner', 'member'] as const satisfies readonly MembershipRole[]

/**
 * The states of a version. Only `draft` is set by a publisher's upload, and only `submitted` by
 * submitting. The rest are set by people in certification, never here.
 */
export const VERSION_STATUSES = [
  'draft',
  'submitted',
  'in_review',
  'certified',
  'rejected',
  'withdrawn',
] as const
export type VersionStatus = (typeof VERSION_STATUSES)[number]

export const MAX_MANIFEST_BYTES = 256 * 1024

const MAX_PROBLEMS = 50
const MAX_URL_LENGTH = 2048
const MAX_CENTS = 2_147_483_647
const MAX_QUOTA = 2_147_483_647
/** How far apart two server clocks may be before a time counts as in the future. */
const CLOCK_DRIFT_MS = 5 * 60 * 1000

export type Problem = { field: string; message: string }
export type RuleResult<T> = { ok: true; value: T } | { ok: false; problems: Problem[] }

/** A record after a write: any extra fields (such as its database id) carried over. */
export type Saved<T extends R, R> = Omit<T, keyof R> & R

// --- The manifest, as it is returned ------------------------------------------------------

export type Interfaces = {
  a2a?: { agentCard: string }
  mcp?: { serverJson: string }
  openapi?: { spec: string }
}

export type Permissions = {
  tools: string[]
  dataClasses: DataClass[]
  egress: string[]
}

export type Compliance = {
  hipaaBaa?: boolean
  soc2?: Soc2Level
  residency?: string[]
}

export type PricingPlan = {
  plan: string
  model: PricingModel
  /** Cents, for a subscription or a license. */
  amount?: number
  /** For usage and outcome pricing: what is metered, and the cents for each unit. */
  meter?: string
  unitAmount?: number
  /** What a subscription includes, by name. */
  includes?: Record<string, number>
}

export type Manifest = {
  slug: string
  type: ListingKind
  version: string
  publisher: string
  interfaces: Interfaces
  permissions: Permissions
  compliance?: Compliance
  pricing: PricingPlan[]
  evals: { suite: string; minPassRate: number }
  steward?: { eligible: boolean; plans: StewardPlan[] }
}

// --- Reading values, with the field named when one is wrong -------------------------------

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SEMVER = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/
const TOOL = /^[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)*$/
const SNAKE = /^[a-z][a-z0-9_]*$/
const PLAN_NAME = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/
const REGION = /^[a-z]{2}$/
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/
const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
const HOSTNAME = new RegExp(`^(?:${LABEL}\\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$`)
/** Names for a private network, and top-level names that are reserved and never public. */
const NOT_PUBLIC =
  /(?:^|\.)(?:localhost|local|localdomain|internal|intranet|private|corp|home|lan|test|example|invalid|onion|arpa)$/
/** The part of an email address before the @: dot-separated words, no quotes or spaces. */
const EMAIL_LOCAL = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/
const CONTROL = /[\p{Cc}\p{Cs}]/u
/**
 * Characters that make text read differently from how it is stored: direction overrides, line
 * and paragraph separators, a zero-width space, a word joiner and a byte order mark.
 */
const HIDDEN = /[\u202a-\u202e\u2066-\u2069\u2028\u2029\u200b\u2060\ufeff]/u
/**
 * Hangul and Braille fillers and a musical null notehead: they count as letters or symbols,
 * but draw nothing. (Marks,
 * unassigned and private-use code points don't count as something that shows anyway.)
 */
const BLANK_LOOKING = /[\u115f\u1160\u2800\u3164\uffa0\u{1d159}]/gu

/** Collects every problem, so that a publisher can fix them all in one go. */
class Problems {
  readonly list: Problem[] = []
  /** Every problem found, including those past the ones listed. */
  count = 0

  /** What is being read, which names a problem with the whole of it. */
  constructor(readonly root: 'manifest' | 'listing' = 'manifest') {}

  add(field: string, message: string) {
    this.count++
    if (this.list.length < MAX_PROBLEMS) this.list.push({ field, message })
  }

  done(): Problem[] {
    return this.count > this.list.length
      ? [...this.list, { field: this.root, message: 'There are more problems. Fix these first.' }]
      : this.list
  }
}

const fail = (field: string, message: string): { ok: false; problems: Problem[] } => ({
  ok: false,
  problems: [{ field, message }],
})

const isRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

const join = (path: string, key: string) => (path === '' ? key : `${path}.${key}`)

/** A key as it is shown in a message: short, and never with control characters. */
const shown = (key: string) =>
  /^[A-Za-z0-9_$-]{1,40}$/.test(key)
    ? key
    : JSON.stringify(key.length > 40 ? `${key.slice(0, 40)}…` : key)

/** An object with only the fields it may have. */
function readObject(
  p: Problems,
  path: string,
  value: unknown,
  known: readonly string[],
): Record<string, unknown> | undefined {
  if (!isRecord(value)) {
    p.add(path === '' ? p.root : path, `${path === '' ? `The ${p.root}` : path} must be an object.`)
    return undefined
  }
  for (const key of Object.keys(value)) {
    if (known.includes(key)) continue
    const at = join(path, shown(key))
    p.add(at, `${at} is not a field of this schema. Known fields: ${known.join(', ')}.`)
  }
  return value
}

/** A field of an object: its value read by `read`, or a problem when it is required and absent. */
function readField<T>(
  p: Problems,
  object: Record<string, unknown>,
  path: string,
  key: string,
  required: boolean,
  read: (value: unknown, at: string) => T | undefined,
): T | undefined {
  const at = join(path, key)
  const value = Object.hasOwn(object, key) ? object[key] : undefined
  if (value === undefined) {
    if (required) p.add(at, `${at} is required.`)
    return undefined
  }
  return read(value, at)
}

type TextRules = { min: number; max: number; pattern?: RegExp; expect: string }

/** A string made of printable characters, of the length and form given. */
function readText(p: Problems, value: unknown, at: string, rules: TextRules): string | undefined {
  if (typeof value !== 'string') {
    p.add(at, `${at} must be a string.`)
    return undefined
  }
  if (value.length < rules.min || value.length > rules.max || CONTROL.test(value)) {
    p.add(at, `${at} must be ${rules.expect}.`)
    return undefined
  }
  if (rules.pattern !== undefined && !rules.pattern.test(value)) {
    p.add(at, `${at} must be ${rules.expect}.`)
    return undefined
  }
  return value
}

function readEnum<const T extends string>(
  p: Problems,
  value: unknown,
  at: string,
  allowed: readonly T[],
): T | undefined {
  const found = allowed.find((item) => item === value)
  if (found === undefined) p.add(at, `${at} must be one of: ${allowed.join(', ')}.`)
  return found
}

function readBoolean(p: Problems, value: unknown, at: string): boolean | undefined {
  if (typeof value === 'boolean') return value
  p.add(at, `${at} must be true or false.`)
  return undefined
}

function readInteger(
  p: Problems,
  value: unknown,
  at: string,
  min: number,
  max: number,
): number | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max) {
    // -0 reads as 0, so it is stored and compared as 0.
    return value === 0 ? 0 : value
  }
  p.add(at, `${at} must be a whole number from ${min} to ${max}.`)
  return undefined
}

/** A list, with holes read as missing values, whose items are read by `read`. */
function readList<T>(
  p: Problems,
  value: unknown,
  at: string,
  min: number,
  max: number,
  read: (item: unknown, itemAt: string) => T | undefined,
): T[] | undefined {
  if (!Array.isArray(value)) {
    p.add(at, `${at} must be a list.`)
    return undefined
  }
  if (value.length < min || value.length > max) {
    p.add(at, `${at} must have ${min} to ${max} items.`)
    return undefined
  }
  const before = p.count
  const items = Array.from(value as unknown[]).map((item, i) => read(item, `${at}[${i}]`))
  // Every item read, or a problem was added for it.
  return p.count > before ? undefined : (items as T[])
}

/** A list of values that are each read by `read` and appear once. */
function readUniqueList<T extends string>(
  p: Problems,
  value: unknown,
  at: string,
  min: number,
  max: number,
  read: (item: unknown, itemAt: string) => T | undefined,
): T[] | undefined {
  const items = readList(p, value, at, min, max, read)
  if (items === undefined) return undefined
  const seen = new Set<string>()
  for (const [i, item] of items.entries()) {
    if (seen.has(item)) p.add(`${at}[${i}]`, `${at}[${i}] repeats "${item}". List each once.`)
    seen.add(item)
  }
  return items
}

const isPublicHostname = (host: string) =>
  host.length <= 253 && HOSTNAME.test(host) && !NOT_PUBLIC.test(host)

/** An https address with a public host name, with no sign-in details in it. */
function readUrl(p: Problems, value: unknown, at: string): string | undefined {
  if (typeof value !== 'string') {
    p.add(at, `${at} must be a string.`)
    return undefined
  }
  const expect = `${at} must be an https address with a public host name`
  if (value.length === 0 || value.length > MAX_URL_LENGTH || /[\s\p{Cc}\p{Cs}\\]/u.test(value)) {
    p.add(at, `${expect}, up to ${MAX_URL_LENGTH} characters, without spaces.`)
    return undefined
  }
  let url: URL
  try {
    url = new URL(value)
  } catch {
    p.add(at, `${expect}.`)
    return undefined
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') {
    p.add(at, `${expect} and no user name or password.`)
    return undefined
  }
  if (!isPublicHostname(url.hostname)) {
    p.add(at, `${expect}, not an IP address, localhost or an internal name.`)
    return undefined
  }
  // The host has to read as written, so a person sees the host that is used: no escapes, no
  // look-alike letters (an international name is written in its xn-- form), no other dots.
  const written = /^https:\/\/([^/?#]*)/.exec(value)?.[1]
  if (
    written === undefined ||
    !/^[\x21-\x7e]+$/.test(written) ||
    written.toLowerCase() !== url.host
  ) {
    p.add(at, `${expect}, written as https://host/path, with the host in plain letters.`)
    return undefined
  }
  return value
}

// --- The manifest -------------------------------------------------------------------------

const slugRules: TextRules = {
  min: 3,
  max: 64,
  pattern: SLUG,
  expect: '3 to 64 lowercase letters, digits and single hyphens',
}

function readInterfaces(p: Problems, value: unknown, at: string, type: unknown) {
  const o = readObject(p, at, value, ['a2a', 'mcp', 'openapi'])
  if (o === undefined) return undefined
  const before = p.count
  const out: Interfaces = {}
  const one = (key: 'a2a' | 'mcp' | 'openapi', inner: string) => {
    return readField(p, o, at, key, false, (v, here) => {
      const po = readObject(p, here, v, [inner])
      if (po === undefined) return undefined
      return readField(p, po, here, inner, true, (u, uAt) => readUrl(p, u, uAt))
    })
  }
  const agentCard = one('a2a', 'agentCard')
  const serverJson = one('mcp', 'serverJson')
  const spec = one('openapi', 'spec')
  if (agentCard !== undefined) out.a2a = { agentCard }
  if (serverJson !== undefined) out.mcp = { serverJson }
  if (spec !== undefined) out.openapi = { spec }
  if (p.count === before) {
    if (!out.a2a && !out.mcp && !out.openapi) {
      p.add(at, `${at} must declare at least one of a2a, mcp or openapi.`)
    } else if (type === 'mcp_server' && !out.mcp) {
      p.add(`${at}.mcp`, `${at}.mcp is required for an MCP server.`)
    }
  }
  return p.count > before ? undefined : out
}

function readPermissions(p: Problems, value: unknown, at: string): Permissions | undefined {
  const o = readObject(p, at, value, ['tools', 'dataClasses', 'egress'])
  if (o === undefined) return undefined
  const tools = readField(p, o, at, 'tools', true, (v, here) =>
    readUniqueList(p, v, here, 0, 100, (item, itemAt) =>
      readText(p, item, itemAt, {
        min: 1,
        max: 80,
        pattern: TOOL,
        expect: 'a lowercase tool name such as files.read',
      }),
    ),
  )
  const dataClasses = readField(p, o, at, 'dataClasses', true, (v, here) =>
    readUniqueList(p, v, here, 0, DATA_CLASSES.length, (item, itemAt) =>
      readEnum(p, item, itemAt, DATA_CLASSES),
    ),
  )
  const egress = readField(p, o, at, 'egress', true, (v, here) =>
    readUniqueList(p, v, here, 0, 50, (host, itemAt) => {
      if (typeof host !== 'string') {
        p.add(itemAt, `${itemAt} must be a string.`)
        return undefined
      }
      if (host.includes('*')) {
        p.add(
          itemAt,
          `${itemAt} is a wildcard host, which isn't allowed. List each host the listing calls.`,
        )
        return undefined
      }
      if (!isPublicHostname(host)) {
        p.add(
          itemAt,
          `${itemAt} must be a public host name in lowercase, without a scheme or a path.`,
        )
        return undefined
      }
      return host
    }),
  )
  if (tools === undefined || dataClasses === undefined || egress === undefined) return undefined
  return { tools, dataClasses, egress }
}

function readCompliance(p: Problems, value: unknown, at: string): Compliance | undefined {
  const o = readObject(p, at, value, ['hipaaBaa', 'soc2', 'residency'])
  if (o === undefined) return undefined
  const before = p.count
  const hipaaBaa = readField(p, o, at, 'hipaaBaa', false, (v, here) => readBoolean(p, v, here))
  const soc2 = readField(p, o, at, 'soc2', false, (v, here) => readEnum(p, v, here, SOC2_LEVELS))
  const residency = readField(p, o, at, 'residency', false, (v, here) =>
    readUniqueList(p, v, here, 1, 50, (item, itemAt) =>
      readText(p, item, itemAt, {
        min: 2,
        max: 2,
        pattern: REGION,
        expect: 'a two-letter lowercase region code such as de',
      }),
    ),
  )
  if (p.count > before) return undefined
  return {
    ...(hipaaBaa === undefined ? {} : { hipaaBaa }),
    ...(soc2 === undefined ? {} : { soc2 }),
    ...(residency === undefined ? {} : { residency }),
  }
}

function readPricing(p: Problems, value: unknown, at: string): PricingPlan[] | undefined {
  const names = new Set<string>()
  return readList(p, value, at, 1, 20, (item, itemAt) => {
    const o = readObject(p, itemAt, item, [
      'plan',
      'model',
      'amount',
      'meter',
      'unitAmount',
      'includes',
    ])
    if (o === undefined) return undefined
    const before = p.count
    const plan = readField(p, o, itemAt, 'plan', true, (v, here) =>
      readText(p, v, here, {
        min: 1,
        max: 40,
        pattern: PLAN_NAME,
        expect: 'lowercase letters and digits, with a single - or _ between words',
      }),
    )
    const model = readField(p, o, itemAt, 'model', true, (v, here) =>
      readEnum(p, v, here, PRICING_MODELS),
    )
    if (plan !== undefined) {
      if (names.has(plan)) p.add(`${itemAt}.plan`, `${itemAt}.plan "${plan}" is used twice.`)
      names.add(plan)
    }
    const flat = model === 'subscription' || model === 'license'
    const perUnit = model === 'usage' || model === 'outcome'
    const cents = (v: unknown, here: string) => readInteger(p, v, here, 0, MAX_CENTS)
    const amount = readField(p, o, itemAt, 'amount', flat, cents)
    const meter = readField(p, o, itemAt, 'meter', perUnit, (v, here) =>
      readText(p, v, here, {
        min: 1,
        max: 64,
        pattern: SNAKE,
        expect: 'a lowercase name such as items_done',
      }),
    )
    const unitAmount = readField(p, o, itemAt, 'unitAmount', perUnit, cents)
    const includes = readField(p, o, itemAt, 'includes', false, (v, here) => {
      if (!isRecord(v)) {
        p.add(here, `${here} must be an object.`)
        return undefined
      }
      const keys = Object.keys(v)
      if (keys.length > 20) p.add(here, `${here} must have 20 items or fewer.`)
      const out: Record<string, number> = {}
      for (const key of keys.slice(0, 20)) {
        const keyAt = join(here, shown(key))
        if (!SNAKE.test(key) || key.length > 64) {
          p.add(keyAt, `${keyAt} must be named with a lowercase name such as seats.`)
          continue
        }
        const quota = readInteger(p, v[key], keyAt, 0, MAX_QUOTA)
        if (quota !== undefined) out[key] = quota
      }
      return out
    })
    if (model !== undefined) {
      const notFor = (key: string, models: readonly PricingModel[]) => {
        if (Object.hasOwn(o, key) && !models.includes(model)) {
          p.add(
            join(itemAt, key),
            `${join(itemAt, key)} is not used by the ${model} model${key === 'amount' ? '. Use unitAmount' : ''}.`,
          )
        }
      }
      notFor('amount', ['subscription', 'license'])
      notFor('meter', ['usage', 'outcome'])
      notFor('unitAmount', ['usage', 'outcome'])
      notFor('includes', ['subscription'])
    }
    if (p.count > before || plan === undefined || model === undefined) return undefined
    return {
      plan,
      model,
      ...(amount === undefined ? {} : { amount }),
      ...(meter === undefined ? {} : { meter }),
      ...(unitAmount === undefined ? {} : { unitAmount }),
      ...(includes === undefined ? {} : { includes }),
    }
  })
}

function readEvalSuite(p: Problems, value: unknown, at: string): string | undefined {
  const text = readText(p, value, at, {
    min: 1,
    max: 200,
    expect: 'a relative path to a .yaml, .yml or .json file, such as evals/main.yaml',
  })
  if (text === undefined) return undefined
  const parts = text.split('/')
  const ok =
    parts.length <= 8 &&
    parts.every((part) => SEGMENT.test(part)) &&
    /\.(?:ya?ml|json)$/.test(parts[parts.length - 1] ?? '')
  if (!ok) {
    p.add(
      at,
      `${at} must be a relative path to a .yaml, .yml or .json file, such as evals/main.yaml.`,
    )
    return undefined
  }
  return text
}

function readEvals(p: Problems, value: unknown, at: string) {
  const o = readObject(p, at, value, ['suite', 'minPassRate'])
  if (o === undefined) return undefined
  const before = p.count
  const suite = readField(p, o, at, 'suite', true, (v, here) => readEvalSuite(p, v, here))
  const minPassRate = readField(p, o, at, 'minPassRate', true, (v, here) => {
    // Two decimals at most: the number is the same once rounded to hundredths.
    if (typeof v === 'number' && v > 0 && v <= 1 && Math.round(v * 100) / 100 === v) {
      return v
    }
    p.add(here, `${here} must be a number above 0 and up to 1, with at most two decimals.`)
    return undefined
  })
  if (p.count > before || suite === undefined || minPassRate === undefined) return undefined
  return { suite, minPassRate }
}

function readSteward(p: Problems, value: unknown, at: string) {
  const o = readObject(p, at, value, ['eligible', 'plans'])
  if (o === undefined) return undefined
  const before = p.count
  const eligible = readField(p, o, at, 'eligible', true, (v, here) => readBoolean(p, v, here))
  const plans = readField(p, o, at, 'plans', false, (v, here) =>
    readUniqueList(p, v, here, 0, STEWARD_PLANS.length, (item, itemAt) =>
      readEnum(p, item, itemAt, STEWARD_PLANS),
    ),
  )
  if (p.count === before && eligible === true && (plans === undefined || plans.length === 0)) {
    p.add(`${at}.plans`, `${at}.plans must name at least one plan when ${at}.eligible is true.`)
  }
  if (p.count === before && eligible === false && plans !== undefined && plans.length > 0) {
    p.add(`${at}.plans`, `${at}.plans must be empty when ${at}.eligible is false.`)
  }
  if (p.count > before || eligible === undefined) return undefined
  return { eligible, plans: plans ?? [] }
}

/**
 * Checks a manifest that was already parsed from JSON. Every problem is returned, each with
 * the field that failed, as a path such as `permissions.tools[1]`. What comes back is built
 * from the fields that were read, so it holds nothing else that was in the input.
 */
export function validateManifest(input: unknown): RuleResult<Manifest> {
  const p = new Problems()
  const o = readObject(p, '', input, [
    'slug',
    'type',
    'version',
    'publisher',
    'interfaces',
    'permissions',
    'compliance',
    'pricing',
    'evals',
    'steward',
  ])
  if (o === undefined) return { ok: false, problems: p.done() }
  const slug = readField(p, o, '', 'slug', true, (v, at) => readText(p, v, at, slugRules))
  const type = readField(p, o, '', 'type', true, (v, at) => readEnum(p, v, at, LISTING_KINDS))
  const version = readField(p, o, '', 'version', true, (v, at) =>
    readText(p, v, at, {
      min: 5,
      max: 29,
      pattern: SEMVER,
      expect: 'a version such as 2.3.1, with whole numbers and no leading zeros',
    }),
  )
  const publisher = readField(p, o, '', 'publisher', true, (v, at) => readText(p, v, at, slugRules))
  const interfaces = readField(p, o, '', 'interfaces', true, (v, at) =>
    readInterfaces(p, v, at, type),
  )
  const permissions = readField(p, o, '', 'permissions', true, (v, at) => readPermissions(p, v, at))
  const compliance = readField(p, o, '', 'compliance', false, (v, at) => readCompliance(p, v, at))
  const pricing = readField(p, o, '', 'pricing', true, (v, at) => readPricing(p, v, at))
  const evals = readField(p, o, '', 'evals', true, (v, at) => readEvals(p, v, at))
  const steward = readField(p, o, '', 'steward', false, (v, at) => readSteward(p, v, at))
  if (
    p.count > 0 ||
    slug === undefined ||
    type === undefined ||
    version === undefined ||
    publisher === undefined ||
    interfaces === undefined ||
    permissions === undefined ||
    pricing === undefined ||
    evals === undefined
  ) {
    return { ok: false, problems: p.done() }
  }
  return {
    ok: true,
    value: {
      slug,
      type,
      version,
      publisher,
      interfaces,
      permissions,
      ...(compliance === undefined ? {} : { compliance }),
      pricing,
      evals,
      ...(steward === undefined ? {} : { steward }),
    },
  }
}

/** The first key that an object in this JSON text has twice, or null. The text is valid JSON. */
function findDuplicateKey(text: string): string | null {
  const stack: { object: boolean; keys: Set<string>; expectKey: boolean }[] = []
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    const top = stack[stack.length - 1]
    if (char === '"') {
      let end = i + 1
      while (text[end] !== '"') end += text[end] === '\\' ? 2 : 1
      if (top?.object && top.expectKey) {
        const key = JSON.parse(text.slice(i, end + 1)) as string
        if (top.keys.has(key)) return key
        top.keys.add(key)
        top.expectKey = false
      }
      i = end
    } else if (char === '{' || char === '[') {
      stack.push({ object: char === '{', keys: new Set(), expectKey: char === '{' })
    } else if (char === '}' || char === ']') {
      stack.pop()
    } else if (char === ',' && top?.object) {
      top.expectKey = true
    }
  }
  return null
}

/**
 * Checks the text of an nx-listing.json file: it has to be JSON of a sensible size with no key
 * twice in an object, and then a valid manifest.
 */
export function parseManifest(text: unknown): RuleResult<Manifest> {
  if (typeof text !== 'string')
    return fail('manifest', 'The manifest must be the text of a JSON file.')
  const body = text.startsWith('\uFEFF') ? text.slice(1) : text
  if (new TextEncoder().encode(body).length > MAX_MANIFEST_BYTES) {
    return fail('manifest', `The file is larger than ${MAX_MANIFEST_BYTES / 1024} KB.`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch (error) {
    const detail = error instanceof Error ? error.message.slice(0, 200) : ''
    return fail('manifest', `The file is not valid JSON. ${detail}`.trim())
  }
  const duplicate = findDuplicateKey(body)
  if (duplicate !== null) {
    return fail('manifest', `The key ${shown(duplicate)} appears twice in an object. Keep one.`)
  }
  return validateManifest(parsed)
}

// --- A listing's details ------------------------------------------------------------------

export type Screenshot = { ref: string; alt: string }

export type ListingDraft = {
  kind: ListingKind
  name: string
  slug: string
  description: string | null
  docsUrl: string | null
  supportContact: string | null
  screenshots: Screenshot[]
}

/** Text a person wrote: normalised, trimmed, counted in characters, and visible. */
function readHuman(
  p: Problems,
  value: unknown,
  at: string,
  rules: { min: number; max: number; multiline: boolean; expect: string },
): string | undefined {
  if (typeof value !== 'string') {
    p.add(at, `${at} must be a string.`)
    return undefined
  }
  const text = value.normalize('NFC').trim()
  const length = Array.from(text).length
  const hidden = rules.multiline ? text.replace(/[\n\r\t]/g, '') : text
  const bad =
    length < rules.min ||
    length > rules.max ||
    CONTROL.test(hidden) ||
    HIDDEN.test(text) ||
    // Something has to show: a letter, a digit, punctuation or a symbol, not only marks.
    !/[\p{L}\p{N}\p{P}\p{S}]/u.test(text.replace(BLANK_LOOKING, ''))
  if (bad) {
    p.add(at, `${at} must be ${rules.expect}.`)
    return undefined
  }
  return text
}

/** An email address, or an https address, for people who need help with the listing. */
function readContact(p: Problems, value: unknown, at: string): string | undefined {
  if (typeof value !== 'string') {
    p.add(at, `${at} must be a string.`)
    return undefined
  }
  const atSign = value.lastIndexOf('@')
  if (atSign > 0 && value.length <= 254) {
    const local = value.slice(0, atSign)
    const domain = value.slice(atSign + 1)
    const ascii = /^[A-Za-z0-9.-]+$/.test(domain)
    if (
      local.length <= 64 &&
      EMAIL_LOCAL.test(local) &&
      ascii &&
      isPublicHostname(domain.toLowerCase())
    ) {
      return value
    }
  }
  const url = readUrl(new Problems(), value, at)
  if (url !== undefined) return url
  p.add(at, `${at} must be an email address or an https address.`)
  return undefined
}

function readScreenshot(p: Problems, item: unknown, at: string): Screenshot | undefined {
  const o = readObject(p, at, item, ['ref', 'alt'])
  if (o === undefined) return undefined
  const before = p.count
  const ref = readField(p, o, at, 'ref', true, (v, here) => {
    if (typeof v === 'string' && /^[a-z][a-z0-9+.-]*:/i.test(v)) return readUrl(p, v, here)
    const text = readText(p, v, here, {
      min: 1,
      max: 300,
      expect: 'an https address, or a path such as listings/shot-1.png',
    })
    if (text === undefined) return undefined
    const parts = text.split('/')
    const ok =
      parts.length <= 8 &&
      parts.every((part) => SEGMENT.test(part)) &&
      /\.(?:png|jpe?g|webp|gif)$/i.test(parts[parts.length - 1] ?? '')
    if (!ok)
      p.add(
        here,
        `${here} must be an https address, or a path to an image such as listings/shot-1.png.`,
      )
    return ok ? text : undefined
  })
  const alt = readField(p, o, at, 'alt', true, (v, here) =>
    readHuman(p, v, here, {
      min: 5,
      max: 200,
      multiline: false,
      expect: "5 to 200 characters that describe the image for people who can't see it",
    }),
  )
  if (p.count > before || ref === undefined || alt === undefined) return undefined
  return { ref, alt }
}

/**
 * Checks the details of a listing a publisher is writing. Kind, name and slug are needed
 * to create it. The rest can be added later, and `null` means not added yet. Text is
 * returned normalised and trimmed.
 */
export function validateListingDraft(input: unknown): RuleResult<ListingDraft> {
  const p = new Problems('listing')
  const optional = ['description', 'docsUrl', 'supportContact', 'screenshots']
  const o = readObject(p, '', input, ['kind', 'name', 'slug', ...optional])
  if (o === undefined) return { ok: false, problems: p.done() }
  // A column that holds null is a detail that was not added.
  const set = Object.fromEntries(
    Object.entries(o).filter(([k, v]) => !(optional.includes(k) && v === null)),
  )
  const kind = readField(p, set, '', 'kind', true, (v, at) => readEnum(p, v, at, LISTING_KINDS))
  const name = readField(p, set, '', 'name', true, (v, at) =>
    readHuman(p, v, at, {
      min: 3,
      max: 80,
      multiline: false,
      expect: '3 to 80 characters on one line',
    }),
  )
  const slug = readField(p, set, '', 'slug', true, (v, at) => readText(p, v, at, slugRules))
  const description = readField(p, set, '', 'description', false, (v, at) =>
    readHuman(p, v, at, { min: 20, max: 4000, multiline: true, expect: '20 to 4000 characters' }),
  )
  const docsUrl = readField(p, set, '', 'docsUrl', false, (v, at) => readUrl(p, v, at))
  const supportContact = readField(p, set, '', 'supportContact', false, (v, at) =>
    readContact(p, v, at),
  )
  const screenshots = readField(p, set, '', 'screenshots', false, (v, at) =>
    readList(p, v, at, 0, 8, (item, itemAt) => readScreenshot(p, item, itemAt)),
  )
  if (p.count > 0 || kind === undefined || name === undefined || slug === undefined) {
    return { ok: false, problems: p.done() }
  }
  return {
    ok: true,
    value: {
      kind,
      name,
      slug,
      description: description ?? null,
      docsUrl: docsUrl ?? null,
      supportContact: supportContact ?? null,
      screenshots: screenshots ?? [],
    },
  }
}

/** A listing as it is saved: its details, and who owns it. */
export type StoredListing = {
  id: string
  orgId: OrganizationId
  kind: ListingKind
  name: string
  slug: string
  description: string | null
  docsUrl: string | null
  supportContact: string | null
  screenshots: Screenshot[] | null
}

/** A listing's details that read, and have what a reviewer needs: description, docs, contact. */
export function checkListingForSubmit(listing: StoredListing): RuleResult<ListingDraft> {
  const checked = validateListingDraft({
    kind: listing?.kind,
    name: listing?.name,
    slug: listing?.slug,
    description: listing?.description,
    docsUrl: listing?.docsUrl,
    supportContact: listing?.supportContact,
    screenshots: listing?.screenshots,
  })
  if (!checked.ok) return checked
  const missing = (['description', 'docsUrl', 'supportContact'] as const).filter(
    (key) => checked.value[key] === null,
  )
  if (missing.length > 0) {
    return {
      ok: false,
      problems: missing.map((field) => ({
        field,
        message: `${field} is required before a version can be submitted.`,
      })),
    }
  }
  return checked
}

// --- Who may publish ----------------------------------------------------------------------

/** The publisher terms an organization accepted: which version, when, and who accepted. */
export type PublisherTerms = { version: string; acceptedAt: string; acceptedBy: UserId }

export type PublisherOrg = {
  id: OrganizationId
  kind: OrgKind
  /** The name the organization publishes under: the `publisher` of its manifests. */
  handle: string | null
  terms: PublisherTerms | null
}

/** The person acting, with their membership of the organization, read by the caller. */
export type PublisherActor = { userId: UserId; orgId: OrganizationId; role: MembershipRole }

export type PublishContext = {
  actor: PublisherActor
  org: PublisherOrg
  now: string
  /** The version of the publisher terms in force: a setting, not a constant. */
  currentTermsVersion: string
}

/** Events for the outbox: ids and version numbers only, never what a person wrote. */
export type PublishingEvent = {
  type:
    | 'publisher.terms_accepted'
    | 'listing.created'
    | 'listing.updated'
    | 'version.uploaded'
    | 'version.submitted'
  orgId: OrganizationId
  listingId?: string
  version?: string
  /** For accepted terms: which version of the terms. */
  termsVersion?: string
}

const TIMESTAMP = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/

/** Milliseconds for a timestamp with a time zone, or null when it isn't one. */
function readTime(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const day = TIMESTAMP.exec(value)?.[1]
  const dayMs = day === undefined ? Number.NaN : Date.parse(`${day}T00:00:00Z`)
  if (day === undefined || Number.isNaN(dayMs) || !new Date(dayMs).toISOString().startsWith(day)) {
    return null
  }
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : ms
}

/** `now`, which the caller takes from the server clock: a bad one is a bug, so it throws. */
function nowMillis(now: string): number {
  const ms = readTime(now)
  if (ms === null) {
    throw new RangeError(`now must be an ISO timestamp string with a time zone, got ${String(now)}`)
  }
  return ms
}

/** The terms version setting: a bad one is a bug, so it throws. */
function checkTermsVersion(version: unknown): string {
  if (
    typeof version !== 'string' ||
    version.length < 1 ||
    version.length > 40 ||
    CONTROL.test(version)
  ) {
    throw new RangeError('currentTermsVersion must be a text of 1 to 40 characters')
  }
  return version
}

/** A record of accepted terms that reads: a version, a time with a zone, and a user. */
const termsRead = (terms: unknown): terms is PublisherTerms => {
  const t = terms as Partial<PublisherTerms> | null
  return (
    isRecord(t) &&
    typeof t.version === 'string' &&
    readTime(t.acceptedAt) !== null &&
    isId('usr', t.acceptedBy)
  )
}

const isMember = (role: unknown) => (PUBLISHER_ROLES as readonly unknown[]).includes(role)

/** Who is acting, for which publisher: the checks both terms and publishing start with. */
function checkActor(actor: PublisherActor, org: PublisherOrg): Problem | null {
  if (!isId('usr', actor?.userId) || !isId('org', actor?.orgId) || !isId('org', org?.id)) {
    return {
      field: 'actor',
      message: 'Who is acting, and for which organization, could not be read.',
    }
  }
  if (actor.orgId !== org.id) {
    return { field: 'actor', message: 'This person does not act for this organization.' }
  }
  if (org.kind !== 'publisher') {
    return { field: 'organization', message: 'Only a publisher organization can publish.' }
  }
  return null
}

/**
 * Whether this person may create listings, upload manifests and submit versions: an owner or
 * a member of a publisher organization that has accepted the current publisher terms. Nothing
 * else about the person matters, so a certified developer publishes from the same account,
 * once the organization has accepted the terms. Returns the publisher's handle.
 */
export function checkPublishAccess(
  context: PublishContext,
): RuleResult<{ userId: UserId; orgId: OrganizationId; handle: string }> {
  if (typeof context !== 'object' || context === null) {
    throw new RangeError('context is required: the actor, the organization, now and the terms')
  }
  const { actor, org } = context
  const nowMs = nowMillis(context.now)
  const current = checkTermsVersion(context.currentTermsVersion)
  const problem = checkActor(actor, org)
  if (problem !== null) return { ok: false, problems: [problem] }
  if (!isMember(actor.role)) {
    return fail('actor', 'Only an owner or a member of the publisher can do this.')
  }
  const { handle, terms } = org
  if (typeof handle !== 'string' || !SLUG.test(handle) || handle.length < 3 || handle.length > 64) {
    return fail('organization', 'The publisher has no valid name to publish under.')
  }
  if (terms === null) return fail('terms', 'The publisher terms have not been accepted.')
  if (
    !termsRead(terms) ||
    (readTime(terms.acceptedAt) ?? Number.POSITIVE_INFINITY) > nowMs + CLOCK_DRIFT_MS
  ) {
    return fail('terms', 'The record of accepting the publisher terms could not be read.')
  }
  if (terms.version !== current) {
    return fail('terms', 'The publisher terms have changed. Accept the current terms first.')
  }
  return { ok: true, value: { userId: actor.userId, orgId: org.id, handle } }
}

/**
 * Records that the publisher accepted the current terms, at sign-up or when the terms change.
 * Only an owner of the organization can, and only the current version. Accepting the same
 * version again is refused, so that record is never overwritten. When newer terms replace an
 * older acceptance, the older record comes back as `replaced`, for the caller to keep.
 */
export function acceptPublisherTerms<T extends PublisherOrg>(
  org: T,
  options: {
    actor: PublisherActor
    now: string
    termsVersion: string
    currentTermsVersion: string
  },
): RuleResult<{
  org: Saved<T, PublisherOrg>
  terms: PublisherTerms
  replaced: PublisherTerms | null
  event: PublishingEvent
}> {
  if (typeof options !== 'object' || options === null) {
    throw new RangeError('options are required: the actor, now and the terms versions')
  }
  const { actor } = options
  const at = new Date(nowMillis(options.now)).toISOString()
  const current = checkTermsVersion(options.currentTermsVersion)
  const problem = checkActor(actor, org)
  if (problem !== null) return { ok: false, problems: [problem] }
  if (actor.role !== 'owner') {
    return fail('actor', 'Only an owner of the publisher can accept the terms for it.')
  }
  if (options.termsVersion !== current)
    return fail('terms', 'These are not the current publisher terms.')
  if (org.terms === undefined || (org.terms !== null && !termsRead(org.terms))) {
    return fail('terms', 'The record of the publisher terms could not be read.')
  }
  if (org.terms !== null && org.terms.version === current) {
    return fail('terms', 'The current publisher terms are already accepted.')
  }
  const terms: PublisherTerms = { version: current, acceptedAt: at, acceptedBy: actor.userId }
  return {
    ok: true,
    value: {
      org: { ...org, terms } as Saved<T, PublisherOrg>,
      terms,
      replaced: org.terms,
      event: { type: 'publisher.terms_accepted', orgId: org.id, termsVersion: current },
    },
  }
}

// --- Versions and submitting --------------------------------------------------------------

/** A version of a listing as it is saved. `status` is `draft` until it is submitted. */
export type StoredVersion = {
  id: string
  listingId: string
  version: string
  status: VersionStatus
  manifest: unknown
}

/** What is different between two manifests, as facts for the reviewer. */
export type ManifestChanges = {
  /** The parts that changed, as paths such as `permissions.egress`, in order. */
  fields: string[]
  /**
   * What the new version can reach, or where it may keep data, that the old one could not:
   * new regions in a residency claim, or the claim taken away so that data can be kept anywhere.
   */
  broadened: {
    tools: string[]
    dataClasses: string[]
    egress: string[]
    residency: string[]
    residencyClaimDropped: boolean
  }
}

const versionParts = (version: unknown): [number, number, number] | null => {
  const match = typeof version === 'string' ? SEMVER.exec(version) : null
  return match === null ? null : [Number(match[1]), Number(match[2]), Number(match[3])]
}

/** Negative when `a` is the lower version, positive when it is the higher, 0 when equal. */
export function compareVersions(a: string, b: string): number {
  const x = versionParts(a)
  const y = versionParts(b)
  if (x === null || y === null) throw new RangeError('A version must look like 2.3.1.')
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]
}

const sortedCopy = <T extends string>(list: readonly T[] | undefined) =>
  list === undefined ? undefined : [...list].sort()

/** The parts of a manifest that are compared, each in a form that doesn't depend on order. */
function comparable(manifest: Manifest | null): Record<string, unknown> {
  const m = manifest
  return {
    'interfaces.a2a': m?.interfaces.a2a,
    'interfaces.mcp': m?.interfaces.mcp,
    'interfaces.openapi': m?.interfaces.openapi,
    'permissions.tools': sortedCopy(m?.permissions.tools),
    'permissions.dataClasses': sortedCopy(m?.permissions.dataClasses),
    'permissions.egress': sortedCopy(m?.permissions.egress),
    'compliance.hipaaBaa': m?.compliance?.hipaaBaa,
    'compliance.soc2': m?.compliance?.soc2,
    'compliance.residency': sortedCopy(m?.compliance?.residency),
    pricing: m?.pricing
      .map((plan) => ({ ...plan, includes: plan.includes && Object.entries(plan.includes).sort() }))
      .sort((a, b) => (a.plan < b.plan ? -1 : a.plan > b.plan ? 1 : 0)),
    'evals.suite': m?.evals.suite,
    'evals.minPassRate': m?.evals.minPassRate,
    'steward.eligible': m?.steward?.eligible,
    'steward.plans': sortedCopy(m?.steward?.plans),
  }
}

/**
 * What changed from `previous` (null for the first version) to `next`, and what the new version
 * can reach that the old one could not. The reviewer reads this first, and Scout can write it
 * up, but only from this.
 */
export function manifestChanges(previous: Manifest | null, next: Manifest): ManifestChanges {
  const before = comparable(previous)
  const after = comparable(next)
  const fields = Object.keys(after).filter(
    (key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]),
  )
  const added = (now: readonly string[], old: readonly string[] | undefined) =>
    now.filter((item) => !(old ?? []).includes(item)).sort()
  return {
    fields,
    broadened: {
      tools: added(next.permissions.tools, previous?.permissions.tools),
      dataClasses: added(next.permissions.dataClasses, previous?.permissions.dataClasses),
      egress: added(next.permissions.egress, previous?.permissions.egress),
      // A residency claim limits where data is kept: no claim before means no limit to widen.
      residency:
        previous?.compliance?.residency === undefined
          ? []
          : added(next.compliance?.residency ?? [], previous.compliance.residency),
      residencyClaimDropped:
        previous?.compliance?.residency !== undefined && next.compliance?.residency === undefined,
    },
  }
}

/** The listing has to be this publisher's, with the details the manifest is checked against. */
function checkListing(listing: StoredListing, orgId: OrganizationId): Problem | null {
  if (
    typeof listing?.id !== 'string' ||
    listing.id === '' ||
    typeof listing.slug !== 'string' ||
    !(LISTING_KINDS as readonly unknown[]).includes(listing.kind)
  ) {
    return { field: 'listing', message: 'The listing could not be read.' }
  }
  if (listing.orgId !== orgId) {
    return { field: 'listing', message: 'This listing belongs to another publisher.' }
  }
  return null
}

/**
 * Whether this person may create a listing with these details, for their publisher. The slug
 * has to be free across the catalog: the database's unique index is what holds that. The event
 * has no listing id yet: the caller adds the id the database gives the new row.
 */
export function createListing(
  input: unknown,
  context: PublishContext,
): RuleResult<{ listing: ListingDraft & { orgId: OrganizationId }; event: PublishingEvent }> {
  const access = checkPublishAccess(context)
  if (!access.ok) return access
  const { orgId } = access.value
  const draft = validateListingDraft(input)
  if (!draft.ok) return draft
  return {
    ok: true,
    value: { listing: { ...draft.value, orgId }, event: { type: 'listing.created', orgId } },
  }
}

/** The details a publisher can change. Kind and slug stay: manifests are checked against them. */
const EDITABLE = ['name', 'description', 'docsUrl', 'supportContact', 'screenshots'] as const

/**
 * Whether this person may change these details of the listing. Only the details given change,
 * and the listing as a whole has to read afterwards. `null` takes a detail away again.
 */
export function updateListing<T extends StoredListing>(
  listing: T,
  changes: unknown,
  context: PublishContext,
): RuleResult<{ listing: Omit<T, keyof ListingDraft> & ListingDraft; event: PublishingEvent }> {
  const access = checkPublishAccess(context)
  if (!access.ok) return access
  const { orgId } = access.value
  const wrong = checkListing(listing, orgId)
  if (wrong !== null) return { ok: false, problems: [wrong] }
  if (!isRecord(changes)) return fail('listing', 'The changes must be an object.')
  // Read once, into a plain copy, so that what is checked is what is used.
  const given: Record<string, unknown> = Object.fromEntries(Object.entries(changes))
  const keys = Object.keys(given)
  if (keys.length === 0) return fail('listing', 'There is nothing to change.')
  const fixed = keys.filter((key) => !(EDITABLE as readonly string[]).includes(key))
  if (fixed.length > 0) {
    return {
      ok: false,
      problems: fixed.map((key) => ({
        field: shown(key),
        message: `${shown(key)} can't be changed here. You can change: ${EDITABLE.join(', ')}.`,
      })),
    }
  }
  // Undefined is not a way to take a detail away: a form that left a field out would wipe it.
  const unset = keys.filter((key) => given[key] === undefined)
  if (unset.length > 0) {
    return {
      ok: false,
      problems: unset.map((key) => ({
        field: key,
        message: `${key} has no value. Leave it out to keep it, or give null to take it away.`,
      })),
    }
  }
  const merged = validateListingDraft({
    kind: listing.kind,
    slug: listing.slug,
    name: listing.name,
    description: listing.description,
    docsUrl: listing.docsUrl,
    supportContact: listing.supportContact,
    screenshots: listing.screenshots,
    ...given,
  })
  if (!merged.ok) return merged
  return {
    ok: true,
    value: {
      listing: { ...listing, ...merged.value } as Omit<T, keyof ListingDraft> & ListingDraft,
      event: { type: 'listing.updated', orgId, listingId: listing.id },
    },
  }
}

/** The saved versions, each of this listing, with a version number that reads, none twice. */
function checkVersions(listing: StoredListing, versions: readonly StoredVersion[]): Problem | null {
  const seen = new Set<string>()
  const ids = new Set<string>()
  const ok =
    Array.isArray(versions) &&
    Array.from(versions as readonly StoredVersion[]).every((saved) => {
      const good =
        typeof saved?.id === 'string' &&
        saved.id !== '' &&
        saved.listingId === listing.id &&
        versionParts(saved.version) !== null &&
        (VERSION_STATUSES as readonly unknown[]).includes(saved.status) &&
        !seen.has(saved.version) &&
        !ids.has(saved.id)
      if (good) {
        seen.add(saved.version)
        ids.add(saved.id)
      }
      return good
    })
  return ok
    ? null
    : { field: 'version', message: 'The saved versions of this listing could not be read.' }
}

/** The manifest has to be for this listing and this publisher. */
function mismatches(listing: StoredListing, handle: string, manifest: Manifest): Problem[] {
  const out: Problem[] = []
  if (manifest.slug !== listing.slug) {
    out.push({
      field: 'slug',
      message: `slug is "${manifest.slug}", but this listing's slug is "${listing.slug}".`,
    })
  }
  if (manifest.type !== listing.kind) {
    out.push({
      field: 'type',
      message: `type is "${manifest.type}", but this listing is a ${listing.kind}.`,
    })
  }
  if (manifest.publisher !== handle) {
    out.push({
      field: 'publisher',
      message: `publisher is "${manifest.publisher}", but this organization publishes as "${handle}".`,
    })
  }
  return out
}

/**
 * The version a new one is compared with: the latest certified one below it. Only that one was
 * reviewed and passed, so comparing with a draft, a rejected or a waiting version could hide a
 * change. With no certified version, everything shows as new.
 */
export type ComparedWith = {
  version: string
  /**
   * False when its saved manifest no longer reads, or is for another version, listing or
   * publisher (as after a rename of the publisher): every part then shows as changed.
   */
  readable: boolean
}

function compareBase(
  listing: StoredListing,
  handle: string,
  versions: readonly StoredVersion[],
  version: string,
): { manifest: Manifest | null; comparedWith: ComparedWith | null } {
  const older = versions
    .filter((saved) => saved.status === 'certified' && compareVersions(saved.version, version) < 0)
    .sort((a, b) => compareVersions(b.version, a.version))[0]
  if (older === undefined) return { manifest: null, comparedWith: null }
  const checked = validateManifest(older.manifest)
  // A saved manifest that is for another version, listing or publisher is not the one passed.
  const readable =
    checked.ok &&
    checked.value.version === older.version &&
    mismatches(listing, handle, checked.value).length === 0
  return {
    manifest: readable ? checked.value : null,
    comparedWith: { version: older.version, readable },
  }
}

const HIGHER_SUBMITTED = 'A higher version was already submitted. Upload a new, higher version.'

/** Whether a version that is not a draft is higher than `version`. */
const higherSubmitted = (versions: readonly StoredVersion[], version: string) =>
  versions.some((other) => other.status !== 'draft' && compareVersions(other.version, version) > 0)

/**
 * Whether a manifest may be saved as a version of a listing: the person may publish, the
 * listing is theirs, the manifest is valid and is for this listing and this publisher, and its
 * version is higher than every version so far. The one exception is a version that is still a
 * draft: uploading the same version again replaces it. A version that was submitted is never
 * changed. `manifest` is the text of the file, or the JSON parsed from it.
 */
export function checkVersionUpload(
  listing: StoredListing,
  versions: readonly StoredVersion[],
  manifest: unknown,
  context: PublishContext,
): RuleResult<{
  manifest: Manifest
  /** The id of the draft this replaces, or null for a new version. */
  replaces: string | null
  changes: ManifestChanges
  /** The certified version `changes` is from, or null when none is certified yet. */
  comparedWith: ComparedWith | null
  event: PublishingEvent
}> {
  const access = checkPublishAccess(context)
  if (!access.ok) return access
  const { orgId, handle } = access.value
  const wrong = checkListing(listing, orgId)
  if (wrong !== null) return { ok: false, problems: [wrong] }
  const checked =
    typeof manifest === 'string' ? parseManifest(manifest) : validateManifest(manifest)
  if (!checked.ok) return checked
  const problems = mismatches(listing, handle, checked.value)
  if (problems.length > 0) return { ok: false, problems }
  const unread = checkVersions(listing, versions)
  if (unread !== null) return { ok: false, problems: [unread] }

  const { version } = checked.value
  const same = versions.find((saved) => saved.version === version)
  if (same !== undefined && same.status !== 'draft') {
    return fail('version', `Version ${version} was already submitted. Upload a higher version.`)
  }
  const latest = versions.map((saved) => saved.version).sort((a, b) => compareVersions(b, a))[0]
  if (same === undefined && latest !== undefined && compareVersions(version, latest) <= 0) {
    return fail('version', `The version must be higher than the latest one, ${latest}.`)
  }
  // A draft below a submitted version could never be submitted, so it is not replaced.
  if (same !== undefined && higherSubmitted(versions, version)) {
    return fail('version', HIGHER_SUBMITTED)
  }
  const base = compareBase(listing, handle, versions, version)
  return {
    ok: true,
    value: {
      manifest: checked.value,
      replaces: same?.id ?? null,
      changes: manifestChanges(base.manifest, checked.value),
      comparedWith: base.comparedWith,
      event: {
        type: 'version.uploaded',
        orgId,
        listingId: listing.id,
        version,
      },
    },
  }
}

/** One version in a listing's history, as its publisher sees it. */
export type VersionEntry = {
  id: string
  version: string
  status: VersionStatus
  /** Whether `submitVersion` would take it now: the same checks, run for it. */
  canSubmit: boolean
}

/**
 * The versions of a listing, newest first, each with its status, for a member of the publisher
 * that owns it. `canSubmit` is what `submitVersion` would answer now, so a page can offer to
 * submit exactly the drafts it would take.
 */
export function versionHistory(
  listing: StoredListing,
  versions: readonly StoredVersion[],
  context: PublishContext,
): RuleResult<VersionEntry[]> {
  const access = checkPublishAccess(context)
  if (!access.ok) return access
  const wrong = checkListing(listing, access.value.orgId)
  if (wrong !== null) return { ok: false, problems: [wrong] }
  const unread = checkVersions(listing, versions)
  if (unread !== null) return { ok: false, problems: [unread] }
  return {
    ok: true,
    value: [...versions]
      .sort((a, b) => compareVersions(b.version, a.version))
      .map((saved) => ({
        id: saved.id,
        version: saved.version,
        status: saved.status,
        canSubmit: submitVersion(listing, saved.id, versions, context).ok,
      })),
  }
}

/** The item for the certification queue that submitting a version creates. */
export type QueueItem = {
  listingId: string
  versionId: string
  orgId: OrganizationId
  kind: ListingKind
  version: string
  submittedAt: string
  submittedBy: UserId
  changes: ManifestChanges
  /** The certified version `changes` is from, or null when none is certified yet. */
  comparedWith: ComparedWith | null
  /** The listing's details as they were submitted, so what was reviewed stays fixed. */
  details: ListingDraft
}

/**
 * Submits a draft version for certification: the same person and listing checks as an upload,
 * a listing with a description, docs and a support contact, and a saved manifest that is still
 * valid and still the listing's own. A version is submitted once. The result holds the version
 * to save and the item for the certification queue, which are saved together. Nothing is
 * decided about the version: a person certifies it.
 */
export function submitVersion<T extends StoredVersion>(
  listing: StoredListing,
  versionId: string,
  versions: readonly T[],
  context: PublishContext,
): RuleResult<{
  version: T & { status: 'submitted'; submittedAt: string; submittedBy: UserId }
  queueItem: QueueItem
  event: PublishingEvent
}> {
  const access = checkPublishAccess(context)
  if (!access.ok) return access
  const { orgId, handle, userId } = access.value
  const wrong = checkListing(listing, orgId)
  if (wrong !== null) return { ok: false, problems: [wrong] }
  const unread = checkVersions(listing, versions)
  if (unread !== null) return { ok: false, problems: [unread] }
  const saved = versions.find((candidate) => candidate.id === versionId)
  if (saved === undefined)
    return fail('version', 'This version is not one of the listing’s versions.')
  if (saved.status !== 'draft') return fail('version', 'This version was already submitted.')
  // A draft that was left behind cannot go to the queue after a higher version.
  if (higherSubmitted(versions, saved.version)) return fail('version', HIGHER_SUBMITTED)
  const details = checkListingForSubmit(listing)
  if (!details.ok) return details
  const manifest = validateManifest(saved.manifest)
  if (!manifest.ok) return manifest
  const problems = mismatches(listing, handle, manifest.value)
  if (manifest.value.version !== saved.version) {
    problems.push({
      field: 'version',
      message: `version is "${manifest.value.version}" in the manifest, but "${saved.version}" in the listing.`,
    })
  }
  if (problems.length > 0) return { ok: false, problems }

  const submittedAt = new Date(nowMillis(context.now)).toISOString()
  const base = compareBase(listing, handle, versions, saved.version)
  return {
    ok: true,
    value: {
      version: { ...saved, status: 'submitted', submittedAt, submittedBy: userId },
      queueItem: {
        listingId: listing.id,
        versionId: saved.id,
        orgId,
        kind: listing.kind,
        version: saved.version,
        submittedAt,
        submittedBy: userId,
        changes: manifestChanges(base.manifest, manifest.value),
        comparedWith: base.comparedWith,
        details: details.value,
      },
      event: {
        type: 'version.submitted',
        orgId,
        listingId: listing.id,
        version: saved.version,
      },
    },
  }
}
