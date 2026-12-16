/**
 * The shell contract: every shape the Brownie shell and a server rely on from each other (the `/api/shell` routes,
 * the postMessage messages and the push payloads). Within a version only additive changes are allowed: new
 * optional fields, new message types, new routes. Receivers ignore unknown fields and unknown message types, so no
 * schema here is strict. A breaking change takes a new version, and the server keeps serving the previous one.
 * Every change needs a contract test and a line below.
 *
 * Contract changelog:
 * - v1 (2026-12-16): initial.
 * - v1 (2026-12-16): a contract range needs `min <= version` (a range the other way round names no version both
 *   sides could speak, so no well-formed v1 peer sends one); `envelopeOf` returns the typed `ShellEnvelope`.
 */
import { type ZodType, z } from "zod";

/** The newest contract version this code speaks. */
export const SHELL_CONTRACT_VERSION = 1;
/** The oldest contract version this code still serves. */
export const SHELL_CONTRACT_MIN = 1;

const contractRangeSchema = z
  .object({ version: z.int().min(1), min: z.int().min(1) })
  .refine((r) => r.min <= r.version, "The contract min is above its version");

/**
 * A server-relative path (path + search + hash): never `//host` or `/\host`, which a URL parser reads as another
 * origin, and no control characters: a URL parser strips tab, CR and LF, so `/<tab>/host` would resolve to `//host`.
 */
const pathSchema = z
  .string()
  .max(2048)
  .refine(
    (p) =>
      p.startsWith("/") &&
      !p.startsWith("//") &&
      !p.startsWith("/\\") &&
      // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing control characters is the point.
      !/[\u0000-\u001f\u007f]/.test(p),
    "Not a server path",
  );

// ---- HTTP ----

/** `GET /api/shell`: public discovery. */
export const shellDiscoverySchema = z.object({
  contract: contractRangeSchema,
  server: z.object({ version: z.string() }),
  origin: z.string(),
  team: z.object({
    name: z.string(),
    iconUrl: z.string().nullable(),
    maskableIconUrl: z.string().nullable(),
  }),
  push: z.object({ key: z.string() }),
  allowed: z.boolean(),
  apps: z.object({ origins: z.array(z.string()) }),
});
export type ShellDiscovery = z.infer<typeof shellDiscoverySchema>;

/** `GET /api/shell/unread`. */
export const shellUnreadSchema = z.object({ count: z.int().min(0) });

/** `POST /api/shell/codes` (session, same-origin): a one-time link that adds this server to the Brownie app. */
export const shellCodeResponseSchema = z.object({ url: z.string(), expiresAt: z.string() });
export type ShellCodeResponse = z.infer<typeof shellCodeResponseSchema>;

/** `POST /api/shell/claim`: the one-time add code. */
export const shellClaimBodySchema = z.object({ code: z.string().min(1).max(200) });
/** The new session for this device, and the account it signs in as (the shell's toast names it). */
export const shellClaimResponseSchema = z.object({
  token: z.string(),
  user: z.object({ name: z.string(), email: z.string() }),
});
export type ShellClaimResponse = z.infer<typeof shellClaimResponseSchema>;

// ---- postMessage ----

/**
 * Messages a framed server posts to the shell.
 *
 * Ordering: the frame posts `ready` first. The shell answers `ready` with `token` (if it holds one) and THEN
 * `shell-state`; the shell's registry is the source of truth for the token. The frame cannot know its sign-in
 * state before that handshake, so `ready` carries only the contract range.
 */
export const frameToShellSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready"), contract: contractRangeSchema }),
  z.object({ type: z.literal("signed-in"), token: z.string().min(1).max(512) }),
  z.object({ type: z.literal("signed-out") }),
  z.object({ type: z.literal("route"), path: pathSchema }),
  z.object({ type: z.literal("title"), title: z.string().max(200) }),
  z.object({ type: z.literal("unread"), count: z.int().min(0).max(1_000_000) }),
  z.object({ type: z.literal("open-popup"), path: pathSchema }),
  z.object({ type: z.literal("open-switcher") }),
  z.object({ type: z.literal("open-notifications") }),
  z.object({ type: z.literal("key"), key: z.enum(["1", "2", "3", "4", "5", "6", "7", "8", "9"]) }),
]);
export type FrameToShell = z.infer<typeof frameToShellSchema>;

const insetSchema = z.number().min(0).max(200);

/**
 * Messages the shell posts to a frame.
 *
 * Ordering: answers the frame's `ready` with `token` (if it holds one) and THEN `shell-state`; the shell's registry
 * is the source of truth for the token.
 */
export const shellToFrameSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("shell-state"),
    theme: z.enum(["light", "dark"]),
    insets: z.object({
      top: insetSchema,
      right: insetSchema,
      bottom: insetSchema,
      left: insetSchema,
    }),
    visible: z.boolean(),
    othersUnread: z.int().min(0).max(1_000_000),
    notifications: z.enum(["on", "off", "blocked", "install-first", "unsupported"]),
    installed: z.boolean(),
    shortcuts: z.boolean(),
  }),
  z.object({ type: z.literal("token"), token: z.string().min(1).max(512) }),
  z.object({ type: z.literal("navigate"), path: pathSchema }),
  z.object({ type: z.literal("sign-out") }),
]);
export type ShellToFrame = z.infer<typeof shellToFrameSchema>;

/** A message as it goes over postMessage: the shell marker and the contract version, then the message. */
export type ShellEnvelope<M extends FrameToShell | ShellToFrame> = {
  brownie: "shell";
  v: number;
} & M;

/** Wraps a message for sending: `{ brownie: "shell", v, type, ...payload }`. */
export function envelopeOf<M extends FrameToShell | ShellToFrame>(
  v: number,
  msg: M,
): ShellEnvelope<M> {
  return { brownie: "shell", v, ...msg };
}

/**
 * The message inside a received envelope, or null when it isn't ours: not marked `brownie: "shell"`, another
 * version than `v`, an unknown type or a shape that doesn't parse. Null is "ignore it", never an error.
 */
export function parseEnvelope<T>(data: unknown, schema: ZodType<T>, v: number): T | null {
  if (typeof data !== "object" || data === null) return null;
  const env = data as { brownie?: unknown; v?: unknown };
  if (env.brownie !== "shell" || env.v !== v) return null;
  const parsed = schema.safeParse(data);
  return parsed.success ? parsed.data : null;
}

// ---- Push ----

/** A notification push: lock-screen copy and ids only, never message text. */
export const pushNotificationPayloadSchema = z.object({
  title: z.string(),
  body: z.string(),
  tag: z.string(),
  key: z.string(),
  newestId: z.string(),
  /** A server path; the shell's worker maps it into `/w/<host><path>`. */
  url: z.string(),
  itemIds: z.array(z.string()),
  /** The person's unread Inbox count on this server, for the badge. */
  unread: z.int().min(0).optional(),
  /** The team name the title leads with, or `""` when it has no prefix. */
  team: z.string().optional(),
});
export type PushNotificationPayload = z.infer<typeof pushNotificationPayloadSchema>;

/** Closes notifications on a device and shows nothing: each entry is a `[tag, newestId]`. */
export const pushDismissPayloadSchema = z.object({
  type: z.literal("dismiss"),
  tags: z.array(z.tuple([z.string(), z.string()])),
  unread: z.int().min(0).optional(),
});
export type PushDismissPayload = z.infer<typeof pushDismissPayloadSchema>;
