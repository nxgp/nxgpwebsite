import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// Read by Storybook's Vite builder only. Vitest uses vitest.config.ts.
export default defineConfig({ plugins: [react(), tailwindcss()] })
