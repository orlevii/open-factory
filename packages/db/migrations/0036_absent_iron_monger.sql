ALTER TABLE "secrets" DROP CONSTRAINT "secrets_name_unique";--> statement-breakpoint
ALTER TABLE "secrets" ADD COLUMN "key" text NOT NULL;--> statement-breakpoint
ALTER TABLE "secrets" ADD COLUMN "display_name" text NOT NULL;--> statement-breakpoint
ALTER TABLE "secrets" DROP COLUMN "name";--> statement-breakpoint
ALTER TABLE "secrets" ADD CONSTRAINT "secrets_key_unique" UNIQUE("key");