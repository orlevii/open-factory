CREATE TABLE "form_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"reason" text NOT NULL,
	"fields" jsonb NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"answers" jsonb,
	"decline_note" text,
	"message_id" text,
	"created_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" text,
	CONSTRAINT "form_requests_state" CHECK ("form_requests"."state" IN ('open','answered','provided','declined','expired','withdrawn')),
	CONSTRAINT "form_requests_resolved" CHECK (("form_requests"."state" = 'open') = ("form_requests"."resolved_at" IS NULL)),
	CONSTRAINT "form_requests_title" CHECK (char_length("form_requests"."title") BETWEEN 1 AND 80),
	CONSTRAINT "form_requests_reason" CHECK (char_length("form_requests"."reason") BETWEEN 1 AND 500),
	CONSTRAINT "form_requests_decline_note" CHECK ("form_requests"."decline_note" IS NULL OR ("form_requests"."state" = 'declined' AND char_length("form_requests"."decline_note") <= 500))
);
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "form_request_id" text;--> statement-breakpoint
ALTER TABLE "secrets" ADD COLUMN "provided_by" text;--> statement-breakpoint
ALTER TABLE "secrets" ADD COLUMN "provided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "form_requests" ADD CONSTRAINT "form_requests_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_requests" ADD CONSTRAINT "form_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_requests" ADD CONSTRAINT "form_requests_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_requests" ADD CONSTRAINT "form_requests_resolved_by_principals_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."principals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "form_requests_open_idx" ON "form_requests" USING btree ("agent_id","created_at") WHERE "form_requests"."state" = 'open';--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_form_request_id_form_requests_id_fk" FOREIGN KEY ("form_request_id") REFERENCES "public"."form_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "secrets" ADD CONSTRAINT "secrets_provided_by_users_id_fk" FOREIGN KEY ("provided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_form_request" CHECK ("messages"."form_request_id" IS NULL OR ("messages"."kind" = 'system' AND "messages"."notice" = 'form_requested'));--> statement-breakpoint
-- Chief of Staff spec §9.3 (hand-written, as 0057): a `form_requested` Inbox item is from the agent that asked, so the
-- system clause allows a sender for that notice too. Every other clause is 0057's, unchanged.
ALTER TABLE "messages" DROP CONSTRAINT "messages_sender_kind_check";--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_sender_kind_check" CHECK (
       (kind = 'message' AND from_id IS NOT NULL AND notice IS NULL AND subject_agent_id IS NULL
        AND task_id IS NULL AND comment_id IS NULL
        AND schedule_id IS NULL AND author_id IS NULL
        AND due_at IS NULL AND firings IS NULL AND late IS NULL)
    OR (kind = 'system' AND (from_id IS NULL OR notice IN ('handoff_requested','chat_action','form_requested')) AND notice IS NOT NULL
        AND task_id IS NULL AND comment_id IS NULL
        AND schedule_id IS NULL AND author_id IS NULL
        AND due_at IS NULL AND firings IS NULL AND late IS NULL)
    OR (kind = 'member_update' AND to_id IS NOT NULL
        AND task_id IS NULL AND comment_id IS NULL
        AND schedule_id IS NULL AND author_id IS NULL
        AND due_at IS NULL AND firings IS NULL AND late IS NULL
        AND ((from_id IS NOT NULL AND subject_agent_id IS NULL AND notice IS NULL)
          OR (from_id IS NULL AND subject_agent_id IS NOT NULL AND notice IS NOT NULL)))
    OR (kind IN ('peer_joined','peer_left') AND from_id IS NULL
        AND subject_agent_id IS NOT NULL AND notice IS NOT NULL AND to_id IS NOT NULL
        AND task_id IS NULL AND comment_id IS NULL
        AND schedule_id IS NULL AND author_id IS NULL
        AND due_at IS NULL AND firings IS NULL AND late IS NULL)
    OR (kind = 'task_assigned' AND from_id IS NULL AND notice IS NULL
        AND subject_agent_id IS NULL AND task_id IS NOT NULL AND comment_id IS NULL AND to_id IS NOT NULL
        AND schedule_id IS NULL AND author_id IS NULL
        AND due_at IS NULL AND firings IS NULL AND late IS NULL)
    OR (kind = 'task_comment' AND from_id IS NOT NULL AND notice IS NULL
        AND subject_agent_id IS NULL AND task_id IS NOT NULL AND comment_id IS NOT NULL
        AND schedule_id IS NULL AND author_id IS NULL
        AND due_at IS NULL AND firings IS NULL AND late IS NULL)
    OR (kind = 'task_update' AND from_id IS NULL
        AND notice IN ('done','cancelled','unblocked','unassigned','status_changed','edited')
        AND subject_agent_id IS NULL AND task_id IS NOT NULL AND comment_id IS NULL AND to_all_humans = false
        AND schedule_id IS NULL AND author_id IS NULL
        AND due_at IS NULL AND firings IS NULL AND late IS NULL)
    OR (kind = 'scheduled' AND from_id IS NULL AND notice IS NULL
        AND subject_agent_id IS NULL AND task_id IS NULL AND comment_id IS NULL AND to_id IS NOT NULL
        AND to_all_humans = false AND schedule_id IS NOT NULL AND author_id IS NOT NULL
        AND due_at IS NOT NULL AND firings IS NOT NULL AND firings >= 1 AND late IS NOT NULL));
