import type { SupabaseClient } from '@supabase/supabase-js'
import type { AuditEntryId, OrganizationId, UserId } from '../ids'
import type { Database, Enums, Tables } from './database.types'

/**
 * A Supabase client acting as one signed-in user. Every service function takes
 * one as its first argument, so RLS always applies to whoever is calling.
 */
export type Db = SupabaseClient<Database>

export type OrgKind = Enums<'org_kind'>
export type MembershipRole = Enums<'membership_role'>
export type AccountType = Enums<'account_type'>
/** The account types a person can pick at sign-up. Publisher and staff come only through invitations. */
export type SelfServeAccountType = 'developer' | 'client'

// Row types with typed ids. The database's format check guarantees the prefix.
export type Organization = Omit<Tables<'organizations'>, 'id'> & { id: OrganizationId }
export type User = Tables<'users'>
export type EventStatus = Enums<'event_status'>

/** An audit_log row. `source` is 'row' (a row trigger) or 'app' (write_audit_entry). */
export type AuditEntry = Omit<Tables<'audit_log'>, 'id'> & { id: AuditEntryId }

/** The signed-in person, as the app needs to know them. Types decide the front door, never data access. */
export type CurrentUser = {
  id: UserId
  email: string
  name: string | null
  authUserId: string
  /** Sorted, so two reads of the same person compare equal. */
  accountTypes: AccountType[]
}
