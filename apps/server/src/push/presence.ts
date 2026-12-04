import type { PushView } from "@open-factory/shared";

/** A visible report counts this long; windows refresh it while they stay visible. */
export const VISIBLE_TTL_MS = 60_000;

type Report = { visible: boolean; view: PushView | null; at: number; sessionId?: string };

/** What each window (socket) of a user shows, and whether it is visible, by its last report. */
export class Presence {
  private readonly reports = new Map<string, Map<string, Report>>();

  constructor(private readonly now: () => number) {}

  /** `sessionId` is the login session of the window's device, so a dismiss can skip a device that is in use. */
  set(
    userId: string,
    socketId: string,
    visible: boolean,
    view: PushView | null,
    sessionId?: string,
  ): void {
    let sockets = this.reports.get(userId);
    if (!sockets) {
      sockets = new Map();
      this.reports.set(userId, sockets);
    }
    sockets.set(socketId, { visible, view, at: this.now(), ...(sessionId ? { sessionId } : {}) });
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

  /** The login sessions with a visible window, by reports younger than VISIBLE_TTL_MS, whatever they show. */
  visibleSessions(userId: string): Set<string> {
    const now = this.now();
    const out = new Set<string>();
    for (const r of this.reports.get(userId)?.values() ?? [])
      if (r.visible && r.sessionId && now - r.at < VISIBLE_TTL_MS) out.add(r.sessionId);
    return out;
  }
}
