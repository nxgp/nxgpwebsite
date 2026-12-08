# @nxgp/ai

The Nx Exchange AI service layer (NXGP-24 / 1.5). Server-only: it imports
`server-only`, so a client component that imports it fails the build.

Every AI call goes through `runFeature()`. It validates the model's answer against
a schema, traces the call, and writes one log record (model, prompt version,
inputs, outputs, cited sources), on success and on failure. If the record of a
successful call cannot be written, the call fails.

```ts
import { createAiRuntime, createInMemoryAuditSink, parseResumeJob, registerTracing, loadAiConfig } from '@nxgp/ai'

registerTracing(loadAiConfig())                       // once at server start
const runtime = createAiRuntime({ audit: createInMemoryAuditSink() })
const { prefill } = await parseResumeJob({ runtime, storage }, job)
```

## Flush tracing on Vercel

On Vercel the process can be frozen or ended as soon as the response or job
returns, and spans that have not been sent are lost. Callers must flush before
that: `await tracing.forceFlush()` at the end of the job, or inside Next.js
`after()` for work started in a request.

```ts
const tracing = registerTracing(loadAiConfig())
// ...
after(() => tracing.forceFlush())    // or: await tracing.forceFlush() at the end of the job
```

## Limits

Each feature sets `maxOutputTokens` (default 4096) and `timeoutMs` (default
60 000) on its `FeatureDefinition`. A call that runs out of time fails with
`AiTimeoutError` and is logged as a failed call.

## Layout

| Path | What |
|---|---|
| `src/run-feature.ts` | The one entry point, and the `Prompt` and `FeatureDefinition` types |
| `src/model.ts` | Thin `ModelClient`; the Vercel AI SDK + AI Gateway implementation |
| `src/tracing.ts` | Langfuse via OpenTelemetry |
| `src/audit.ts` | The 1.4 interface (`logAiCall`, `writeAudit`) and an in-memory stub |
| `src/prompts/<feature>/vN.ts` | Versioned prompts. Add a new file for a new version |
| `src/features/resume-parse/` | Sample feature: prefills application fields, never screens anyone |

## Swapping in 1.4

Implement `AuditSink` on top of 1.4's tables and pass it to `createAiRuntime`. No
migrations live here. The in-memory stub throws when `NODE_ENV` is `production`,
so it cannot silently drop records before then.

## Configuration

Environment variables only; see `.env.example`. Without Langfuse keys, calls still
run and are logged but nothing is traced.

## Budgets and alerts

Each feature has a daily token cap (UTC day), checked in `runFeature` before every
call. Over the cap, calls are blocked with `BudgetExceededError` (and logged as failed
calls), and an alert goes to the `AlertSink` once per feature per day, not once per
blocked call. Caps come from env vars only (see `.env.example`):

| Variable | Meaning |
|---|---|
| `AI_BUDGET_DEFAULT_TOKENS_PER_DAY` | Cap for every feature without its own. Unset: no cap |
| `AI_BUDGET_<FEATURE>_TOKENS_PER_DAY` | Cap for one feature, e.g. `AI_BUDGET_RESUME_PARSE_TOKENS_PER_DAY` |
| `AI_ALERT_EMAIL_RECIPIENTS` | Comma-separated emails for alerts |
| `AI_ALERT_SLACK_WEBHOOK_URL` | Slack incoming webhook (secret) |

The values in `.env.example` are placeholders. Only a console stub and an in-memory
sink exist; real Slack and email senders are not built. Spend is counted in process
memory, so a restart resets it and separate server instances do not share it.
Checking happens before the call, so concurrent calls can overshoot a cap slightly.

## Guardrails

Nothing here records an adverse decision about a person, approves a profile, or sends
anything to a client. `src/guardrails.test.ts` checks it: behaviour tests (a model that
answers with a rejection or approval is refused; a hostile résumé changes nothing) plus
static tripwires on exported names, audit actions and banned send libraries.

## Tests

```bash
pnpm --filter @nxgp/ai test
```

The model and Langfuse are mocked. `src/live.test.ts` calls the real services and
is skipped unless the Gateway and Langfuse keys are set.
