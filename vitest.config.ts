import { defineConfig } from "vitest/config";
// Browser tests render with software GL; too many at once starve each other and time out, so cap the workers.
export default defineConfig({ test: { maxWorkers: 3, minWorkers: 1 } });
