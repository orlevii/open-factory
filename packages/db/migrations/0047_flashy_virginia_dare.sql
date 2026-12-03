ALTER TABLE "agents" ADD COLUMN "viewport_kind" text;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "viewport_port" integer;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "viewport_registered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_viewport_kind" CHECK ("agents"."viewport_kind" IS NULL OR "agents"."viewport_kind" IN ('agent-browser'));--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_viewport_port" CHECK ("agents"."viewport_port" IS NULL OR "agents"."viewport_port" BETWEEN 1024 AND 65535);--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_viewport_all_or_none" CHECK (("agents"."viewport_kind" IS NULL) = ("agents"."viewport_port" IS NULL) AND ("agents"."viewport_kind" IS NULL) = ("agents"."viewport_registered_at" IS NULL));