import path from "node:path";
import type { HarnessDriver } from "@open-factory/harness";
import { CLAUDE_BUILTINS, HARNESSES } from "@open-factory/shared";
import type { HarnessAdapter } from "../types.ts";
import { deliverClaudeCredential } from "./credentials.ts";
import { verifyCredential } from "./verify.ts";
import { prepareClaudeWorkspace } from "./workspace.ts";

/**
 * Spec §9.3: whether a `--resume` failure can ever succeed on retry. "No conversation found" is the S0 fixture
 * (verified). The two 400s (`diagnostics.previous_message_id`, `Could not process image`) are documented by the
 * Agent SDK and **unverified**: no fixture has seen them. Anything unclassified is ordinary (when unsure, don't wipe).
 */
export const isResumeUnrecoverable: HarnessAdapter["isResumeUnrecoverable"] = (e) => {
  const code = e.code !== undefined ? Number(e.code) : Number.NaN;
  const apiErrorStatus = Number.isInteger(code) ? code : undefined;
  const text = e.message;
  if (text.includes("No conversation found with session ID")) return true;
  const is400 = apiErrorStatus === 400 || (apiErrorStatus === undefined && /\b400\b/.test(text));
  return (
    is400 &&
    (text.includes("diagnostics.previous_message_id") || text.includes("Could not process image"))
  );
};

/** `claude --model` aliases, then full model ids. */
const MODELS = [
  "fable",
  "opus",
  "sonnet",
  "haiku",
  "claude-fable-5-1",
  "claude-opus-5-5",
  "claude-sonnet-5-5",
  "claude-haiku-5-5",
] as const;

/**
 * Claude Code behind the adapter. `verifyDriver` runs the credential check: it has no logger, since process output can
 * echo the credential under test.
 */
export function createClaudeAdapter(o: {
  bins: { host: string; docker: string };
  driver: HarnessDriver;
  verifyDriver: HarnessDriver;
  serverEnv?: NodeJS.ProcessEnv;
  verifyTimeoutMs?: number;
}): HarnessAdapter {
  const meta = HARNESSES.claude;
  return {
    id: "claude",
    label: meta.label,
    binary: {
      name: "claude",
      host: o.bins.host,
      docker: o.bins.docker,
      imageLabel: "io.open-factory.claude.version",
    },
    harnessCapabilities: meta.capabilities,
    runtimes: meta.runtimes,
    credentialKinds: meta.credentialKinds,
    configFiles: meta.configFiles,
    preStartCommands: CLAUDE_BUILTINS.map((b) => ({
      ...b,
      builtin: true,
      aliases: [...b.aliases],
    })),
    models: async () => MODELS.map((id) => ({ id })),
    efforts: () => meta.efforts,
    deliverCredential: deliverClaudeCredential,
    verifyCredential: (kind, value) =>
      verifyCredential(
        {
          driver: o.verifyDriver,
          bin: o.bins.host,
          ...(o.serverEnv ? { serverEnv: o.serverEnv } : {}),
          ...(o.verifyTimeoutMs !== undefined ? { timeoutMs: o.verifyTimeoutMs } : {}),
        },
        kind,
        value,
      ),
    driver: o.driver,
    prepareWorkspace: prepareClaudeWorkspace,
    contextFile: (workdir) => path.join(workdir, ".claude-config", "CLAUDE.md"),
    instructions: { workdirNote: "A CLAUDE.md you create there is not loaded." },
    isResumeUnrecoverable,
  };
}
