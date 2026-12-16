import { sendNotification, WebPushError } from "web-push";
import type { VapidKeys } from "./vapid.ts";

export type PushTarget = { endpoint: string; p256dh: string; auth: string };
/** Lock-screen copy and ids only; never message text. */
export type PushPayload = {
  title: string;
  body: string;
  tag: string;
  key: string;
  /** The burst's newest id: a dismiss closes this notification only while it still shows it. */
  newestId: string;
  url: string;
  itemIds: string[];
  /** The person's unread Inbox count, for the badge. */
  unread: number;
  /** The custom team name the title leads with, or `""` for the default name (no prefix). */
  team: string;
};
/**
 * Closes notifications on a device and shows nothing: each entry is a `[tag, newestId]` the device was shown. Carries
 * the unread count too, for the badge.
 */
export type DismissPayload = { type: "dismiss"; tags: [string, string][]; unread: number };

/** A title and its team: `"<name> · <title>"` and the name for a custom team name, unchanged and `""` for the default. */
export const withTeam = (title: string, name: string | null): { title: string; team: string } =>
  name ? { title: `${name} · ${title}`, team: name } : { title, team: "" };
/** A dismiss is sent at high urgency too; its one topic lets a newer dismiss replace an undelivered one. */
export type SendOptions = { urgency?: "low" | "high"; topic?: string };

export interface PushSender {
  send(
    t: PushTarget,
    p: PushPayload | DismissPayload,
    o?: SendOptions,
  ): Promise<{ status: number }>;
}

/** How long a push service keeps an undelivered push. */
export const PUSH_TTL_S = 86_400;

/** The VAPID subject: the public URL when it is https, else a placeholder mailto. */
export function vapidSubject(publicUrl: string): string {
  try {
    if (new URL(publicUrl).protocol === "https:") return publicUrl;
  } catch {
    // not a URL
  }
  return "mailto:noreply@brownie.invalid";
}

/** Thin adapter over `web-push`: a push-service answer is a status, a network error is rethrown. */
export function webPushSender(keys: VapidKeys, subject: string): PushSender {
  const vapidDetails = { subject, publicKey: keys.publicKey, privateKey: keys.privateKey };
  return {
    async send(t, p, o = {}) {
      const sub = { endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } };
      try {
        // A notification is a person waiting on a human, so "high" by default: FCM defers "normal" for a sleeping
        // Android app. A dismiss is "high" too: a deferred dismiss leaves a read notification on screen for hours.
        const res = await sendNotification(sub, JSON.stringify(p), {
          TTL: PUSH_TTL_S,
          urgency: o.urgency ?? "high",
          ...(o.topic ? { topic: o.topic } : {}),
          vapidDetails,
        });
        return { status: res.statusCode };
      } catch (err) {
        if (err instanceof WebPushError) return { status: err.statusCode };
        throw err;
      }
    },
  };
}

/** Records every send, notifications in `sent` and dismisses in `dismissed`, and answers `status(target)` (201 by default). */
export class FakePushSender implements PushSender {
  sent: { target: PushTarget; payload: PushPayload; options: SendOptions }[] = [];
  dismissed: { target: PushTarget; payload: DismissPayload; options: SendOptions }[] = [];
  status: (t: PushTarget) => number = () => 201;
  async send(
    target: PushTarget,
    payload: PushPayload | DismissPayload,
    options: SendOptions = {},
  ): Promise<{ status: number }> {
    if ("type" in payload) this.dismissed.push({ target, payload, options });
    else this.sent.push({ target, payload, options });
    return { status: this.status(target) };
  }
}
