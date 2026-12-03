import type { PushView } from "@open-factory/shared";

/** A visible report counts this long; windows refresh it while they stay visible. */
export const VISIBLE_TTL_MS = 60_000;

type Report = { visible: boolean; view: PushView | null; at: number };

/** What each window (socket) of a user shows, and whether it is visible, by its last report. */
export class Presence {
  private readonly reports = new Map<string, Map<string, Report>>();

  constructor(private readonly now: () => number) {}

  set(userId: string, socketId: string, visible: boolean, view: PushView | null): void {
    let sockets = this.reports.get(userId);
    if (!sockets) {
      sockets = new Map();
      this.reports.set(userId, sockets);
    }
    sockets.set(socketId, { visible, view, at: this.now() });
  }

  drop(userId: string, socketId: string): void {
    const sockets = this.reports.get(userId);
    if (!sockets) return;
    sockets.delete(socketId);
    if (sockets.size === 0) this.reports.delete(userId);
  }

  /** The views of visible reports younger than VISIBLE_TTL_MS, one per window that shows one. */
  visibleViews(userId: string): PushView[] {
    const now = this.now();
    const out: PushView[] = [];
    for (const r of this.reports.get(userId)?.values() ?? [])
      if (r.visible && r.view && now - r.at < VISIBLE_TTL_MS) out.push(r.view);
    return out;
  }
}
