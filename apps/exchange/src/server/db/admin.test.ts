import { describe, expect, it } from 'vitest'
import { createJobsSupabase } from './admin'

const ENV = { SUPABASE_URL: 'http://127.0.0.1:54321', SUPABASE_SECRET_KEY: 'fake-secret-key-for-tests' }

describe('createJobsSupabase', () => {
  it('returns a client for a valid job name and environment', () => {
    const db = createJobsSupabase('jobs.worker', ENV)
    expect(typeof db.rpc).toBe('function')
    expect(typeof db.from).toBe('function')
  })

  it('sends the job name as x-nxgp-job on every request', async () => {
    const seen: Headers[] = []
    const realFetch = globalThis.fetch
    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      seen.push(new Headers(init?.headers))
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    try {
      await createJobsSupabase('sample.organization_digest', ENV).from('organizations').select('id')
    } finally {
      globalThis.fetch = realFetch
    }
    expect(seen).toHaveLength(1)
    expect(seen[0]!.get('x-nxgp-job')).toBe('sample.organization_digest')
    expect(seen[0]!.get('apikey')).toBe(ENV.SUPABASE_SECRET_KEY)
  })

  it('accepts the job names the database accepts and refuses the rest', () => {
    for (const ok of ['a', 'jobs.worker', 'sample.organization_digest', 'a:b-c_d.e', 'x'.repeat(64)]) {
      expect(() => createJobsSupabase(ok, ENV), ok).not.toThrow()
    }
    for (const bad of ['', 'Jobs', '1job', 'has space', 'a/b', 'x'.repeat(65), 'job\n', '-a']) {
      expect(() => createJobsSupabase(bad, ENV), JSON.stringify(bad)).toThrow(/Job name must match/)
    }
  })

  it('names every missing variable', () => {
    expect(() => createJobsSupabase('jobs.worker', {})).toThrow(/SUPABASE_URL and SUPABASE_SECRET_KEY/)
    expect(() => createJobsSupabase('jobs.worker', { SUPABASE_URL: ENV.SUPABASE_URL })).toThrow(
      /set SUPABASE_SECRET_KEY \(/,
    )
    expect(() => createJobsSupabase('jobs.worker', { ...ENV, SUPABASE_URL: ' ' })).toThrow(/set SUPABASE_URL \(/)
    expect(() => createJobsSupabase('jobs.worker', { ...ENV, SUPABASE_SECRET_KEY: '  ' })).toThrow(
      /set SUPABASE_SECRET_KEY \(/,
    )
  })

  it('reads the environment when called, not at import', () => {
    // Importing this file with no variables set did not throw; only the call does.
    expect(() => createJobsSupabase('jobs.worker', {})).toThrow(/not configured/)
  })

  it('rejects an invalid URL without echoing the value', () => {
    let message = ''
    try {
      createJobsSupabase('jobs.worker', { ...ENV, SUPABASE_URL: 'not-a-url-value' })
    } catch (e) {
      message = (e as Error).message
    }
    expect(message).toMatch(/SUPABASE_URL is not a valid URL/)
    expect(message).not.toContain('not-a-url-value')
  })

  it('refuses a publishable key in SUPABASE_SECRET_KEY without echoing it', () => {
    let message = ''
    try {
      createJobsSupabase('jobs.worker', { ...ENV, SUPABASE_SECRET_KEY: 'sb_publishable_fake_for_tests' })
    } catch (e) {
      message = (e as Error).message
    }
    expect(message).toMatch(/publishable key/)
    expect(message).not.toContain('sb_publishable_fake_for_tests')
  })

  it('never puts the secret key in an error', () => {
    let message = ''
    try {
      createJobsSupabase('jobs.worker', { SUPABASE_URL: 'nope', SUPABASE_SECRET_KEY: ENV.SUPABASE_SECRET_KEY })
    } catch (e) {
      message = (e as Error).message
    }
    expect(message).not.toContain(ENV.SUPABASE_SECRET_KEY)
  })
})
