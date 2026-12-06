import type { ServerMessage } from "@open-factory/shared";
import type { notify } from "@/components/ui/toaster";
import { ACTION_COPY, lowerFirst, subjectPath } from "@/features/chat/action-copy";

export type OrgActionFrame = Extract<ServerMessage, { type: "org_action" }>;

/**
 * A burst of one actor's same action becomes one toast: the window opens at its first frame and is not extended. Your
 * own Chief of Staff's turn waits as long before its first toast, so the principals cache knows whom it names.
 */
const WINDOW_MS = 2000;

const VERB = {
  agent_created: "created",
  agent_archived: "archived",
  agent_unarchived: "unarchived",
  profile_created: "created",
} as const;

type ToastedFrame = OrgActionFrame & { action: keyof typeof VERB };
const isToasted = (f: OrgActionFrame): f is ToastedFrame => Object.hasOwn(VERB, f.action);

type Pending = { frame: ToastedFrame; count: number; timer: ReturnType<typeof setTimeout> };

/** Your own Chief of Staff's turn: one toast, updated in place (its id) while the turn runs. */
type Turn = {
  turnKey: string | null;
  id: string;
  first: OrgActionFrame;
  count: number;
  shown: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
};

/** Your own Chief of Staff as the toasts need it. `turnKey` names the turn it is running (null when not known). */
export type OwnChief = { displayName: string; turnKey: string | null };

/**
 * Toasts for what agents did to the org (I7 §8.3, spec §6.3; a frame names the actor and an agent by ref):
 * - a plain agent: one toast per (actor, action) window, "@hr created @dev" for one subject, "@hr created 3 agents"
 *   for several;
 * - another human's Chief of Staff: the same four kinds under its owner label ("Or's Chief of Staff created @dev"),
 *   never its handle;
 * - your own Chief of Staff: one toast per turn with a stable id, updated in place: "<display name> created @dev",
 *   then "<display name> made 6 changes" with Open chat. None while its chat is open (its rows are the feedback).
 * Open goes to the subject, or to the list (to the chat for your own one's burst), never to another's Chief of Staff.
 * `dispose` clears every pending window.
 */
const subjectName = (handle: string | undefined) => (handle ? `@${handle}` : "an agent");

export function createOrgToasts(d: {
  notify: typeof notify;
  navigate: (to: string) => void;
  /** The current handle of a ref a frame names, if the principals cache knows it. */
  handleOf: (ref: string) => string | undefined;
  /** The signed-in human's own Chief of Staff, when `ref` is it. */
  ownChief?: (ref: string) => OwnChief | undefined;
  /** Another human's Chief of Staff's owner label ("Or's Chief of Staff"), when `ref` is one. */
  ownerLabelOf?: (ref: string) => string | undefined;
  /** Whether that agent's chat is on screen. */
  chatOpen?: (ref: string) => boolean;
}) {
  const pending = new Map<string, Pending>();
  const turns = new Map<string, Turn>();
  let seq = 0;

  function show({ frame, count }: Pending) {
    const profile = frame.action === "profile_created";
    const verb = VERB[frame.action];
    const label = d.ownerLabelOf?.(frame.by);
    const byHandle = d.handleOf(frame.by);
    const by = label ?? (byHandle ? `@${byHandle}` : "An agent");
    if (count === 1) {
      d.notify({
        text: profile
          ? `${by} ${verb} profile ${frame.subject}`
          : `${by} ${verb} ${subjectName(d.handleOf(frame.subject))}`,
        action: {
          label: "Open",
          run: () =>
            d.navigate(profile ? `/profiles/${frame.subject}` : `/agents/${frame.subject}/chat`),
        },
      });
      return;
    }
    d.notify({
      text: `${by} ${verb} ${count} ${profile ? "profiles" : "agents"}`,
      action: { label: "Open", run: () => d.navigate(profile ? "/profiles" : "/agents") },
    });
  }

  /** One change of your own Chief of Staff, from the frame alone: "created @dev", "moved T-12". */
  function oneChange(f: OrgActionFrame): string {
    const c = ACTION_COPY[f.action];
    const did = f.action === "agent_created" ? "created" : lowerFirst(c.did);
    const subject =
      c.shown ?? (f.subjectKind === "agent" ? subjectName(d.handleOf(f.subject)) : f.subject);
    return subject ? `${did} ${subject}` : did;
  }

  function showTurn(t: Turn, chief: OwnChief) {
    t.shown = true;
    const chat = `/agents/${t.first.by}/chat`;
    d.notify(
      t.count === 1
        ? {
            id: t.id,
            text: `${chief.displayName} ${oneChange(t.first)}`,
            action: {
              label: "Open",
              run: () => d.navigate(subjectPath(t.first.subjectKind, t.first.subject)),
            },
          }
        : {
            id: t.id,
            text: `${chief.displayName} made ${t.count} changes`,
            action: { label: "Open chat", run: () => d.navigate(chat) },
          },
    );
  }

  function onOwnChief(frame: OrgActionFrame, chief: OwnChief) {
    if (d.chatOpen?.(frame.by)) return;
    const open = turns.get(frame.by);
    // A frame whose turn isn't known yet belongs to the turn already counting.
    if (open && (chief.turnKey === null || open.turnKey === chief.turnKey)) {
      open.count += 1;
      if (open.shown) showTurn(open, chief);
      return;
    }
    if (open?.timer) clearTimeout(open.timer);
    seq += 1;
    const t: Turn = {
      turnKey: chief.turnKey,
      id: `org-turn:${frame.by}:${chief.turnKey ?? `#${seq}`}`,
      first: frame,
      count: 1,
      shown: false,
      timer: undefined,
    };
    t.timer = setTimeout(() => {
      t.timer = undefined;
      showTurn(t, d.ownChief?.(frame.by) ?? chief);
    }, WINDOW_MS);
    turns.set(frame.by, t);
  }

  return {
    onOrgAction(frame: OrgActionFrame) {
      const chief = d.ownChief?.(frame.by);
      if (chief) return onOwnChief(frame, chief);
      if (!isToasted(frame)) return;
      const key = `${frame.by}\n${frame.action}`;
      const open = pending.get(key);
      if (open) {
        open.count += 1;
        return;
      }
      const entry: Pending = {
        frame,
        count: 1,
        timer: setTimeout(() => {
          pending.delete(key);
          show(entry);
        }, WINDOW_MS),
      };
      pending.set(key, entry);
    },
    dispose() {
      for (const p of pending.values()) clearTimeout(p.timer);
      pending.clear();
      for (const t of turns.values()) if (t.timer) clearTimeout(t.timer);
      turns.clear();
    },
  };
}
