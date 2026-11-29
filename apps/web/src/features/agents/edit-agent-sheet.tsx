import {
  type AgentSummary,
  ApiError,
  type CreateAgentBody,
  type PatchAgentBody,
} from "@open-factory/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { MentionTextarea } from "@/components/composer/mention-field";
import { ErrorLine } from "@/components/error-line";
import { FieldShell } from "@/components/field-shell";
import { FormField } from "@/components/form-field";
import { InlineOutcome } from "@/components/inline-outcome";
import { Button } from "@/components/ui/button";
import { SheetBody, SheetClose, SheetDescription, SheetFooter } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { notify } from "@/components/ui/toaster";
import { AddressLine } from "@/features/agents/address-line";
import { useAgentFormState } from "@/features/agents/agent-form-state";
import { agentsListQueryOptions, updateAgent } from "@/features/agents/api";
import { ColourField } from "@/features/agents/identity/colour-field";
import { restoreAgent } from "@/features/agents/lifecycle";
import { MANAGE_ORG_HELP } from "@/features/agents/manage-org-help";
import { ManagerCombobox } from "@/features/agents/manager-combobox";
import { NO_AGENT_LINE } from "@/features/config/messages";
import { inboxQueryKey } from "@/features/inbox/api";
import { FIELD_MENTION_NOTE, useMentionSource } from "@/features/mentions/mention-source";
import { undoRename } from "@/features/profile/api";
import { agentDetailQueryOptions } from "@/features/session/api";
import { BodySkeleton } from "@/features/sheets/body-skeleton";
import { clearDraft, clearDraftIf, draftGeneration, peekDraft } from "@/features/sheets/drafts";
import { SheetFormFooter } from "@/features/sheets/form-footer";
import type { BodyProps } from "@/features/sheets/sheet-bodies";
import { closeSheet, getSheetState, openSheet } from "@/features/sheets/sheet-store";
import { isMobileNow } from "@/hooks/use-mobile";
import { FORM_MSG } from "@/lib/form-messages.ts";

type Spec = { kind: "edit-agent"; agentRef: string; at?: string };

const andList = (items: string[]) =>
  items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
/** A process is running, so a save that changes anything restarts it when idle (the server restarts on every field). */
const isRunning = (a: AgentSummary) => a.status === "working" || a.status === "idle";
/** The pages that show an agent's name in their header: a save from over one needs no toast for it. */
const AGENT_PAGES = (agentRef: string) => [
  `/agents/${agentRef}/chat`,
  `/agents/${agentRef}/session`,
];
const SHEET_CONTENT = "[data-slot=sheet-content], [data-slot=drawer-content]";

/** "@handle", wrapping, never truncated. */
function Description({ agent }: { agent: AgentSummary }) {
  return (
    <SheetDescription className="px-4 pt-3 [overflow-wrap:anywhere]">
      <span className="font-mono text-foreground">@{agent.handle}</span>
    </SheetDescription>
  );
}

/** A state with no form: its line, and Close. */
function Plain({ agent, children }: { agent?: AgentSummary; children: ReactNode }) {
  return (
    <>
      {agent && <Description agent={agent} />}
      <SheetBody className="grid content-start justify-items-start gap-3 text-sm">
        {children}
      </SheetBody>
      <SheetFooter>
        <SheetClose asChild>
          <Button type="button" variant="ghost">
            Close
          </Button>
        </SheetClose>
      </SheetFooter>
    </>
  );
}

/** "This agent is archived." with Restore (§6.5): the button stays on screen, so its outcome is inline. Success
 *  refetches the agent and the sheet turns into the form, with any draft. */
function Archived({ agent }: { agent: AgentSummary }) {
  const qc = useQueryClient();
  const busy = useRef(false);
  const [outcome, setOutcome] = useState<{ tone: "pending" | "error"; text: string }>();
  async function restore() {
    if (busy.current) return;
    busy.current = true;
    setOutcome({ tone: "pending", text: `Restoring @${agent.handle}…` });
    const failed = await restoreAgent(agent, qc, { inline: true });
    busy.current = false;
    setOutcome(failed ? { tone: "error", text: failed } : undefined);
  }
  return (
    <Plain agent={agent}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <p>This agent is archived.</p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-disabled={outcome?.tone === "pending" || undefined}
          onClick={() => void restore()}
        >
          Restore
        </Button>
      </div>
      <InlineOutcome tone={outcome?.tone}>{outcome?.text}</InlineOutcome>
    </Plain>
  );
}

/**
 * The Edit agent sheet body (§6.4): identity only. Credential, projects and the rest of the configuration are edited
 * in Configure, and the runtime is fixed at creation. It follows the agent live: archived, terminated or deleted elsewhere while open,
 * it flips to that state, and the draft (written on every change) is kept for when the form comes back.
 */
export default function EditAgentSheet(props: BodyProps<Spec>) {
  const { agentRef } = props.spec;
  const { data, error, refetch } = useQuery(agentDetailQueryOptions(agentRef));
  const agent = data?.agent;
  if (error instanceof ApiError && error.code === "agent_not_found")
    return <Plain>{NO_AGENT_LINE}</Plain>;
  if (!agent) {
    if (error)
      return (
        <Plain>
          <ErrorLine text="Couldn't load this agent." onRetry={() => void refetch()} />
        </Plain>
      );
    return <BodySkeleton kind="edit-agent" />;
  }
  if (agent.kind === "ephemeral")
    return <Plain agent={agent}>Spawned agents can't be edited.</Plain>;
  if (agent.status === "terminated") return <Plain agent={agent}>This agent is terminated.</Plain>;
  if (agent.archivedAt) return <Archived agent={agent} />;
  // A fresh form per open (and per return from a state above), over the agent's draft.
  return <EditAgentForm key={props.sheetId} {...props} agent={agent} />;
}

function EditAgentForm({ spec, sheetId, agent }: BodyProps<Spec> & { agent: AgentSummary }) {
  const qc = useQueryClient();
  const agentRef = agent.ref;
  const draftKey = `edit-agent:${agentRef}` as const;
  const form = useRef<HTMLFormElement>(null);
  const s = useAgentFormState({ mode: "edit", agent, draftKey, form });
  const at = useMentionSource({ note: FIELD_MENTION_NOTE });
  const { shown, errors, set, blur, claim, pending, changes } = s;
  const { staleNotes } = s;
  const activeAgents = useQuery(agentsListQueryOptions("exclude"));

  // Focus on open (and when Restore turns the sheet into the form): phones the drawer content, desktop Display name.
  // Not when focus is already somewhere in the sheet (the form came back while the user was on Close). Once, on mount.
  useEffect(() => {
    const el = form.current;
    const content = el?.closest<HTMLElement>(SHEET_CONTENT);
    const at = document.activeElement;
    // The host parks focus on the panel itself until the body mounts; only focus elsewhere inside it is kept.
    if (!el || (at && at !== content && content?.contains(at))) return;
    if (isMobileNow()) content?.focus({ preventScroll: true });
    else el.querySelector<HTMLElement>("#field-displayName")?.focus({ preventScroll: true });
  }, []);

  // Who can manage: persistent agents other than this one and everything under it (picking one would make a cycle).
  // The excluded refs, joined: a status frame rebuilds the list but not this key, so `canManage` keeps its identity.
  const excludedKey = useMemo(() => {
    const list = activeAgents.data ?? [];
    const excluded = new Set<string>([agentRef]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const a of list) {
        if (a.reportsTo.kind === "agent" && excluded.has(a.reportsTo.ref) && !excluded.has(a.ref)) {
          excluded.add(a.ref);
          grew = true;
        }
      }
    }
    return [...excluded].sort().join("\n");
  }, [activeAgents.data, agentRef]);
  const canManage = useMemo(() => {
    const excluded = new Set(excludedKey.split("\n"));
    return (agentRef: string) => !excluded.has(agentRef);
  }, [excludedKey]);

  const running = isRunning(agent);
  // A display name or description change also restarts the agent's live direct reports (their prompt names their
  // manager); only the running ones restart anything.
  const runningReports = (activeAgents.data ?? [])
    .filter((a) => a.reportsTo.kind === "agent" && a.reportsTo.ref === agentRef && isRunning(a))
    .map((a) => `@${a.handle}`);
  // A colour change is identity only: it never restarts the agent (spec §11).
  const restartFields = changes.filter((f) => f !== "color");
  const selfRestarts = running && restartFields.length > 0;
  const reportsRestart =
    runningReports.length > 0 && changes.some((f) => f === "displayName" || f === "description");
  // One short line on the reserved outcome line (§8); the detail is the static help below, which no edit changes.
  const restartNotice = selfRestarts
    ? reportsRestart
      ? FORM_MSG.restartsBoth
      : FORM_MSG.restartsSelf
    : reportsRestart
      ? FORM_MSG.restartsReports
      : undefined;
  const restartHelp = restartHelpText(running, runningReports);

  // The form is gone while the sheet shows another state (archived or terminated elsewhere mid-save): a result then
  // has no form to land in, though the sheet is still open.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const stillOpen = () => mounted.current && getSheetState().parent?.id === sheetId;
  async function save(body: CreateAgentBody | PatchAgentBody): Promise<AgentSummary | undefined> {
    // A patch never names a profile; a create body always does.
    if ("profile" in body) return undefined;
    // A late result is judged against what was submitted (the draft now) and the session it was sent in.
    const snapshot = peekDraft(draftKey);
    const generation = draftGeneration();
    const restartsNow = running && restartFields.length > 0;
    const nameOnly = onlyDisplayName(body);
    let saved: AgentSummary;
    try {
      saved = await updateAgent(agentRef, body);
    } catch (err) {
      // Dismissed (or the form replaced by another state) while saving: the error has no form to land in. The draft
      // is kept for "Open form".
      if (!stillOpen() && draftGeneration() === generation)
        notify({
          text: `Couldn't save @${agent.handle}: ${err instanceof ApiError ? err.message : "can't reach the server."}`,
          action: { label: "Open form", run: () => openSheet({ kind: "edit-agent", agentRef }) },
        });
      throw err;
    }
    // Nothing is written back after a sign-out: the result belongs to the old session.
    if (draftGeneration() !== generation) return undefined;
    // The response is the saved agent: show it now; the lists and the detail's queue catch up in the background.
    qc.setQueryData(agentDetailQueryOptions(agentRef).queryKey, (d) =>
      d ? { ...d, agent: saved } : d,
    );
    void qc.invalidateQueries({ queryKey: ["agents"] });
    void qc.invalidateQueries({ queryKey: ["agent", agentRef] });
    // The Inbox chat rows carry the agent's colour.
    void qc.invalidateQueries({ queryKey: inboxQueryKey });
    const late = !stillOpen();
    // Late: dismissed, or the sheet now shows another state the user is reading; it stays. A late success clears the
    // draft only if it still holds what was sent; this agent's Edit reopened on those untouched values closes. Edits
    // made since are kept.
    if (!late) {
      clearDraft(draftKey);
      closeSheet();
    } else if (clearDraftIf(draftKey, snapshot)) {
      const parent = getSheetState().parent;
      if (parent?.kind === "edit-agent" && parent.agentRef === agentRef && parent.id !== sheetId)
        closeSheet();
    }
    // A rename is announced wherever the user is, with the way back; the sheet already closed.
    const renamed = body.handle !== undefined && body.handle !== agent.handle;
    if (renamed)
      notify({
        text: `@${agent.handle} is now @${saved.handle}${saved.restartPending || restartsNow ? ". Restarts when idle." : ""}`,
        undo: () => undoRename(agent.handle, (handle) => updateAgent(agentRef, { handle })),
      });
    // Silent only when the session under the sheet already shows the result (its header shows the name).
    else if (saved.restartPending || restartsNow)
      notify({ text: `Saved @${agent.handle}. Restarts when idle.` });
    else if (late || !AGENT_PAGES(agentRef).includes(spec.at ?? "") || !nameOnly)
      notify({ text: `Saved @${agent.handle}.` });
    return saved;
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    void s.submit(save);
  }

  return (
    <form ref={form} onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
      <Description agent={agent} />
      <SheetBody className="field-stack">
        <fieldset disabled={pending} className="field-stack">
          <legend className="sr-only">Edit agent</legend>
          <FormField
            name="displayName"
            label="Display name"
            error={errors.displayName}
            value={shown.displayName}
            onChange={(e) => set("displayName", e.target.value)}
            onFocus={() => claim("displayName")}
            onBlur={(e) => blur("displayName", e)}
            autoComplete="off"
          />
          <AddressLine
            name={shown.displayName}
            handle={shown.handle}
            handleTouched
            agentRef={agentRef}
            avatar={{ avatarVersion: agent.avatarVersion, color: shown.color }}
            onHandle={(v) => set("handle", v)}
            onBlur={(e) => blur("handle", e)}
            error={errors.handle}
          />
          <ColourField
            agentRef={agentRef}
            value={shown.color}
            onChange={(c) => set("color", c)}
            avatarVersion={agent.avatarVersion}
            error={errors.color}
          />
          <FieldShell
            name="reportsTo"
            label="Manager"
            error={errors.reportsTo}
            help={staleNotes.reportsTo}
          >
            {(a) => (
              <ManagerCombobox
                id={a.id}
                aria-label="Manager"
                canManage={canManage}
                value={shown.reportsTo}
                aria-invalid={a.invalid || undefined}
                aria-describedby={a.describedBy}
                onValueChange={(v) => set("reportsTo", v)}
              />
            )}
          </FieldShell>
          <FieldShell name="description" label="Description" error={errors.description}>
            {(a) => (
              <MentionTextarea
                id={a.id}
                name="description"
                rows={3}
                data-vaul-no-drag=""
                source={at}
                aria-invalid={a.invalid || undefined}
                aria-describedby={a.describedBy}
                value={shown.description}
                onValueChange={(next) => set("description", next)}
                onFocus={() => claim("description")}
                onBlur={(e) => blur("description", e)}
              />
            )}
          </FieldShell>
          <FieldShell name="manageOrg" label="Can manage the org" help={MANAGE_ORG_HELP}>
            {(a) => (
              <Switch
                id={a.id}
                className="justify-self-start"
                checked={shown.manageOrg}
                aria-describedby={a.describedBy}
                onCheckedChange={(v) => set("manageOrg", v)}
              />
            )}
          </FieldShell>
        </fieldset>
        {restartHelp && (
          <p className="text-[0.8125rem] leading-[1.125rem] text-muted-foreground">{restartHelp}</p>
        )}
      </SheetBody>
      <SheetFormFooter
        submitLabel="Save changes"
        pendingLabel="Saving…"
        pending={pending}
        restored={s.restored}
        onDiscard={s.discard}
        submitClassName="min-w-32"
        outcome={{ ...s.outcome, notice: restartNotice }}
      />
    </form>
  );
}

/** What a save restarts, from stable data only (never the edit), so it never appears or changes as the user types. */
function restartHelpText(running: boolean, reports: string[]) {
  const parts: string[] = [];
  if (running)
    parts.push(
      "A running agent restarts when idle to apply a change. Crons it set in this session stop.",
    );
  if (reports.length > 0) {
    const who =
      reports.length === 1
        ? `Its direct report ${reports[0]} restarts`
        : `Its direct reports ${andList(reports)} restart`;
    parts.push(
      running
        ? `${who} too when a name or description changes.`
        : `${who} when idle if a name or description changes.`,
    );
  }
  return parts.length > 0 ? parts.join(" ") : undefined;
}

/** Only the display name changes: the header of the agent's own session already shows it. */
function onlyDisplayName(body: PatchAgentBody) {
  return (
    body.displayName !== undefined &&
    body.description === undefined &&
    body.reportsTo === undefined &&
    body.manageOrg === undefined
  );
}
