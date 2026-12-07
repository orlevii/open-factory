ALTER TABLE "agents" ADD COLUMN "chief_of_staff" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "onboarding" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "agents_chief_of_staff_owner_unique" ON "agents" USING btree ("reports_to") WHERE "agents"."chief_of_staff";--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_chief_of_staff_persistent" CHECK (NOT "agents"."chief_of_staff" OR "agents"."kind" = 'persistent');--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_onboarding" CHECK ("users"."onboarding" IN ('pending','skipped','done'));