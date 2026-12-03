import { useViewport } from "./viewport-context";

/** Where Learn more goes: the Viewports section of the self-hosting docs (its limits, D15). */
export const VIEWPORT_DOCS_URL =
  "https://github.com/orlevii/open-factory/blob/main/docs/self-hosting.md#viewports";

/** The help line (D15): the browser keeps what you sign in to, so only sign in for agents you trust. */
export function HelpLine() {
  const { meta } = useViewport();
  const name = meta.agent.name || meta.agent.ref;
  return (
    <p className="text-[0.8125rem] text-muted-foreground">
      {`${name} keeps this browser, and anything you sign in to, after you hand back. Only sign in for agents you trust. `}
      <a
        href={VIEWPORT_DOCS_URL}
        target="_blank"
        rel="noreferrer"
        aria-label="Learn more about sharing a browser"
        className="text-foreground underline decoration-foreground/40 underline-offset-2 hover:decoration-signal"
      >
        Learn more
      </a>
    </p>
  );
}
