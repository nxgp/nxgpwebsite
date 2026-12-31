import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { handleKick } from './handler'
import { sign } from './signature'

// All values here are made up for the tests.
const KICK_SECRET = 'test-kick-secret-not-real'
const WORKER_SECRET = 'test-worker-secret-not-real'
const BYPASS = 'test-bypass-secret-not-real'
const WORKER_URL = 'https://worker.example.test/exchange/api/jobs/worker'
const ENV = {
  JOBS_KICK_SECRET: KICK_SECRET,
  JOBS_WORKER_URL: WORKER_URL,
  JOBS_WORKER_SECRET: WORKER_SECRET,
  VERCEL_PROTECTION_BYPASS: BYPASS,
}
const SECRETS = [KICK_SECRET, WORKER_SECRET, BYPASS]
const NOW_MS = 1_700_000_000_000
const NOW_S = NOW_MS / 1000

async function kickRequest(opts: { ts?: number | string; sig?: string; purpose?: string; method?: string; extra?: Record<string, string> } = {}) {
  const ts = opts.ts ?? NOW_S
  const headers = new Headers({
    'x-nxgp-jobs-timestamp': String(ts),
    'x-nxgp-jobs-signature': opts.sig ?? (await sign(KICK_SECRET, opts.purpose ?? 'jobs-kick', ts)),
    ...opts.extra,
  })
  const method = opts.method ?? 'POST'
  return new Request('https://project.example.test/functions/v1/jobs-kick', {
    method,
    headers,
    body: method === 'GET' ? undefined : '{}',
  })
}

function setup(env: Record<string, string | undefined> = ENV) {
  const fetchSpy = vi.fn<typeof fetch>(async () => new Response('worker says: hello', { status: 200 }))
  const run = async (req: Request) => handleKick(req, env, fetchSpy, () => NOW_MS)
  return { fetchSpy, run }
}

async function bodyOf(res: Response) {
  return res.text()
}

let errorLog: MockInstance<typeof console.error>
beforeEach(() => {
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  errorLog.mockRestore()
})

function expectNothingLeaked(text: string) {
  for (const secret of SECRETS) expect(text).not.toContain(secret)
}
function loggedText() {
  return errorLog.mock.calls.map((c) => c.join(' ')).join('\n')
}

describe('handleKick: refuses without calling the worker', () => {
  it('401 for a request with no signature headers', async () => {
    const { fetchSpy, run } = setup()
    const res = await run(new Request('https://x.example.test/', { method: 'POST', body: '{}' }))
    expect(res.status).toBe(401)
    expect(await bodyOf(res)).toBe('')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('401 for an expired signature, 121 s old or 121 s in the future', async () => {
    for (const ts of [NOW_S - 121, NOW_S + 121]) {
      const { fetchSpy, run } = setup()
      const res = await run(await kickRequest({ ts }))
      expect(res.status, String(ts)).toBe(401)
      expect(await bodyOf(res)).toBe('')
      expect(fetchSpy).not.toHaveBeenCalled()
    }
  })

  it('accepts a signature right at the 120 s edge', async () => {
    for (const ts of [NOW_S - 120, NOW_S + 120]) {
      const { fetchSpy, run } = setup()
      expect((await run(await kickRequest({ ts }))).status).toBe(200)
      expect(fetchSpy).toHaveBeenCalledTimes(1)
    }
  })

  it('401 for a wrong signature', async () => {
    const { fetchSpy, run } = setup()
    const res = await run(await kickRequest({ sig: 'a'.repeat(64) }))
    expect(res.status).toBe(401)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('401 when the timestamp was changed after signing', async () => {
    const { fetchSpy, run } = setup()
    const req = await kickRequest({ ts: NOW_S })
    req.headers.set('x-nxgp-jobs-timestamp', String(NOW_S + 1))
    const res = await run(req)
    expect(res.status).toBe(401)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('401 for a signature made for the worker (purpose jobs-worker), even under the same key', async () => {
    const { fetchSpy, run } = setup()
    const res = await run(await kickRequest({ purpose: 'jobs-worker' }))
    expect(res.status).toBe(401)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('401 for a signature made under another key', async () => {
    const { fetchSpy, run } = setup()
    const req = await kickRequest({ sig: await sign('some-other-key', 'jobs-kick', NOW_S) })
    expect((await run(req)).status).toBe(401)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('405 for GET, and for other methods, even with a good signature', async () => {
    for (const method of ['GET', 'PUT', 'DELETE', 'PATCH']) {
      const { fetchSpy, run } = setup()
      const res = await run(await kickRequest({ method }))
      expect(res.status, method).toBe(405)
      expect(await bodyOf(res)).toBe('')
      expect(fetchSpy).not.toHaveBeenCalled()
    }
  })

  it('503 when JOBS_KICK_SECRET is missing, even for a request that looks signed', async () => {
    for (const secret of [undefined, '']) {
      const { fetchSpy, run } = setup({ ...ENV, JOBS_KICK_SECRET: secret })
      const res = await run(await kickRequest())
      expect(res.status).toBe(503)
      expect(await bodyOf(res)).toBe('')
      expect(fetchSpy).not.toHaveBeenCalled()
    }
    expect(loggedText()).toContain('JOBS_KICK_SECRET')
  })

  it.each([
    ['an http URL', 'http://worker.example.test/exchange/api/jobs/worker'],
    ['the wrong path', 'https://worker.example.test/exchange/api/health'],
    ['the root path', 'https://worker.example.test/'],
    ['a path that only contains the route', 'https://worker.example.test/exchange/api/jobs/worker/extra'],
    ['a query hiding the path', 'https://worker.example.test/other?x=/exchange/api/jobs/worker'],
    ['not a URL', 'worker-url'],
    ['another scheme', 'ftp://worker.example.test/exchange/api/jobs/worker'],
    ['nothing', ''],
    ['nothing at all', undefined],
  ])('503 for %s as JOBS_WORKER_URL', async (_label, value) => {
    const { fetchSpy, run } = setup({ ...ENV, JOBS_WORKER_URL: value })
    const res = await run(await kickRequest())
    expect(res.status).toBe(503)
    expect(await bodyOf(res)).toBe('')
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(loggedText()).toContain('JOBS_WORKER_URL')
  })

  it.each([
    ['a query', `${WORKER_URL}?x=1`],
    ['a bare ?', `${WORKER_URL}?`],
    ['a fragment', `${WORKER_URL}#x`],
    ['a bare #', `${WORKER_URL}#`],
    ['a path prefix', 'https://worker.example.test/other/exchange/api/jobs/worker'],
    ['a trailing slash', `${WORKER_URL}/`],
    ['a user', 'https://someone@worker.example.test/exchange/api/jobs/worker'],
    ['a user and password', 'https://someone:pass@worker.example.test/exchange/api/jobs/worker'],
    ['empty user info', 'https://@worker.example.test/exchange/api/jobs/worker'],
  ])('503 for a JOBS_WORKER_URL with %s, without logging it', async (_label, value) => {
    const { fetchSpy, run } = setup({ ...ENV, JOBS_WORKER_URL: value })
    const res = await run(await kickRequest())
    expect(res.status).toBe(503)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(loggedText()).toContain('JOBS_WORKER_URL')
    expect(loggedText()).not.toContain(value)
    expect(loggedText()).not.toContain('worker.example.test')
  })

  it('accepts another host as long as the scheme and the path are right', async () => {
    const { fetchSpy, run } = setup({ ...ENV, JOBS_WORKER_URL: 'https://other.example.test/exchange/api/jobs/worker' })
    expect((await run(await kickRequest())).status).toBe(200)
    expect(fetchSpy.mock.calls[0]![0]).toBe('https://other.example.test/exchange/api/jobs/worker')
  })

  it.each(['JOBS_WORKER_SECRET', 'VERCEL_PROTECTION_BYPASS'])('503 when %s is missing, logging the name only', async (name) => {
    const { fetchSpy, run } = setup({ ...ENV, [name]: undefined })
    const res = await run(await kickRequest())
    expect(res.status).toBe(503)
    expect(await bodyOf(res)).toBe('')
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(loggedText()).toContain(name)
    expectNothingLeaked(loggedText())
  })
})

describe('handleKick: env values are trimmed', () => {
  it('uses values pasted with surrounding spaces and newlines as if they were clean', async () => {
    const padded = Object.fromEntries(Object.entries(ENV).map(([name, value]) => [name, `  ${value}\r\n`]))
    const { fetchSpy, run } = setup(padded)
    expect((await run(await kickRequest())).status).toBe(200) // signed with the clean kick secret
    const [url, init] = fetchSpy.mock.calls[0]!
    expect(url).toBe(WORKER_URL)
    expect(init!.headers).toMatchObject({
      'x-vercel-protection-bypass': BYPASS,
      'x-nxgp-jobs-signature': await sign(WORKER_SECRET, 'jobs-worker', NOW_S),
    })
  })

  it.each(Object.keys(ENV))('503 when %s is only whitespace', async (name) => {
    const { fetchSpy, run } = setup({ ...ENV, [name]: ' \n\t ' })
    const res = await run(await kickRequest())
    expect(res.status).toBe(503)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(loggedText()).toContain(name)
    expectNothingLeaked(loggedText())
  })
})

describe('handleKick: a valid kick', () => {
  it('makes exactly one POST to the configured worker URL, with the bypass header and a fresh worker signature', async () => {
    const { fetchSpy, run } = setup()
    const res = await run(await kickRequest({ ts: NOW_S - 60 })) // 60 s old: valid, but the outbound one must be fresh
    expect(res.status).toBe(200)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    const [url, init] = fetchSpy.mock.calls[0]!
    expect(url).toBe(WORKER_URL)
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual', body: '{}' })
    expect(init!.signal).toBeInstanceOf(AbortSignal)
    expect(init!.headers).toEqual({
      'content-type': 'application/json',
      'x-vercel-protection-bypass': BYPASS,
      'x-nxgp-jobs-timestamp': String(NOW_S),
      'x-nxgp-jobs-signature': await sign(WORKER_SECRET, 'jobs-worker', NOW_S),
    })
  })

  it('signs the outbound request for the worker, not for the kicker, and with the worker key', async () => {
    const { fetchSpy, run } = setup()
    await run(await kickRequest())
    const sig = (fetchSpy.mock.calls[0]![1]!.headers as Record<string, string>)['x-nxgp-jobs-signature']
    expect(sig).toBe(await sign(WORKER_SECRET, 'jobs-worker', NOW_S))
    expect(sig).not.toBe(await sign(KICK_SECRET, 'jobs-kick', NOW_S))
    expect(sig).not.toBe(await sign(KICK_SECRET, 'jobs-worker', NOW_S))
  })

  it('uses a timeout signal of about 10 seconds', async () => {
    const spy = vi.spyOn(AbortSignal, 'timeout')
    try {
      const { run } = setup()
      await run(await kickRequest())
      expect(spy).toHaveBeenCalledWith(10_000)
    } finally {
      spy.mockRestore()
    }
  })

  it('forwards nothing from the incoming request: no headers, body, query or path', async () => {
    const { fetchSpy, run } = setup()
    const req = new Request('https://project.example.test/functions/v1/jobs-kick/extra/path?target=https://evil.example.test&x=1', {
      method: 'POST',
      headers: {
        'x-nxgp-jobs-timestamp': String(NOW_S),
        'x-nxgp-jobs-signature': await sign(KICK_SECRET, 'jobs-kick', NOW_S),
        authorization: 'Bearer incoming-token',
        cookie: 'session=abc',
        'x-forwarded-for': '203.0.113.9',
        'x-custom': 'custom-value',
        'x-vercel-protection-bypass': 'attacker-supplied',
      },
      body: '{"url":"https://evil.example.test","note":"incoming-body"}',
    })
    expect((await run(req)).status).toBe(200)

    const [url, init] = fetchSpy.mock.calls[0]!
    expect(url).toBe(WORKER_URL)
    expect(Object.keys(init!.headers as Record<string, string>).sort()).toEqual([
      'content-type',
      'x-nxgp-jobs-signature',
      'x-nxgp-jobs-timestamp',
      'x-vercel-protection-bypass',
    ])
    expect(JSON.stringify(init)).not.toMatch(/incoming|attacker|evil|custom-value|203\.0\.113/)
    expect(init!.body).toBe('{}')
  })

  it('returns only the worker status, and never the worker body or any secret', async () => {
    const { run } = setup()
    const res = await run(await kickRequest())
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/json')
    const text = await bodyOf(res)
    expect(JSON.parse(text)).toEqual({ worker_status: 200 })
    expect(text).not.toContain('worker says')
    expectNothingLeaked(text)
  })

  it('reports a worker error status as it is', async () => {
    const { fetchSpy, run } = setup()
    fetchSpy.mockResolvedValueOnce(new Response('nope', { status: 401 }))
    const res = await run(await kickRequest())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ worker_status: 401 })
  })

  it('does not follow a redirect: a 302 is reported as worker_status 302', async () => {
    const { fetchSpy, run } = setup()
    fetchSpy.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://elsewhere.example.test/' } }))
    const res = await run(await kickRequest())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ worker_status: 302 })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy.mock.calls[0]![1]!.redirect).toBe('manual')
  })

  it('504 with an empty body when the worker times out', async () => {
    for (const name of ['TimeoutError', 'AbortError']) {
      const { fetchSpy, run } = setup()
      fetchSpy.mockRejectedValueOnce(new DOMException('The operation timed out', name))
      const res = await run(await kickRequest())
      expect(res.status, name).toBe(504)
      expect(await bodyOf(res)).toBe('')
    }
  })

  it('502 with an empty body on a network error, and logs no detail', async () => {
    const { fetchSpy, run } = setup()
    fetchSpy.mockRejectedValueOnce(new TypeError(`fetch failed: could not reach ${WORKER_URL} with ${BYPASS}`))
    const res = await run(await kickRequest())
    expect(res.status).toBe(502)
    expect(await bodyOf(res)).toBe('')
    expectNothingLeaked(loggedText())
    expect(loggedText()).not.toContain('worker.example.test')
  })

  it('never puts a secret in any response or log, success or failure', async () => {
    const texts: string[] = []
    for (const outcome of ['ok', 'timeout', 'network', 'redirect'] as const) {
      const { fetchSpy, run } = setup()
      if (outcome === 'timeout') fetchSpy.mockRejectedValueOnce(new DOMException('t', 'TimeoutError'))
      if (outcome === 'network') fetchSpy.mockRejectedValueOnce(new Error(BYPASS))
      if (outcome === 'redirect') fetchSpy.mockResolvedValueOnce(new Response(null, { status: 307 }))
      const res = await run(await kickRequest())
      texts.push(await bodyOf(res), [...res.headers].join(','))
    }
    for (const bad of [await kickRequest({ sig: 'b'.repeat(64) }), await kickRequest({ method: 'GET' })]) {
      const res = await setup().run(bad)
      texts.push(await bodyOf(res), [...res.headers].join(','))
    }
    expectNothingLeaked(texts.join('\n'))
    expectNothingLeaked(loggedText())
  })
})
