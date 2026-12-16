import { ago } from "@/features/settings/shared";

const WEEK = 7 * 86_400_000;
export function lastNotifiedLabel(iso: string | null, now = Date.now()): string {
  if (iso === null) return "Not notified yet";
  if (now - new Date(iso).getTime() < WEEK) return `Last notified ${ago(iso, now)}`;
  return `Last notified ${new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}
