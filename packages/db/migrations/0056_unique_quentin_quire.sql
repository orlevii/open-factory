ALTER TABLE "factory_settings" DROP CONSTRAINT "factory_settings_updated_by_users_id_fk";
--> statement-breakpoint
ALTER TABLE "factory_settings" ADD CONSTRAINT "factory_settings_updated_by_principals_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."principals"("id") ON DELETE no action ON UPDATE no action;