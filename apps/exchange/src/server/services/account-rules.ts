import type { AccountType, SelfServeAccountType } from '../db/types'

/**
 * Pure account-type rules, shared by the service layer and the sign-in guards.
 * These exist so callers can check early and so tests can pin the same table.
 * In the database, public.complete_sign_up checks developer and client, and
 * app.is_staff() refuses OAuth identities for staff. The publisher rule isn't
 * enforced yet: that comes with invitations, a later slice.
 */

/** Publisher and staff come only through invitations, never from sign-up. */
export const SELF_SERVE_ACCOUNT_TYPES = ['developer', 'client'] as const satisfies readonly SelfServeAccountType[]

export function isSelfServeAccountType(value: unknown): value is SelfServeAccountType {
  return typeof value === 'string' && (SELF_SERVE_ACCOUNT_TYPES as readonly string[]).includes(value)
}

/**
 * Sign-in methods each type allows, as Supabase Auth provider ids (Microsoft is
 * 'azure'). public.complete_sign_up checks every identity on the Auth account
 * against its own copy of the developer and client rows; keep the two in step.
 * app.is_staff() enforces the staff row. Nothing enforces the publisher row yet.
 */
export const PROVIDERS_BY_ACCOUNT_TYPE: Readonly<Record<AccountType, readonly string[]>> = {
  developer: ['email', 'github'],
  client: ['email', 'google', 'azure'],
  publisher: ['email'],
  staff: ['email'],
}
