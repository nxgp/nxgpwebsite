import 'server-only'
import { isId, type OrganizationId } from '../ids'
import { PermanentJobError, type JobContext, type JobHandler } from './types'

export const SAMPLE_JOB_TYPE = 'sample.organization_digest'

/**
 * The organization this job is about: the event's subject, else
 * payload.organization_id (a job started with job_enqueue). Anything that
 * isn't an organization id can never succeed, so it is permanent.
 */
function organizationId(ctx: JobContext): OrganizationId {
  const id = ctx.event?.subject_id ?? ctx.payload.organization_id
  if (!isId('org', id)) throw new PermanentJobError('no valid organization id')
  return id
}

function checkpoint(ctx: JobContext, step: string): Record<string, unknown> {
  const output = ctx.outputs[step]
  if (!output) throw new Error(`checkpoint ${step} is missing`)
  return output
}

/**
 * The sample job (spec §14): a read-only digest of a new organization, started
 * by organization.created. Three steps, so a retry or a restart has something
 * to resume. It sends nothing and writes no business or audit rows; its result
 * is the last checkpoint.
 */
export const sampleOrganizationDigest: JobHandler = {
  type: SAMPLE_JOB_TYPE,
  steps: [
    {
      name: 'load_organization',
      async run(ctx) {
        const orgId = organizationId(ctx)
        const { data, error } = await ctx.db.from('organizations').select('id, name, kind').eq('id', orgId).abortSignal(ctx.signal).maybeSingle()
        if (error) {
          ctx.signal.throwIfAborted()
          throw new Error(`could not read the organization (${error.code})`)
        }
        if (!data) throw new PermanentJobError('organization not found')
        return { name: data.name, kind: data.kind }
      },
    },
    {
      name: 'count_members',
      async run(ctx) {
        const orgId = organizationId(ctx)
        const { count, error } = await ctx.db
          .from('memberships')
          .select('id', { count: 'exact', head: true })
          .eq('org_id', orgId)
          .abortSignal(ctx.signal)
        if (error) {
          ctx.signal.throwIfAborted()
          throw new Error(`could not count memberships (${error.code})`)
        }
        return { members: count ?? 0 }
      },
    },
    {
      name: 'record_digest',
      async run(ctx) {
        const org = checkpoint(ctx, 'load_organization')
        const members = checkpoint(ctx, 'count_members')
        return { name: org.name, kind: org.kind, members: members.members }
      },
    },
  ],
}
