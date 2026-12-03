import { ChevronRight } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { UntrustedCode } from "@/components/untrusted-text";
import { runInstant } from "@/lib/run-instant";

const LINE =
  "flex items-start gap-1.5 text-[0.8125rem] leading-[1.125rem] text-muted-foreground [&_svg]:size-3.5 [&_svg]:shrink-0 [&>svg]:mt-0.5";

/** A 13px muted line with an optional icon; with `detail` it expands to show it in a code plate. */
export function QuietLine({
  icon,
  children,
  detail,
  plain = false,
  rowProps,
}: {
  icon?: ReactNode;
  children: ReactNode;
  detail?: string;
  /** The detail as unboxed mono text (a notice payload's look), not a bordered plate. */
  plain?: boolean;
  rowProps?: Record<string, unknown>;
}) {
  const content = (
    <>
      {icon}
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </>
  );
  if (!detail)
    return (
      <p {...rowProps} className={LINE}>
        {content}
      </p>
    );
  return (
    <details className="group">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a <summary> is the native disclosure button. */}
      <summary
        {...rowProps}
        onClick={instantOnKeyboard}
        className={`${LINE} cursor-pointer list-none`}
      >
        <ChevronRight
          aria-hidden="true"
          className="size-3.5 shrink-0 transition-transform duration-150 ease-(--ease-out) group-open:rotate-90 motion-reduce:transition-none"
        />
        {content}
      </summary>
      {plain ? (
        <div className="mt-1 pl-6">
          <UntrustedCode text={detail} />
        </div>
      ) : (
        <CodePlate>{detail}</CodePlate>
      )}
    </details>
  );
}

/**
 * A <summary> click handler: a keyboard toggle (Enter/Space, click detail 0) opens without the chevron's
 * transition. The <details> toggles as the click's default action, right after this handler, so the
 * open state lands inside the instant frames.
 */
export function instantOnKeyboard(e: MouseEvent) {
  if (e.detail === 0) runInstant(() => {});
}

/** Code-styled plate for tool input/output, summaries and stderr: capped at 24rem with its own scroll. */
export function CodePlate({ children }: { children: ReactNode }) {
  return (
    <pre className="mt-1 max-h-96 overflow-auto rounded-md border border-code-border bg-code p-2 font-mono text-[0.8125rem] leading-[1.125rem] whitespace-pre-wrap [overflow-wrap:anywhere]">
      {children}
    </pre>
  );
}
