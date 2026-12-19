import 'server-only'

// Public surface of @nxgp/ai. Server-only: importing it from a client component
// fails the build.

export {
  loadAiConfig,
  DEFAULT_MODEL,
  DEFAULT_PROVIDER,
  type AiConfig,
  type AiProvider,
  type LangfuseConfig,
} from './config'
export {
  createInMemoryAuditSink,
  type Actor,
  type AiCallRecord,
  type AuditEntry,
  type AuditInput,
  type AuditSink,
  type CitedSource,
  type InMemoryAuditSink,
} from './audit'
export {
  AiModelError,
  createAnthropicModelClient,
  createGatewayModelClient,
  type ContentPart,
  type ModelClient,
  type ModelRequest,
  type ModelResult,
} from './model'
export {
  AiTimeoutError,
  DEFAULT_MAX_OUTPUT_TOKENS,
  DEFAULT_TIMEOUT_MS,
  runFeature,
  type AiRuntime,
  type FeatureDefinition,
  type FeatureRequest,
  type FeatureResult,
  type Prompt,
} from './run-feature'
export {
  createConsoleAlertSink,
  createInMemoryAlertSink,
  loadAlertConfig,
  type Alert,
  type AlertConfig,
  type AlertSink,
  type InMemoryAlertSink,
} from './alerts'
export {
  BudgetExceededError,
  createBudgetGuard,
  describeBudgetConfig,
  featureKey,
  loadBudgetConfig,
  unrecognizedBudgetVars,
  type BudgetConfig,
  type BudgetGuard,
} from './budget'
export { createAiRuntime, type RuntimeLogger } from './runtime'
export {
  createLangfuseSpanProcessor,
  registerTracing,
  type TraceMeta,
  type Tracing,
} from './tracing'
export {
  MAX_RESUME_BYTES,
  parseResumeJob,
  resumeParseFeature,
  type GithubProfile,
  type GithubReader,
  type ParseResumeDeps,
  type ParseResumeJob,
  type ParseResumeResult,
  type ResumeStorage,
} from './features/resume-parse/parse-resume'
export {
  resumePrefillSchema,
  type ResumePrefill,
  type ResumeSourceKind,
} from './features/resume-parse/schema'
