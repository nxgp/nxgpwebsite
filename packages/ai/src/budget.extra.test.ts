import { NoObjectGeneratedError } from 'ai'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  createConsoleAlertSink,
  createInMemoryAlertSink,
  type Alert,
  type AlertSink,
} from './alerts'
import { createInMemoryAuditSink } from './audit'
import { BudgetExceededError, createBudgetGuard, loadBudgetConfig } from './budget'
import { AiTimeoutError, runFeature, type AiRuntime, type FeatureDefinition } from './run-feature'
import { createAiRuntime } from './runtime'
import type { ModelClient } from './model'

// Extra local tests for PR2 (budgets, alerts). No network, no real keys.
// Tests marked KNOWN GAP use it.fails: they state the behaviour we want, they fail today,
// and they will start failing the other way (turning the suite red) once the gap is fixed,
// at which point `.fails` must be removed.

const feature: FeatureDefinition<{ answer: string }> = {
  name: 'resume-parse',
  prompt: { id: 'demo', version: 'v1', system: 'Answer.' },
  schema: z.object({ answer: z.string() }).strict(),
  traceContent: false,
}
const request = {
  actor: { type: 'system', id: 'job:test' } as const,
  content: [{ type: 'text' as const, text: 'hello' }],
  input: {},
  cite: () => [],
}
const named = (name: string): FeatureDefinition<{ answer: string }> => ({ ...feature, name })

const PER_CALL = 150
const answering = (delayMs = 0): ModelClient & { calls: number } => ({
  calls: 0,
  async generate() {
    this.calls++
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs))
    return { output: { answer: 'hi' }, usage: { inputTokens: 100, outputTokens: 50 } }
  },
})

function build(
  env: Record<string, string>,
  options: { alerts?: AlertSink; modelClient?: ModelClient; alertTimeoutMs?: number } = {},
) {
  const alerts = createInMemoryAlertSink()
  const audit = createInMemoryAuditSink()
  const modelClient = options.modelClient ?? answering()
  const budget = createBudgetGuard({
    config: loadBudgetConfig(env),
    alerts: options.alerts ?? alerts,
    alertTimeoutMs: options.alertTimeoutMs,
    now: () => new Date('2026-12-06T10:00:00Z'),
  })
  const runtime: AiRuntime = { modelClient, audit, defaultModel: 'test/m', budget }
  return { alerts, audit, modelClient, runtime, budget }
}

/** A sink that takes a while, so concurrent blocked calls overlap the send. */
function slowSink(): AlertSink & { sent: Alert[] } {
  const sent: Alert[] = []
  return {
    sent,
    async send(alert) {
      await new Promise((resolve) => setTimeout(resolve, 30))
      sent.push(alert)
    },
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('1. alert de-duplication under concurrency', () => {
  it('many parallel blocked calls for one feature send exactly one alert', async () => {
    const sink = slowSink()
    const { runtime, budget } = build({ AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '100' }, { alerts: sink })
    budget.record('resume-parse', { inputTokens: 100 })

    const results = await Promise.allSettled(
      Array.from({ length: 50 }, () => runFeature(runtime, feature, request)),
    )

    expect(results.every((r) => r.status === 'rejected' && r.reason instanceof BudgetExceededError)).toBe(true)
    expect(sink.sent).toHaveLength(1)
  })

  it('two features alert independently, once each, under parallel load', async () => {
    const sink = slowSink()
    const { runtime, budget } = build({ AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '100' }, { alerts: sink })
    budget.record('alpha', { inputTokens: 100 })
    budget.record('beta', { inputTokens: 100 })

    await Promise.allSettled(
      Array.from({ length: 40 }, (_, i) => runFeature(runtime, named(i % 2 ? 'alpha' : 'beta'), request)),
    )

    expect(sink.sent.map((a) => a.feature).sort()).toEqual(['alpha', 'beta'])
  })

  it('one feature over its cap does not alert for, or block, a feature under its cap', async () => {
    const sink = slowSink()
    const { runtime, budget } = build({ AI_BUDGET_ALPHA_TOKENS_PER_DAY: '100' }, { alerts: sink })
    budget.record('alpha', { inputTokens: 100 })

    const results = await Promise.allSettled([
      ...Array.from({ length: 10 }, () => runFeature(runtime, named('alpha'), request)),
      ...Array.from({ length: 10 }, () => runFeature(runtime, named('beta'), request)),
    ])

    expect(results.slice(0, 10).every((r) => r.status === 'rejected')).toBe(true)
    expect(results.slice(10).every((r) => r.status === 'fulfilled')).toBe(true)
    expect(sink.sent.map((a) => a.feature)).toEqual(['alpha'])
  })
})

describe('2. concurrent calls near the cap (documented overshoot)', () => {
  // README: "Checking happens before the call, so concurrent calls can overshoot a cap slightly."
  // The check runs before the model call and spend is recorded after it, so every call
  // that starts before the first one finishes sees the same spend and is let through.
  it('lets every call that starts before any finishes through: overshoot is at most (in-flight - 1) calls', async () => {
    const cap = 2 * PER_CALL
    const inFlight = 10
    const model = answering(25)
    const { runtime, alerts } = build({ AI_BUDGET_DEFAULT_TOKENS_PER_DAY: String(cap) }, { modelClient: model })

    const results = await Promise.allSettled(
      Array.from({ length: inFlight }, () => runFeature(runtime, feature, request)),
    )

    const admitted = results.filter((r) => r.status === 'fulfilled').length
    const spent = admitted * PER_CALL
    // Measured: the whole burst is admitted, so the cap is overshot by (inFlight - 2) calls.
    expect(admitted).toBe(inFlight)
    expect(model.calls).toBe(inFlight)
    expect(spent - cap).toBe((inFlight - 2) * PER_CALL)
    // Upper bound that the README promises in spirit: never more than in-flight x per-call.
    expect(spent).toBeLessThanOrEqual(cap - 1 + inFlight * PER_CALL)

    // Once the burst has finished, the cap holds again.
    await expect(runFeature(runtime, feature, request)).rejects.toBeInstanceOf(BudgetExceededError)
    expect(model.calls).toBe(inFlight)
    expect(alerts.alerts).toHaveLength(1)
    expect(alerts.alerts[0]).toMatchObject({ usedTokens: spent, capTokens: cap })
  })

  it('does not overshoot when calls are sequential: the cap is hit exactly', async () => {
    const cap = 2 * PER_CALL
    const model = answering()
    const { runtime } = build({ AI_BUDGET_DEFAULT_TOKENS_PER_DAY: String(cap) }, { modelClient: model })
    for (let i = 0; i < 6; i++) {
      await runFeature(runtime, feature, request).catch(() => {})
    }
    expect(model.calls).toBe(2)
  })

  it('a burst smaller than the remaining room is never blocked', async () => {
    const model = answering(10)
    const { runtime } = build({ AI_BUDGET_DEFAULT_TOKENS_PER_DAY: String(10 * PER_CALL) }, { modelClient: model })
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () => runFeature(runtime, feature, request)),
    )
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true)
  })
})

describe('3. budget together with the PR1 time limit', () => {
  it('a timed-out call is logged as a failed timeout, adds no tokens, and does not block later calls', async () => {
    const { runtime, audit, alerts } = build({ AI_BUDGET_DEFAULT_TOKENS_PER_DAY: String(PER_CALL) })
    const ok = runtime.modelClient
    runtime.modelClient = { generate: () => new Promise(() => {}) } // never answers

    for (let i = 0; i < 3; i++) {
      await expect(runFeature(runtime, { ...feature, timeoutMs: 15 }, request)).rejects.toBeInstanceOf(
        AiTimeoutError,
      )
    }
    expect(audit.aiCalls).toHaveLength(3)
    for (const call of audit.aiCalls) {
      expect(call).toMatchObject({ status: 'error', output: null, usage: null })
      expect(call.error).toMatch(/^AiTimeoutError/)
      expect(call.error).not.toMatch(/budget/i)
    }

    // Three timeouts consumed nothing: the next real call still goes through.
    runtime.modelClient = ok
    await expect(runFeature(runtime, feature, request)).resolves.toBeDefined()
    expect(alerts.alerts).toHaveLength(0)
  })

  it('a call blocked by the budget is logged as a budget block, not a timeout', async () => {
    const { runtime, audit, modelClient, budget } = build({ AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '10' })
    budget.record('resume-parse', { inputTokens: 10 })

    await expect(runFeature(runtime, { ...feature, timeoutMs: 15 }, request)).rejects.toBeInstanceOf(
      BudgetExceededError,
    )

    expect((modelClient as ReturnType<typeof answering>).calls).toBe(0)
    expect(audit.aiCalls).toHaveLength(1)
    expect(audit.aiCalls[0]?.error).toMatch(/^BudgetExceededError/)
    expect(audit.aiCalls[0]?.error).not.toMatch(/timed out|AiTimeoutError/)
    expect(audit.aiCalls[0]?.usage).toBeNull()
  })

  it('a timeout after real spend keeps the earlier count: a timeout neither refunds nor adds', async () => {
    const { runtime, audit } = build({ AI_BUDGET_DEFAULT_TOKENS_PER_DAY: String(2 * PER_CALL) })
    const ok = runtime.modelClient
    await runFeature(runtime, feature, request) // 150 of 300
    runtime.modelClient = { generate: () => new Promise(() => {}) }
    await expect(runFeature(runtime, { ...feature, timeoutMs: 15 }, request)).rejects.toBeInstanceOf(AiTimeoutError)
    runtime.modelClient = ok
    await runFeature(runtime, feature, request) // 300: at the cap
    await expect(runFeature(runtime, feature, request)).rejects.toBeInstanceOf(BudgetExceededError)
    expect(audit.aiCalls.map((c) => c.status)).toEqual(['ok', 'error', 'ok', 'error'])
  })
})

describe('4. usage from failed calls', () => {
  const noObject = (usage: unknown) =>
    new NoObjectGeneratedError({
      message: 'No object generated.',
      text: 'not json',
      response: {} as never,
      usage: usage as never,
      finishReason: 'length' as never,
    })

  it('usage carried by an error is counted exactly once', async () => {
    // Cap 250: one failure (150) must leave room, two failures (300) must block.
    // If the usage were counted twice, the second call would already be blocked.
    const { runtime, alerts, modelClient } = build({ AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '250' })
    let model = 0
    modelClient.generate = async () => {
      model++
      throw noObject({ inputTokens: 100, outputTokens: 50 })
    }

    await expect(runFeature(runtime, feature, request)).rejects.toBeInstanceOf(NoObjectGeneratedError)
    await expect(runFeature(runtime, feature, request)).rejects.toBeInstanceOf(NoObjectGeneratedError)
    expect(model).toBe(2) // the second call reached the model
    await expect(runFeature(runtime, feature, request)).rejects.toBeInstanceOf(BudgetExceededError)
    expect(model).toBe(2)
    expect(alerts.alerts[0]).toMatchObject({ usedTokens: 300, capTokens: 250 })
  })

  it('a failed call whose usage pushes the feature over the cap blocks the very next call', async () => {
    const { runtime, audit, modelClient } = build({ AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '100' })
    modelClient.generate = async () => {
      throw noObject({ inputTokens: 90, outputTokens: 60 })
    }
    await expect(runFeature(runtime, feature, request)).rejects.toBeInstanceOf(NoObjectGeneratedError)
    expect(audit.aiCalls[0]?.usage).toEqual({ inputTokens: 90, outputTokens: 60 })

    await expect(runFeature(runtime, feature, request)).rejects.toBeInstanceOf(BudgetExceededError)
    expect(audit.aiCalls[1]?.error).toMatch(/^BudgetExceededError/)
  })

  it('usage with only one valid side is still counted once', async () => {
    const { runtime, modelClient } = build({ AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '100' })
    modelClient.generate = async () => {
      throw noObject({ inputTokens: 100, outputTokens: 'x' })
    }
    await expect(runFeature(runtime, feature, request)).rejects.toBeInstanceOf(NoObjectGeneratedError)
    await expect(runFeature(runtime, feature, request)).rejects.toBeInstanceOf(BudgetExceededError)
  })

  it('a schema failure after a model answer counts the answer usage once, not again from the error', async () => {
    const { runtime, modelClient } = build({ AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '250' })
    modelClient.generate = async () => ({ output: { wrong: 1 }, usage: { inputTokens: 100, outputTokens: 50 } })
    await expect(runFeature(runtime, feature, request)).rejects.toThrow()
    modelClient.generate = async () => ({ output: { answer: 'x' }, usage: { inputTokens: 50 } })
    await expect(runFeature(runtime, feature, request)).resolves.toBeDefined() // 200 of 250
  })
})

describe('5. createAiRuntime wiring from env', () => {
  const make = (env: Record<string, string>, modelClient: ModelClient = answering()) => {
    const alertSink = createInMemoryAlertSink()
    const audit = createInMemoryAuditSink()
    return { alertSink, audit, modelClient, runtime: createAiRuntime({ audit, env, modelClient, alertSink }) }
  }

  it('no cap set: never blocks, never alerts', async () => {
    const { runtime, alertSink, modelClient } = make({})
    for (let i = 0; i < 25; i++) await runFeature(runtime, feature, request)
    expect((modelClient as ReturnType<typeof answering>).calls).toBe(25)
    expect(alertSink.alerts).toHaveLength(0)
  })

  it('a per-feature cap overrides a larger default, and a smaller one too', async () => {
    const big = make({
      AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '1000000',
      AI_BUDGET_RESUME_PARSE_TOKENS_PER_DAY: String(PER_CALL),
    })
    await runFeature(big.runtime, feature, request)
    await expect(runFeature(big.runtime, feature, request)).rejects.toBeInstanceOf(BudgetExceededError)
    await expect(runFeature(big.runtime, named('other'), request)).resolves.toBeDefined()

    // A per-feature cap larger than the default also wins.
    const small = make({
      AI_BUDGET_DEFAULT_TOKENS_PER_DAY: String(PER_CALL),
      AI_BUDGET_RESUME_PARSE_TOKENS_PER_DAY: String(3 * PER_CALL),
    })
    for (let i = 0; i < 3; i++) await runFeature(small.runtime, feature, request)
    await expect(runFeature(small.runtime, feature, request)).rejects.toBeInstanceOf(BudgetExceededError)
    await runFeature(small.runtime, named('other'), request)
    await expect(runFeature(small.runtime, named('other'), request)).rejects.toBeInstanceOf(BudgetExceededError)
  })

  it('one feature written three ways shares one cap, one counter and one alert', async () => {
    const { runtime, alertSink, modelClient } = make({ AI_BUDGET_RESUME_PARSE_TOKENS_PER_DAY: String(3 * PER_CALL) })
    await runFeature(runtime, named('resume-parse'), request)
    await runFeature(runtime, named('RESUME_PARSE'), request)
    await runFeature(runtime, named('Resume_Parse'), request)
    for (const name of ['resume-parse', 'RESUME_PARSE', 'Resume_Parse']) {
      await expect(runFeature(runtime, named(name), request)).rejects.toBeInstanceOf(BudgetExceededError)
    }
    expect((modelClient as ReturnType<typeof answering>).calls).toBe(3)
    expect(alertSink.alerts).toHaveLength(1)
  })

  it.each([
    ['default cap is not a number', { AI_BUDGET_DEFAULT_TOKENS_PER_DAY: 'lots' }, /AI_BUDGET_DEFAULT_TOKENS_PER_DAY/],
    ['default cap is zero', { AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '0' }, /AI_BUDGET_DEFAULT_TOKENS_PER_DAY/],
    ['default cap is negative', { AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '-1' }, /AI_BUDGET_DEFAULT_TOKENS_PER_DAY/],
    ['default cap is fractional', { AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '1.5' }, /AI_BUDGET_DEFAULT_TOKENS_PER_DAY/],
    ['default cap is too big to be safe', { AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '99999999999999999999' }, /AI_BUDGET_DEFAULT_TOKENS_PER_DAY/],
    ['a feature cap is invalid', { AI_BUDGET_RESUME_PARSE_TOKENS_PER_DAY: 'abc' }, /AI_BUDGET_RESUME_PARSE_TOKENS_PER_DAY/],
    ['a feature cap is invalid next to a valid default', { AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '5', AI_BUDGET_X_TOKENS_PER_DAY: '-2' }, /AI_BUDGET_X_TOKENS_PER_DAY/],
  ])('fails at startup, not at the first call, when %s', (_name, env, message) => {
    const construct = () =>
      createAiRuntime({ audit: createInMemoryAuditSink(), env, modelClient: answering() })
    expect(construct).toThrow(message)
  })
})

describe('6. alert sink failures never block the call or hang runFeature', () => {
  const settlesWithin = <T>(promise: Promise<T>, ms: number) =>
    Promise.race([
      promise.then(
        () => 'settled',
        () => 'settled',
      ),
      new Promise<string>((resolve) => setTimeout(() => resolve('hung'), ms)),
    ])

  const blockedRuntime = (alerts: AlertSink, alertTimeoutMs = 50) => {
    const built = build({ AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '100' }, { alerts, alertTimeoutMs })
    built.budget.record('resume-parse', { inputTokens: 100 })
    return built
  }

  it('a sink that throws synchronously: the call is blocked cleanly and the block is logged', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { runtime, audit, modelClient } = blockedRuntime({
      send() {
        throw new Error('sync boom')
      },
    })
    await expect(runFeature(runtime, feature, request)).rejects.toBeInstanceOf(BudgetExceededError)
    expect((modelClient as ReturnType<typeof answering>).calls).toBe(0)
    expect(audit.aiCalls[0]?.error).toMatch(/^BudgetExceededError/)
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('budget alert'), expect.any(Error))
  })

  it('a sink that rejects: same, and it is not retried for every later blocked call', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const send = vi.fn(async () => {
      throw new Error('async boom')
    })
    const { runtime } = blockedRuntime({ send })
    for (let i = 0; i < 4; i++) {
      await expect(runFeature(runtime, feature, request)).rejects.toBeInstanceOf(BudgetExceededError)
    }
    expect(send).toHaveBeenCalledTimes(1)
    expect(consoleError).toHaveBeenCalledTimes(1)
  })

  it('a failing sink does not affect a call that is under its cap', async () => {
    const { runtime } = build(
      { AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '1000' },
      {
        alerts: {
          async send() {
            throw new Error('never called')
          },
        },
      },
    )
    await expect(runFeature(runtime, feature, request)).resolves.toBeDefined()
  })

  it('a sink that never resolves does not hang runFeature: the call is still blocked and the timeout is reported', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { runtime, audit } = blockedRuntime({ send: () => new Promise<void>(() => {}) })
    const call = runFeature(runtime, feature, request)
    expect(await settlesWithin(call, 1000)).toBe('settled')
    await expect(call).rejects.toBeInstanceOf(BudgetExceededError)
    expect(audit.aiCalls[0]?.error).toMatch(/^BudgetExceededError/)
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining('budget alert'),
      expect.objectContaining({ message: expect.stringMatching(/timed out/) }),
    )
  })

  // Related, and fine today: the alert is marked as sent before the await, so calls
  // queued behind a hung alert are not held up by it.
  it('calls after a hung alert are still blocked promptly (only the first call waits)', async () => {
    const { runtime } = blockedRuntime({ send: () => new Promise<void>(() => {}) })
    const first = runFeature(runtime, feature, request)
    void first.catch(() => {})
    const second = await settlesWithin(runFeature(runtime, feature, request), 300)
    expect(second).toBe('settled')
  })
})

describe('8. secrets: the console alert stub', () => {
  const WEBHOOK = 'https://hooks.example.com/services/T000/B000/super-secret-token'
  const EMAILS = ['alice.team@example.com', 'bob.team@example.com']
  const alert: Alert = {
    kind: 'budget_exceeded',
    feature: 'resume-parse',
    period: '2026-12-06',
    usedTokens: 2,
    capTokens: 1,
    at: '2026-12-06T10:00:00.000Z',
  }

  const printed = async () => {
    const spies = [
      vi.spyOn(console, 'error').mockImplementation(() => {}),
      vi.spyOn(console, 'log').mockImplementation(() => {}),
      vi.spyOn(console, 'warn').mockImplementation(() => {}),
      vi.spyOn(console, 'info').mockImplementation(() => {}),
    ]
    await createConsoleAlertSink({ emailRecipients: EMAILS, slackWebhookUrl: WEBHOOK }).send(alert)
    return spies.map((spy) => JSON.stringify(spy.mock.calls)).join('\n')
  }

  it('never prints the webhook URL, any part of it, or its token', async () => {
    const output = await printed()
    expect(output).not.toContain(WEBHOOK)
    expect(output).not.toContain('super-secret-token')
    expect(output).not.toContain('hooks.example.com')
  })

  it('does say that Slack would be used, without saying where', async () => {
    expect(await printed()).toContain('wouldPostToSlack')
  })

  it('never prints the email recipients, only how many there are', async () => {
    const output = await printed()
    for (const email of EMAILS) expect(output).not.toContain(email)
    expect(output).toContain('2 email recipients')
  })

  it('an alert that fires through the runtime prints no webhook or recipients from the budget path', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const runtime = createAiRuntime({
      audit: createInMemoryAuditSink(),
      modelClient: answering(),
      env: {
        AI_BUDGET_DEFAULT_TOKENS_PER_DAY: String(PER_CALL),
        AI_ALERT_SLACK_WEBHOOK_URL: WEBHOOK,
        AI_ALERT_EMAIL_RECIPIENTS: EMAILS.join(','),
      },
    })
    await runFeature(runtime, feature, request)
    await expect(runFeature(runtime, feature, request)).rejects.toBeInstanceOf(BudgetExceededError)
    const output = JSON.stringify(spy.mock.calls)
    expect(output).toContain('budget_exceeded') // the stub did print
    expect(output).not.toContain('super-secret-token')
    expect(output).not.toContain('hooks.example.com')
  })
})
