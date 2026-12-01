import type { HarnessAdapter } from "../types.ts";
import { deliverCodexKey, releaseCodexKey } from "./credential.ts";
import { codexEffortsOf, codexModels } from "./models.ts";
import { verifyCodexKey } from "./verify.ts";
import { codexHome } from "./workspace.ts";

export { codexContextFile, prepareCodexWorkspace } from "./workspace.ts";

/** What a Codex agent's instructions add to "Your workspace" (spec §15, §12.6). Later tasks build the adapter around these. */
export const codexInstructionNotes: readonly string[] = [
  "- Some commands are blocked by policy; if you need one, ask your manager.",
  "- No one can answer here. Use send_message to ask your manager, or decide yourself.",
];

const SPEND_LIMITS = new Set([
  "apiKeySpendLimitExceeded",
  "projectSpendLimitExceeded",
  "organizationSpendLimitExceeded",
]);

/** The error copy of spec §8.3 (exact). */
export const codexSpendLimitMessage = (handle: string) =>
  `OpenAI spend limit reached for this key. Raise it on platform.openai.com, then restart @${handle}.`;
export const CODEX_KEY_REJECTED = "OpenAI rejected this key.";

/**
 * NOTE for PR 6: the chatgpt kind must branch here (a `auth` error means a login expired, not a rejected key).
 * Spec §8.3, API key: a spend limit or an `auth` error (a 401 after retries) with `fix: "credentials"` errors the agent.
 * A rate limit isn't here: the mapper turns it into `rate_limited`, which pauses the credential. The message is the
 * adapter's own copy, never Codex's text (which could echo a key).
 */
export const classifyCodexCredentialError: NonNullable<
  HarnessAdapter["classifyCredentialError"]
> = (e, who) => {
  if (e.fix !== "credentials") return undefined;
  if (e.code && SPEND_LIMITS.has(e.code))
    return { message: codexSpendLimitMessage(who.handle), rejected: false };
  if (e.code === "auth") return { message: CODEX_KEY_REJECTED, rejected: true };
  return undefined;
};

/** The credential half of the Codex adapter (Task 10 assembles the rest around it). `stateDir` is `<FACTORY_HOME>/state`. */
export function codexCredentialHooks(o: {
  stateDir: string;
  fetch?: typeof fetch;
}): Pick<
  HarnessAdapter,
  "deliverCredential" | "releaseCredential" | "verifyCredential" | "classifyCredentialError"
> {
  return {
    deliverCredential: (c, where) => {
      if (c.kind !== "api_key") throw new Error(`Codex has no ${c.kind} credentials.`);
      return deliverCodexKey({
        stateDir: o.stateDir,
        ref: where.ref,
        codexHome: codexHome(where.workdir),
        key: c.value,
      });
    },
    releaseCredential: ({ ref, how }) => releaseCodexKey(o.stateDir, ref, how),
    verifyCredential: (kind, value) =>
      kind === "api_key"
        ? verifyCodexKey(value, o.fetch)
        : Promise.resolve({
            ok: false,
            kind: "rejected",
            message: `Codex has no ${kind} credentials.`,
          }),
    classifyCredentialError: classifyCodexCredentialError,
  };
}

/** The model half of the Codex adapter (Task 10 assembles the rest around it): `model/list`, cached per binary version. */
export function codexModelHooks(o: { bin: string }): Pick<HarnessAdapter, "models" | "efforts"> {
  return {
    models: () => codexModels(o.bin),
    efforts: (model) => codexEffortsOf(o.bin, model),
  };
}
