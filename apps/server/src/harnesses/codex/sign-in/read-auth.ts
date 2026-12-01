import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

export const UNUSABLE_LOGIN = "The sign-in didn't produce a usable login. Try again.";

const MAX_BYTES = 64 * 1024;

const token = z.string().min(1);

// `auth_mode` is deliberately not asserted to a literal: the ChatGPT value is
// unverified (spec section 14 lists this flow as untested).
const authSchema = z
  .object({
    OPENAI_API_KEY: z.null().optional(),
    tokens: z
      .object({
        account_id: z
          .string()
          .regex(/^[A-Za-z0-9._-]{1,128}$/)
          .refine((s) => s !== "." && s !== ".."),
        id_token: token.optional(),
        access_token: token.optional(),
        refresh_token: token.optional(),
      })
      .refine((t) => Boolean(t.id_token || t.access_token || t.refresh_token)),
  })
  .passthrough();

export type AuthReadResult = { ok: true; accountId: string; bytes: Buffer } | { ok: false };

/**
 * Reads a Codex `auth.json` back without following links. Every failure is
 * `{ ok: false }`; no error text or file content ever leaves this function.
 */
export async function readAuthFile(file: string, owner: { uid: number }): Promise<AuthReadResult> {
  try {
    const abs = path.resolve(file);
    // Refuse a link at any component, ancestors included.
    const parts = abs.split(path.sep).filter(Boolean);
    let cur: string = path.sep;
    for (const part of parts) {
      cur = path.join(cur, part);
      if ((await lstat(cur)).isSymbolicLink()) return { ok: false };
    }
    const fh = await open(abs, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const st = await fh.stat();
      if (!st.isFile() || st.uid !== owner.uid) return { ok: false };
      if ((st.mode & 0o777) !== 0o600 || st.size > MAX_BYTES) return { ok: false };
      const bytes = await fh.readFile();
      if (bytes.length > MAX_BYTES) return { ok: false };
      const parsed = authSchema.safeParse(JSON.parse(bytes.toString("utf8")));
      if (!parsed.success) return { ok: false };
      return { ok: true, accountId: parsed.data.tokens.account_id, bytes };
    } finally {
      await fh.close().catch(() => undefined);
    }
  } catch {
    return { ok: false };
  }
}
