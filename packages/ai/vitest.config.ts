import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Local keys for the live test live in packages/ai/.env.local, which git ignores.
// Load it here so `pnpm test` finds them. Variables already set in the shell win,
// and nothing happens when the file is missing (CI and anyone without keys).
const envLocal = fileURLToPath(new URL('./.env.local', import.meta.url))
if (existsSync(envLocal)) process.loadEnvFile(envLocal)

// `server-only` throws when imported outside a React Server bundle. Tests run in
// plain Node, so swap it for an empty module.
export default defineConfig({
  resolve: {
    alias: {
      'server-only': fileURLToPath(new URL('./src/test/server-only.ts', import.meta.url)),
    },
  },
})
