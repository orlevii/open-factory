import { Check, X } from "lucide-react";
import {
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useEffect,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Kbd } from "@/components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Isolated, visibleControls } from "@/components/untrusted-text";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { hostOf } from "./page-url";
import { isEmptySlot, useFrozenList } from "./use-frozen-list";
import { agentName, useViewport, type ViewportTab } from "./viewport-context";

/**
 * The tab row (browser spec §8.4, design B7, B8): not a `tablist`, which can't hold a close button and
 * hides the active state when disabled. Viewers get a list of text; the driver a tab button and a close
 * button per item. On a phone there is no row: the address row ends with the tab count (`PhoneTabs`).
 */

const driving = (s: { you: string; phase: string }) => s.you === "driver" && s.phase === "driving";

/** What a tab is called, as text: its title (controls shown as tokens), else its host, else "New tab". */
function tabName(t: ViewportTab): string {
  return visibleControls(t.title).trim() || hostOf(t.url) || "New tab";
}

/** The tab's words: the title bidi-isolated and cut at the end; the host when it has none; "New tab",
 *  muted, when it has neither (`about:blank`, design N10). */
function TabLabel({ tab }: { tab: ViewportTab }) {
  const title = visibleControls(tab.title).trim();
  const host = hostOf(tab.url);
  return (
    <span className="min-w-0 flex-1 truncate">
      {title ? (
        <Isolated>{title}</Isolated>
      ) : host ? (
        host
      ) : (
        <span className="text-muted-foreground">New tab</span>
      )}
    </span>
  );
}

/** The tooltip's full "title · host" (either alone when the other is missing). */
function TabTip({ tab }: { tab: ViewportTab }) {
  const title = visibleControls(tab.title).trim();
  const host = hostOf(tab.url);
  return (
    <>
      {title && <Isolated>{title}</Isolated>}
      {title && host && " · "}
      {host}
    </>
  );
}

/** The live list rule (design B8): while the pointer or focus is in the row, the tabs keep their places
 *  (`useFrozenList`); the new order applies once both have left. */
function useRowFreeze() {
  const [pointer, setPointer] = useState(false);
  const [focus, setFocus] = useState(false);
  return {
    frozen: pointer || focus,
    handlers: {
      onPointerEnter: () => setPointer(true),
      onPointerLeave: () => setPointer(false),
      onFocus: () => setFocus(true),
      onBlur: (e: FocusEvent<HTMLElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocus(false);
      },
    },
  };
}

/** The active tab scrolls into view at once when it changes; nothing about tabs animates. */
function useActiveInView(active: string | null | undefined) {
  const ref = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (!active) return;
    ref.current
      ?.querySelector('[aria-current="true"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [active]);
  return ref;
}

/** The row's 32px box, its `rule` under it, scrolling sideways when the tabs don't fit at their minimum. */
function TabRowList({
  label,
  listRef,
  className,
  children,
  ...handlers
}: {
  label: string;
  listRef: Ref<HTMLUListElement>;
  className?: string;
  children: ReactNode;
} & ReturnType<typeof useRowFreeze>["handlers"]) {
  return (
    <ul
      ref={listRef}
      aria-label={label}
      className={cn(
        "flex h-[2.0625rem] shrink-0 items-center gap-1 overflow-x-auto overflow-y-hidden border-b border-border px-1 text-[0.8125rem] [scrollbar-width:none]",
        className,
      )}
      {...handlers}
    >
      {children}
    </ul>
  );
}

/** A tab's place: `flex: 1 1 200px`, 96px to 240px. An empty slot (a tab closed while frozen) keeps it. */
const SLOT = "flex h-7 min-w-24 max-w-60 flex-[1_1_200px] items-center";

/** "+N more": the pages past the 50 the row lists, muted text, never a button (design N11). */
function More({ count }: { count: number | undefined }) {
  if (!count) return null;
  return <li className="shrink-0 px-2 text-muted-foreground">{`+${count} more`}</li>;
}

/** Viewers: each tab is text; the active one is current, with the selected fill as its marker. */
export function ViewerTabs() {
  const { state, meta } = useViewport();
  const { frozen, handlers } = useRowFreeze();
  const slots = useFrozenList(state.tabs?.tabs ?? [], frozen);
  const active = state.tabs?.active;
  const listRef = useActiveInView(active);
  return (
    <TabRowList label={`${agentName(meta.agent)}'s tabs`} listRef={listRef} {...handlers}>
      {slots.map((t) =>
        isEmptySlot(t) ? (
          <li key={t.id} aria-hidden="true" className={SLOT} />
        ) : (
          <Tooltip key={t.id}>
            <TooltipTrigger asChild>
              <li
                aria-current={t.id === active ? "true" : undefined}
                className={cn(
                  SLOT,
                  "rounded-md px-2",
                  t.id === active && "bg-selected font-medium",
                )}
              >
                <TabLabel tab={t} />
              </li>
            </TooltipTrigger>
            <TooltipContent className="max-w-sm">
              <TabTip tab={t} />
            </TooltipContent>
          </Tooltip>
        ),
      )}
      <More count={state.tabs?.more} />
    </TabRowList>
  );
}

/**
 * The driver: each tab is a button (Enter or a click brings it to the front) beside its close button
 * (out of the tab order; the Delete key does the same from the tab). The tab buttons are one Tab stop
 * (a roving tabindex: ←/→, Home and End move). The only tab has no close button: absent, not disabled;
 * the server's refusal stays the guard. No "+" (P4).
 */
export function DriverTabs() {
  const { state, actions, meta } = useViewport();
  const { frozen, handlers } = useRowFreeze();
  const tabs = state.tabs?.tabs ?? [];
  const slots = useFrozenList(tabs, frozen);
  const active = state.tabs?.active ?? null;
  const listRef = useActiveInView(active);
  const [focusId, setFocusId] = useState<string | null>(null);
  const ids = slots.filter((t) => !isEmptySlot(t)).map((t) => t.id);
  const stop =
    focusId && ids.includes(focusId) ? focusId : active && ids.includes(active) ? active : ids[0];
  const only = tabs.length === 1 && !state.tabs?.more;
  const button = (id: string) =>
    listRef.current?.querySelector<HTMLButtonElement>(`[data-tab-id="${CSS.escape(id)}"]`);
  // The focused tab closed (its slot emptied or gone): focus stays in the row, on its neighbour.
  const lastIds = useRef(ids);
  useEffect(() => {
    const before = lastIds.current;
    lastIds.current = ids;
    if (!focusId || ids.includes(focusId) || !before.includes(focusId)) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    const at = before.indexOf(focusId);
    const next =
      before.slice(at + 1).find((id) => ids.includes(id)) ??
      before
        .slice(0, at)
        .reverse()
        .find((id) => ids.includes(id));
    if (next) button(next)?.focus();
  });
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, id: string) => {
    const at = ids.indexOf(id);
    const to =
      e.key === "ArrowRight"
        ? ids[Math.min(at + 1, ids.length - 1)]
        : e.key === "ArrowLeft"
          ? ids[Math.max(at - 1, 0)]
          : e.key === "Home"
            ? ids[0]
            : e.key === "End"
              ? ids.at(-1)
              : undefined;
    if (to) {
      e.preventDefault();
      button(to)?.focus();
    } else if (e.key === "Delete") {
      e.preventDefault();
      if (!only) actions.closeTab(id);
    }
  };
  return (
    <TabRowList label={`${agentName(meta.agent)}'s tabs`} listRef={listRef} {...handlers}>
      {slots.map((t) => {
        if (isEmptySlot(t)) return <li key={t.id} aria-hidden="true" className={SLOT} />;
        const current = t.id === active;
        return (
          <li
            key={t.id}
            className={cn(
              SLOT,
              "group/tab rounded-md hover:bg-muted",
              current && "bg-selected font-medium hover:bg-selected",
            )}
          >
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  data-tab-id={t.id}
                  tabIndex={t.id === stop ? 0 : -1}
                  aria-current={current ? "true" : undefined}
                  onFocus={() => setFocusId(t.id)}
                  onKeyDown={(e) => onKeyDown(e, t.id)}
                  onClick={() => actions.activateTab(t.id)}
                  className="flex h-full min-w-0 flex-1 items-center rounded-md px-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <TabLabel tab={t} />
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-sm">
                <TabTip tab={t} />
              </TooltipContent>
            </Tooltip>
            {!only && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    tabIndex={-1}
                    aria-label={`Close tab: ${tabName(t)}`}
                    onClick={() => actions.closeTab(t.id)}
                    className="mr-0.5 shrink-0"
                  >
                    <X aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  Close tab
                  <Kbd keys={["Del"]} />
                </TooltipContent>
              </Tooltip>
            )}
          </li>
        );
      })}
      <More count={state.tabs?.more} />
    </TabRowList>
  );
}

/**
 * The phone's tab count at the end of the address row, hidden with one tab. A viewer's is text; the
 * driver's a 40px ghost button opening the "Tabs" drawer: 44px rows (the title over its muted host, the
 * active one with a check and `aria-current`), each with a 40px × except the only tab. A row press brings
 * its tab to the front and closes the drawer; × closes the tab and keeps the drawer open.
 */
export function PhoneTabs() {
  const { state, actions } = useViewport();
  const [open, setOpen] = useState(false);
  const tabs = state.tabs?.tabs ?? [];
  const total = tabs.length + (state.tabs?.more ?? 0);
  const canDrive = driving(state);
  if (open && !canDrive) setOpen(false);
  const label = `${total} tabs`;
  if (!canDrive)
    return total < 2 ? null : <span className="shrink-0 px-2 text-muted-foreground">{label}</span>;
  // The drawer stays open when a close leaves one tab: only its × goes.
  const only = total === 1;
  return (
    <>
      {total >= 2 && (
        <Button
          variant="ghost"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
          className="h-10 shrink-0 font-normal"
        >
          {label}
        </Button>
      )}
      <Drawer open={open} onOpenChange={setOpen}>
        <DrawerContent aria-describedby={undefined}>
          <DrawerHeader>
            <DrawerTitle>Tabs</DrawerTitle>
          </DrawerHeader>
          <DrawerBody className="p-2">
            <ul className="grid">
              {tabs.map((t) => {
                const current = t.id === state.tabs?.active;
                const host = hostOf(t.url);
                return (
                  <li key={t.id} className="flex min-h-11 items-center gap-1">
                    <button
                      type="button"
                      aria-current={current ? "true" : undefined}
                      onClick={() => {
                        actions.activateTab(t.id);
                        setOpen(false);
                      }}
                      className={cn(
                        "flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left",
                        current && "bg-selected",
                      )}
                    >
                      <span className="flex size-4 shrink-0 items-center justify-center">
                        {current && <Check aria-hidden="true" className="size-4" />}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <TabLabel tab={t} />
                        {host && (
                          <span className="truncate font-mono text-xs text-muted-foreground">
                            {host}
                          </span>
                        )}
                      </span>
                    </button>
                    {!only && (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Close tab: ${tabName(t)}`}
                        onClick={() => actions.closeTab(t.id)}
                        className="size-10 shrink-0"
                      >
                        <X aria-hidden="true" />
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          </DrawerBody>
        </DrawerContent>
      </Drawer>
    </>
  );
}

/** The tab row: none on a phone (the address row carries the count), the driver's buttons while this
 *  window drives, else the viewers' list. */
export function Tabs() {
  const { state } = useViewport();
  const mobile = useIsMobile();
  if (mobile) return null;
  return driving(state) ? <DriverTabs /> : <ViewerTabs />;
}
