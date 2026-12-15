import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { createContext, type ReactNode, use, useEffect, useId, useRef, useState } from "react";
import { InlineOutcome } from "@/components/inline-outcome";
import { Button } from "@/components/ui/button";
import { type AgentKey, restoreAgent } from "@/features/agents/lifecycle";
import { ENDED_NOTICE, restoringText } from "@/features/sessions/copy";
import { takeRestoreFocus } from "@/features/sessions/restore-focus";

const COMPOSER_INPUT = '#composer [role="combobox"], #composer textarea';

/** Focuses the composer once it mounts (it replaces the notice after the agent's refetch); gives up
 *  after a few seconds, or as soon as focus lands somewhere else. */
function focusComposerWhenReady(from: Element | null) {
  const find = () => document.querySelector<HTMLElement>(COMPOSER_INPUT);
  const now = find();
  if (now) return now.focus();
  const stop = () => {
    observer.disconnect();
    clearTimeout(timer);
  };
  const observer = new MutationObserver(() => {
    const active = document.activeElement;
    if (active && active !== document.body && active !== from) return stop();
    const el = find();
    if (el) {
      stop();
      el.focus();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  const timer = setTimeout(stop, 5000);
}

type Outcome = { tone: "pending" | "error"; text: string } | undefined;
type Ctx = {
  agent: AgentKey;
  outcome: Outcome;
  /** How many restores were refused because the parent is archived (a race with the page's own copy of the session). */
  refusals: number;
  restore: () => void;
};
const NoticeContext = createContext<Ctx | null>(null);
function useNotice(): Ctx {
  const ctx = use(NoticeContext);
  if (!ctx) throw new Error("ArchivedNotice parts render inside ArchivedNotice.Root");
  return ctx;
}

/**
 * The archived notice, where the composer would be (U4 §6.5), as parts: `Root` is the box and the outcome line (it owns
 * the request, the in-flight guard and the focus handoff), `Text` the sentence(s), `Restore` the button. The button stays on
 * screen, so the outcome is inline, not a toast; a success swaps the notice for the composer.
 */
function Root({
  agent,
  onRestored,
  children,
}: {
  agent: AgentKey;
  /** For a view that holds its own copy of the agent (the session), to pick up the restored one. */
  onRestored?: () => void;
  children: ReactNode;
}) {
  const qc = useQueryClient();
  const busy = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const [outcome, setOutcome] = useState<Outcome>();
  const [refusals, setRefusals] = useState(0);
  async function restore() {
    if (busy.current) return;
    busy.current = true;
    setOutcome({ tone: "pending", text: restoringText(agent.handle) });
    // The Restore button goes away with the notice: focus follows to the composer that replaces it,
    // unless the user has moved on meanwhile.
    const active = document.activeElement;
    const held = () =>
      !document.activeElement ||
      document.activeElement === document.body ||
      document.activeElement === active ||
      !!box.current?.contains(document.activeElement);
    let refused = false;
    const failed = await restoreAgent(agent, qc, {
      inline: true,
      onChanged: onRestored,
      onParentArchived: () => {
        refused = true;
        setRefusals((n) => n + 1);
      },
    });
    busy.current = false;
    // A refusal by the parent is said by the Restore part's own line, not as a failure.
    setOutcome(failed && !refused ? { tone: "error", text: failed } : undefined);
    if (!failed && held()) focusComposerWhenReady(active);
  }
  return (
    <NoticeContext
      value={{
        agent,
        outcome,
        refusals,
        restore: () => void restore(),
      }}
    >
      <div ref={box} className="grid shrink-0 gap-1 border-t border-border px-4 py-3 md:px-6">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">{children}</div>
        <InlineOutcome tone={outcome?.tone}>{outcome?.text}</InlineOutcome>
      </div>
    </NoticeContext>
  );
}

function Text({ children }: { children: ReactNode }) {
  // `pr-2` gives back what Restore's pulled-out padding takes when the two share a line.
  return <p className="pr-2 text-sm text-muted-foreground">{children}</p>;
}

/**
 * The Restore button. With a `parent` that is archived (or found archived by the request) it is disabled-shaped, sends
 * nothing, and "Restore @parent first." beside it links to the parent's Chat. Takes focus when it mounts right after an
 * End (design §5.2).
 */
function Restore({ parent }: { parent?: { ref: string; handle: string; archived: boolean } }) {
  const { agent, outcome, refusals, restore } = useNotice();
  const reasonId = useId();
  // A refusal holds until the parent's state changes under the page (restored or archived again elsewhere): from
  // then, only a later refusal counts. Kept as the parent's state and the refusals seen at its last change, adjusted
  // while rendering, so nothing resets after the fact.
  const parentArchived = parent?.archived;
  const [seen, setSeen] = useState({ parentArchived, refusals: 0 });
  if (seen.parentArchived !== parentArchived) setSeen({ parentArchived, refusals });
  const parentRefused = refusals > seen.refusals;
  const blocked = parent !== undefined && (parent.archived || parentRefused);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (takeRestoreFocus(agent.ref)) button.current?.focus();
  }, [agent.ref]);
  return (
    <>
      <Button
        ref={button}
        type="button"
        variant="ghost"
        size="sm"
        // Its label lines up with the notice's text when it starts a line (S9), as other inline ghost links do.
        className="-ml-2.5"
        aria-disabled={blocked || outcome?.tone === "pending" || undefined}
        // The reason is the link beside it: a screen reader hears it with the dimmed button.
        aria-describedby={blocked ? reasonId : undefined}
        onClick={blocked ? undefined : restore}
      >
        Restore
      </Button>
      {blocked && (
        <Link
          id={reasonId}
          to="/agents/$ref/chat"
          params={{ ref: parent.ref }}
          // An inline link (DESIGN "Markdown" links): underlined at the text colour's 40%, signal on hover.
          className="text-sm text-foreground underline decoration-foreground/40 underline-offset-2 hover:decoration-signal"
        >
          {ENDED_NOTICE.restoreFirst(parent.handle)}
        </Link>
      )}
    </>
  );
}

export const ArchivedNotice = { Root, Text, Restore };

/** An agent's archived notice: "This agent is archived. Restore it to send messages." and Restore. */
export function AgentArchivedNotice({
  agent,
  onRestored,
}: {
  agent: AgentKey;
  onRestored?: () => void;
}) {
  return (
    <ArchivedNotice.Root agent={agent} onRestored={onRestored}>
      <ArchivedNotice.Text>
        This agent is archived. Restore it to send messages.
      </ArchivedNotice.Text>
      <ArchivedNotice.Restore />
    </ArchivedNotice.Root>
  );
}
