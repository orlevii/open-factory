ALTER TABLE "credentials" DROP CONSTRAINT "credentials_harness_kind";--> statement-breakpoint
ALTER TABLE "credentials" ALTER COLUMN "value_enc" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "credentials" ADD COLUMN "account_key" text;--> statement-breakpoint
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_harness_account_key" UNIQUE("harness","account_key");--> statement-breakpoint
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_value_enc" CHECK ("credentials"."value_enc" IS NOT NULL OR "credentials"."kind" = 'chatgpt');--> statement-breakpoint
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_chatgpt_shape" CHECK ("credentials"."kind" <> 'chatgpt' OR ("credentials"."account_key" IS NOT NULL AND "credentials"."value_enc" IS NULL));--> statement-breakpoint
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_harness_kind" CHECK (("credentials"."harness" = 'claude' AND "credentials"."kind" IN ('oauth_token','api_key')) OR ("credentials"."harness" = 'codex' AND "credentials"."kind" IN ('api_key','chatgpt')));