import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/web/**/*.test.ts"],
    coverage: { include: ["web/src/{tabs,shortcuts,api,preferences}.ts", "web/src/**/osc52.ts"] },
  },
});
