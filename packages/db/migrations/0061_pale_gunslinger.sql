ALTER TABLE "form_requests" ALTER COLUMN "title" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "form_requests" ADD COLUMN "kind" text DEFAULT 'form' NOT NULL;--> statement-breakpoint
ALTER TABLE "form_requests" ADD COLUMN "capability" text;--> statement-breakpoint
CREATE UNIQUE INDEX "form_requests_open_access_idx" ON "form_requests" USING btree ("agent_id","capability") WHERE "form_requests"."kind" = 'access' AND "form_requests"."state" = 'open';--> statement-breakpoint
ALTER TABLE "form_requests" ADD CONSTRAINT "form_requests_kind" CHECK ("form_requests"."kind" IN ('form','access'));--> statement-breakpoint
ALTER TABLE "form_requests" ADD CONSTRAINT "form_requests_capability" CHECK ("form_requests"."capability" IS NULL OR "form_requests"."capability" IN ('browser','docker'));--> statement-breakpoint
ALTER TABLE "form_requests" ADD CONSTRAINT "form_requests_kind_shape" CHECK (("form_requests"."kind" = 'form' AND "form_requests"."capability" IS NULL AND "form_requests"."title" IS NOT NULL)
        OR ("form_requests"."kind" = 'access' AND "form_requests"."capability" IS NOT NULL AND "form_requests"."title" IS NULL
          AND "form_requests"."fields" = '[]'::jsonb AND "form_requests"."state" <> 'provided'));