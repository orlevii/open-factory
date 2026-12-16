import { ApiError, type PushDevice, type pushDevicesSchema } from "@brownie/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import { CircleAlert } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { SheetBody, useSheetMobile } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { notify } from "@/components/ui/toaster";
import type { BodyProps } from "@/features/sheets/sheet-bodies";
import { apiFetch } from "@/lib/api-fetch";
import { openAddToHome } from "../install/install-state";
import { pushDevicesQueryOptions } from "./api";
import { deviceName, labelDevices } from "./device-name";
import { lastNotifiedLabel } from "./last-notified";
import {
  type PushState,
  sendTest,
  turnOff,
  turnOn,
  usePushState,
  useSyncSettled,
  useThisEndpoint,
} from "./push-state";
import type { Platform, Unsupported } from "./support";

type Of<K extends PushState["kind"]> = Extract<PushState, { kind: K }>;

const BLOCKED_WHERE: Record<Platform, string> = {
  ios: "On iPhone: Settings › Notifications › Brownie.",
  android: "In Chrome: Site settings › Notifications.",
  desktop: "Use the icon at the left of the address bar.",
};
const UNSUPPORTED: Record<Unsupported, string> = {
  insecure: "Notifications need a secure (https) connection.",
  "old-ios": "Update to iOS 16.4 or later to get notifications.",
  "no-push": "This browser can't send notifications.",
};

/** The help line under the switch, and the extra a state carries (§2 states table). */
const HELP: { [K in PushState["kind"]]: (s: Of<K>) => ReactNode } = {
  off: () =>
    "Get a notification when an agent writes to you or something needs you, even when Brownie is closed.",
  "turning-on": (s) => (
    <>
      <span className="inline-flex items-center gap-1.5">
        <Spinner size="text" />
        Turning on…
      </span>
      {s.waiting && <span className="block">Waiting for your browser</span>}
    </>
  ),
  on: () => "On for this device.",
  blocked: (s) => (
    <>
      Blocked in your browser. Allow notifications for Brownie, then come back: this updates by
      itself.
      <span className="mt-1 block">{BLOCKED_WHERE[s.platform]}</span>
    </>
  ),
  "install-first": () => "iPhone only allows notifications for apps on the Home Screen.",
  unsupported: (s) => UNSUPPORTED[s.reason],
  failed: () => (
    <span className="flex items-start gap-1.5">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-destructive" />
      Couldn't turn on notifications. Try again.
    </span>
  ),
  stopped: () => "Notifications on this device stopped working. Turn them on again.",
};

function helpOf(s: PushState): ReactNode {
  return (HELP[s.kind] as (s: PushState) => ReactNode)(s);
}

export default function NotificationsSheet({ close }: BodyProps<{ kind: "notifications" }>) {
  return (
    <SheetBody className="flex flex-col gap-6">
      <ThisDevice close={close} />
      {WHAT_YOU_GET}
      <OtherDevices />
    </SheetBody>
  );
}

const sectionLabel = "text-xs font-medium text-muted-foreground";

function ThisDevice({ close }: { close: () => void }) {
  const state = usePushState();
  const settled = useSyncSettled();
  const [name] = useState(() => deviceName());
  const id = useId();
  const helpId = `${id}-help`;
  const pending = state.kind === "turning-on";
  const gated = !settled && state.kind !== "unsupported";
  const mobile = useSheetMobile();
  const locked = state.kind === "blocked" || state.kind === "install-first";
  return (
    <section aria-labelledby={`${id}-h`} className="flex flex-col gap-2">
      <h3 id={`${id}-h`} className={sectionLabel}>
        This device
      </h3>
      <p className="text-sm text-muted-foreground">{name}</p>
      {state.kind !== "unsupported" && (
        <div className="flex items-center justify-between gap-3">
          <label htmlFor={`${id}-switch`} className="text-sm font-medium">
            Notify me on this device
          </label>
          <Switch
            id={`${id}-switch`}
            checked={state.kind === "on"}
            disabled={gated || pending || locked}
            aria-busy={pending || gated}
            aria-describedby={gated ? undefined : helpId}
            onCheckedChange={(next) => void (next ? turnOn() : turnOff())}
          />
        </div>
      )}
      {/* On a phone the drawer is as tall as its content, so a state change would move the switch under
          the finger: help and action share one top-aligned block that keeps the room the tallest state needs (three
          help lines, a gap and a 32px row), so the spare room falls below the action. */}
      <div className={cn("flex flex-col gap-2", mobile && "min-h-[6.5rem]")}>
        <div id={helpId} className="text-sm text-muted-foreground">
          {!gated && helpOf(state)}
        </div>
        <div>
          {!gated && state.kind === "install-first" && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="-ml-2.5 self-start"
              onClick={() => {
                close();
                openAddToHome();
              }}
            >
              Show me how
            </Button>
          )}
          {settled && state.kind === "on" && <SendTest />}
        </div>
      </div>
    </section>
  );
}

function SendTest() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<"sent" | "error">();
  const send = async () => {
    setBusy(true);
    setResult(undefined);
    const outcome = await sendTest();
    // "stopped": the store has moved to Off with its own message, and this row goes away with it.
    setResult(outcome === "stopped" ? undefined : outcome);
    setBusy(false);
  };
  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="-ml-2.5"
        aria-disabled={busy || undefined}
        aria-busy={busy || undefined}
        onClick={() => {
          if (!busy) void send();
        }}
      >
        {busy ? (
          <>
            <Spinner size="text" />
            Sending…
          </>
        ) : (
          "Send a test"
        )}
      </Button>
      {result === "sent" && (
        <p role="status" className="text-sm text-muted-foreground">
          Sent. Nothing arrived? Check your device's notification settings.
        </p>
      )}
      {result === "error" && (
        <p role="status" className="flex items-start gap-1.5 text-sm text-muted-foreground">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-destructive" />
          Couldn't send the test. Try again.
        </p>
      )}
    </div>
  );
}

const WHAT_YOU_GET = (
  <section aria-labelledby="notifications-what" className="flex flex-col gap-2">
    <h3 id="notifications-what" className={sectionLabel}>
      What you get
    </h3>
    <p className="text-sm text-muted-foreground">
      Messages from agents, and Inbox items: mentions, errors, held conversations, credentials about
      to expire. One notification per agent, showing who wrote and the start of what they said (your
      phone's lock-screen settings can hide it). Nothing for the chat, task or agent you have open
      in front of you.
    </p>
  </section>
);

type Removal = { label: string; index: number; device: PushDevice };

function OtherDevices() {
  const qc = useQueryClient();
  const thisEndpoint = useThisEndpoint();
  const id = useId();
  const { data } = useQuery(pushDevicesQueryOptions);
  const [failed, setFailed] = useState<string>();
  const others = labelDevices(data?.devices ?? []).filter((d) => d.endpoint !== thisEndpoint);
  if (others.length === 0 && !failed) return null;

  const put = (fn: (list: PushDevice[]) => PushDevice[]) =>
    qc.setQueryData(
      pushDevicesQueryOptions.queryKey,
      (old: z.infer<typeof pushDevicesSchema> | undefined) =>
        old ? { devices: fn(old.devices) } : old,
    );

  const remove = async (d: Removal) => {
    setFailed(undefined);
    await qc.cancelQueries({ queryKey: pushDevicesQueryOptions.queryKey });
    put((list) => list.filter((x) => x.id !== d.device.id));
    try {
      await apiFetch(`/api/push/subscriptions/${encodeURIComponent(d.device.id)}`, {
        method: "DELETE",
        schema: z.undefined(),
      });
      notify({ text: `Removed ${d.label}` });
    } catch (e) {
      // Already removed elsewhere: the row is gone, which is what was asked.
      if (e instanceof ApiError && e.status === 404) {
        notify({ text: `Removed ${d.label}` });
        return;
      }
      put((list) => {
        if (list.some((x) => x.id === d.device.id)) return list;
        const next = [...list];
        next.splice(Math.min(d.index, next.length), 0, d.device);
        return next;
      });
      setFailed(`Couldn't remove ${d.label}. Try again.`);
    }
  };

  return (
    <section aria-labelledby={`${id}-h`} className="flex flex-col gap-2">
      <h3 id={`${id}-h`} className={sectionLabel}>
        Other devices
      </h3>
      <ul aria-labelledby={`${id}-h`} className="divide-y divide-border border-y">
        {others.map(({ label, ...device }) => (
          <li key={device.id} className="flex items-center justify-between gap-3 py-2">
            <div className="min-w-0">
              <p className="truncate text-sm">{label}</p>
              <p className="text-[0.8125rem]/[1.125rem] text-muted-foreground">
                {lastNotifiedLabel(device.lastNotifiedAt)}
              </p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Remove ${label}`}
              onClick={() =>
                void remove({
                  label,
                  device,
                  index: (data?.devices ?? []).findIndex((x) => x.id === device.id),
                })
              }
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
      {failed && (
        <p role="alert" className="flex items-start gap-1.5 text-sm text-destructive">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          {failed}
        </p>
      )}
    </section>
  );
}
