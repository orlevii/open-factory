import { z } from "zod";

/**
 * The app-server fields the mapper reads, parsed at the boundary. The vendored protocol types (`./protocol`) say what
 * Codex promises; these schemas check what actually arrived, so a shape change becomes a visible notice instead of a
 * half-filled row. Unknown extra fields pass (objects strip them); only what the mapper reads is checked.
 */

export const notificationSchema = z.object({ method: z.string(), params: z.unknown() });

const nullableString = z.string().nullish();

export const breakdownSchema = z.object({
  totalTokens: z.number(),
  inputTokens: z.number(),
  cachedInputTokens: z.number(),
  cacheWriteInputTokens: z.number(),
  outputTokens: z.number(),
  reasoningOutputTokens: z.number(),
});
export type Breakdown = z.infer<typeof breakdownSchema>;

export const turnErrorSchema = z.object({
  message: z.string(),
  codexErrorInfo: z.unknown().optional(),
  additionalDetails: nullableString,
});
export type TurnError = z.infer<typeof turnErrorSchema>;

const turnSchema = z.object({
  id: z.string(),
  status: z.enum(["completed", "interrupted", "failed", "inProgress"]),
  error: turnErrorSchema.nullish(),
  durationMs: z.number().nullish(),
  items: z.array(z.unknown()).nullish(),
});

const threadScoped = z.object({ threadId: z.string() });

export const turnNotificationSchema = z.object({ threadId: z.string(), turn: turnSchema });
export const threadStartedSchema = z.object({
  thread: z.object({ id: z.string(), model: nullableString }),
});
export const threadSettingsSchema = z.object({
  threadId: z.string(),
  threadSettings: z.object({ model: nullableString }),
});
export const tokenUsageSchema = z.object({
  threadId: z.string(),
  tokenUsage: z.object({ total: breakdownSchema, last: breakdownSchema }),
});
export const errorSchema = z.object({
  threadId: z.string(),
  willRetry: z.boolean(),
  error: turnErrorSchema,
});
export const agentMessageDeltaSchema = z.object({
  threadId: z.string(),
  itemId: z.string(),
  delta: z.string(),
});
export const reasoningDeltaSchema = threadScoped;
export const threadCompactedSchema = z.object({ threadId: z.string(), turnId: z.string() });
export const planUpdatedSchema = z.object({
  threadId: z.string(),
  plan: z.array(
    z.object({ step: z.string(), status: z.enum(["pending", "inProgress", "completed"]) }),
  ),
});
export const modelReroutedSchema = z.object({
  threadId: z.string(),
  fromModel: z.string(),
  toModel: z.string(),
  reason: z.string(),
});
const windowSchema = z.object({ usedPercent: z.number(), resetsAt: z.number().nullish() });
export const rateLimitsSchema = z.object({
  rateLimits: z.object({
    primary: windowSchema.nullish(),
    secondary: windowSchema.nullish(),
    rateLimitReachedType: nullableString,
  }),
});
export const warningSchema = z.object({ message: z.string() });
export const configWarningSchema = z.object({ summary: z.string(), details: nullableString });
export const mcpStatusSchema = z.object({ name: z.string(), status: z.string() });

/** `item/started` and `item/completed`: the envelope; the item's own fields are checked per type below. */
export const itemNotificationSchema = z.object({
  threadId: z.string(),
  turnId: z.string(),
  item: z.looseObject({ type: z.string(), id: z.string() }),
});

const id = { id: z.string() };
const commandActionSchema = z.object({
  type: z.string(),
  command: z.string(),
  path: nullableString,
  query: nullableString,
});
export type CommandAction = z.infer<typeof commandActionSchema>;

/** Per item type, the fields the mapper reads. A type missing here has no mapping (a notice). */
export const itemSchemas = {
  userMessage: z.object(id),
  agentMessage: z.object({ ...id, text: z.string() }),
  reasoning: z.object(id),
  contextCompaction: z.object(id),
  commandExecution: z.object({
    ...id,
    command: z.string(),
    status: z.string(),
    commandActions: z.array(commandActionSchema),
    aggregatedOutput: nullableString,
    exitCode: z.number().nullish(),
  }),
  fileChange: z.object({
    ...id,
    status: z.string(),
    changes: z.array(
      z.object({
        path: z.string(),
        kind: z.object({
          type: z.enum(["add", "delete", "update"]),
          move_path: nullableString,
        }),
        diff: z.string(),
      }),
    ),
  }),
  mcpToolCall: z.object({
    ...id,
    server: z.string(),
    tool: z.string(),
    status: z.string(),
    arguments: z.unknown(),
    result: z
      .object({ content: z.array(z.unknown()), structuredContent: z.unknown().optional() })
      .nullish(),
    error: z.object({ message: z.string() }).nullish(),
  }),
  dynamicToolCall: z.object({
    ...id,
    tool: z.string(),
    status: z.string(),
    contentItems: z.array(z.object({ type: z.string(), text: z.string().optional() })).nullish(),
    success: z.boolean().nullish(),
  }),
  webSearch: z.object({ ...id, query: z.string() }),
  imageView: z.object({ ...id, path: z.string() }),
  sleep: z.object({ ...id, durationMs: z.number() }),
  subAgentActivity: z.object({
    ...id,
    kind: z.string(),
    agentThreadId: z.string(),
    agentPath: z.string(),
    model: nullableString,
  }),
  collabAgentToolCall: z.object({ ...id, tool: z.string() }),
} as const;
export type ItemType = keyof typeof itemSchemas;
export type Item<T extends ItemType> = z.infer<(typeof itemSchemas)[T]>;
export type AnyItem = { [T in ItemType]: Item<T> & { type: T } }[ItemType];

/** The first issue of a failed parse, as `path: message`. */
export function issueOf(err: z.ZodError): string {
  const i = err.issues[0];
  if (!i) return "invalid";
  return i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message;
}
