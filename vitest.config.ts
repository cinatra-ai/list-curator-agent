import { defineConfig } from "vitest/config";

// Package-local test config.
//
// WITHOUT IT this package ships no vitest config of its own, so a `vitest run`
// from here inside the cinatra monorepo layout (extensions/cinatra-ai/<slug>/)
// walks UP and loads the HOST ROOT vitest.config.ts, whose `include` is written
// for the host tree: it matches the suites under src/__tests__/ and NOTHING
// under tests/. The suites under tests/ would then be executed by no vitest run
// at all; they would pass only under node's own runner.
//
// The consequence is silent, not loud: the run exits 0, so every count-based
// look at it says healthy while on-disk files are collected by nothing (the
// cinatra#2288 defect), caught by the host's extension suite discovery gate,
// which compares the files vitest actually EXECUTED against the ones on disk.
//
// `environment: "node"`: every suite here reads the shipped manifest and flow
// as JSON, or runs the flow's own jq and template steps; no DOM is touched.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/__tests__/**/*.test.{ts,tsx}", "tests/**/*.test.mjs"],
    exclude: ["**/node_modules/**"],
  },
});
