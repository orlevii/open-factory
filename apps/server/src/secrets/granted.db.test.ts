import { schema } from "@brownie/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import type { Effective } from "../agents/config-resolver.ts";
import { secretStartError } from "../agents/errors.ts";
import { Vault } from "../crypto/vault.ts";
import { createTestDb } from "../test/helpers.ts";
import { openGrantedSecrets } from "./granted.ts";

type Env = Effective["capabilities"]["env"];

let t: Awaited<ReturnType<typeof createTestDb>>;
const vault = new Vault("g".repeat(40));
const GH = "synthetic-gh-0123456789";
const NPM = "synthetic-npm-0123456789";

beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => t.close());
beforeEach(async () => {
  await t.db.delete(schema.secrets);
  await t.db.insert(schema.secrets).values([
    { id: "g1", key: "gh", displayName: "gh", valueEnc: vault.seal(GH, "secrets:g1") },
    { id: "g2", key: "npm", displayName: "npm", valueEnc: vault.seal(NPM, "secrets:g2") },
  ]);
});

const secret = (key: string) => ({ kind: "secret", key }) as never;
const literal = (value: string) => ({ kind: "literal", value }) as never;
const entry = (key: string, value: unknown) => ({ key, value }) as never;
const open = (env: unknown[]) => openGrantedSecrets({ db: t.db, vault }, env as Env);

describe("openGrantedSecrets", () => {
  test("opens every secret entry in order and skips literals", async () => {
    const got = await open([
      entry("GH_TOKEN", secret("gh")),
      entry("LOG", literal("x")),
      entry("NPM_TOKEN", secret("npm")),
    ]);
    expect(got).toEqual([
      { env: "GH_TOKEN", value: GH },
      { env: "NPM_TOKEN", value: NPM },
    ]);
  });

  test("two names may share a key", async () => {
    const got = await open([entry("A", secret("gh")), entry("B", secret("gh"))]);
    expect(got).toEqual([
      { env: "A", value: GH },
      { env: "B", value: GH },
    ]);
  });

  test("a missing key throws the start error naming the env var", async () => {
    await expect(open([entry("GH_TOKEN", secret("nope"))])).rejects.toThrow(
      secretStartError("missing", "GH_TOKEN").message,
    );
  });

  test("an undecryptable row throws the undecryptable start error", async () => {
    await t.db
      .update(schema.secrets)
      .set({ valueEnc: Buffer.from("corrupt-bytes-not-a-sealed-value-0123456789") })
      .where(eq(schema.secrets.key, "gh"));
    await expect(open([entry("GH_TOKEN", secret("gh"))])).rejects.toThrow(
      secretStartError("undecryptable", "GH_TOKEN").message,
    );
  });
});
