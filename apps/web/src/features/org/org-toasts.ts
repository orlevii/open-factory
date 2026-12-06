import type { ServerMessage } from "@open-factory/shared";
import type { notify } from "@/components/ui/toaster";

export type OrgActionFrame = Extract<ServerMessage, { type: "org_action" }>;

/** A burst of one actor's same action becomes one toast: the window opens at its first frame and is not extended. */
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

/**
 * Toasts for what agents did to the org (spec §8.3; the frame names the actor and an agent by ref). One toast per (actor, action) window: "@hr created @dev" for one
 * subject, "@hr created 3 agents" for several. `dispose` clears every pending window.
 */
const subjectName = (handle: string | undefined) => (handle ? `@${handle}` : "an agent");

export function createOrgToasts(d: {
  notify: typeof notify;
  navigate: (to: string) => void;
  /** The current handle of a ref a frame names, if the principals cache knows it. */
  handleOf: (ref: string) => string | undefined;
}) {
  const pending = new Map<string, Pending>();

  function show({ frame, count }: Pending) {
    const profile = frame.action === "profile_created";
    const verb = VERB[frame.action];
    const byHandle = d.handleOf(frame.by);
    const by = byHandle ? `@${byHandle}` : "An agent";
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

  return {
    onOrgAction(frame: OrgActionFrame) {
      // Only the four kinds toast for now; a Chief of Staff's owner's toasts for its other verbs come in A4.4.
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
    },
  };
}
