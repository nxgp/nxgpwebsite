import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Unit tests: no network, no Docker. The database tests run separately
// (`pnpm check:db`, see vitest.integration.config.ts).
export default defineConfig({
  resolve: {
    alias: {
      // `server-only` throws outside React Server Components; tests run in plain Node.
      'server-only': fileURLToPath(new URL('./node_modules/server-only/empty.js', import.meta.url)),
    },
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'supabase/functions/**/*.test.ts'],
    exclude: ['**/node_modules/**', 'src/**/*.integration.test.ts'],
  },
})
