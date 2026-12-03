import { sendNotification, WebPushError } from "web-push";
import type { VapidKeys } from "./vapid.ts";

export type PushTarget = { endpoint: string; p256dh: string; auth: string };
/** Lock-screen copy and ids only; never message text. */
export type PushPayload = {
  title: string;
  body: string;
  tag: string;
  key: string;
  url: string;
  itemIds: string[];
};

export interface PushSender {
  send(t: PushTarget, p: PushPayload): Promise<{ status: number }>;
}

/** The VAPID subject: the public URL when it is https, else a placeholder mailto. */
export function vapidSubject(publicUrl: string): string {
  try {
    if (new URL(publicUrl).protocol === "https:") return publicUrl;
  } catch {
    // not a URL
  }
  return "mailto:noreply@open-factory.invalid";
}

/** Thin adapter over `web-push`: a push-service answer is a status, a network error is rethrown. */
export function webPushSender(keys: VapidKeys, subject: string): PushSender {
  const vapidDetails = { subject, publicKey: keys.publicKey, privateKey: keys.privateKey };
  return {
    async send(t, p) {
      const sub = { endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } };
      try {
        // Every push is a person waiting on a human, so "high": FCM defers "normal" for a sleeping Android app.
        const res = await sendNotification(sub, JSON.stringify(p), {
          TTL: 86_400,
          urgency: "high",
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

/** Records every send and answers `status(target)` (201 by default). */
export class FakePushSender implements PushSender {
  sent: { target: PushTarget; payload: PushPayload }[] = [];
  status: (t: PushTarget) => number = () => 201;
  async send(target: PushTarget, payload: PushPayload): Promise<{ status: number }> {
    this.sent.push({ target, payload });
    return { status: this.status(target) };
  }
}
