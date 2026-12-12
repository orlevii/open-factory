import { expect, test } from "vitest";
import { authSecret, deriveKey } from "./keys.ts";

test("subkeys are 32 bytes, stable, and distinct per purpose and root", () => {
  const root = "r".repeat(32);
  const a1 = deriveKey(root, "better-auth");
  expect(a1).toHaveLength(32);
  expect(deriveKey(root, "better-auth").equals(a1)).toBe(true);
  expect(deriveKey(root, "secret-encryption").equals(a1)).toBe(false);
  expect(deriveKey("s".repeat(32), "better-auth").equals(a1)).toBe(false);
  expect(authSecret(root)).toBe(a1.toString("base64url"));
});

test("subkeys derive with the original salt, so stored secrets stay readable", () => {
  expect(deriveKey("a".repeat(32), "secret-encryption").toString("hex")).toBe(
    "c3060e146bf273e8a5a9cc3c865bab34878f3609542307c77cdadceb1325799e",
  );
});
