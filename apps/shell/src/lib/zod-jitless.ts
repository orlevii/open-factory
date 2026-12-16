import { z } from "zod";

// The shell's CSP allows no eval (script-src 'self'). Zod's object fast path probes `new Function` once, and a strict
// CSP reports that probe as a violation on every load even though zod catches the throw; jitless skips the probe.
// Imported first in main.tsx, before anything parses.
z.config({ jitless: true });
