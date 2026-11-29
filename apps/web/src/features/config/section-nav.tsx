import { useCallback, useEffect, useRef, useState } from "react";
import { IssueIcon } from "@/components/code-editor/issue-list";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { arrive, useArrivalTint } from "@/lib/use-arrival";
import { CONFIG_PAGE_COPY } from "./messages";
import { CONFIG_SECTIONS, type SectionId, type SectionMarks } from "./sections";

/** The name's marks, as the tab Select spells them: "Kits (has errors, unsaved)". */
function marked(title: string, m: SectionMarks[SectionId]): string {
  const marks = [m.error && CONFIG_PAGE_COPY.hasErrors, m.dirty && CONFIG_PAGE_COPY.unsaved]
    .filter(Boolean)
    .join(", ");
  return marks ? `${title} (${marks})` : title;
}

/**
 * The jump state of the Configuration tab: the section jumped to or arrived at (no scroll-spy: scrolling never moves
 * it), a jump that scrolls there and focuses its heading, and the `?section=` arrival, which also tints the section.
 */
export function useSectionJump(initial: SectionId | undefined) {
  const [selected, setSelected] = useState<SectionId | null>(null);
  // The `?section=` arrival's section: the tint is its alone, a later jump to another entry never moves it.
  const [arrivedId, setArrivedId] = useState<SectionId>();
  const tint = useArrivalTint();
  const jump = useCallback((id: SectionId, centre = false) => {
    const el = document.getElementById(id);
    if (!el) return;
    setSelected(id);
    el.scrollIntoView({ block: centre ? "center" : "start" });
    const h = el.querySelector("h2");
    if (h instanceof HTMLElement) arrive(h);
  }, []);
  const { start } = tint;
  const arrivedAt = useRef<SectionId | undefined>(undefined);
  // A link's section: once per value, after the form is mounted (the editor mounts with its data).
  useEffect(() => {
    if (!initial || arrivedAt.current === initial) return;
    arrivedAt.current = initial;
    jump(initial, true);
    setArrivedId(initial);
    start();
  }, [initial, jump, start]);
  return {
    selected,
    jump,
    arrival: { id: arrivedId, arrival: tint.arrival, onArrivedEnd: tint.onArrivedEnd },
  };
}

/**
 * The Configuration tab's jump navigation: a 180px list from 40rem of the page (a container query), a Select above the
 * content below it, the Settings sub-nav's pattern. Each entry shows a dirty dot and an error mark.
 */
export function SectionNav({
  marks,
  selected,
  onJump,
}: {
  marks: SectionMarks;
  selected: SectionId | null;
  onJump: (id: SectionId) => void;
}) {
  return (
    <>
      <nav aria-label="Sections" className="hidden @min-[40rem]:block">
        <ul className="sticky top-4 grid gap-0.5">
          {CONFIG_SECTIONS.map((s) => {
            const m = marks[s.id];
            const current = selected === s.id;
            return (
              <li key={s.id}>
                <button
                  type="button"
                  aria-current={current ? "location" : undefined}
                  onClick={() => onJump(s.id)}
                  className={`flex h-8 w-full items-center gap-1.5 rounded-md px-2.5 text-left text-sm ${
                    current
                      ? "bg-selected font-medium text-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground"
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate">{s.title}</span>
                  {m.error ? (
                    <>
                      <IssueIcon severity="error" />
                      <span className="sr-only">({CONFIG_PAGE_COPY.hasErrors})</span>
                    </>
                  ) : null}
                  {m.dirty ? (
                    <>
                      <span aria-hidden="true" className="size-1.5 rounded-full bg-foreground" />
                      <span className="sr-only">({CONFIG_PAGE_COPY.unsaved})</span>
                    </>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="w-full max-w-60 @min-[40rem]:hidden">
        <Select
          value={selected ?? ""} // After the list has closed, or its close takes the focus back to the trigger.
          onValueChange={(v) => setTimeout(() => onJump(v as SectionId))}
        >
          <SelectTrigger aria-label="Section">
            <SelectValue placeholder="Jump to" />
          </SelectTrigger>
          {/* The pick moves focus to the section's heading: the trigger doesn't take it back. */}
          <SelectContent onCloseAutoFocus={(e) => e.preventDefault()}>
            {CONFIG_SECTIONS.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {marked(s.title, marks[s.id])}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </>
  );
}
