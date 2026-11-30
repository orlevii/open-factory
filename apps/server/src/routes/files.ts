import { folderListingSchema, openFileSchema } from "@open-factory/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireUser } from "../auth/require-user.ts";
import { ApiError } from "../errors.js";
import { parseWalkedPath } from "../files/walked-path.ts";
import { WorkspaceFiles } from "../files/workspace-files.ts";
import { NO_AGENT_AT_REF, refParams } from "./ref-params.ts";

/**
 * The workspace file browser (signed-in humans only). It follows links on purpose, including ones that leave the
 * workspace: the one place in the server that does.
 */
export const filesRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", requireUser);
  const files = new WorkspaceFiles(app.config.factoryHome);

  /** Any agent at the ref, terminated or not; its workspace stays readable. */
  const agentRef = async (ref: string): Promise<string> => {
    const agent = await app.store.agentByRef(ref);
    if (!agent) throw new ApiError(404, "agent_not_found", NO_AGENT_AT_REF);
    return ref;
  };

  app.get(
    "/api/agents/:ref/files/list",
    {
      schema: {
        params: refParams,
        querystring: z.object({ path: z.string().default("") }),
        response: { 200: folderListingSchema },
      },
    },
    async (req) => {
      const ref = await agentRef(req.params.ref);
      return files.list(ref, parseWalkedPath(req.query.path));
    },
  );

  app.get(
    "/api/agents/:ref/files/file",
    {
      schema: {
        params: refParams,
        querystring: z.object({ path: z.string().default("") }),
        response: { 200: openFileSchema },
      },
    },
    async (req) => {
      const ref = await agentRef(req.params.ref);
      return files.open(ref, parseWalkedPath(req.query.path));
    },
  );
};
