import 'server-only'
import { z } from 'zod'

export const DEFAULT_MODEL = 'anthropic/claude-sonnet-5.5'
export const DEFAULT_LANGFUSE_BASE_URL = 'https://cloud.langfuse.com'

// Pasted values often carry a space or line break, and a key with one is refused.
// A blank value (`KEY=` copied from .env.example) counts as unset.
const trimmed = (value: unknown) =>
  typeof value === 'string' ? value.trim() || undefined : value

const envSchema = z.object({
  AI_GATEWAY_API_KEY: z.preprocess(trimmed, z.string().optional()),
  AI_DEFAULT_MODEL: z.preprocess(trimmed, z.string().default(DEFAULT_MODEL)),
  LANGFUSE_PUBLIC_KEY: z.preprocess(trimmed, z.string().optional()),
  LANGFUSE_SECRET_KEY: z.preprocess(trimmed, z.string().optional()),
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
    gatewayApiKey: parsed.AI_GATEWAY_API_KEY,
    defaultModel: parsed.AI_DEFAULT_MODEL,
    langfuse:
      publicKey && secretKey
        ? { publicKey, secretKey, baseUrl: parsed.LANGFUSE_BASE_URL }
        : null,
  }
}
