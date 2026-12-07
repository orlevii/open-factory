import { type Db, schema } from "@open-factory/db";
import { type Me, meSchema, patchMeBodySchema } from "@open-factory/shared";
import { eq } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { RequestUser } from "../auth/require-user.ts";
import { signedInUser } from "../auth/scope.ts";
import { chiefOfStaffId } from "../chief-of-staff/chief-of-staff-service.ts";
import { FieldError } from "../errors.ts";
import { FIELD_MSG } from "../field-messages.ts";
import { isHandleTaken } from "../principals/principal-store.ts";

/** The signed-in human with their onboarding flag and their own Chief of Staff (spec §7.1); read here, not per request. */
async function meOf(db: Db, user: RequestUser): Promise<Me> {
  const [u] = await db
    .select({ onboarding: schema.users.onboarding })
    .from(schema.users)
    .where(eq(schema.users.id, user.id));
  // Only the id derived from this human's user id: never another human's Chief of Staff.
  const [chief] = await db
    .select({ ref: schema.principals.ref, displayName: schema.agents.displayName })
    .from(schema.agents)
    .innerJoin(schema.principals, eq(schema.principals.id, schema.agents.id))
    .where(eq(schema.agents.id, chiefOfStaffId(user.id)));
  return {
    ...user,
    onboarding: u?.onboarding ?? "pending",
    chiefOfStaff: chief ?? null,
  };
}

export const meRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get("/api/me", { schema: { response: { 200: meSchema } } }, async (req) =>
    meOf(app.db, signedInUser(req)),
  );

  // The person's own name (users.name) and handle (principals.handle), written together or not at all.
  app.patch(
    "/api/me",
    { schema: { body: patchMeBodySchema, response: { 200: meSchema } } },
    async (req) => {
      const { id } = signedInUser(req);
      const { name, handle } = req.body;
      try {
        await app.db.transaction(async (tx) => {
          if (name !== undefined)
            await tx.update(schema.users).set({ name }).where(eq(schema.users.id, id));
          if (handle !== undefined)
            await tx.update(schema.principals).set({ handle }).where(eq(schema.principals.id, id));
        });
      } catch (err) {
        if (isHandleTaken(err))
          throw new FieldError("handle", FIELD_MSG.handleTaken, "handle_taken");
        throw err;
      }
      if (name !== undefined || handle !== undefined) await app.publishPrincipal(id);
      return {
        ...(await meOf(app.db, signedInUser(req))),
        ...(name !== undefined ? { name } : {}),
        ...(handle !== undefined ? { handle } : {}),
      };
    },
  );
};
