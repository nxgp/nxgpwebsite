export type ServiceErrorCode =
  | 'unauthenticated'
  | 'forbidden'
  | 'invalid'
  | 'conflict'
  | 'not_found'
  | 'unexpected'

const MESSAGES: Record<ServiceErrorCode, string> = {
  unauthenticated: 'Sign in to continue.',
  forbidden: "You don't have permission to do that.",
  invalid: 'Some of the details are not valid.',
  conflict: 'That already exists.',
  not_found: 'Not found.',
  unexpected: 'Something went wrong. Try again.',
}

/**
 * What the service layer throws. `message` is safe to show a user; the
 * database error stays in `cause` for logs and never reaches the page.
 */
export class ServiceError extends Error {
  readonly code: ServiceErrorCode

  constructor(code: ServiceErrorCode, options?: { cause?: unknown; message?: string }) {
    super(options?.message ?? MESSAGES[code], { cause: options?.cause })
    this.name = 'ServiceError'
    this.code = code
  }
}

// Postgres SQLSTATE and PostgREST codes. 28000 and 42501 are raised by our own
// service functions (see supabase/migrations) as well as by Postgres.
const BY_CODE: Record<string, ServiceErrorCode> = {
  '28000': 'unauthenticated',
  '42501': 'forbidden',
  '23502': 'invalid', // not null
  '23514': 'invalid', // check constraint
  '22023': 'invalid', // invalid parameter value
  '22P02': 'invalid', // invalid text representation (e.g. bad enum value)
  '23505': 'conflict', // unique violation
  '23503': 'invalid', // foreign key
  PGRST116: 'not_found', // .single() found no row
}

/**
 * `status` is the HTTP status PostgREST answered with. It answers 401 when
 * there is no session at all (the anon role), which Postgres reports as the
 * same 42501 as a signed-in user who isn't allowed; the status tells them apart.
 */
export function toServiceError(error: { code?: string | null }, status?: number): ServiceError {
  if (status === 401) return new ServiceError('unauthenticated', { cause: error })
  return new ServiceError(BY_CODE[error.code ?? ''] ?? 'unexpected', { cause: error })
}
