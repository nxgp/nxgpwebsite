import { describe, expect, it } from 'vitest'
import { readSupabaseEnv } from './env'

describe('readSupabaseEnv', () => {
  it('returns the URL and publishable key', () => {
    expect(
      readSupabaseEnv({ SUPABASE_URL: ' http://127.0.0.1:54321 ', SUPABASE_PUBLISHABLE_KEY: 'pk' }),
    ).toEqual({ url: 'http://127.0.0.1:54321', publishableKey: 'pk' })
  })

  it('names every missing variable', () => {
    expect(() => readSupabaseEnv({})).toThrow(/SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY/)
    expect(() => readSupabaseEnv({ SUPABASE_URL: 'http://127.0.0.1:54321' })).toThrow(
      /set SUPABASE_PUBLISHABLE_KEY \(/,
    )
    expect(() => readSupabaseEnv({ SUPABASE_URL: ' ', SUPABASE_PUBLISHABLE_KEY: 'pk' })).toThrow(
      /set SUPABASE_URL \(/,
    )
  })

  it('rejects an invalid URL without echoing the value', () => {
    let message = ''
    try {
      readSupabaseEnv({ SUPABASE_URL: 'not-a-url-value', SUPABASE_PUBLISHABLE_KEY: 'pk' })
    } catch (e) {
      message = (e as Error).message
    }
    expect(message).toMatch(/SUPABASE_URL is not a valid URL/)
    expect(message).not.toContain('not-a-url-value')
  })
})
