import { defineConfig } from 'vitest/config'
import base from './vitest.config'

// Integration tests against the local Supabase stack (real Auth, PostgREST and
// RLS). Run with `pnpm check:db`, which starts from a fresh database and passes
// the local URL and keys in SUPABASE_TEST_*. Not merged with the unit config:
// mergeConfig would concatenate the include/exclude lists.
export default defineConfig({
  resolve: base.resolve,
  test: {
    include: ['src/**/*.integration.test.ts'],
    exclude: ['**/node_modules/**'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
})
