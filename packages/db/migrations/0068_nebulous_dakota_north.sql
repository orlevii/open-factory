ALTER TABLE "agents" ADD COLUMN "archived_by" text;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "archived_with_parent" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_archived_by_principals_id_fk" FOREIGN KEY ("archived_by") REFERENCES "public"."principals"("id") ON DELETE no action ON UPDATE no action;