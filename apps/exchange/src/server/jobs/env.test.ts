import { describe, expect, it } from 'vitest'
import { readWorkerSecret } from './env'

describe('readWorkerSecret', () => {
  it('returns the trimmed secret', () => {
    expect(readWorkerSecret({ JOBS_WORKER_SECRET: ' test-secret-not-real ' })).toBe('test-secret-not-real')
  })

  it('is null when unset or blank, so the route answers 404', () => {
    expect(readWorkerSecret({})).toBeNull()
    expect(readWorkerSecret({ JOBS_WORKER_SECRET: '' })).toBeNull()
    expect(readWorkerSecret({ JOBS_WORKER_SECRET: '   ' })).toBeNull()
  })
})
