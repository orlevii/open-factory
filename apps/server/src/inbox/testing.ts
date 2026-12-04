import type { Db } from "@open-factory/db";
import { EventBus } from "../agents/event-bus.ts";
import type { EventStore } from "../agents/event-store.ts";
import { InboxStore } from "./inbox-store.ts";

/** An InboxStore for a test that doesn't watch what it tells: its own bus, a silent log. */
export const testInbox = (
  db: Db,
  store: Pick<EventStore, "clock" | "agentByRef">,
  bus: ConstructorParameters<typeof InboxStore>[0]["bus"] = new EventBus(),
): InboxStore => new InboxStore({ db, store, bus, log: { error: () => {} } });
