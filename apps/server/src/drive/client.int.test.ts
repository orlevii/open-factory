import { createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { httpDriveClient } from "./client.ts";
import { driveContract } from "./testing/drive-contract.ts";

/**
 * Against a real mindmount (compose service `mindmount-server`) that trusts the key in BROWNIE_DRIVE_TEST_KEY_FILE as
 * issuer "brownie". Run with BROWNIE_DRIVE_TESTS=1 BROWNIE_DRIVE_URL=http://127.0.0.1:<port>.
 */
const url = process.env.BROWNIE_DRIVE_URL;
const keyFile = process.env.BROWNIE_DRIVE_TEST_KEY_FILE;
const enabled = process.env.BROWNIE_DRIVE_TESTS === "1" && !!url && !!keyFile;

// Test-local admin token; the real issuer replaces this.
const mint = () => {
  const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const iat = Math.floor(Date.now() / 1000);
  const head = b64({ typ: "JWT", alg: "EdDSA" });
  const body = b64({
    iss: "brownie",
    aud: "mindmount",
    tenant: "brownie",
    groups: [],
    scope: "fs:admin",
    sub: "brownie-server",
    iat,
    exp: iat + 600,
  });
  const sig = sign(
    null,
    Buffer.from(`${head}.${body}`),
    createPrivateKey(readFileSync(keyFile as string)),
  );
  return `${head}.${body}.${sig.toString("base64url")}`;
};

describe.skipIf(!enabled)("httpDriveClient against mindmount", () => {
  const make = () => httpDriveClient({ url: url as string, token: async () => mint() });
  driveContract(make);

  test("a token the drive doesn't trust rejects with 401", async () => {
    const drive = httpDriveClient({ url: url as string, token: async () => "x.y.z" });
    await expect(drive.stat("/anything")).rejects.toMatchObject({ status: 401 });
  });
});
