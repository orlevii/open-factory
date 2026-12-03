import { index, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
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
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);
