import type { LayerSource } from "@open-factory/shared";
import { ChevronRight } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { cn } from "@/lib/utils";

/** A layer's name in prose (spec §13.0): "default kit", "kit github", or the form's own group ("this agent"). */
export function sourceName(s: LayerSource, ownGroup: string): string {
  if (s.kind === "default") return "default kit";
  if (s.kind === "kit") return `kit ${s.name}`;
  return ownGroup.toLowerCase();
}

/** "overrides kit github", "overrides default kit", or "overrides 2 kits". */
export function overridesPhrase(sources: readonly LayerSource[]): string {
  const [only] = sources;
  return sources.length === 1 && only
    ? `overrides ${sourceName(only, "")}`
    : `overrides ${sources.length} kits`;
}

/** The add rows' note when a name is already set upstream (spec §13.0): "Overrides kit github." */
export function overridesNote(sources: readonly LayerSource[]): string {
  const p = overridesPhrase(sources);
  return `${p.charAt(0).toUpperCase()}${p.slice(1)}.`;
}

/** One overridden layer as the disclosure lists it: its source, and its value described (never a secret's value). */
export type OverriddenLine = { source: LayerSource; value: ReactNode };

/**
 * A row's line 2 (spec §13.0 "Collisions are information, not warnings"): the source, then, when the value overrides
 * earlier layers, a disclosure "overrides kit github ▸" (or "overrides 2 kits ▸") listing each overridden layer on one
 * line. One chevron that turns only on its own click; the content is not animated; no colour. Its open state belongs to
 * this row alone.
 */
export function OverrideDisclosure({
  subject,
  source,
  sourceLabel,
  ownGroup,
  overridden,
}: {
  /** The row's key: the accessible name starts with it. */
  subject: string;
  source: LayerSource;
  /** The visible source (a kit name links to the kit); its words are `sourceName(source)`. */
  sourceLabel: ReactNode;
  ownGroup: string;
  /** Oldest first, as the view lists them. */
  overridden: readonly OverriddenLine[];
}) {
  const [open, setOpen] = useState(false);
  // Set by a click, so the chevron turns only on its own click (never on a re-render).
  const [turned, setTurned] = useState(false);
  const panelId = useId();
  const phrase = overridesPhrase(overridden.map((o) => o.source));
  return (
    <div className="grid min-w-0 gap-0.5 text-[0.8125rem] text-muted-foreground">
      <p data-source-line="" className="[overflow-wrap:anywhere]">
        {sourceLabel}
        {overridden.length > 0 ? (
          <>
            {" · "}
            <button
              type="button"
              aria-expanded={open}
              aria-controls={open ? panelId : undefined}
              aria-label={`${subject}, from ${sourceName(source, ownGroup)}, ${phrase}`}
              className="inline-flex items-center gap-0.5 rounded-sm text-left underline-offset-4 hover:underline"
              onClick={() => {
                setTurned(true);
                setOpen((o) => !o);
              }}
            >
              {phrase}
              <ChevronRight
                aria-hidden="true"
                className={cn(
                  "size-3.5 shrink-0",
                  turned && "motion-safe:transition-transform motion-safe:duration-150",
                  open && "rotate-90",
                )}
              />
            </button>
          </>
        ) : null}
      </p>
      {open ? (
        <ul id={panelId} className="grid gap-0.5">
          {overridden.map((o) => (
            <li
              key={o.source.kind === "kit" ? `kit:${o.source.name}` : o.source.kind}
              className="[overflow-wrap:anywhere]"
            >
              {sourceName(o.source, ownGroup)}
              {o.value === null ? null : <> · {o.value}</>}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
