import { type RefusalCode, sendMessagesResponseSchema } from "@brownie/shared";
import { refOfWho, whoHandle } from "@/features/session/who";
import { apiFetch } from "@/lib/api-fetch";

export type SendMessagesInput = {
  /** Agent refs, the chat's own first. */
  to: string[];
  body: string;
  urgent: boolean;
  clientMessageId: string;
  attachments?: string[];
  signal?: AbortSignal;
};

/** `POST /api/messages` (I1 §6.6): one result per recipient. `clientMessageId` makes a retry
 *  idempotent for every recipient. */
export const sendMessages = (i: SendMessagesInput) =>
  apiFetch("/api/messages", {
    method: "POST",
    body: {
      to: i.to,
      body: i.body,
      urgent: i.urgent,
      clientMessageId: i.clientMessageId,
      ...(i.attachments?.length ? { attachments: i.attachments } : {}),
    },
    schema: sendMessagesResponseSchema,
    ...(i.signal ? { signal: i.signal } : {}),
  });

const WHY: Partial<Record<RefusalCode, string>> = {
  terminated: "terminated",
  archived: "archived",
  disabled: "disabled",
  not_found: "no such agent",
};

/** Why a recipient wasn't sent to, in a few words: "terminated", else the server's sentence. */
export const refusedBecause = (r: {
  code?: RefusalCode | undefined;
  reason?: string | undefined;
}) => (r.code && WHY[r.code]) ?? (r.reason?.replace(/\.$/, "") || "refused");

/** A result names its recipient as a mention, `<@ref|handle>` (the label as of the send). */
export const handleOfResult = (to: string) => whoHandle(to).toLowerCase();

/** Whether a result is for the chat's agent: its mention names the agent's ref. */
export const isResultFor = (to: string, agentRef: string) => refOfWho(to) === agentRef;
