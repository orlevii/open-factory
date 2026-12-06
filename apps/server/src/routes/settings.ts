import { type Db, schema } from "@open-factory/db";
import {
  type FactorySettingsDto,
  type FactorySettingsValues,
  factorySettingsSchema,
} from "@open-factory/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { signedInUser } from "../auth/scope.ts";
import { hiddenOwnerLabels } from "../principals/hidden-agents.ts";
import type { Viewer } from "../principals/viewer.ts";
import { parseFactorySettingsPatch } from "../settings/factory-settings.ts";

/** S10 §8.3: the factory settings, human session only; the local runtime flag is env-only (Q7) and read-only here. */
export const settingsRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  app.get(
    "/api/settings/factory",
    { schema: { response: { 200: factorySettingsSchema } } },
    async (req) => dto(app, db, req.viewer),
  );

  // The body is parsed here, not by a route schema, so every rejection is `invalid_settings` (strict: never ignored).
  app.patch(
    "/api/settings/factory",
    { schema: { response: { 200: factorySettingsSchema } } },
    async (req) => {
      const patch = parseFactorySettingsPatch(req.body);
      // An empty patch changes nothing: no write, no editor stamp, no frame.
      if (Object.keys(patch).length === 0) return dto(app, db, req.viewer);
      await applyFactorySettings(app, patch, signedInUser(req));
      return dto(app, db, req.viewer);
    },
  );
};

/** Saves a settings patch by a human and publishes `settings_changed`. Returns the keys whose value changed. */
export async function applyFactorySettings(
  app: FastifyInstance,
  patch: Partial<FactorySettingsValues>,
  user: { id: string; ref: string; handle: string },
): Promise<(keyof FactorySettingsValues)[]> {
  const { changed } = await app.factorySettings.update(patch, user.id);
  app.bus.publishAll({ type: "settings_changed" });
  return changed;
}

async function dto(app: FastifyInstance, db: Db, viewer: Viewer): Promise<FactorySettingsDto> {
  const s = app.factorySettings.get();
  const agentId = app.factorySettings.updatedByAgent();
  const [editor] = s.updatedBy
    ? await db
        .select({ handle: schema.principals.handle })
        .from(schema.principals)
        .where(eq(schema.principals.id, s.updatedBy))
    : [];
  // A Chief of Staff's change is its own (its owner is only whom it acted for): its handle to those who can see it,
  // its owner's label to everyone else (vis §8).
  const chief = agentId
    ? await db
        .select({ handle: schema.principals.handle })
        .from(schema.principals)
        .where(eq(schema.principals.id, agentId))
        .then((r) => r[0])
    : undefined;
  const hidden = agentId
    ? (await hiddenOwnerLabels(db, viewer, [agentId])).get(agentId)
    : undefined;
  return {
    warmWindowMinutes: s.warmWindowMinutes,
    memberUpdateDebounceSeconds: s.memberUpdateDebounceSeconds,
    loopGuardMessages: s.loopGuardMessages,
    loopGuardWindowMinutes: s.loopGuardWindowMinutes,
    allowLocalRuntime: app.config.allowLocalRuntime,
    updatedAt: s.updatedAt?.toISOString() ?? null,
    updatedBy: hidden ?? (chief ? `@${chief.handle}` : editor ? `@${editor.handle}` : null),
  };
}
