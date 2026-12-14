ALTER TABLE "agents" RENAME COLUMN "branch_name" TO "session_name";--> statement-breakpoint
ALTER TABLE "agents" DROP CONSTRAINT "agents_kind";--> statement-breakpoint
DROP INDEX "agents_ended_idx";--> statement-breakpoint
CREATE INDEX "agents_ended_idx" ON "agents" USING btree (coalesce("terminated_at", "archived_at") desc) WHERE "agents"."kind" <> 'session' and ("agents"."terminated_at" is not null or "agents"."archived_at" is not null);--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_kind" CHECK ("agents"."kind" IN ('persistent','ephemeral','session'));