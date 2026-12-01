import { z } from "zod";

/**
 * The neutral operations a tool call can be: what the agent did, not which harness's tool
 * name said so. A harness adapter maps its own tool names onto these.
 */
export const OPS = [
  "shell",
  "read",
  "edit",
  "search",
  "web",
  "subagent",
  "mcp",
  "plan",
  "other",
] as const;
export const opSchema = z.enum(OPS);
export type Op = z.infer<typeof opSchema>;

/** One unified-diff hunk. */
export const hunkSchema = z.object({
  oldStart: z.number(),
  oldLines: z.number(),
  newStart: z.number(),
  newLines: z.number(),
  lines: z.array(z.string()),
});
export type Hunk = z.infer<typeof hunkSchema>;

const changeSchema = z.enum(["create", "update", "delete", "move"]);

const planStepSchema = z.object({
  text: z.string(),
  status: z.enum(["pending", "in_progress", "completed"]),
});
export const planStepsSchema = z.array(planStepSchema);
export type PlanStep = z.infer<typeof planStepSchema>;

/** One line of a content search: a match, or a context line (`-A/-B/-C`) shown but never counted. */
const hitLineSchema = z.object({ text: z.string(), match: z.boolean() });

/** A search's result, in the shape the Search row shows (kept at most 200 files, spec §9.1). */
export const searchResultSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("files"), count: z.number(), files: z.array(z.string()) }),
  z.object({
    kind: z.literal("content"),
    count: z.number(),
    groups: z.array(z.object({ file: z.string(), lines: z.array(hitLineSchema) })),
  }),
  z.object({
    kind: z.literal("counts"),
    count: z.number(),
    fileCount: z.number(),
    files: z.array(z.object({ file: z.string(), n: z.number().optional() })),
  }),
]);
export type SearchResult = z.infer<typeof searchResultSchema>;

/** What a tool call asks for, by operation. The operation is `op`; nothing else names it. */
export const toolArgsSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("shell"),
    command: z.string(),
    description: z.string().optional(),
    background: z.boolean().optional(),
  }),
  z.object({
    op: z.literal("read"),
    path: z.string(),
    offset: z.number().optional(),
    limit: z.number().optional(),
  }),
  z.object({
    op: z.literal("edit"),
    files: z.array(
      z.object({
        path: z.string(),
        change: changeSchema,
        movePath: z.string().optional(),
      }),
    ),
  }),
  z.object({
    op: z.literal("search"),
    pattern: z.string().optional(),
    path: z.string().optional(),
    mode: z.enum(["files", "content", "count"]),
  }),
  z.object({
    op: z.literal("web"),
    query: z.string().optional(),
    url: z.string().optional(),
    /** What a fetch was asked to find in the page. */
    prompt: z.string().optional(),
  }),
  z.object({
    op: z.literal("subagent"),
    description: z.string().optional(),
    prompt: z.string().optional(),
    subagentType: z.string().optional(),
    model: z.string().optional(),
  }),
  z.object({
    op: z.literal("mcp"),
    server: z.string(),
    tool: z.string(),
    arguments: z.unknown(),
  }),
  z.object({ op: z.literal("plan"), steps: planStepsSchema }),
  z.object({ op: z.literal("other") }),
]);
export type ToolArgs = z.infer<typeof toolArgsSchema>;

/** What a tool result adds to its call, by operation. */
export const toolDetailSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("shell"),
    exitCode: z.number().optional(),
    stderr: z.string().optional(),
    interrupted: z.boolean().optional(),
    backgroundTaskId: z.string().optional(),
  }),
  z.object({
    op: z.literal("read"),
    lines: z.array(z.object({ n: z.number().nullable(), text: z.string() })).optional(),
    /** `lines` holds only the first lines of a long file (the cap); show the plain text instead. */
    partial: z.literal(true).optional(),
    startLine: z.number().optional(),
    numLines: z.number().optional(),
    totalLines: z.number().optional(),
    image: z
      .object({
        bytes: z.number().optional(),
        width: z.number().optional(),
        height: z.number().optional(),
      })
      .optional(),
  }),
  z.object({
    op: z.literal("edit"),
    files: z.array(
      z.object({
        path: z.string(),
        change: changeSchema,
        movePath: z.string().optional(),
        hunks: z.array(hunkSchema),
        partial: z.literal(true).optional(),
      }),
    ),
  }),
  z.object({ op: z.literal("search"), result: searchResultSchema }),
  z.object({
    op: z.literal("subagent"),
    async: z.literal(true).optional(),
    toolUses: z.number().optional(),
    tokens: z.number().optional(),
    durationMs: z.number().optional(),
  }),
  z.object({ op: z.literal("mcp"), structured: z.unknown().optional() }),
]);
export type ToolDetail = z.infer<typeof toolDetailSchema>;
