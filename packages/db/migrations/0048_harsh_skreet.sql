CREATE TABLE "handoff_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"user_id" text NOT NULL,
	"reason" text NOT NULL,
	"message_id" text,
	"created_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" text,
	"resolution" text,
	CONSTRAINT "handoff_requests_resolution" CHECK ("handoff_requests"."resolution" IS NULL OR "handoff_requests"."resolution" IN ('handed_back','replaced','agent_ended')),
	CONSTRAINT "handoff_requests_resolved" CHECK (("handoff_requests"."resolved_at" IS NULL) = ("handoff_requests"."resolution" IS NULL)),
	CONSTRAINT "handoff_requests_reason" CHECK (char_length("handoff_requests"."reason") BETWEEN 1 AND 500)
);
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "handoff_request_id" text;--> statement-breakpoint
ALTER TABLE "handoff_requests" ADD CONSTRAINT "handoff_requests_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handoff_requests" ADD CONSTRAINT "handoff_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handoff_requests" ADD CONSTRAINT "handoff_requests_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handoff_requests" ADD CONSTRAINT "handoff_requests_resolved_by_principals_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."principals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "handoff_requests_open_unique" ON "handoff_requests" USING btree ("agent_id") WHERE "handoff_requests"."resolved_at" is null;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_handoff_request_id_handoff_requests_id_fk" FOREIGN KEY ("handoff_request_id") REFERENCES "public"."handoff_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_handoff_request" CHECK ("messages"."handoff_request_id" IS NULL OR ("messages"."kind" = 'system' AND "messages"."notice" = 'handoff_requested'));--> statement-breakpoint
-- Viewport spec §6.2 (hand-written, as 0031): a `handoff_requested` notice is from the requesting agent, so the system
-- clause allows a sender for that notice only. Every other clause is 0031's, unchanged.
ALTER TABLE "messages" DROP CONSTRAINT "messages_sender_kind_check";--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_sender_kind_check" CHECK (
       (kind = 'message' AND from_id IS NOT NULL AND notice IS NULL AND subject_agent_id IS NULL
        AND task_id IS NULL AND comment_id IS NULL
        AND schedule_id IS NULL AND author_id IS NULL
        AND due_at IS NULL AND firings IS NULL AND late IS NULL)
    OR (kind = 'system' AND (from_id IS NULL OR notice = 'handoff_requested') AND notice IS NOT NULL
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
