// Example capture file for `pnpm shots` (see docs/shots.md). Copy it, change the seed and the shots.
export default {
  // Off by default. With `timeScale: 60`, server timers of 30 s or more run 60x faster, so a 5-minute sign-in code
  // expires in 5 s (and the server clock moves 60x faster: keep it for captures that need it).
  // timeScale: 60,

  // Runs once after the first user is signed up. Seed through the API only; every value is fake.
  async seed(s) {
    await s.credential({ name: "claude-main", harness: "claude", kind: "api_key" });
    await s.credential({ name: "codex-main", harness: "codex", kind: "api_key" });
    await s.agent({
      handle: "scout",
      harness: "claude",
      credential: "claude-main",
      displayName: "Scout",
    });
  },

  shots: [
    { name: "credentials", route: "/settings/credentials", waitFor: "main" },
    {
      // Setup steps run in order after the page loads: click / fill / press / waitFor / wait / clock, or a function.
      name: "create-agent-harness",
      route: "/agents",
      waitFor: "main",
      setup: [
        { click: "button:has-text('New agent'), button:has-text('Create your first agent')" },
        { waitFor: "[role=dialog]" },
      ],
    },
    { name: "agent-page", route: (s) => `/agents/${s.refs.scout}`, waitFor: "main" },
  ],
};
