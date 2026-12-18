import 'server-only'
import type { Json } from '../db/database.types'
import type { AuditEntry, Db } from '../db/types'
import type { AuditEntryId, OrganizationId } from '../ids'
import { ServiceError, toServiceError } from './errors'

// Same rule as the audit_log.action check in the database.
const ACTION = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/

const MAX_LIST_LIMIT = 200

export type WriteAuditEntryInput = {
  /**
   * Dotted lowercase words, at most 100 characters, e.g. 'ai.resume_parse.prefill_suggested'.
   * The database refuses (22023, `invalid`) an action ending in .insert, .update or
   * .delete, one whose first word is a table in `public`, and a subject type that is a
   * table name: those are row-change entries, written only by the row trigger.
   */
  action: string
  /** What the entry is about. Type and id are given together or not at all. */
  subject?: { type: string; id: string } | null
  /** A JSON object, up to 64 KiB. */
  metadata?: Record<string, unknown>
  /** The organization whose members can read the entry. Without one, only server-side code can. */
  orgId?: OrganizationId | null
  /**
   * Who acted. Left out, the database uses the caller. A signed-in user can only
   * name themselves; a system actor needs the secret key (a job). Job ids match
   * ^[a-z][a-z0-9_.:-]{0,63}$ and a user actor must be an existing usr_ id.
   */
  actor?: { type: 'user' | 'system'; id: string }
}

/**
 * Write an audit entry that is not a row change (public.write_audit_entry), such
 * as an AI suggestion. Returns the new entry's id; the database assigns the id
 * and the time.
 *
 * The input is deliberately shaped like `AuditInput` in packages/ai
 * ({ actor, action, subject, metadata }, plus an optional `orgId`), so the
 * NXGP-24 `AuditSink` can be a thin adapter over this function.
 *
 * It can't write row-change entries (see `action` above); the database refuses them
 * for every caller.
 *
 * Writing an audit entry emits no domain event: it is the one write in
 * `public` that doesn't (an audit entry is not a business event).
 */
export async function writeAuditEntry(db: Db, input: WriteAuditEntryInput): Promise<AuditEntryId> {
  if (input.action.length > 100 || !ACTION.test(input.action)) {
    throw new ServiceError('invalid', {
      message: 'Audit action must be dotted lowercase words, up to 100 characters.',
    })
  }

  const { data, error, status } = await db.rpc('write_audit_entry', {
    p_action: input.action,
    p_subject_type: input.subject?.type,
    p_subject_id: input.subject?.id,
    p_metadata: (input.metadata ?? {}) as Json,
    p_org_id: input.orgId ?? undefined,
    p_actor_type: input.actor?.type,
    p_actor_id: input.actor?.id,
  })
  if (error) throw toServiceError(error, status)
  return data as AuditEntryId
}

/**
 * An organization's audit entries, newest first. RLS limits this to entries of
 * organizations the caller belongs to: for anyone else the list is empty.
 * `limit` is a whole number from 1 to 200 (default 50), else `invalid`.
 */
export async function listOrgAuditEntries(
  db: Db,
  orgId: OrganizationId,
  { limit = 50 }: { limit?: number } = {},
): Promise<AuditEntry[]> {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIST_LIMIT) {
    throw new ServiceError('invalid', {
      message: `Limit must be a whole number from 1 to ${MAX_LIST_LIMIT}.`,
    })
  }
  const { data, error, status } = await db
    .from('audit_log')
    .select('*')
    .eq('org_id', orgId)
    .order('at', { ascending: false })
    .limit(limit)
  if (error) throw toServiceError(error, status)
  return data.map((row) => ({ ...row, id: row.id as AuditEntryId }))
}
