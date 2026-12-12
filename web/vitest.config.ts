import { defineConfig } from 'vitest/config'

// Tests here are pure TypeScript (no Svelte compilation needed).
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
})
