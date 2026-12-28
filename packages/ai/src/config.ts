import 'server-only'
import { z } from 'zod'

export const DEFAULT_MODEL = 'anthropic/claude-haiku-5.5'
export const DEFAULT_LANGFUSE_BASE_URL = 'https://cloud.langfuse.com'

// Pasted values often carry a space or line break, and a key with one is refused.
// A blank value (`KEY=` copied from .env.example) counts as unset.
const trimmed = (value: unknown) =>
  typeof value === 'string' ? value.trim() || undefined : value

/** Where model calls go: straight to Anthropic, or through the Vercel AI Gateway. */
export const AI_PROVIDERS = ['anthropic', 'gateway'] as const
export type AiProvider = (typeof AI_PROVIDERS)[number]
export const DEFAULT_PROVIDER: AiProvider = 'anthropic'

/**
 * An optional key: printable ASCII with no spaces. A key broken in two by a paste is
 * refused here, because the error fetch gives for it would quote the whole key. The
 * message names the variable and never its value.
 */
const key = (name: string) =>
  z.preprocess(
    trimmed,
    z
      .string()
      .regex(/^[!-~]+$/, `${name} has a space, line break or other character no key has. Paste it again.`)
      .optional(),
  )

const envSchema = z.object({
  AI_PROVIDER: z.preprocess(trimmed, z.enum(AI_PROVIDERS).default(DEFAULT_PROVIDER)),
  ANTHROPIC_API_KEY: key('ANTHROPIC_API_KEY'),
  AI_GATEWAY_API_KEY: key('AI_GATEWAY_API_KEY'),
  AI_DEFAULT_MODEL: z.preprocess(trimmed, z.string().default(DEFAULT_MODEL)),
  LANGFUSE_PUBLIC_KEY: key('LANGFUSE_PUBLIC_KEY'),
  LANGFUSE_SECRET_KEY: key('LANGFUSE_SECRET_KEY'),
  LANGFUSE_BASE_URL: z.preprocess(
    trimmed,
    z.url().default(DEFAULT_LANGFUSE_BASE_URL),
  ),
})

export interface LangfuseConfig {
  publicKey: string
  secretKey: string
  baseUrl: string
}

export interface AiConfig {
  /** Set by AI_PROVIDER. Only the chosen provider's key is needed. */
  provider: AiProvider
  /** Anthropic API key. Undefined until it is configured. */
  anthropicApiKey: string | undefined
  /** Vercel AI Gateway key. Undefined until it is configured. */
  gatewayApiKey: string | undefined
  defaultModel: string
  /** Null when Langfuse is not configured: calls still run, nothing is traced. */
  langfuse: LangfuseConfig | null
}

/**
 * Reads configuration from environment variables only. Nothing is hardcoded and
 * secrets are never logged.
 */
export function loadAiConfig(
  env: Record<string, string | undefined> = process.env,
): AiConfig {
  const parsed = envSchema.parse(env)
  const { LANGFUSE_PUBLIC_KEY: publicKey, LANGFUSE_SECRET_KEY: secretKey } = parsed

  if (Boolean(publicKey) !== Boolean(secretKey)) {
    throw new Error(
      'Langfuse is half configured: set both LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY, or neither.',
    )
  }

  return {
    provider: parsed.AI_PROVIDER,
    anthropicApiKey: parsed.ANTHROPIC_API_KEY,
    gatewayApiKey: parsed.AI_GATEWAY_API_KEY,
    defaultModel: parsed.AI_DEFAULT_MODEL,
    langfuse:
      publicKey && secretKey
        ? { publicKey, secretKey, baseUrl: parsed.LANGFUSE_BASE_URL }
        : null,
  }
}
