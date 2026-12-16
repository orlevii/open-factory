import { defineConfig } from "vitest/config";

/**
 * The shell's HTTP contract tests (spec §5): the shell's client against a real server. Node, not jsdom: the calls
 * go over real HTTP, with the Origin header a browser would send set by hand.
 */
export default defineConfig({
  test: {
    name: "shell-contract",
    environment: "node",
    include: ["**/*.contract.test.ts"],
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
