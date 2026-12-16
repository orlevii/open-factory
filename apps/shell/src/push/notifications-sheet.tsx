import { ChevronRight, CircleAlert, Send, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetBody,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTitle,
  useSheetMobile,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { WorkspaceIcon } from "~/chrome/workspace-icon.tsx";
import { NOTIFICATIONS, SWITCHER } from "~/copy.ts";
import type { Workspace } from "~/lib/store.ts";
import { useWorkspaces } from "~/workspaces/provider.tsx";
import { type DeviceState, platformOf, unsupportedReason } from "./device-state.ts";
import { useDeviceState } from "./use-device-state.ts";

const sectionLabel = "text-xs font-medium text-muted-foreground";

/**
 * The shell's Notifications sheet (design §7.3): a 420px right sheet, a bottom drawer on a phone (the sheet component
 * decides when it opens). This device's switch, one Notify switch per workspace (the same mute as the tile menu's),
 * and what you get. The switches are ink (the sheet's Switch, never Caramel). It shows no endpoint, key or token.
 * Rendered once in the layout; `state.notificationsOpen` opens it.
 */
export function NotificationsSheet() {
  const { state, actions } = useWorkspaces();
  return (
    <Sheet open={state.notificationsOpen} onOpenChange={actions.setNotificationsOpen}>
      <SheetContent aria-describedby={undefined} className="w-[min(26.25rem,100%)]">
        <SheetHeader className="items-center">
          <SheetTitle>{NOTIFICATIONS.title}</SheetTitle>
          <PhoneClose />
        </SheetHeader>
        <SheetBody className="flex flex-col gap-6">
          <Body />
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}

/** A phone's drawer has no ✕ of its own; the desktop sheet header draws one. */
function PhoneClose() {
  if (!useSheetMobile()) return null;
  return (
    <SheetClose
      aria-label={SWITCHER.close}
      className="grid size-10 shrink-0 place-items-center rounded-md hover:bg-muted"
    >
      <X aria-hidden="true" className="size-4" />
    </SheetClose>
  );
}

function Body() {
  const { state, actions } = useWorkspaces();
  const device = useDeviceState();
  const { prepare } = actions.notifications;
  // Registers the workers and reads the keys now, so the switch's tap can ask the browser first thing.
  useEffect(() => {
    void prepare();
  }, [prepare]);
  const names = new Map<string, number>();
  for (const w of state.workspaces) names.set(w.name, (names.get(w.name) ?? 0) + 1);
  const id = useId();
  const helpId = `${id}-help`;
  return (
    <>
      <ThisDevice device={device} helpId={helpId} />
      <section aria-labelledby={`${id}-ws`} className="flex flex-col gap-2">
        <h3 id={`${id}-ws`} className={sectionLabel}>
          {NOTIFICATIONS.workspaces}
        </h3>
        <ul>
          {state.workspaces.map((ws) => (
            <Row
              key={ws.host}
              ws={ws}
              deviceOn={device === "on"}
              helpId={helpId}
              showHost={(names.get(ws.name) ?? 0) > 1}
            />
          ))}
        </ul>
        <p className="text-sm text-muted-foreground">{NOTIFICATIONS.mutedNote}</p>
      </section>
      <section aria-labelledby={`${id}-what`} className="flex flex-col gap-2">
        <h3 id={`${id}-what`} className={sectionLabel}>
          {NOTIFICATIONS.whatYouGet}
        </h3>
        <p className="text-sm text-muted-foreground">{NOTIFICATIONS.whatYouGetBody}</p>
      </section>
    </>
  );
}

function helpOf(device: DeviceState, pending: boolean, failed: boolean) {
  if (pending) return NOTIFICATIONS.turningOn;
  // A whole-device failure (every workspace refused, or the device switch threw) is said here, inline, never as a toast.
  if (failed && (device === "on" || device === "off"))
    return (
      <span className="flex items-start gap-1.5">
        <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-destructive" />
        {NOTIFICATIONS.failed}
      </span>
    );
  switch (device) {
    case "on":
      return NOTIFICATIONS.help.on;
    case "blocked":
      return (
        <>
          {NOTIFICATIONS.help.blocked}
          <span className="mt-1 block">{NOTIFICATIONS.help.blockedWhere[platformOf()]}</span>
        </>
      );
    case "install-first":
      return NOTIFICATIONS.help.installFirst;
    case "unsupported":
      return NOTIFICATIONS.help.unsupported[unsupportedReason()];
    case "off":
      return NOTIFICATIONS.help.off;
  }
}

function ThisDevice({ device, helpId }: { device: DeviceState; helpId: string }) {
  const { actions } = useWorkspaces();
  const id = useId();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const locked = device === "blocked" || device === "install-first";

  const change = (next: boolean) => {
    setFailed(false);
    // The first call in the tap is the provider's: turning on asks the browser before anything is awaited.
    const run = actions.notifications.setDevice(next);
    if (!next) return void run.catch(() => {});
    setPending(true);
    run.then(
      (results) => {
        const values = Object.values(results);
        setFailed(values.includes("failed") && !values.includes("on"));
        setPending(false);
      },
      () => {
        setFailed(true);
        setPending(false);
      },
    );
  };

  return (
    <section aria-labelledby={`${id}-h`} className="flex flex-col gap-2">
      <h3 id={`${id}-h`} className={sectionLabel}>
        {NOTIFICATIONS.device}
      </h3>
      {device !== "unsupported" && (
        <div className="flex items-center justify-between gap-3">
          <label htmlFor={`${id}-switch`} className="text-sm font-medium">
            {NOTIFICATIONS.deviceSwitch}
          </label>
          <Switch
            id={`${id}-switch`}
            checked={device === "on" || pending}
            disabled={locked || pending}
            aria-busy={pending || undefined}
            aria-describedby={helpId}
            onCheckedChange={change}
          />
        </div>
      )}
      <p id={helpId} className="text-sm text-muted-foreground">
        {helpOf(device, pending, failed)}
      </p>
      {device === "install-first" && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-ml-2.5 self-start"
          onClick={() => actions.setAddToHomeOpen(true)}
        >
          {NOTIFICATIONS.showMeHow}
          <ChevronRight aria-hidden="true" className="size-3.5" />
        </Button>
      )}
    </section>
  );
}

function Row({
  ws,
  deviceOn,
  showHost,
  helpId,
}: {
  ws: Workspace;
  deviceOn: boolean;
  showHost: boolean;
  helpId: string;
}) {
  const { state, actions } = useWorkspaces();
  const subscribed = deviceOn && !ws.muted && ws.pushSubscriptionId !== null;
  const failed = deviceOn && !ws.muted && state.push[ws.host] === "failed";
  const [busy, setBusy] = useState(false);
  /** The row's mute or unmute is in flight: the switch waits for it (a second tap would cross it). */
  const [toggling, setToggling] = useState(false);
  const [result, setResult] = useState<"sent" | "error">();
  const inert = !deviceOn || toggling;
  const toggle = async (next: boolean) => {
    setToggling(true);
    try {
      await actions.setMuted(ws.host, !next);
    } catch {
      // The row shows the record as it is; a failed call is the provider's to report.
    } finally {
      setToggling(false);
    }
  };
  const sendTest = async () => {
    setBusy(true);
    setResult(undefined);
    // "stopped": the provider marks the row failed, and its own line says so.
    const outcome = await actions.notifications.sendTest(ws.host).catch(() => "error" as const);
    setResult(outcome === "stopped" ? undefined : outcome);
    setBusy(false);
  };
  return (
    <li className="flex flex-col py-2">
      <div className="flex items-center gap-3">
        <WorkspaceIcon iconUrl={ws.iconUrl} className="size-8" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{ws.name}</span>
          {showHost ? (
            <span className="block truncate text-[0.8125rem] text-muted-foreground">{ws.host}</span>
          ) : null}
        </span>
        {/* The slot is reserved on every row, so the switch column never moves when a row turns on. */}
        <span className="flex w-28 shrink-0 justify-end">
          {subscribed ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={NOTIFICATIONS.rowTest(ws.name)}
              aria-disabled={busy || undefined}
              aria-busy={busy || undefined}
              onClick={() => {
                if (!busy) void sendTest();
              }}
            >
              <Send aria-hidden="true" className="size-3.5 text-muted-foreground" />
              {busy ? NOTIFICATIONS.sending : NOTIFICATIONS.sendTest}
            </Button>
          ) : null}
        </span>
        {/* aria-disabled, not disabled: it keeps its shape (no fade), stays focusable and says why. */}
        <Switch
          aria-label={NOTIFICATIONS.rowSwitch(ws.name)}
          checked={deviceOn && !ws.muted}
          aria-disabled={inert || undefined}
          aria-busy={toggling || undefined}
          aria-describedby={deviceOn ? undefined : helpId}
          className="aria-disabled:cursor-not-allowed"
          onCheckedChange={(next) => {
            if (!inert) void toggle(next);
          }}
        />
      </div>
      {subscribed && result === "sent" ? (
        <p role="status" className="pt-1 pl-11 text-sm text-muted-foreground">
          {NOTIFICATIONS.testSent}
        </p>
      ) : null}
      {subscribed && result === "error" ? (
        <p
          role="status"
          className="flex items-start gap-1.5 pt-1 pl-11 text-sm text-muted-foreground"
        >
          <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-destructive" />
          {NOTIFICATIONS.testFailed}
        </p>
      ) : null}
      {failed ? (
        <p className="flex items-start gap-1.5 pt-1 pl-11 text-sm text-muted-foreground">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-destructive" />
          {NOTIFICATIONS.failed}
        </p>
      ) : null}
    </li>
  );
}
