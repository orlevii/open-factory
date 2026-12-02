/** A visible report counts this long; windows refresh it while they stay visible. */
export const VISIBLE_TTL_MS = 60_000;

/** Which windows (sockets) of a user are visible right now, by their last report. */
export class Presence {
  private readonly reports = new Map<string, Map<string, { visible: boolean; at: number }>>();

  constructor(private readonly now: () => number) {}

  set(userId: string, socketId: string, visible: boolean): void {
    let sockets = this.reports.get(userId);
    if (!sockets) {
      sockets = new Map();
      this.reports.set(userId, sockets);
    }
    sockets.set(socketId, { visible, at: this.now() });
  }

  drop(userId: string, socketId: string): void {
    const sockets = this.reports.get(userId);
    if (!sockets) return;
    sockets.delete(socketId);
    if (sockets.size === 0) this.reports.delete(userId);
  }

  /** Visible reports younger than VISIBLE_TTL_MS. */
  visibleCount(userId: string): number {
    const now = this.now();
    let n = 0;
    for (const r of this.reports.get(userId)?.values() ?? [])
      if (r.visible && now - r.at < VISIBLE_TTL_MS) n++;
    return n;
  }
}
