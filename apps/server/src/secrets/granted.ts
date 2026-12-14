import { type Db, schema } from "@brownie/db";
import { eq } from "drizzle-orm";
import type { Effective } from "../agents/config-resolver.ts";
import { secretStartError } from "../agents/errors.ts";
import { type Vault, VaultError } from "../crypto/vault.ts";

export type GrantedSecret = { env: string; value: string };

/**
 * Opens every `ENV: key` entry of an effective env, in the config's order (literals are skipped). Two names may share a
 * key. A failure names the env var (only when it is plain enough to show), never the key.
 */
export async function openGrantedSecrets(
  d: { db: Db; vault: Vault },
  env: Effective["capabilities"]["env"],
): Promise<GrantedSecret[]> {
  const out: GrantedSecret[] = [];
  for (const { key: name, value } of env) {
    if (value.kind === "literal") continue;
    const key = value.key;
    const [row] = await d.db.select().from(schema.secrets).where(eq(schema.secrets.key, key));
    if (!row) throw secretStartError("missing", name);
    try {
      out.push({ env: name, value: d.vault.open(row.valueEnc, `secrets:${row.id}`) });
    } catch (err) {
      if (err instanceof VaultError) throw secretStartError("undecryptable", name);
      throw err;
    }
  }
  return out;
}
