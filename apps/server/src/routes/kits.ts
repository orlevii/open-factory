import {
  type Actor,
  createKitBodySchema,
  kitDetailResponseSchema,
  kitsListResponseSchema,
  nameSchema,
  putKitFilesBodySchema,
} from "@open-factory/shared";
import type { FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireUser } from "../auth/require-user.ts";
import { DEFAULT_KIT, type KitCarriers } from "../kits/kit-index.ts";

const params = z.object({ name: nameSchema });

/**
 * Kits (spec §5, §13.4): list, create, read, a multi-file write and delete. Kit names are permanent: there is no rename
 * and no PATCH, and a `name` in any body but create's is an Unknown field. (strict schemas).
 */
export const kitsRoutes: FastifyPluginAsyncZod = async (app) => {
  // onRequest, not preHandler: auth must come before validation (401 before 400).
  app.addHook("onRequest", requireUser);
  const humanOf = (req: FastifyRequest): Extract<Actor, { kind: "human" }> => {
    if (!req.user) throw new Error("requireUser did not set request.user");
    return { kind: "human", ref: req.user.ref, handle: req.user.handle };
  };

  /** Rescans; `default` first, then by name. */
  app.get("/api/kits", { schema: { response: { 200: kitsListResponseSchema } } }, async () => {
    const rows = await app.kits.scan();
    rows.sort((a, b) =>
      a.name === DEFAULT_KIT ? -1 : b.name === DEFAULT_KIT ? 1 : a.name.localeCompare(b.name),
    );
    const kits = [];
    const carriers = await app.kits.carriedByEach(rows.map((r) => r.name));
    for (const r of rows) {
      const c = carriers.get(r.name) as KitCarriers;
      kits.push({
        name: r.name,
        displayName: r.config?.display_name ?? r.name,
        description: r.config?.description ?? "",
        valid: r.valid,
        issues: r.issues.length,
        carriedBy: { agents: c.agents.length, profiles: c.profiles.length },
      });
    }
    return { kits };
  });

  /** Blank, or a copy of another kit (`from`). */
  app.post(
    "/api/kits",
    { schema: { body: createKitBodySchema, response: { 201: kitDetailResponseSchema } } },
    async (req, reply) => {
      await app.kits.create(req.body, humanOf(req));
      return reply.code(201).send({ kit: await app.kits.detail(req.body.name) });
    },
  );

  app.get(
    "/api/kits/:name",
    { schema: { params, response: { 200: kitDetailResponseSchema } } },
    async (req) => ({ kit: await app.kits.detail(req.params.name) }),
  );

  // One PUT for several files, so an editor save touching kit.yaml and mcp.json is all or none.
  app.put(
    "/api/kits/:name/files",
    {
      schema: { params, body: putKitFilesBodySchema, response: { 200: kitDetailResponseSchema } },
    },
    async (req) => {
      await app.kits.writeFiles(req.params.name, req.body.files, humanOf(req));
      return { kit: await app.kits.detail(req.params.name) };
    },
  );

  app.delete("/api/kits/:name", { schema: { params } }, async (req, reply) => {
    await app.kits.remove(req.params.name, humanOf(req));
    return reply.code(204).send();
  });
};
