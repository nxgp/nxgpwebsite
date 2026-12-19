# @nxgp/ai

The Nx Exchange AI service layer (NXGP-24 / 1.5). Server-only: it imports
`server-only`, so a client component that imports it fails the build.

Every AI call goes through `runFeature()`. It validates the model's answer against
a schema, traces the call, and writes one log record (model, prompt version,
inputs, outputs, cited sources), on success and on failure. If the record of a
successful call cannot be written, the call fails.

```ts
import {
  createAiRuntime,
  createInMemoryAuditSink,
  loadAiConfig,
  parseResumeJob,
  registerTracing,
  type AiRuntime,
} from '@nxgp/ai'

registerTracing(loadAiConfig())                       // once at server start

// One runtime per process, built on first use.
const store = globalThis as { aiRuntime?: AiRuntime }
const aiRuntime = () =>
  (store.aiRuntime ??= createAiRuntime({ audit: createInMemoryAuditSink() }))

const { prefill } = await parseResumeJob({ runtime: aiRuntime(), storage }, job)
```

The in-memory sink is for use outside production, until 1.4 lands. Build both on
first use, as here, and not while a module loads: `next build` loads every route in
production mode, where that sink throws, and the runtime throws without the
provider's key, which CI does not have.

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
| `src/model.ts` | Thin `ModelClient` on the Vercel AI SDK: direct to Anthropic, or the AI Gateway |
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

**Provider switch.** `AI_PROVIDER` says where model calls go. Switching needs no code
change, only this variable and the matching key:

| `AI_PROVIDER` | Calls go | Key |
|---|---|---|
| `anthropic` (default) | Straight to Anthropic | `ANTHROPIC_API_KEY` |
| `gateway` | Through the Vercel AI Gateway | `AI_GATEWAY_API_KEY` |

Model ids are written the same way for both, as `anthropic/claude-haiku-5.5`. The
`anthropic` provider turns that into Anthropic's own name and refuses other companies'
models: the default one when the runtime is built, a feature's own on its first call.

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

The values in `.env.example` are placeholders.

**Why in our code.** The AI Gateway cannot see our feature names, so per-feature
budgets are enforced here. Spec §13 puts budgets at the Gateway; a Gateway budget
is to be set as a backstop on top of these caps. **It is not configured yet.**

**Gateway backstop (to do, needs dashboard access).** It covers only calls made with
`AI_PROVIDER=gateway`: calls straight to Anthropic never pass the Gateway, so these
caps are then the only per-feature limit. Per the Vercel docs, Gateway
budgets exist per team, project, API key or user, are in money (not tokens), and
reject requests with HTTP 402 once spend reaches the limit. They are soft caps: the
request that crosses the limit still completes. Because the Gateway never sees
feature names, a per-feature backstop means one Gateway API key per feature, each
with its own budget (`vercel ai-gateway budgets set api-key <key> --amount <n>
--refresh-period daily`, or the dashboard), with that key supplied to the feature as
`AI_GATEWAY_API_KEY`. Nothing in this repo sets a budget; someone with access to the
team's Vercel AI Gateway settings must do it.

**Feature names.** A feature name is letters and digits joined by single `-` or `_`,
starting with a letter, and anything else is rejected. `featureKey()` turns it into
the key used for both the cap lookup and the counter, so `resume-parse` and
`RESUME_PARSE` are the same feature.

**The call that crosses the cap is allowed.** The check only asks whether the
feature is already at or over its cap, and a call's tokens are known only after it
finishes. So a call that starts under the cap always runs to the end, even if it
takes spend past the cap; only the calls after it are blocked. Spend can end above
the cap by up to one call's tokens (more with calls in parallel, see Instances).

**Startup log.** `createAiRuntime` logs the caps in force once, for example
`[nxgp/ai] AI budgets: default 1000000 tokens/day, RESUME_PARSE 500000 tokens/day`,
and warns about any `AI_BUDGET_*` variable it does not recognise (for example one
missing `_PER_DAY`). A misspelled feature name shows up in that line under its
misspelled key. Check the log after changing caps: a cap the runtime did not pick
up means that feature has no cap.

**Which tokens count.** Successful calls, calls whose answer fails validation, and
failed calls whose error carries usage (`AiModelError` does when the model answered,
even with an empty or refused answer) are counted, and the usage is written to the
failed call's log record. A call that **times out** has no usage, so its tokens are
**not** counted, even if the provider bills them.

**Singleton.** Keep one runtime per process on `globalThis`, as in the example at the
top. Each runtime has its own in-memory counter, so a runtime built per request starts
at zero every time and the cap does not hold. A module-level constant is not enough in
Next.js: pages and route handlers load their own copy of a module, so each would count
on its own.

**Instances.** The counter is in process memory: a restart resets it, and it is not
shared across Vercel instances, so it does not enforce the cap across instances. A
shared counter is a follow-up. Checking happens before the call and spend is
recorded after it, so calls already in flight are all allowed. A burst of parallel
calls can exceed the cap by roughly (calls in flight minus calls the cap allows) times
tokens per call, until the first results are recorded.

**Alerts are console-only for now.** Real Slack and email senders are not built. The
guardrail test bans `fetch` and Slack imports in the scanned source, so a real Slack
sink must live outside it: in the app layer, or in a separate file or package with an
explicit allowlist in `src/guardrails.test.ts`.

**Planned Slack sink.** It will be a separate module outside `packages/ai/src`
(for example in the app that owns the runtime, or a small package such as
`packages/ai-alerts`). It implements `AlertSink` and is passed to `createAiRuntime`
as `alertSink`, so `packages/ai` never imports Slack or calls `fetch`. It posts the
alert to the incoming webhook from `loadAlertConfig().slackWebhookUrl`, which stays
in env and is never logged. It must stay short and failure-tolerant: the budget
guard already limits the wait to a few seconds and logs a failed send instead of
failing the call. If it moves into a package, add only that path to the allowlist in
`src/guardrails.test.ts`. The location is a proposal and needs the lead's sign-off.

## Guardrails

Nothing here records an adverse decision about a person, approves a profile, or sends
anything to a client. `src/guardrails.test.ts` checks it: behaviour tests (a model that
answers with a rejection or approval is refused; a hostile résumé changes nothing) plus
static tripwires on exported names (the decision-word scan looks at exported names only),
audit actions and banned send libraries.

## Tests

```bash
pnpm --filter @nxgp/ai test
```

The model and Langfuse are mocked. `src/live.test.ts` calls the real services and
is skipped unless the keys for the chosen provider and Langfuse are set.

**Running the live test.** Put the keys in `packages/ai/.env.local` (git ignores it;
copy the names from `.env.example`). `vitest.config.ts` loads that file, so
`pnpm --filter @nxgp/ai test live` or `pnpm test` from the root picks the keys up.
A variable already set in your shell wins over the file. Save the file as UTF-8
without a BOM (the VS Code default; PowerShell's `>` and `Out-File` add a BOM, which
hides the first variable). A blank value counts as unset, so the test skips. Then look in Langfuse for
a trace named `resume-parse`. Turbo watches `.env.local`, so adding or changing the
keys re-runs the test instead of replaying a cached skipped result.

Turbo runs tasks in strict env mode, so `pnpm test` from the repo root passes the
tests only the variables listed in `packages/ai/turbo.json` (plus system ones such
as `PATH`). Add a new variable there when the tests need it.
