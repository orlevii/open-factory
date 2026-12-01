import { harnessListSchema } from "@open-factory/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { requireUser } from "../auth/require-user.ts";
import type { HarnessRegistry } from "../harnesses/types.ts";

/** The harnesses and whether the boot probe found each installed (spec §6.2). */
export const harnessRoutes: FastifyPluginAsyncZod<{ harnesses: HarnessRegistry }> = async (
  app,
  { harnesses },
) => {
  app.addHook("onRequest", requireUser);
  app.get("/api/harnesses", { schema: { response: { 200: harnessListSchema } } }, async () => ({
    harnesses: harnesses.all().map((a) => ({
      id: a.id,
      label: a.label,
      installed: harnesses.installed(a.id),
      harnessCapabilities: a.harnessCapabilities,
      credentialKinds: [...a.credentialKinds],
      runtimes: [...a.runtimes],
    })),
  }));
};
