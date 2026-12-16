import { describe, expect, test, vi } from "vitest";
import { vapidSubject, webPushSender } from "./sender.ts";

const webPush = vi.hoisted(() => ({ sendNotification: vi.fn() }));
vi.mock("web-push", async (orig) => ({
  ...(await orig<typeof import("web-push")>()),
  sendNotification: webPush.sendNotification,
}));

describe("vapidSubject", () => {
  test.each([
    ["https://factory.example.com", "https://factory.example.com"],
    ["http://localhost:3000", "mailto:noreply@brownie.invalid"],
    ["", "mailto:noreply@brownie.invalid"],
    ["not a url", "mailto:noreply@brownie.invalid"],
  ])("the VAPID subject is the public URL when it is https, else a mailto (%s)", (url, subject) => {
    expect(vapidSubject(url)).toBe(subject);
  });
});

describe("webPushSender", () => {
  test("sends with high urgency so Android delivers to a sleeping browser, and a one-day TTL", async () => {
    webPush.sendNotification.mockResolvedValueOnce({ statusCode: 201, body: "", headers: {} });
    const sender = webPushSender(
      { publicKey: "pub", privateKey: "priv" },
      "mailto:x@example.invalid",
    );
    const payload = {
      title: "t",
      body: "b",
      tag: "g",
      key: "k",
      newestId: "n",
      url: "/",
      itemIds: ["i"],
      unread: 1,
      team: "",
    };

    const res = await sender.send(
      { endpoint: "https://push.example/1", p256dh: "p", auth: "a" },
      payload,
    );

    expect(res).toEqual({ status: 201 });
    expect(webPush.sendNotification).toHaveBeenCalledWith(
      { endpoint: "https://push.example/1", keys: { p256dh: "p", auth: "a" } },
      JSON.stringify(payload),
      expect.objectContaining({ TTL: 86_400, urgency: "high" }),
    );
  });

  test("sends a dismiss with high urgency and its topic", async () => {
    webPush.sendNotification.mockResolvedValueOnce({ statusCode: 201, body: "", headers: {} });
    const sender = webPushSender(
      { publicKey: "pub", privateKey: "priv" },
      "mailto:x@example.invalid",
    );
    const payload = {
      type: "dismiss" as const,
      tags: [["g", "n"]] as [string, string][],
      unread: 0,
    };
    await sender.send({ endpoint: "https://push.example/1", p256dh: "p", auth: "a" }, payload, {
      urgency: "high",
      topic: "dismiss",
    });
    expect(webPush.sendNotification).toHaveBeenLastCalledWith(
      expect.anything(),
      JSON.stringify(payload),
      expect.objectContaining({ TTL: 86_400, urgency: "high", topic: "dismiss" }),
    );
  });
});
