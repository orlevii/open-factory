CREATE TABLE "credentials" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"harness" text NOT NULL,
	"kind" text NOT NULL,
	"value_enc" "bytea",
	"account_key" text,
	"last_verified_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"expiry_notified_at" timestamp with time zone,
	"rejected_at" timestamp with time zone,
	"last_error" text,
	"generation" integer DEFAULT 0 NOT NULL,
	"rate_limited_until" timestamp with time zone,
	"rate_limit_exact" boolean DEFAULT true NOT NULL,
	"rl_status" text,
	"rl_type" text,
	"rl_utilization" real,
	"rl_resets_at" timestamp with time zone,
	"rl_observed_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credentials_name_unique" UNIQUE("name"),
	CONSTRAINT "credentials_harness_account_key" UNIQUE("harness","account_key"),
	CONSTRAINT "credentials_rl_status" CHECK ("credentials"."rl_status" IN ('allowed','allowed_warning','rejected')),
	CONSTRAINT "credentials_harness_kind" CHECK (("credentials"."harness" = 'claude' AND "credentials"."kind" IN ('oauth_token','api_key')) OR ("credentials"."harness" = 'codex' AND "credentials"."kind" IN ('api_key','chatgpt'))),
	CONSTRAINT "credentials_value_enc" CHECK ("credentials"."value_enc" IS NOT NULL OR "credentials"."kind" = 'chatgpt'),
	CONSTRAINT "credentials_chatgpt_shape" CHECK ("credentials"."kind" <> 'chatgpt' OR ("credentials"."account_key" IS NOT NULL AND "credentials"."value_enc" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "invites" (
	"id" text PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"used_by" text,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "invites_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "invites_used_by_unique" UNIQUE("used_by")
);
--> statement-breakpoint
CREATE TABLE "kits" (
	"name" text PRIMARY KEY NOT NULL,
	"path" text NOT NULL,
	"config" jsonb,
	"issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"valid" boolean DEFAULT false NOT NULL,
	"scanned_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "profiles" (
	"name" text PRIMARY KEY NOT NULL,
	"path" text NOT NULL,
	"config" jsonb,
	"issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"valid" boolean DEFAULT false NOT NULL,
	"scanned_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"host_path" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "projects_name_unique" UNIQUE("name"),
	CONSTRAINT "projects_host_path_unique" UNIQUE("host_path")
);
--> statement-breakpoint
CREATE TABLE "secrets" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"display_name" text NOT NULL,
	"value_enc" "bytea" NOT NULL,
	"provided_by" text,
	"provided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "secrets_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "team_settings" (
	"id" smallint PRIMARY KEY NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone,
	"updated_by" text,
	CONSTRAINT "team_settings_singleton" CHECK ("team_settings"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invites" ADD CONSTRAINT "invites_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invites" ADD CONSTRAINT "invites_used_by_users_id_fk" FOREIGN KEY ("used_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "secrets" ADD CONSTRAINT "secrets_provided_by_users_id_fk" FOREIGN KEY ("provided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_settings" ADD CONSTRAINT "team_settings_updated_by_principals_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."principals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Hand-written: the single team_settings row (id = 1); the server reads it and never inserts it.
INSERT INTO "team_settings" ("id") VALUES (1);
