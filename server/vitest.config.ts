import { defineConfig } from 'vitest/config'

// The DB-backed suites drop and recreate the schema, so test files must not run in parallel.
export default defineConfig({ test: { fileParallelism: false } })
