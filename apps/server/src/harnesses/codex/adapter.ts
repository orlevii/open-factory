export { codexContextFile, prepareCodexWorkspace } from "./workspace.ts";

/** What a Codex agent's instructions add to "Your workspace" (spec §15, §12.6). Later tasks build the adapter around these. */
export const codexInstructionNotes: readonly string[] = [
  "- Some commands are blocked by policy; if you need one, ask your manager.",
  "- No one can answer here. Use send_message to ask your manager, or decide yourself.",
];
