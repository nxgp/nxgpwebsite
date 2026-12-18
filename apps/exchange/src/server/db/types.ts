import type { SupabaseClient } from '@supabase/supabase-js'
import type { AuditEntryId, OrganizationId } from '../ids'
import type { Database, Enums, Tables } from './database.types'

/**
 * A Supabase client acting as one signed-in user. Every service function takes
 * one as its first argument, so RLS always applies to whoever is calling.
 */
export type Db = SupabaseClient<Database>

export type OrgKind = Enums<'org_kind'>
export type MembershipRole = Enums<'membership_role'>

// Row types with typed ids. The database's format check guarantees the prefix.
export type Organization = Omit<Tables<'organizations'>, 'id'> & { id: OrganizationId }
export type User = Tables<'users'>
export type EventStatus = Enums<'event_status'>

/** An audit_log row. `source` is 'row' (a row trigger) or 'app' (write_audit_entry). */
export type AuditEntry = Omit<Tables<'audit_log'>, 'id'> & { id: AuditEntryId }
