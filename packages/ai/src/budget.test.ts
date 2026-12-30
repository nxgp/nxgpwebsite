import { NoObjectGeneratedError } from 'ai'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createConsoleAlertSink, createInMemoryAlertSink, loadAlertConfig } from './alerts'
import { createInMemoryAuditSink } from './audit'
import {
  BudgetExceededError,
  createBudgetGuard,
  describeBudgetConfig,
  featureKey,
  loadBudgetConfig,
  unrecognizedBudgetVars,
} from './budget'
import { createGatewayModelClient } from './model'
import { AiTimeoutError, runFeature, type AiRuntime, type FeatureDefinition } from './run-feature'
import { createAiRuntime } from './runtime'
import { fakeModelClient, scriptedModel } from './test/fakes'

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

// The fake model reports 150 tokens per call.
function setup(env: Record<string, string>, clock = () => new Date('2026-12-06T10:00:00Z')) {
  const alerts = createInMemoryAlertSink()
  const audit = createInMemoryAuditSink()
  const modelClient = fakeModelClient({ answer: 'hi' })
  const budget = createBudgetGuard({ config: loadBudgetConfig(env), alerts, now: clock })
  const runtime: AiRuntime = { modelClient, audit, defaultModel: 'test/model', budget }
  return { alerts, audit, modelClient, runtime }
}

describe('loadBudgetConfig', () => {
  it('has no caps when nothing is set, and treats blanks as unset', () => {
    expect(loadBudgetConfig({})).toEqual({ defaultCapTokens: undefined, featureCapTokens: {} })
    expect(
      loadBudgetConfig({ AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '', AI_BUDGET_RESUME_PARSE_TOKENS_PER_DAY: ' ' }),
    ).toEqual({ defaultCapTokens: undefined, featureCapTokens: {} })
  })

  it('reads a default and per-feature caps from the environment', () => {
    expect(
      loadBudgetConfig({
        AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '1000',
        AI_BUDGET_RESUME_PARSE_TOKENS_PER_DAY: '200',
      }),
    ).toEqual({ defaultCapTokens: 1000, featureCapTokens: { RESUME_PARSE: 200 } })
  })

  it.each(['abc', '0', '-5', '1.5'])('rejects the invalid cap "%s"', (value) => {
    expect(() => loadBudgetConfig({ AI_BUDGET_DEFAULT_TOKENS_PER_DAY: value })).toThrow(
      /AI_BUDGET_DEFAULT_TOKENS_PER_DAY/,
    )
  })
})

describe('budget enforcement in runFeature', () => {
  it('lets calls through while under the cap', async () => {
    const { alerts, runtime } = setup({ AI_BUDGET_RESUME_PARSE_TOKENS_PER_DAY: '1000' })
    await runFeature(runtime, feature, request)
    await runFeature(runtime, feature, request)
    expect(alerts.alerts).toHaveLength(0)
  })

  it('blocks before the model is called once the cap is reached, and logs the block', async () => {
    const { audit, modelClient, runtime } = setup({ AI_BUDGET_RESUME_PARSE_TOKENS_PER_DAY: '300' })
    await runFeature(runtime, feature, request) // 150
    await runFeature(runtime, feature, request) // 300: at the cap

    await expect(runFeature(runtime, feature, request)).rejects.toBeInstanceOf(BudgetExceededError)

    expect(modelClient.requests).toHaveLength(2)
    expect(audit.aiCalls).toHaveLength(3)
    expect(audit.aiCalls[2]).toMatchObject({ status: 'error', output: null, usage: null })
    expect(audit.aiCalls[2]?.error).toMatch(/budget/i)
  })

  it('alerts once per feature per day, not once per blocked call', async () => {
    const { alerts, runtime } = setup({ AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '150' })
    await runFeature(runtime, feature, request)
    for (let i = 0; i < 5; i++) {
      await expect(runFeature(runtime, feature, request)).rejects.toBeInstanceOf(BudgetExceededError)
    }
    expect(alerts.alerts).toEqual([
      {
        kind: 'budget_exceeded',
        feature: 'resume-parse',
        period: '2026-12-06',
        usedTokens: 150,
        capTokens: 150,
        at: expect.any(String),
      },
    ])
  })

  it('a feature-specific cap beats the default, and other features are unaffected', async () => {
    const { runtime } = setup({
      AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '100000',
      AI_BUDGET_RESUME_PARSE_TOKENS_PER_DAY: '150',
    })
    await runFeature(runtime, feature, request)
    await expect(runFeature(runtime, feature, request)).rejects.toBeInstanceOf(BudgetExceededError)
    await expect(runFeature(runtime, { ...feature, name: 'other' }, request)).resolves.toBeDefined()
  })

  it('has no cap, so never blocks, when nothing is configured', async () => {
    const { runtime } = setup({})
    for (let i = 0; i < 3; i++) await runFeature(runtime, feature, request)
  })

  it('starts a new budget, and may alert again, on the next UTC day', async () => {
    let now = new Date('2026-12-06T23:59:00Z')
    const { alerts, runtime } = setup({ AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '150' }, () => now)
    await runFeature(runtime, feature, request)
    await expect(runFeature(runtime, feature, request)).rejects.toBeInstanceOf(BudgetExceededError)

    now = new Date('2026-12-07T00:01:00Z')
    await runFeature(runtime, feature, request)
    await expect(runFeature(runtime, feature, request)).rejects.toBeInstanceOf(BudgetExceededError)
    expect(alerts.alerts.map((a) => a.period)).toEqual(['2026-12-06', '2026-12-07'])
  })

  it('counts tokens from a call whose answer was rejected', async () => {
    const { runtime, modelClient } = setup({ AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '150' })
    modelClient.generate = async () => ({ output: { wrong: true }, usage: { inputTokens: 100, outputTokens: 50 } })
    await expect(runFeature(runtime, feature, request)).rejects.toThrow()
    await expect(runFeature(runtime, feature, request)).rejects.toBeInstanceOf(BudgetExceededError)
  })

  it('still blocks when the alert cannot be sent, and reports that', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const budget = createBudgetGuard({
      config: { defaultCapTokens: 10, featureCapTokens: {} },
      alerts: {
        async send() {
          throw new Error('slack down')
        },
      },
    })
    budget.record('x', { inputTokens: 10 })
    await expect(budget.check('x')).rejects.toBeInstanceOf(BudgetExceededError)
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('budget alert'), expect.any(Error))
    consoleError.mockRestore()
  })
})

describe('budget alerts, more cases', () => {
  it('still blocks, and reports rather than throws, when the sink throws synchronously', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const budget = createBudgetGuard({
      config: { defaultCapTokens: 10, featureCapTokens: {} },
      alerts: {
        send() {
          throw new Error('sink broke')
        },
      },
    })
    budget.record('x', { inputTokens: 10 })

    await expect(budget.check('x')).rejects.toBeInstanceOf(BudgetExceededError)
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('budget alert'), expect.any(Error))
    consoleError.mockRestore()
  })

  it('sends one alert per feature when two features go over their caps', async () => {
    const alerts = createInMemoryAlertSink()
    const budget = createBudgetGuard({
      config: { defaultCapTokens: undefined, featureCapTokens: { ALPHA: 10, BETA: 20 } },
      alerts,
      now: () => new Date('2026-12-06T10:00:00Z'),
    })
    budget.record('alpha', { inputTokens: 10 })
    budget.record('beta', { inputTokens: 25 })

    for (let i = 0; i < 3; i++) {
      await expect(budget.check('alpha')).rejects.toBeInstanceOf(BudgetExceededError)
      await expect(budget.check('beta')).rejects.toBeInstanceOf(BudgetExceededError)
    }

    expect(alerts.alerts.map((a) => [a.feature, a.usedTokens, a.capTokens])).toEqual([
      ['alpha', 10, 10],
      ['beta', 25, 20],
    ])
  })
})
describe('tokens from failed calls', () => {
  const noObject = (usage: unknown) =>
    new NoObjectGeneratedError({
      message: 'No object generated.',
      text: 'not json',
      response: {} as never,
      usage: usage as never,
      finishReason: 'length' as never,
    })

  it('counts the usage an error carries, logs it, and so counts toward the cap', async () => {
    const { alerts, audit, modelClient, runtime } = setup({ AI_BUDGET_RESUME_PARSE_TOKENS_PER_DAY: '150' })
    modelClient.generate = async () => {
      throw noObject({ inputTokens: 100, outputTokens: 50 })
    }

    await expect(runFeature(runtime, feature, request)).rejects.toBeInstanceOf(NoObjectGeneratedError)
    expect(audit.aiCalls[0]).toMatchObject({
      status: 'error',
      usage: { inputTokens: 100, outputTokens: 50 },
    })

    await expect(runFeature(runtime, feature, request)).rejects.toBeInstanceOf(BudgetExceededError)
    expect(alerts.alerts).toHaveLength(1)
  })

  it('does not count a failed call twice when the model also returned usage', async () => {
    const { runtime, modelClient } = setup({ AI_BUDGET_RESUME_PARSE_TOKENS_PER_DAY: '200' })
    modelClient.generate = async () => ({ output: { wrong: true }, usage: { inputTokens: 100, outputTokens: 50 } })
    await expect(runFeature(runtime, feature, request)).rejects.toThrow() // 150 of 200
    modelClient.generate = async () => ({ output: { answer: 'hi' }, usage: { inputTokens: 10 } })
    await expect(runFeature(runtime, feature, request)).resolves.toBeDefined() // still under the cap
  })

  it.each([
    ['a plain error', new Error('gateway down')],
    ['usage that is not numbers', { usage: { inputTokens: 'lots' } }],
    ['negative usage', { usage: { inputTokens: -5 } }],
  ])('counts nothing for %s, and logs null usage', async (_name, thrown) => {
    const { audit, modelClient, runtime } = setup({ AI_BUDGET_RESUME_PARSE_TOKENS_PER_DAY: '10' })
    modelClient.generate = async () => {
      throw thrown
    }
    await expect(runFeature(runtime, feature, request)).rejects.toBe(thrown)
    expect(audit.aiCalls[0]?.usage).toBeNull()
    await expect(runFeature(runtime, feature, request)).rejects.not.toBeInstanceOf(BudgetExceededError)
  })

  it('a call that times out has no usage: its tokens are not counted', async () => {
    const { audit, modelClient, runtime } = setup({ AI_BUDGET_RESUME_PARSE_TOKENS_PER_DAY: '10' })
    modelClient.generate = () => new Promise(() => {}) // never answers
    await expect(
      runFeature(runtime, { ...feature, timeoutMs: 20 }, request),
    ).rejects.toBeInstanceOf(AiTimeoutError)
    expect(audit.aiCalls[0]).toMatchObject({ status: 'error', usage: null })

    // Not counted, so the feature is not blocked afterwards.
    modelClient.generate = async () => ({ output: { answer: 'hi' }, usage: { inputTokens: 1 } })
    await expect(runFeature(runtime, feature, request)).resolves.toBeDefined()
  })
})

describe('the day a budget belongs to', () => {
  it('names the day that ran out, also when the clock passes midnight during the check', async () => {
    const alerts = createInMemoryAlertSink()
    const times = ['2026-12-06T23:59:59.998Z', '2026-12-06T23:59:59.999Z']
    const guard = createBudgetGuard({
      config: { defaultCapTokens: 10, featureCapTokens: {} },
      alerts,
      now: () => new Date(times.shift() ?? '2026-12-07T00:00:00.000Z'),
    })
    guard.record('demo', { inputTokens: 10 })

    await expect(guard.check('demo')).rejects.toThrow(BudgetExceededError)

    expect(alerts.alerts[0]?.period).toBe('2026-12-06')
  })
})

describe('tokens of an answer that was cut off', () => {
  it('count toward the cap even when the model returned no text', async () => {
    // The scripted model reports 120 + 45 tokens. Thinking can use up the whole cap.
    const { runtime } = setup({ AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '165' })
    const model = scriptedModel(null, { text: '', finishReason: 'length' })
    runtime.modelClient = createGatewayModelClient({ apiKey: undefined, resolveModel: () => model })

    await expect(runFeature(runtime, feature, request)).rejects.toThrow(/finish reason: length/)
    await expect(runFeature(runtime, feature, request)).rejects.toThrow(BudgetExceededError)
    expect(model.doGenerateCalls).toHaveLength(1)
  })
})

describe('usage a budget cannot count', () => {
  it.each([
    ['NaN', { inputTokens: Number.NaN, outputTokens: 5 }],
    ['negative', { inputTokens: -1_000, outputTokens: 5 }],
    ['infinite', { inputTokens: Number.POSITIVE_INFINITY, outputTokens: 5 }],
  ])('ignores a count that is %s and keeps counting the rest', async (_, usage) => {
    const guard = createBudgetGuard({
      config: { defaultCapTokens: 10, featureCapTokens: {} },
      alerts: createInMemoryAlertSink(),
    })

    guard.record('demo', usage)
    await expect(guard.check('demo')).resolves.toBeUndefined()

    guard.record('demo', { inputTokens: 5 })
    await expect(guard.check('demo')).rejects.toThrow(/10 of 10 tokens/)
  })
})

describe('featureKey', () => {
  it('maps differently written names of one feature to one key', () => {
    expect(featureKey('resume-parse')).toBe('RESUME_PARSE')
    expect(featureKey('RESUME_PARSE')).toBe('RESUME_PARSE')
    expect(featureKey('Resume_Parse')).toBe('RESUME_PARSE')
    expect(featureKey('scout2')).toBe('SCOUT2')
  })

  it.each(['', ' ', 'resume parse', 'resume--parse', '-resume', 'resume-', '1resume', 'résumé', 'a.b', 'a/b'])(
    'rejects the invalid name "%s" clearly',
    (name) => {
      expect(() => featureKey(name)).toThrow(/Invalid feature name/)
    },
  )

  it('the cap lookup and the counter share the key, whichever way the name is written', async () => {
    const alerts = createInMemoryAlertSink()
    const budget = createBudgetGuard({
      config: loadBudgetConfig({ AI_BUDGET_RESUME_PARSE_TOKENS_PER_DAY: '100' }),
      alerts,
    })
    budget.record('resume-parse', { inputTokens: 60 })
    budget.record('RESUME_PARSE', { inputTokens: 40 })

    await expect(budget.check('Resume_Parse')).rejects.toBeInstanceOf(BudgetExceededError)
    await expect(budget.check('resume-parse')).rejects.toBeInstanceOf(BudgetExceededError)
    expect(alerts.alerts).toHaveLength(1)
  })

  it('rejects an invalid name in runFeature before any model call, and logs it', async () => {
    const { audit, modelClient, runtime } = setup({ AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '1000' })
    await expect(
      runFeature(runtime, { ...feature, name: 'bad name!' }, request),
    ).rejects.toThrow(/Invalid feature name/)
    expect(modelClient.requests).toHaveLength(0)
    expect(audit.aiCalls[0]).toMatchObject({ status: 'error' })
  })
})
describe('alerts', () => {
  it('reads recipients and the webhook from the environment, blank meaning unset', () => {
    expect(loadAlertConfig({})).toEqual({ emailRecipients: [], slackWebhookUrl: null })
    expect(
      loadAlertConfig({
        AI_ALERT_EMAIL_RECIPIENTS: 'a@example.com, b@example.com,',
        AI_ALERT_SLACK_WEBHOOK_URL: 'https://hooks.example.com/test',
      }),
    ).toEqual({
      emailRecipients: ['a@example.com', 'b@example.com'],
      slackWebhookUrl: 'https://hooks.example.com/test',
    })
    expect(() => loadAlertConfig({ AI_ALERT_SLACK_WEBHOOK_URL: 'nope' })).toThrow(/valid URL/)
  })

  it('the console stub prints the alert but never the webhook URL', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const sink = createConsoleAlertSink({
      emailRecipients: ['a@example.com'],
      slackWebhookUrl: 'https://hooks.example.com/secret-token',
    })
    await sink.send({
      kind: 'budget_exceeded',
      feature: 'x',
      period: '2026-12-06',
      usedTokens: 2,
      capTokens: 1,
      at: 'now',
    })
    expect(consoleError).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain('secret-token')
    consoleError.mockRestore()
  })
})

describe('createAiRuntime', () => {
  it('builds a runtime that blocks at the env cap and sends one alert to the sink', async () => {
    const alertSink = createInMemoryAlertSink()
    const modelClient = fakeModelClient({ answer: 'hi' }) // 150 tokens per call
    const runtime = createAiRuntime({
      audit: createInMemoryAuditSink(),
      modelClient,
      alertSink,
      env: { AI_BUDGET_RESUME_PARSE_TOKENS_PER_DAY: '300' },
    })

    await runFeature(runtime, feature, request)
    await runFeature(runtime, feature, request)
    for (let i = 0; i < 3; i++) {
      await expect(runFeature(runtime, feature, request)).rejects.toBeInstanceOf(BudgetExceededError)
    }

    expect(modelClient.requests).toHaveLength(2)
    expect(alertSink.alerts).toHaveLength(1)
    expect(alertSink.alerts[0]).toMatchObject({
      kind: 'budget_exceeded',
      feature: 'resume-parse',
      usedTokens: 300,
      capTokens: 300,
    })
  })
})

describe('startup log of the budget caps', () => {
  const build = (env: Record<string, string | undefined>) => {
    const lines = { info: [] as string[], warn: [] as string[] }
    createAiRuntime({
      audit: createInMemoryAuditSink(),
      modelClient: fakeModelClient({ answer: 'hi' }),
      alertSink: createInMemoryAlertSink(),
      env,
      logger: {
        info: (message) => lines.info.push(message),
        warn: (message) => lines.warn.push(message),
      },
    })
    return lines
  }

  it('logs the default and per-feature caps once, when the runtime is built', () => {
    const lines = build({
      AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '1000',
      AI_BUDGET_RESUME_PARSE_TOKENS_PER_DAY: '500',
    })
    expect(lines.info).toEqual([
      '[nxgp/ai] AI budgets: default 1000 tokens/day, RESUME_PARSE 500 tokens/day',
    ])
    expect(lines.warn).toEqual([])
  })

  it('says plainly when no cap is set', () => {
    expect(build({}).info).toEqual([
      '[nxgp/ai] AI budgets: no caps set, so no feature has a daily token budget',
    ])
  })

  it('shows a misspelled feature name under its misspelled key', () => {
    const lines = build({ AI_BUDGET_RESUME_PARSER_TOKENS_PER_DAY: '500' })
    expect(lines.info[0]).toContain('RESUME_PARSER 500 tokens/day')
    expect(lines.info[0]).toContain('default none')
  })

  it('warns about an AI_BUDGET_ variable it does not recognise instead of ignoring it silently', () => {
    const lines = build({
      AI_BUDGET_RESUME_PARSE_TOKENS: '500',
      AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '1000',
    })
    expect(lines.warn).toHaveLength(1)
    expect(lines.warn[0]).toContain('AI_BUDGET_RESUME_PARSE_TOKENS is not a budget variable')
  })

  it('logs no secrets: only budget variable names and numbers', () => {
    const lines = build({
      AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '1000',
      AI_GATEWAY_API_KEY: 'gw-secret-key',
      AI_ALERT_SLACK_WEBHOOK_URL: 'https://hooks.example.com/services/super-secret-token',
      // Warned about by name; its value must still never be printed.
      AI_BUDGET_PASTED_BY_MISTAKE: 'value-that-must-not-print',
    })
    expect(lines.warn).toHaveLength(1)
    const output = [...lines.info, ...lines.warn].join(' ')
    expect(output).not.toContain('gw-secret-key')
    expect(output).not.toContain('super-secret-token')
    expect(output).not.toContain('value-that-must-not-print')
  })

  it('warns about a budget variable written in lower case', () => {
    const lines = build({ ai_budget_resume_parse_tokens_per_day: '500' })
    expect(lines.warn).toHaveLength(1)
    expect(lines.warn[0]).toContain('ai_budget_resume_parse_tokens_per_day is not a budget variable')
    expect(lines.info[0]).toContain('no caps set')
  })

  it.each(['AI_BUDGET_RESUME__PARSE_TOKENS_PER_DAY', 'AI_BUDGET_1ST_TOKENS_PER_DAY'])(
    'warns about %s, which no feature name can match',
    (name) => {
      expect(unrecognizedBudgetVars({ [name]: '5' })).toEqual([name])
      expect(loadBudgetConfig({ [name]: '5' }).featureCapTokens).toEqual({})
    },
  )

  it('lists unrecognised budget variables in a stable order', () => {
    expect(
      unrecognizedBudgetVars({
        AI_BUDGET_Z_TOKENS: '1',
        AI_BUDGET_A_TOKENS: '1',
        AI_BUDGET_DEFAULT_TOKENS_PER_DAY: '1',
        AI_BUDGET_OK_TOKENS_PER_DAY: '1',
        OTHER: '1',
      }),
    ).toEqual(['AI_BUDGET_A_TOKENS', 'AI_BUDGET_Z_TOKENS'])
  })

  it('describes a config with only feature caps', () => {
    expect(
      describeBudgetConfig({ defaultCapTokens: undefined, featureCapTokens: { B: 2, A: 1 } }),
    ).toBe('default none, A 1 tokens/day, B 2 tokens/day')
  })
})
