import { z } from "zod";
import { backgroundTaskSchema } from "./background.ts";
import { handbackReasonSchema } from "./events.ts";

/** Viewport spec §4.2: the factory's own viewport protocol. Browsers never see a source's upstream messages. */

const coord = z.number().finite().min(-1e6).max(1e6);

export const VIEWPORT_MAX_FPS = 30;
export const VIEWPORT_NOTE_MAX = 500;
export const VIEWPORT_DEVICE_MAX = 60;
export const VIEWPORT_KEY_MAX = 32;
export const VIEWPORT_CODE_MAX = 32;
export const VIEWPORT_TEXT_MAX = 8;

const modifiers = z.number().int().min(0).max(15);

export const viewportClientMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ack"), seq: z.number().int().nonnegative() }).strict(),
  z
    .object({ type: z.literal("config"), maxFps: z.number().int().min(1).max(VIEWPORT_MAX_FPS) })
    .strict(),
  z
    .object({
      type: z.literal("take_over"),
      stopBackground: z.literal(true).optional(),
      device: z.string().max(VIEWPORT_DEVICE_MAX).optional(),
    })
    .strict(),
  z
    .object({ type: z.literal("hand_back"), note: z.string().max(VIEWPORT_NOTE_MAX).optional() })
    .strict(),
  z.object({ type: z.literal("keepalive") }).strict(),
  z
    .object({
      type: z.literal("mouse"),
      event: z.enum(["press", "release", "move", "wheel"]),
      x: coord,
      y: coord,
      button: z.enum(["left", "middle", "right"]).optional(),
      clicks: z.number().int().min(0).max(10).optional(),
      deltaX: coord.optional(),
      deltaY: coord.optional(),
      modifiers: modifiers.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("key"),
      event: z.enum(["down", "up"]),
      key: z.string().min(1).max(VIEWPORT_KEY_MAX),
      code: z.string().max(VIEWPORT_CODE_MAX).optional(),
      text: z.string().max(VIEWPORT_TEXT_MAX).optional(),
      modifiers: modifiers.optional(),
    })
    .strict(),
]);
export type ViewportClientMessage = z.infer<typeof viewportClientMessageSchema>;
export type ViewportInput = Extract<ViewportClientMessage, { type: "mouse" | "key" }>;

export const viewportPhaseSchema = z.enum(["watching", "pausing", "driving", "grace"]);
export type ViewportPhase = z.infer<typeof viewportPhaseSchema>;

export const viewportPausingForSchema = z.enum(["turn", "compaction", "start", "stop", "tasks"]);

export const viewportRefusedCodeSchema = z.enum([
  "background_work",
  "driver_present",
  "stop_failed",
  "agent_ended",
]);

export const viewportServerMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("frame"),
    seq: z.number().int(),
    jpeg: z.string(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  }),
  z.object({ type: z.literal("page"), url: z.string(), title: z.string() }),
  z.object({ type: z.literal("source"), connected: z.boolean() }),
  z.object({
    type: z.literal("control"),
    phase: viewportPhaseSchema,
    driver: z.object({ ref: z.string(), name: z.string(), since: z.string() }).nullable(),
    you: z.enum(["viewer", "driver"]),
    idleAt: z.string().optional(),
    pausingFor: viewportPausingForSchema.optional(),
    /** A Stop and take over is stopping the agent's background work (the runtime's `stopping`), while pausing. */
    stopping: z.boolean().optional(),
    graceUntil: z.string().optional(),
    viewers: z
      .object({ count: z.number().int().nonnegative(), names: z.array(z.string()) })
      .optional(),
  }),
  z.object({
    type: z.literal("refused"),
    code: viewportRefusedCodeSchema,
    // Strict: viewers never see a task's command, so a stray field is refused, not passed on.
    background: z
      .array(backgroundTaskSchema.pick({ taskId: true, kind: true, description: true }).strict())
      .optional(),
  }),
  z.object({ type: z.literal("handed_back"), by: z.string(), reason: handbackReasonSchema }),
  z.object({ type: z.literal("error"), code: z.enum(["bad_message", "not_driver", "pausing"]) }),
]);
export type ViewportServerMessage = z.infer<typeof viewportServerMessageSchema>;
