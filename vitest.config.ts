import { defineConfig } from "vitest/config";
// Browser tests render with software GL; too many at once starve each other and time out, so cap the workers.
// Only our own tests/ run: never discover or execute tests inside analyzed repos (target/, .cache/, node_modules/).
export default defineConfig({ test: { maxWorkers: 3, minWorkers: 1, include: ["tests/**/*.test.ts"] } });
