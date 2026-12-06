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
migrations live here.

## Configuration

Environment variables only; see `.env.example`. Without Langfuse keys, calls still
run and are logged but nothing is traced.

## Tests

```bash
pnpm --filter @nxgp/ai test
```

The model and Langfuse are mocked. `src/live.test.ts` calls the real services and
is skipped unless the Gateway and Langfuse keys are set.
