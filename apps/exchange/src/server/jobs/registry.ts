import 'server-only'
import { SAMPLE_JOB_TYPE, sampleOrganizationDigest } from './sample-organization-digest'
import type { JobHandler } from './types'

/**
 * Job type to handler. To add a job: write the handler, register it here, and
 * (to start it from an event) add a subscription in a migration. A type with
 * no handler here is dead-lettered as unknown_type (supabase/README.md).
 */
export const JOB_HANDLERS: ReadonlyMap<string, JobHandler> = new Map([[SAMPLE_JOB_TYPE, sampleOrganizationDigest]])

export function getHandler(type: string): JobHandler | undefined {
  return JOB_HANDLERS.get(type)
}
