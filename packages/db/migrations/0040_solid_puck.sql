ALTER TABLE "turns" RENAME COLUMN "cache_read_tokens" TO "cached_input_tokens";--> statement-breakpoint
ALTER TABLE "turns" ADD COLUMN "reasoning_tokens" integer;