ALTER TABLE "agent_project_grants" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "agent_project_grants" CASCADE;--> statement-breakpoint
ALTER TABLE "agents" RENAME COLUMN "credential_id" TO "started_credential_id";--> statement-breakpoint
ALTER TABLE "agents" DROP CONSTRAINT "agents_live_credential";--> statement-breakpoint
ALTER TABLE "agents" DROP CONSTRAINT "agents_credential_id_credentials_id_fk";
--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_started_credential_id_credentials_id_fk" FOREIGN KEY ("started_credential_id") REFERENCES "public"."credentials"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agents" DROP COLUMN "template";--> statement-breakpoint
ALTER TABLE "agents" DROP COLUMN "config";--> statement-breakpoint
ALTER TABLE "agents" DROP COLUMN "runtime";