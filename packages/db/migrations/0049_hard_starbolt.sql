ALTER TABLE "agents" DROP CONSTRAINT "agents_viewport_kind";--> statement-breakpoint
ALTER TABLE "agents" DROP CONSTRAINT "agents_viewport_port";--> statement-breakpoint
ALTER TABLE "agents" DROP CONSTRAINT "agents_viewport_all_or_none";--> statement-breakpoint
ALTER TABLE "agents" DROP COLUMN "viewport_kind";--> statement-breakpoint
ALTER TABLE "agents" DROP COLUMN "viewport_port";--> statement-breakpoint
ALTER TABLE "agents" DROP COLUMN "viewport_registered_at";