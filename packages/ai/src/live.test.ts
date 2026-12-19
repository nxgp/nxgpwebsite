import { describe, expect, it, vi } from 'vitest'
import { createInMemoryAuditSink } from './audit'
import { loadAiConfig } from './config'
import { parseResumeJob } from './features/resume-parse/parse-resume'
import { createAiRuntime } from './runtime'
import { fakeStorage, textFile } from './test/fakes'
import { registerTracing } from './tracing'

// Real model, real Langfuse. Skipped unless both are configured, so CI and
// anyone without keys never call out. Fake résumé data only.
//
//   cd packages/ai
//   ANTHROPIC_API_KEY=... LANGFUSE_PUBLIC_KEY=... LANGFUSE_SECRET_KEY=... pnpm test live
//
// Then open Langfuse and look for a trace named "resume-parse".
function liveConfig() {
  try {
    const config = loadAiConfig()
    const key = config.provider === 'gateway' ? config.gatewayApiKey : config.anthropicApiKey
    return key && config.langfuse ? config : null
  } catch {
    // A half-set environment must not break the whole test run.
    return null
  }
}
const config = liveConfig()

describe.skipIf(!config)('live: résumé parsing shows up in Langfuse', () => {
  it('parses a fake résumé and exports the trace', async () => {
    const tracing = registerTracing({ langfuse: config?.langfuse ?? null })
    const runtime = createAiRuntime({ audit: createInMemoryAuditSink() })

    const result = await parseResumeJob(
      { runtime, storage: fakeStorage({ 'resumes/live.txt': textFile() }) },
      {
        applicationId: 'app_LIVE_TEST',
        resumePath: 'resumes/live.txt',
        actor: { type: 'system', id: 'job:live-test' },
      },
    )
    // A failed export is reported, not thrown, so look for the report.
    const reported = vi.spyOn(console, 'error')
    await tracing.forceFlush()
    await tracing.shutdown()

    expect(tracing.enabled).toBe(true)
    expect(reported).not.toHaveBeenCalled()
    expect(result.prefill.fullName?.value).toContain('Jane')
    console.log(`Look in Langfuse for trace "resume-parse" with aiCallId ${result.callId}`)
  }, 60_000)
})
