ALTER TABLE "agents" DROP CONSTRAINT "agents_kind";--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "branch_name" text;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "brief" text;--> statement-breakpoint
ALTER TABLE "turns" ADD COLUMN "end_entry_id" text;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_kind" CHECK ("agents"."kind" IN ('persistent','ephemeral','branch'));