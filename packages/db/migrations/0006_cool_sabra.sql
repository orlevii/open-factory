ALTER TABLE "agents" DROP CONSTRAINT "agents_brief_message_id_messages_id_fk";
--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "started_by" text;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "started_from" text;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "was_main_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_started_by_principals_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."principals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agents" DROP COLUMN "brief";--> statement-breakpoint
ALTER TABLE "agents" DROP COLUMN "brief_message_id";--> statement-breakpoint
ALTER TABLE "turns" DROP COLUMN "end_entry_id";--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_started_from" CHECK ("agents"."started_from" IS NULL OR "agents"."started_from" IN ('main','empty'));--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_session_started" CHECK ("agents"."kind" <> 'session' OR "agents"."started_by" IS NOT NULL OR "agents"."was_main_until" IS NOT NULL);