import type { ChatPage } from "@open-factory/shared";
import { useId } from "react";
import { fillComposer } from "@/features/session/session-commands";

type Starter = { title: string; line: string; prompt: string };

const HAND: Starter = {
  title: "Hand me one thing",
  line: "Give it a first real task and watch it run.",
  // Ends with a space: the caret waits after it for the thing.
  prompt: "Here's something I'd like you to take off my plate: ",
};
const DAILY: Starter = {
  title: "Schedule a daily summary",
  line: "Every morning, a short note on what your agents did.",
  prompt: "Every weekday at 9:00, send me a short summary of what my agents did and what needs me.",
};

/** Design §5.2: the first human's rows and an invited human's, which differ only in the first. */
export const STARTERS: Record<NonNullable<ChatPage["starters"]>, readonly Starter[]> = {
  first: [
    {
      title: "Build my team",
      line: "Tell it about your work; it proposes the agents and profiles.",
      prompt:
        "Help me build my team. Ask me about my work first, then propose the agents and profiles we need.",
    },
    HAND,
    DAILY,
  ],
  invited: [
    {
      title: "Who's here",
      line: "See what everyone is working on.",
      prompt: "Who's here, and what is each of them working on right now?",
    },
    HAND,
    DAILY,
  ],
};

/**
 * The Chief of Staff's starter rows under its welcome (spec §8, design §5.2): plain rows in the message-body column.
 * A click or Enter fills the composer (on a new line after a draft) and focuses it, in the same event so iOS raises
 * the keyboard; it never sends.
 */
export function StarterRows({
  agentRef,
  variant,
}: {
  agentRef: string;
  variant: NonNullable<ChatPage["starters"]>;
}) {
  const id = useId();
  return (
    <ul data-starter-rows className="mt-3 max-w-[32rem] divide-y divide-border pl-8">
      {STARTERS[variant].map((s, i) => (
        <li key={s.title}>
          <button
            type="button"
            aria-labelledby={`${id}-${i}-title`}
            aria-describedby={`${id}-${i}`}
            onClick={() => fillComposer(agentRef, s.prompt)}
            // Pulled out by its own padding: the text sits on the message body's edge and the hover fill bleeds past it.
            className="of-row -mx-2 flex min-h-14 w-[calc(100%+1rem)] flex-col justify-center gap-0.5 rounded-sm px-2 py-2 text-left"
          >
            <span id={`${id}-${i}-title`} className="text-sm font-medium">
              {s.title}
            </span>
            <span id={`${id}-${i}`} className="text-[0.8125rem] text-muted-foreground">
              {s.line}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
