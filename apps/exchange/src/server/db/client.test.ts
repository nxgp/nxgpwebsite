import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const cookieStore = {
  getAll: vi.fn(() => [{ name: 'sb', value: 'v' }]),
  set: vi.fn(),
}
vi.mock('next/headers', () => ({ cookies: vi.fn(async () => cookieStore) }))

const createServerClient = vi.fn((..._args: unknown[]) => ({ fake: 'client' }))
vi.mock('@supabase/ssr', () => ({
  createServerClient: (...args: unknown[]) => createServerClient(...args),
}))

const { createServerSupabase } = await import('./client')
const { cookies } = await import('next/headers')

type CookieAdapter = {
  getAll: () => unknown
  setAll: (c: { name: string; value: string; options: object }[]) => void
}
const adapter = () => (createServerClient.mock.calls[0]![2] as { cookies: CookieAdapter }).cookies

beforeEach(() => {
  vi.stubEnv('SUPABASE_URL', 'http://127.0.0.1:54321')
  vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', 'pk')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

describe('createServerSupabase', () => {
  it('creates a client with the publishable key, never a secret key', async () => {
    await expect(createServerSupabase()).resolves.toEqual({ fake: 'client' })
    const [url, key] = createServerClient.mock.calls[0]!
    expect(url).toBe('http://127.0.0.1:54321')
    expect(key).toBe('pk')
  })

  it('reads and writes the request cookies', async () => {
    await createServerSupabase()
    expect(adapter().getAll()).toEqual([{ name: 'sb', value: 'v' }])
    adapter().setAll([{ name: 'sb', value: 'new', options: { path: '/' } }])
    expect(cookieStore.set).toHaveBeenCalledWith('sb', 'new', { path: '/' })
  })

  it('ignores cookie writes where Next does not allow them (server components)', async () => {
    await createServerSupabase()
    cookieStore.set.mockImplementationOnce(() => {
      throw new Error('Cookies can only be modified in a Server Action or Route Handler')
    })
    expect(() => adapter().setAll([{ name: 'sb', value: 'new', options: {} }])).not.toThrow()
  })

  it('fails with a clear error before touching cookies when not configured', async () => {
    vi.stubEnv('SUPABASE_URL', '')
    await expect(createServerSupabase()).rejects.toThrow(/set SUPABASE_URL/)
    expect(cookies).not.toHaveBeenCalled()
    expect(createServerClient).not.toHaveBeenCalled()
  })
})
