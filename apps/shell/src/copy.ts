// Every string the shell shows for adding a server (design §11). The CPO's ruling wins where the design says
// "Settings": the allowed app is set in the server's configuration.
import type { AddFailure } from "./lib/add-checks.ts";

export const ADD = {
  title: "Add a server",
  intro: "Enter the address of your Brownie server.",
  label: "Server address",
  placeholder: "brownie.example.com",
  note: "We'll connect over https.",
  continue: "Continue",
  checking: "Checking…",
  cancel: "Cancel",
  tryAgain: "Try again",
  useHttps: "Use https://host",
  openIt: "Open it",
  reloadToUpdate: "Reload to update",
  passed: "Checks passed",
} as const;

export const FIRST_RUN = {
  title: "Add your Brownie server",
  intro:
    "Brownie runs on your own server. Enter its address to sign in here, alongside any other servers you use.",
  noServer: "Don't have a server yet?",
  setup: "Set one up",
  invite: "Got an invite? Open the link you were sent; it goes to your server's page.",
} as const;

/** IndexedDB couldn't be opened or read: on start-up, and in the add checks' "already added" step. */
export const STORAGE_FAILED = "Can't open this app's storage. Reload and try again.";
export const RELOAD = "Reload";

/** Where "Set one up" goes. */
export const SETUP_DOCS_URL = "https://usebrownie.co/docs";

const openIn = (host: string) => `Open ${host}`;

/**
 * A failure is either a sentence for the note line, or a block (checks 6, 7, 7b) with an action. A browser can't
 * tell a certificate error from an unreachable server, so both get the one unreachable sentence.
 */
export type FailureView =
  | { kind: "note"; text: string; retry?: boolean; useHttps?: string; openIt?: boolean }
  | {
      kind: "block";
      text: string;
      action: { kind: "link"; label: string } | { kind: "reload"; label: string };
    };

export function failureView(f: {
  failure: AddFailure;
  host?: string | undefined;
  suggestion?: string | undefined;
  serverVersion?: string | undefined;
}): FailureView {
  const host = f.host ?? "this server";
  switch (f.failure) {
    case "empty":
      return { kind: "note", text: "Enter your server's address." };
    case "invalid":
      return { kind: "note", text: "That doesn't look like an address. Try brownie.example.com." };
    case "not-https":
      return {
        kind: "note",
        text: "The app connects over https only.",
        ...(f.suggestion === undefined ? {} : { useHttps: f.suggestion }),
      };
    case "local":
      return {
        kind: "note",
        text: "Local and private addresses aren't supported yet. Use the server's public https address.",
      };
    case "offline":
      return { kind: "note", text: "You're offline.", retry: true };
    case "unreachable":
      return {
        kind: "note",
        text: `Can't reach ${host}. Check the address, and that the server is running.`,
        retry: true,
      };
    case "not-brownie":
      return { kind: "note", text: `${host} doesn't look like a Brownie server.` };
    case "not-allowed":
      return {
        kind: "block",
        text: `${host} doesn't allow this app. An admin can allow web.usebrownie.co in the server's configuration.`,
        action: { kind: "link", label: openIn(host) },
      };
    case "too-old":
      return {
        kind: "block",
        text: `Update this server to use it in the app. ${host} runs Brownie ${f.serverVersion}, older than this app supports.`,
        action: { kind: "link", label: "Open in its own tab" },
      };
    case "needs-newer-app":
      return {
        kind: "block",
        text: "This server needs a newer app.",
        action: { kind: "reload", label: ADD.reloadToUpdate },
      };
    case "exists":
      return { kind: "note", text: `${host} is already in your workspaces.`, openIt: true };
    case "storage":
      return { kind: "note", text: STORAGE_FAILED };
  }
}
