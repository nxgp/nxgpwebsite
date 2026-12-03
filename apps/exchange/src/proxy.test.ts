import { afterEach, describe, expect, it, vi } from 'vitest'
import * as proxyModule from './proxy'
import { proxy } from './proxy'

afterEach(() => vi.unstubAllEnvs())

describe('proxy and the exchange flag', () => {
  it('answers 404 with no page content when the flag is off', async () => {
    vi.stubEnv('EXCHANGE_ENABLED', undefined)
    const res = proxy()
    expect(res.status).toBe(404)
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    expect(await res.text()).toBe('Not found')
  })

  it('has no matcher, so it runs on every path, API routes included', () => {
    expect('config' in proxyModule).toBe(false)
  })

  it('passes the request through when the flag is on', () => {
    vi.stubEnv('EXCHANGE_ENABLED', 'true')
    const res = proxy()
    expect(res.status).toBe(200)
    expect(res.headers.get('x-middleware-next')).toBe('1')
  })
})
