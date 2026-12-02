import { createECDH } from "node:crypto";
import { deriveKey } from "../crypto/keys.ts";

export type VapidKeys = { publicKey: string; privateKey: string };

/** The VAPID P-256 key pair, derived from the root secret so it needs no storage. */
export function vapidKeys(root: string): VapidKeys {
  for (let attempt = 0; ; attempt++) {
    const scalar = deriveKey(root, attempt === 0 ? "web-push" : `web-push/${attempt}`);
    const ecdh = createECDH("prime256v1");
    try {
      ecdh.setPrivateKey(scalar);
    } catch {
      continue; // scalar out of range (about 2^-128): re-derive
    }
    return {
      publicKey: ecdh.getPublicKey().toString("base64url"),
      privateKey: scalar.toString("base64url"),
    };
  }
}
