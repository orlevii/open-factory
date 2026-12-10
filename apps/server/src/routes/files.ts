import {
  folderListingSchema,
  MAX_TEXT_BYTES,
  openFileSchema,
  savedFileSchema,
} from "@open-factory/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { ownerRef } from "../agents/workspace-owner.ts";
import { ApiError } from "../errors.ts";
import { parseWalkedPath } from "../files/walked-path.ts";
import { WorkspaceFiles } from "../files/workspace-files.ts";
import { asciiFileName, servedFileHeaders } from "../http/served-file.ts";
import type { Viewer } from "../principals/viewer.ts";
import { FILE_MIME } from "../uploads/sniff.ts";
import { NO_AGENT_AT_REF, refParams } from "./ref-params.ts";

/**
 * The workspace file browser (signed-in humans only). It follows links on purpose, including ones that leave the
 * workspace: the one place in the server that does.
 */
export const filesRoutes: FastifyPluginAsyncZod = async (app) => {
  const files = new WorkspaceFiles(app.config.factoryHome);

  /** Any agent at the ref, terminated or not; its workspace stays readable. */
  const agentRef = async (ref: string, viewer: Viewer): Promise<string> => {
    const agent = await app.store.agentByRef(ref, viewer);
    if (!agent) throw new ApiError(404, "agent_not_found", NO_AGENT_AT_REF);
    // The files are the workspace's: a branch shows its owner's folder.
    return ownerRef(app.db, agent);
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
      const ref = await agentRef(req.params.ref, req.viewer);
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
      const ref = await agentRef(req.params.ref, req.viewer);
      return files.open(ref, parseWalkedPath(req.query.path));
    },
  );

  // Scoped to this plugin: the editor sends the file's text as text/plain.
  app.addContentTypeParser("text/plain", { parseAs: "buffer" }, (_req, body, done) =>
    done(null, body),
  );

  /** Saves the exact bytes if the file still hashes to baseHash ("none": it wasn't there). */
  app.put(
    "/api/agents/:ref/files/file",
    {
      bodyLimit: MAX_TEXT_BYTES,
      schema: {
        params: refParams,
        querystring: z.object({
          path: z.string().default(""),
          baseHash: z.string().regex(/^([0-9a-f]{64}|none)$/),
        }),
        response: { 200: savedFileSchema },
      },
    },
    async (req) => {
      const ref = await agentRef(req.params.ref, req.viewer);
      const { baseHash } = req.query;
      // An empty file arrives as a zero-length text/plain Buffer; anything else must not become one.
      if (!Buffer.isBuffer(req.body))
        throw new ApiError(415, "unsupported_media_type", "Send the file as text/plain.");
      return files.save(
        ref,
        parseWalkedPath(req.query.path),
        req.body,
        baseHash === "none" ? null : baseHash,
      );
    },
  );

  /** Images inline at their sniffed type; everything else (and any download=1) as an octet-stream attachment. */
  app.get(
    "/api/agents/:ref/files/raw",
    {
      // No automatic HEAD: it would stream the whole file.
      exposeHeadRoute: false,
      schema: {
        params: refParams,
        querystring: z.object({
          path: z.string().default(""),
          download: z.string().optional(),
        }),
      },
    },
    async (req, reply) => {
      const ref = await agentRef(req.params.ref, req.viewer);
      const file = await files.raw(ref, parseWalkedPath(req.query.path));
      const image = req.query.download === "1" ? undefined : file.image;
      return servedFileHeaders(reply, {
        mime: image ?? FILE_MIME,
        type: image ? "inline" : "attachment",
        asciiName: asciiFileName(file.name),
        originalName: file.name,
      })
        .header("content-length", file.size)
        .send(file.stream ?? Buffer.alloc(0));
    },
  );
};
