import { describe, expect, it } from 'vitest'
import { DEFAULT_LANGFUSE_BASE_URL, DEFAULT_MODEL, loadAiConfig } from './config'

describe('loadAiConfig', () => {
  it('works with nothing set: default model, no Langfuse', () => {
    expect(loadAiConfig({})).toEqual({
      gatewayApiKey: undefined,
      defaultModel: DEFAULT_MODEL,
      langfuse: null,
    })
  })

  it('treats blank values, as copied from .env.example, as unset', () => {
    const config = loadAiConfig({
      AI_GATEWAY_API_KEY: '',
      AI_DEFAULT_MODEL: '',
      LANGFUSE_PUBLIC_KEY: '',
      LANGFUSE_SECRET_KEY: '  ',
      LANGFUSE_BASE_URL: '',
    })
    expect(config.gatewayApiKey).toBeUndefined()
    expect(config.defaultModel).toBe(DEFAULT_MODEL)
    expect(config.langfuse).toBeNull()
  })

  it('reads the gateway key, model and Langfuse keys from the environment', () => {
    const config = loadAiConfig({
      AI_GATEWAY_API_KEY: 'test-gateway-key',
      AI_DEFAULT_MODEL: 'anthropic/claude-sonnet-5.5',
      LANGFUSE_PUBLIC_KEY: 'pk-test',
      LANGFUSE_SECRET_KEY: 'sk-test',
    })
    expect(config).toEqual({
      gatewayApiKey: 'test-gateway-key',
      defaultModel: 'anthropic/claude-sonnet-5.5',
      langfuse: { publicKey: 'pk-test', secretKey: 'sk-test', baseUrl: DEFAULT_LANGFUSE_BASE_URL },
    })
  })

  it('drops stray spaces and line breaks around a value, as pasted keys often have', () => {
    const config = loadAiConfig({
      AI_GATEWAY_API_KEY: ' gw-key\n',
      AI_DEFAULT_MODEL: 'some/model ',
      LANGFUSE_PUBLIC_KEY: 'pk\r\n',
      LANGFUSE_SECRET_KEY: ' sk',
    })

    expect(config).toMatchObject({
      gatewayApiKey: 'gw-key',
      defaultModel: 'some/model',
      langfuse: { publicKey: 'pk', secretKey: 'sk' },
    })
  })

  it('refuses half a Langfuse configuration', () => {
    expect(() => loadAiConfig({ LANGFUSE_PUBLIC_KEY: 'pk-test' })).toThrow(/half configured/)
    expect(() => loadAiConfig({ LANGFUSE_SECRET_KEY: 'sk-test' })).toThrow(/half configured/)
  })

  it('rejects a Langfuse base URL that is not a URL', () => {
    expect(() => loadAiConfig({ LANGFUSE_BASE_URL: 'not a url' })).toThrow()
  })
})
