import { z } from "zod";

/**
 * A Chief of Staff's org writes, as its chat shows them (spec §6.2): one verb per kind of change. The sensitive ones
 * (`browser_on` … `permissions_loosened`) come from config writes and carry an effect sentence and a Review link.
 */
export const ACTION_VERBS = [
  "agent_created",
  "agent_updated",
  "agent_archived",
  "agent_unarchived",
  "agent_restarted",
  "profile_created",
  "profile_updated",
  "profile_deleted",
  "kit_created",
  "kit_updated",
  "kit_deleted",
  "project_created",
  "project_updated",
  "project_deleted",
  "source_added",
  "source_updated",
  "source_removed",
  "secret_renamed",
  "secret_deleted",
  "secret_granted",
  "secret_revoked",
  "credential_assigned",
  "credential_removed",
  "settings_changed",
  "schedule_created",
  "schedule_updated",
  "schedule_cancelled",
  "task_created",
  "task_assigned",
  "task_status",
  "browser_on",
  "browser_off",
  "unsandboxed",
  "permissions_loosened",
] as const;
export type ActionVerb = (typeof ACTION_VERBS)[number];

/** What an action is about: what its subject names and where its link goes. */
export const ACTION_SUBJECT_KINDS = [
  "agent",
  "profile",
  "kit",
  "project",
  "source",
  "secret",
  "credential",
  "settings",
  "schedule",
  "task",
] as const;
export type ActionSubjectKind = (typeof ACTION_SUBJECT_KINDS)[number];

/**
 * A `chat_action` row's payload (spec §6.2). `subject` is a reference or a name, never a value: an agent's ref, a
 * profile's, kit's, project's or credential's name, a source's repo (or name), a secret's display name, a schedule's
 * or task's key. `effect` is a sensitive change's sentence. `detail` is the second name a sentence needs, never a
 * value: the assignee's ref for `task_assigned` (null when unassigned), the new status (`done`) for `task_status`, the
 * target's ref for `schedule_created`, the Config section a sensitive row's Review opens (`secrets`); null for every
 * other verb. `carrierRef` is a kit row's one carrier (the agent whose Config Review opens), absent or null when the
 * change reached several or the row isn't a kit's. `failed` with `reason` (the refusal sentence) is a refused
 * write. `turnId` is the Chief of Staff's turn the write happened in, null when it had none open.
 */
export const chatActionSchema = z.object({
  verb: z.enum(ACTION_VERBS),
  subjectKind: z.enum(ACTION_SUBJECT_KINDS),
  subject: z.string(),
  effect: z.string().nullable(),
  detail: z.string().nullable(),
  carrierRef: z.string().nullable().optional(),
  failed: z.boolean(),
  reason: z.string().nullable(),
  turnId: z.string().nullable(),
});
export type ChatAction = z.infer<typeof chatActionSchema>;
