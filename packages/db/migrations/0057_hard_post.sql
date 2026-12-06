ALTER TABLE "messages" ADD COLUMN "action" jsonb;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_action" CHECK ("messages"."action" IS NULL OR ("messages"."kind" = 'system' AND "messages"."notice" = 'chat_action'));--> statement-breakpoint
-- Chief of Staff spec §6.2 (hand-written, as 0048): a `chat_action` row is from the Chief of Staff that acted, so the
-- system clause allows a sender for that notice too. Every other clause is 0048's, unchanged.
ALTER TABLE "messages" DROP CONSTRAINT "messages_sender_kind_check";--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_sender_kind_check" CHECK (
       (kind = 'message' AND from_id IS NOT NULL AND notice IS NULL AND subject_agent_id IS NULL
        AND task_id IS NULL AND comment_id IS NULL
        AND schedule_id IS NULL AND author_id IS NULL
        AND due_at IS NULL AND firings IS NULL AND late IS NULL)
    OR (kind = 'system' AND (from_id IS NULL OR notice IN ('handoff_requested','chat_action')) AND notice IS NOT NULL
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
