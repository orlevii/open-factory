ALTER TABLE "factory_settings" RENAME TO "team_settings";--> statement-breakpoint
ALTER TABLE "team_settings" DROP CONSTRAINT "factory_settings_singleton";--> statement-breakpoint
ALTER TABLE "team_settings" DROP CONSTRAINT "factory_settings_updated_by_principals_id_fk";
--> statement-breakpoint
ALTER TABLE "team_settings" ADD CONSTRAINT "team_settings_updated_by_principals_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."principals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_settings" ADD CONSTRAINT "team_settings_singleton" CHECK ("team_settings"."id" = 1);