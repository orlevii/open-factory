import { createPublicKey, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { getVapidHeaders } from "web-push";
import { vapidKeys } from "./vapid.ts";

describe("vapidKeys", () => {
  it("the same secret always gives the same VAPID key pair", () => {
    expect(vapidKeys("secret-a")).toEqual(vapidKeys("secret-a"));
  });

  it("a different secret gives a different pair", () => {
    const a = vapidKeys("secret-a");
    const b = vapidKeys("secret-b");
    expect(a.publicKey).not.toBe(b.publicKey);
    expect(a.privateKey).not.toBe(b.privateKey);
  });

  it("the key pair signs and verifies a VAPID JWT", () => {
    const { publicKey, privateKey } = vapidKeys("secret-a");
    expect(Buffer.from(publicKey, "base64url")).toHaveLength(65);
    expect(Buffer.from(privateKey, "base64url")).toHaveLength(32);
    const headers = getVapidHeaders(
      "https://push.example.com",
      "mailto:ops@example.com",
      publicKey,
      privateKey,
      "aes128gcm",
    );
    const jwt = /^vapid t=([^,]+), k=/.exec(headers.Authorization)?.[1] ?? "";
    const [h, p, s] = jwt.split(".");
    const key = createPublicKey({
      key: { kty: "EC", crv: "P-256", ...pointToXY(publicKey) },
      format: "jwk",
    });
    const ok = verify(
      "sha256",
      Buffer.from(`${h}.${p}`),
      { key, dsaEncoding: "ieee-p1363" },
      Buffer.from(s ?? "", "base64url"),
    );
    expect(ok).toBe(true);
  });
});

function pointToXY(publicKey: string) {
  const raw = Buffer.from(publicKey, "base64url");
  return {
    x: raw.subarray(1, 33).toString("base64url"),
    y: raw.subarray(33).toString("base64url"),
  };
}
