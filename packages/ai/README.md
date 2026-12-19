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
