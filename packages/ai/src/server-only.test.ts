import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// vitest.config.ts swaps `server-only` for an empty module, so tests would pass
// even if the import were missing. Check the source files directly instead.
const GUARDED = ['index', 'config', 'model', 'runtime', 'tracing', 'run-feature', 'budget', 'alerts']

describe('server-only', () => {
  it.each(GUARDED)('is imported by src/%s.ts', (name) => {
    const source = readFileSync(new URL(`./${name}.ts`, import.meta.url), 'utf8')
    expect(source).toMatch(/^import ['"]server-only['"]/m)
  })
})
