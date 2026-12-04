import { boolean, index, integer, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import { sessions, users } from "./auth.ts";

/** One Web Push subscription per browser; it dies with the login session it was created in. */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh"),
    auth: text("auth"),
    deviceName: text("device_name"),
    timeZone: text("time_zone"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastNotifiedAt: timestamp("last_notified_at", { withTimezone: true }),
    /**
     * Whether this browser's service worker handles a dismiss (it says so itself). An older worker would show a
     * dismiss as a "New activity" notification, so only these get one.
     */
    dismissable: boolean("dismissable").notNull().default(false),
    /** The dismiss cap's 24 h window, from its first dismiss: when it started and how many dismisses it has sent. */
    dismissWindowStart: timestamp("dismiss_window_start", { withTimezone: true }),
    dismissCount: integer("dismiss_count").notNull().default(0),
  },
  (t) => [index("push_subscriptions_user_id_idx").on(t.userId)],
);
export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;

/** Notification bursts already seen per user, so a burst of events notifies once. */
export const pushBursts = pgTable(
  "push_bursts",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    seenIds: text("seen_ids").array().notNull(),
    /** When the burst left the live set (read or resolved); null while live. Kept so an Undo does not push again. */
    goneAt: timestamp("gone_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);

/**
 * What each device was shown: one row per subscription and notification tag, so a burst that goes is dismissed only
 * on the devices that have it. A dismissed row is carried in later dismisses until the push TTL has passed.
 */
export const pushDeliveries = pgTable(
  "push_deliveries",
  {
    subscriptionId: text("subscription_id")
      .notNull()
      .references(() => pushSubscriptions.id, { onDelete: "cascade" }),
    tag: text("tag").notNull(),
    key: text("key").notNull(),
    /** The burst's newest id when shown: a dismiss closes the notification only if it still shows this one. */
    newestId: text("newest_id").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull(),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.subscriptionId, t.tag] })],
);
