/**
 * Prefixed ULID ids (spec §13 module rules). Postgres generates them as column
 * defaults (app.new_id in supabase/migrations), so application code never
 * makes ids; it only checks and types them.
 *
 *   usr_01JF6Y8X2K9Q4M7V3T5R1N0P8W
 */
export const ID_PREFIXES = {
  user: 'usr',
  organization: 'org',
  membership: 'mem',
  auditEntry: 'aud',
  domainEvent: 'evt',
  job: 'job',
  userAccountType: 'uat',
} as const

export type IdPrefix = (typeof ID_PREFIXES)[keyof typeof ID_PREFIXES]
export type PrefixedId<P extends IdPrefix> = `${P}_${string}`

export type UserId = PrefixedId<'usr'>
export type OrganizationId = PrefixedId<'org'>
export type MembershipId = PrefixedId<'mem'>
export type AuditEntryId = PrefixedId<'aud'>
export type DomainEventId = PrefixedId<'evt'>
export type JobId = PrefixedId<'job'>
export type UserAccountTypeId = PrefixedId<'uat'>

// 26 Crockford base32 characters: digits and capitals without I, L, O, U.
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/

/** True if `value` is a well-formed id with this prefix, e.g. isId('org', x). */
export function isId<P extends IdPrefix>(prefix: P, value: unknown): value is PrefixedId<P> {
  if (typeof value !== 'string' || !value.startsWith(`${prefix}_`)) return false
  return ULID.test(value.slice(prefix.length + 1))
}
