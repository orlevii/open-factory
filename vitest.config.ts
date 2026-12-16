import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["./vitest.global-setup.ts"],
    projects: [
      {
        test: {
          name: "node",
          environment: "node",
          include: [
            "packages/*/src/**/*.test.ts",
            "packages/*/build/**/*.test.ts",
            "packages/harness/testing/*.test.ts",
            "apps/server/src/**/*.test.ts",
            "apps/cli/src/**/*.test.ts",
            "apps/docs/src/**/*.test.ts",
          ],
          testTimeout: 20_000,
          hookTimeout: 30_000,
        },
      },
      "apps/web",
      "apps/shell",
      "apps/shell/contract",
    ],
  },
});
