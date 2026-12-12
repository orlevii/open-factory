/**
 * The live harness processes of each workspace, by owner (ADR 0049, B1). A workspace's container is shared by every
 * process that runs in it, so it is stopped, removed or re-created only once none of them is live. In memory only: a
 * server restart starts with no counts, which is right only because boot's reconcile stops every leftover container
 * before any start (`supervisor/reconcile.ts`, `stopLeftoverContainers`).
 *
 * A process is an agent id: one agent runs at most one process, so `acquire` and `release` are idempotent.
 */
export class WorkspaceHosts {
  private readonly owners = new Map<string, Set<string>>();
  /** The processes that joined a workspace another process was already live in (see `joined`). */
  private readonly joiners = new Map<string, Set<string>>();

  /** A process of the owner's workspace is starting. */
  acquire(ownerId: string, agentId: string): void {
    let live = this.owners.get(ownerId);
    if (!live) {
      live = new Set();
      this.owners.set(ownerId, live);
    }
    live.add(agentId);
    const joined = this.joiners.get(ownerId) ?? new Set();
    if (live.size > 1) joined.add(agentId);
    else joined.delete(agentId);
    if (joined.size) this.joiners.set(ownerId, joined);
    else this.joiners.delete(ownerId);
  }

  /** A process of the owner's workspace ended (or never launched). Returns the processes left. */
  release(ownerId: string, agentId: string): number {
    const live = this.owners.get(ownerId);
    const joined = this.joiners.get(ownerId);
    joined?.delete(agentId);
    if (joined && !joined.size) this.joiners.delete(ownerId);
    if (!live) return 0;
    live.delete(agentId);
    if (!live.size) this.owners.delete(ownerId);
    return live.size;
  }

  /** The agents whose process is live in the owner's workspace. */
  live(ownerId: string): ReadonlySet<string> {
    return new Set(this.owners.get(ownerId));
  }

  /** Whether another agent than `agentId` has a live process in the owner's workspace. */
  othersLive(ownerId: string, agentId: string): boolean {
    for (const id of this.owners.get(ownerId) ?? []) if (id !== agentId) return true;
    return false;
  }

  /**
   * Whether this process joined the workspace while another process was live in it (at its `acquire`). False for a
   * process that was alone then, and for one that never acquired: the home scrub runs unless this says otherwise.
   */
  joined(ownerId: string, agentId: string): boolean {
    return this.joiners.get(ownerId)?.has(agentId) ?? false;
  }
}
