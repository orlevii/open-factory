CREATE TABLE "profiles" (
	"name" text PRIMARY KEY NOT NULL,
	"path" text NOT NULL,
	"config" jsonb,
	"issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"valid" boolean DEFAULT false NOT NULL,
	"scanned_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
DROP TABLE "templates" CASCADE;