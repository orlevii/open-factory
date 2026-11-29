import { type Db, schema } from "@open-factory/db";
import {
  type Actor,
  type FactorySettingsDto,
  type FactorySettingsValues,
  factorySettingsSchema,
  patchFactorySettingsSchema,
} from "@open-factory/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { requireUser } from "../auth/require-user.ts";
import { ApiError } from "../errors.ts";

/** S10 §8.3: the factory settings, human session only; the local runtime flag is env-only (Q7) and read-only here. */
export const settingsRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  // onRequest, not preHandler: auth must come before validation (401 before 400).
  app.addHook("onRequest", requireUser);

  app.get(
    "/api/settings/factory",
    { schema: { response: { 200: factorySettingsSchema } } },
    async () => dto(app, db),
  );

  // The body is parsed here, not by a route schema, so every rejection is `invalid_settings` (strict: never ignored).
  app.patch(
    "/api/settings/factory",
    { schema: { response: { 200: factorySettingsSchema } } },
    async (req) => {
      const r = patchFactorySettingsSchema.safeParse(req.body ?? {});
      if (!r.success) {
        const fields: Record<string, string> = {};
        for (const issue of r.error.issues) {
          const field = issue.path[0] ?? (issue.code === "unrecognized_keys" ? issue.keys[0] : "");
          if (field !== undefined && field !== "" && !(String(field) in fields)) {
            fields[String(field)] = issue.message;
          }
        }
        throw new ApiError(
          400,
          "invalid_settings",
          r.error.issues[0]?.message ?? "Invalid settings.",
          {
            fields,
          },
        );
      }
      const patch = Object.fromEntries(
        Object.entries(r.data).filter(([, v]) => v !== undefined),
      ) as typeof r.data;
      // An empty patch changes nothing: no write, no editor stamp, no frame.
      if (Object.keys(patch).length === 0) return dto(app, db);
      if (!req.user) throw new Error("requireUser did not set request.user");
      await applyFactorySettings(app, patch, req.user);
      return dto(app, db);
    },
  );
};

/**
 * Saves a settings patch by a human, publishes `settings_changed`, then restarts the agents that inherit a changed
 * factory default when idle (spec §8.3). Returns the keys whose value changed.
 */
export async function applyFactorySettings(
  app: FastifyInstance,
  patch: Partial<FactorySettingsValues>,
  user: { id: string; ref: string; handle: string },
): Promise<(keyof FactorySettingsValues)[]> {
  const { changed, before, after } = await app.factorySettings.update(patch, user.id);
  app.bus.publishAll({ type: "settings_changed" });
  const by: Actor = { kind: "human", ref: user.ref, handle: user.handle };
  if (changed.length) await app.configChanges.defaultsChanged(before, after, by);
  return changed;
}

async function dto(app: FastifyInstance, db: Db): Promise<FactorySettingsDto> {
  const s = app.factorySettings.get();
  const [editor] = s.updatedBy
    ? await db
        .select({ handle: schema.principals.handle })
        .from(schema.principals)
        .where(eq(schema.principals.id, s.updatedBy))
    : [];
  return {
    warmWindowMinutes: s.warmWindowMinutes,
    memberUpdateDebounceSeconds: s.memberUpdateDebounceSeconds,
    loopGuardMessages: s.loopGuardMessages,
    loopGuardWindowMinutes: s.loopGuardWindowMinutes,
    allowLocalRuntime: app.config.allowLocalRuntime,
    defaultImage: app.config.defaultImage,
    updatedAt: s.updatedAt?.toISOString() ?? null,
    updatedBy: editor ? `@${editor.handle}` : null,
  };
}
