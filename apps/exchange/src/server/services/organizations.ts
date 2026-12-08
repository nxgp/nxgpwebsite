import 'server-only'
import type { OrganizationId } from '../ids'
import type { Db, Organization, OrgKind } from '../db/types'
import { ServiceError, toServiceError } from './errors'

export type CreateOrganizationInput = {
  name: string
  /** Only 'buyer' is accepted for now; the database refuses other kinds. */
  kind?: OrgKind
}

/**
 * Create an organization with the caller as its owner. One database
 * transaction (public.create_organization), so there is never an organization
 * without an owner.
 */
export async function createOrganization(db: Db, input: CreateOrganizationInput): Promise<Organization> {
  const name = input.name.trim()
  if (name.length === 0 || name.length > 200) {
    throw new ServiceError('invalid', { message: 'Organization name must be 1 to 200 characters.' })
  }

  const { data, error, status } = await db.rpc('create_organization', {
    p_name: name,
    p_kind: input.kind ?? 'buyer',
  })
  if (error) throw toServiceError(error, status)
  return asOrganization(data)
}

/** The organizations the caller belongs to, oldest first. RLS does the filtering. */
export async function listMyOrganizations(db: Db): Promise<Organization[]> {
  const { data, error, status } = await db
    .from('organizations')
    .select('id, kind, name, created_at, updated_at')
    .order('created_at', { ascending: true })
  if (error) throw toServiceError(error, status)
  return data.map(asOrganization)
}

function asOrganization<T extends { id: string }>(row: T): Omit<T, 'id'> & { id: OrganizationId } {
  return { ...row, id: row.id as OrganizationId }
}
