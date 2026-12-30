import type { AccountType, SelfServeAccountType } from '../db/types'

/**
 * Pure account-type rules, shared by the service layer and the sign-in guards.
 * The database enforces them (public.complete_sign_up); these exist so callers
 * can check early and so tests can pin the same table.
 */

/** Publisher and staff come only through invitations, never from sign-up. */
export const SELF_SERVE_ACCOUNT_TYPES = ['developer', 'client'] as const satisfies readonly SelfServeAccountType[]

export function isSelfServeAccountType(value: unknown): value is SelfServeAccountType {
  return typeof value === 'string' && (SELF_SERVE_ACCOUNT_TYPES as readonly string[]).includes(value)
}

/**
 * Sign-in methods each type allows, as Supabase Auth provider ids (Microsoft is
 * 'azure'). The database checks every identity on the Auth account against its
 * own copy of this table; keep the two in step.
 */
export const PROVIDERS_BY_ACCOUNT_TYPE: Readonly<Record<AccountType, readonly string[]>> = {
  developer: ['email', 'github'],
  client: ['email', 'google', 'azure'],
  publisher: ['email'],
  staff: ['email'],
}
