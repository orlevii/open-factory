DROP INDEX "agents_ended_idx";--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "agents_ended_idx" ON "agents" USING btree (coalesce("terminated_at", "archived_at") desc) WHERE "agents"."kind" <> 'branch' and ("agents"."terminated_at" is not null or "agents"."archived_at" is not null);