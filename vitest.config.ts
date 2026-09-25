import path from "node:path"
import { defineConfig } from "vitest/config"

/**
 * Node-environment only, and scoped to the pure layers on purpose.
 *
 * The registry and the execution planner are the parts of this codebase with
 * branch-heavy logic and no I/O, which makes them both worth testing and cheap
 * to test. Anything needing a DOM, a database or a Trigger.dev run is out of
 * scope here — those are covered by running the app, not by a unit runner
 * pretending to be one.
 */
export default defineConfig({
  resolve: {
    // Mirrors the `@/*` path alias in tsconfig.json so test files import the
    // same way application code does.
    alias: { "@": path.resolve(import.meta.dirname) },
  },
  test: {
    environment: "node",
    include: ["features/**/*.test.ts", "lib/**/*.test.ts"],
    passWithNoTests: true,
  },
})
