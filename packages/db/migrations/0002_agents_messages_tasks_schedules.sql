-- Hand-written: the sequences behind tasks.number and schedules.number (the schema defaults call nextval on them).
CREATE SEQUENCE "task_number_seq";--> statement-breakpoint
CREATE SEQUENCE "schedule_number_seq";--> statement-breakpoint
CREATE TABLE "agent_commands" (
	"agent_id" text PRIMARY KEY NOT NULL,
	"commands" jsonb NOT NULL,
	"harness_version" text,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agents" (
	"id" text PRIMARY KEY NOT NULL,
	"display_name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"session_id" text,
	"status" text DEFAULT 'hibernated' NOT NULL,
	"kind" text DEFAULT 'persistent' NOT NULL,
	"branch_name" text,
	"brief" text,
	"brief_message_id" text,
	"reports_to" text NOT NULL,
	"started_credential_id" text,
	"color" smallint,
	"last_error" text,
	"error_kind" text,
	"attempting" boolean DEFAULT false NOT NULL,
	"errored_reported" boolean DEFAULT false NOT NULL,
	"runtime_journal" jsonb,
	"rate_limit_notice_owed" boolean DEFAULT false NOT NULL,
	"docker_inside_notified" text,
	"archived_at" timestamp with time zone,
	"archived_by" text,
	"archived_with_parent" boolean DEFAULT false NOT NULL,
	"deleted_at" timestamp with time zone,
	"terminated_at" timestamp with time zone,
	"terminated_by" text,
	"chief_of_staff" boolean DEFAULT false NOT NULL,
	"description_by" text,
	"workspace_pinned" boolean DEFAULT false NOT NULL,
	"workspace_deleted_at" timestamp with time zone,
	"last_activity_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agents_color" CHECK ("agents"."color" IS NULL OR "agents"."color" BETWEEN 1 AND 12),
	CONSTRAINT "agents_kind" CHECK ("agents"."kind" IN ('persistent','ephemeral','branch')),
	CONSTRAINT "agents_terminated_ephemeral" CHECK ("agents"."kind" = 'ephemeral' OR ("agents"."terminated_at" IS NULL AND "agents"."terminated_by" IS NULL)),
	CONSTRAINT "agents_chief_of_staff_persistent" CHECK (NOT "agents"."chief_of_staff" OR "agents"."kind" = 'persistent')
);
--> statement-breakpoint
CREATE TABLE "form_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"user_id" text NOT NULL,
	"kind" text DEFAULT 'form' NOT NULL,
	"capability" text,
	"title" text,
	"reason" text NOT NULL,
	"fields" jsonb NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"answers" jsonb,
	"decline_note" text,
	"message_id" text,
	"created_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" text,
	CONSTRAINT "form_requests_kind" CHECK ("form_requests"."kind" IN ('form','access')),
	CONSTRAINT "form_requests_capability" CHECK ("form_requests"."capability" IS NULL OR "form_requests"."capability" IN ('browser','docker')),
	CONSTRAINT "form_requests_kind_shape" CHECK (("form_requests"."kind" = 'form' AND "form_requests"."capability" IS NULL AND "form_requests"."title" IS NOT NULL)
        OR ("form_requests"."kind" = 'access' AND "form_requests"."capability" IS NOT NULL AND "form_requests"."title" IS NULL
          AND "form_requests"."fields" = '[]'::jsonb AND "form_requests"."state" <> 'provided')),
	CONSTRAINT "form_requests_state" CHECK ("form_requests"."state" IN ('open','answered','provided','declined','expired','withdrawn')),
	CONSTRAINT "form_requests_resolved" CHECK (("form_requests"."state" = 'open') = ("form_requests"."resolved_at" IS NULL)),
	CONSTRAINT "form_requests_title" CHECK (char_length("form_requests"."title") BETWEEN 1 AND 80),
	CONSTRAINT "form_requests_reason" CHECK (char_length("form_requests"."reason") BETWEEN 1 AND 500),
	CONSTRAINT "form_requests_decline_note" CHECK ("form_requests"."decline_note" IS NULL OR ("form_requests"."state" = 'declined' AND char_length("form_requests"."decline_note") <= 500))
);
--> statement-breakpoint
CREATE TABLE "handoff_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"user_id" text NOT NULL,
	"reason" text NOT NULL,
	"message_id" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"resolved_by" text,
	"resolution" text,
	CONSTRAINT "handoff_requests_resolution" CHECK ("handoff_requests"."resolution" IS NULL OR "handoff_requests"."resolution" IN ('handed_back','replaced','agent_ended','expired')),
	CONSTRAINT "handoff_requests_resolved" CHECK (("handoff_requests"."resolved_at" IS NULL) = ("handoff_requests"."resolution" IS NULL)),
	CONSTRAINT "handoff_requests_reason" CHECK (char_length("handoff_requests"."reason") BETWEEN 1 AND 500)
);
--> statement-breakpoint
CREATE TABLE "inbox_items" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"message_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "loop_holds" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_a" text NOT NULL,
	"agent_b" text NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"resumed_at" timestamp with time zone,
	"resumed_by" text,
	CONSTRAINT "loop_holds_order" CHECK ("loop_holds"."agent_a" < "loop_holds"."agent_b")
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text DEFAULT 'message' NOT NULL,
	"from_id" text,
	"notice" text,
	"subject_agent_id" text,
	"subject_seq" integer,
	"subject_credential_id" text,
	"to_id" text,
	"to_all_humans" boolean DEFAULT false NOT NULL,
	"redirected_from" text,
	"from_tool_use_id" text,
	"delivered_event_seq" integer,
	"recipient_ids" text[],
	"body" text NOT NULL,
	"urgent" boolean DEFAULT false NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"loop_hold_id" text,
	"handoff_request_id" text,
	"form_request_id" text,
	"delivered_turn_id" text,
	"task_id" text,
	"comment_id" text,
	"schedule_id" text,
	"author_id" text,
	"due_at" timestamp with time zone,
	"firings" integer,
	"late" boolean,
	"client_message_id" text,
	"attachments" jsonb,
	"action" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivered_at" timestamp with time zone,
	CONSTRAINT "messages_recipients" CHECK ("messages"."kind" <> 'message' OR "messages"."recipient_ids" IS NOT NULL),
	CONSTRAINT "messages_handoff_request" CHECK ("messages"."handoff_request_id" IS NULL OR ("messages"."kind" = 'system' AND "messages"."notice" = 'handoff_requested')),
	CONSTRAINT "messages_form_request" CHECK ("messages"."form_request_id" IS NULL OR ("messages"."kind" = 'system' AND "messages"."notice" = 'form_requested')),
	CONSTRAINT "messages_action" CHECK ("messages"."action" IS NULL OR ("messages"."kind" = 'system' AND "messages"."notice" = 'chat_action'))
);
--> statement-breakpoint
CREATE TABLE "session_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"seq" integer NOT NULL,
	"turn_id" text,
	"type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "turns" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"origin_kind" text,
	"model" text,
	"input_tokens" integer,
	"output_tokens" integer,
	"cached_input_tokens" integer,
	"cache_write_tokens" integer,
	"reasoning_tokens" integer,
	"cost_usd" numeric(12, 6),
	"is_error" boolean,
	"terminal_reason" text,
	"end_event_seq" integer,
	"end_entry_id" text,
	"task_id" text,
	"credential_id" text
);
--> statement-breakpoint
CREATE TABLE "uploads" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"uploader_id" text NOT NULL,
	"stored_path" text NOT NULL,
	"original_name" text NOT NULL,
	"kind" text NOT NULL,
	"bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"width" integer,
	"height" integer,
	"message_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_comments" (
	"id" text PRIMARY KEY NOT NULL,
	"task_id" text NOT NULL,
	"author_id" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_dependencies" (
	"task_id" text NOT NULL,
	"depends_on_task_id" text NOT NULL,
	CONSTRAINT "task_dependencies_task_id_depends_on_task_id_pk" PRIMARY KEY("task_id","depends_on_task_id"),
	CONSTRAINT "task_dependencies_self_check" CHECK ("task_dependencies"."task_id" <> "task_dependencies"."depends_on_task_id")
);
--> statement-breakpoint
CREATE TABLE "task_events" (
	"id" text PRIMARY KEY NOT NULL,
	"task_id" text NOT NULL,
	"actor_id" text NOT NULL,
	"type" text NOT NULL,
	"from_value" jsonb,
	"to_value" jsonb,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_events_type_check" CHECK ("task_events"."type" IN ('created','status','assignee','title','body','depends_on','links'))
);
--> statement-breakpoint
CREATE TABLE "task_links" (
	"id" text PRIMARY KEY NOT NULL,
	"task_id" text NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"target" text,
	"agent_id" text,
	"title" text,
	CONSTRAINT "task_links_kind_check" CHECK ("task_links"."kind" IN ('url','pr','file','agent')),
	CONSTRAINT "task_links_agent_check" CHECK (("task_links"."kind" = 'agent') = ("task_links"."agent_id" IS NOT NULL AND "task_links"."target" IS NULL)),
	CONSTRAINT "task_links_target_check" CHECK ("task_links"."kind" = 'agent' OR "task_links"."target" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" text PRIMARY KEY NOT NULL,
	"number" integer DEFAULT nextval('task_number_seq') NOT NULL,
	"title" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"assignee_agent_id" text,
	"created_by_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tasks_number_unique" UNIQUE("number"),
	CONSTRAINT "tasks_status_check" CHECK ("tasks"."status" IN ('open','in_progress','done','cancelled'))
);
--> statement-breakpoint
CREATE TABLE "schedules" (
	"id" text PRIMARY KEY NOT NULL,
	"number" integer DEFAULT nextval('schedule_number_seq') NOT NULL,
	"target_agent_id" text NOT NULL,
	"cron" text,
	"run_at" timestamp with time zone,
	"timezone" text NOT NULL,
	"body" text NOT NULL,
	"created_by_id" text NOT NULL,
	"body_author_id" text NOT NULL,
	"next_run_at" timestamp with time zone,
	"last_fired_at" timestamp with time zone,
	"fail_count" integer DEFAULT 0 NOT NULL,
	"retry_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "schedules_number_unique" UNIQUE("number"),
	CONSTRAINT "schedules_when_check" CHECK (num_nonnulls("schedules"."cron", "schedules"."run_at") = 1)
);
--> statement-breakpoint
ALTER TABLE "agent_commands" ADD CONSTRAINT "agent_commands_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_id_principals_id_fk" FOREIGN KEY ("id") REFERENCES "public"."principals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_brief_message_id_messages_id_fk" FOREIGN KEY ("brief_message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_reports_to_principals_id_fk" FOREIGN KEY ("reports_to") REFERENCES "public"."principals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_started_credential_id_credentials_id_fk" FOREIGN KEY ("started_credential_id") REFERENCES "public"."credentials"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_archived_by_principals_id_fk" FOREIGN KEY ("archived_by") REFERENCES "public"."principals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_terminated_by_principals_id_fk" FOREIGN KEY ("terminated_by") REFERENCES "public"."principals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_description_by_agents_id_fk" FOREIGN KEY ("description_by") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_requests" ADD CONSTRAINT "form_requests_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_requests" ADD CONSTRAINT "form_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_requests" ADD CONSTRAINT "form_requests_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_requests" ADD CONSTRAINT "form_requests_resolved_by_principals_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."principals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handoff_requests" ADD CONSTRAINT "handoff_requests_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handoff_requests" ADD CONSTRAINT "handoff_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handoff_requests" ADD CONSTRAINT "handoff_requests_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handoff_requests" ADD CONSTRAINT "handoff_requests_resolved_by_principals_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."principals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_items" ADD CONSTRAINT "inbox_items_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_items" ADD CONSTRAINT "inbox_items_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loop_holds" ADD CONSTRAINT "loop_holds_agent_a_agents_id_fk" FOREIGN KEY ("agent_a") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loop_holds" ADD CONSTRAINT "loop_holds_agent_b_agents_id_fk" FOREIGN KEY ("agent_b") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loop_holds" ADD CONSTRAINT "loop_holds_resumed_by_users_id_fk" FOREIGN KEY ("resumed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_from_id_principals_id_fk" FOREIGN KEY ("from_id") REFERENCES "public"."principals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_subject_agent_id_agents_id_fk" FOREIGN KEY ("subject_agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_subject_credential_id_credentials_id_fk" FOREIGN KEY ("subject_credential_id") REFERENCES "public"."credentials"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_to_id_principals_id_fk" FOREIGN KEY ("to_id") REFERENCES "public"."principals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_redirected_from_agents_id_fk" FOREIGN KEY ("redirected_from") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_loop_hold_id_loop_holds_id_fk" FOREIGN KEY ("loop_hold_id") REFERENCES "public"."loop_holds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_handoff_request_id_handoff_requests_id_fk" FOREIGN KEY ("handoff_request_id") REFERENCES "public"."handoff_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_form_request_id_form_requests_id_fk" FOREIGN KEY ("form_request_id") REFERENCES "public"."form_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_delivered_turn_id_turns_id_fk" FOREIGN KEY ("delivered_turn_id") REFERENCES "public"."turns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_schedule_id_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."schedules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_author_id_principals_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."principals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_events" ADD CONSTRAINT "session_events_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_events" ADD CONSTRAINT "session_events_turn_id_turns_id_fk" FOREIGN KEY ("turn_id") REFERENCES "public"."turns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "turns" ADD CONSTRAINT "turns_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "turns" ADD CONSTRAINT "turns_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "turns" ADD CONSTRAINT "turns_credential_id_credentials_id_fk" FOREIGN KEY ("credential_id") REFERENCES "public"."credentials"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "uploads" ADD CONSTRAINT "uploads_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "uploads" ADD CONSTRAINT "uploads_uploader_id_users_id_fk" FOREIGN KEY ("uploader_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "uploads" ADD CONSTRAINT "uploads_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_comments" ADD CONSTRAINT "task_comments_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_comments" ADD CONSTRAINT "task_comments_author_id_principals_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."principals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_dependencies" ADD CONSTRAINT "task_dependencies_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_dependencies" ADD CONSTRAINT "task_dependencies_depends_on_task_id_tasks_id_fk" FOREIGN KEY ("depends_on_task_id") REFERENCES "public"."tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_actor_id_principals_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."principals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_links" ADD CONSTRAINT "task_links_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_links" ADD CONSTRAINT "task_links_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_assignee_agent_id_agents_id_fk" FOREIGN KEY ("assignee_agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_created_by_id_principals_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."principals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_target_agent_id_agents_id_fk" FOREIGN KEY ("target_agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_created_by_id_principals_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."principals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_body_author_id_principals_id_fk" FOREIGN KEY ("body_author_id") REFERENCES "public"."principals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agents_chief_of_staff_owner_unique" ON "agents" USING btree ("reports_to") WHERE "agents"."chief_of_staff";--> statement-breakpoint
CREATE INDEX "agents_spawned_idx" ON "agents" USING btree ("reports_to","created_at") WHERE "agents"."kind" = 'ephemeral';--> statement-breakpoint
CREATE INDEX "agents_ended_idx" ON "agents" USING btree (coalesce("terminated_at", "archived_at") desc) WHERE "agents"."kind" <> 'branch' and ("agents"."terminated_at" is not null or "agents"."archived_at" is not null);--> statement-breakpoint
CREATE INDEX "form_requests_open_idx" ON "form_requests" USING btree ("agent_id","created_at") WHERE "form_requests"."state" = 'open';--> statement-breakpoint
CREATE UNIQUE INDEX "form_requests_open_access_idx" ON "form_requests" USING btree ("agent_id","capability") WHERE "form_requests"."kind" = 'access' AND "form_requests"."state" = 'open';--> statement-breakpoint
CREATE UNIQUE INDEX "handoff_requests_open_unique" ON "handoff_requests" USING btree ("agent_id") WHERE "handoff_requests"."resolved_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "inbox_items_user_message_unique" ON "inbox_items" USING btree ("user_id","message_id");--> statement-breakpoint
CREATE INDEX "inbox_items_user_created_idx" ON "inbox_items" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "inbox_items_unread_idx" ON "inbox_items" USING btree ("user_id") WHERE "inbox_items"."read_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "loop_holds_open_unique" ON "loop_holds" USING btree ("agent_a","agent_b") WHERE "loop_holds"."resumed_at" is null;--> statement-breakpoint
CREATE INDEX "messages_to_state_idx" ON "messages" USING btree ("to_id","state","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "messages_schedule_pending_idx" ON "messages" USING btree ("schedule_id","to_id") WHERE "messages"."state" IN ('pending','loop_held') AND "messages"."schedule_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "messages_from_idx" ON "messages" USING btree ("from_id","created_at");--> statement-breakpoint
CREATE INDEX "messages_delivered_turn_idx" ON "messages" USING btree ("delivered_turn_id") WHERE "messages"."delivered_turn_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "messages_client_id_unique" ON "messages" USING btree ("from_id","client_message_id","to_id") WHERE "messages"."client_message_id" is not null;--> statement-breakpoint
CREATE INDEX "messages_chat_in_idx" ON "messages" USING btree ("to_id","from_id","created_at") WHERE "messages"."kind" = 'message';--> statement-breakpoint
CREATE INDEX "messages_chat_action_idx" ON "messages" USING btree ("from_id","to_id","created_at") WHERE "messages"."notice" = 'chat_action';--> statement-breakpoint
CREATE INDEX "messages_loop_hold_idx" ON "messages" USING btree ("loop_hold_id") WHERE "messages"."loop_hold_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "session_events_agent_seq_unique" ON "session_events" USING btree ("agent_id","seq");--> statement-breakpoint
CREATE INDEX "session_events_terminated_idx" ON "session_events" USING btree ("agent_id") WHERE "session_events"."type" = 'terminated';--> statement-breakpoint
CREATE INDEX "session_events_viewport_idx" ON "session_events" USING btree ("agent_id","seq") WHERE "session_events"."type" in ('viewport_takeover', 'viewport_handback');--> statement-breakpoint
CREATE INDEX "session_events_operator_input_idx" ON "session_events" USING btree ("agent_id","at") WHERE "session_events"."type" = 'operator_input';--> statement-breakpoint
CREATE INDEX "session_events_call_idx" ON "session_events" USING btree ("agent_id",(payload->>'callId')) WHERE "session_events"."type" = 'tool_call';--> statement-breakpoint
CREATE INDEX "session_events_result_idx" ON "session_events" USING btree ("agent_id",(payload->>'callId')) WHERE "session_events"."type" = 'tool_result';--> statement-breakpoint
CREATE INDEX "turns_agent_started_idx" ON "turns" USING btree ("agent_id","started_at");--> statement-breakpoint
CREATE INDEX "turns_task_idx" ON "turns" USING btree ("task_id") WHERE "turns"."task_id" is not null;--> statement-breakpoint
CREATE INDEX "turns_credential_started_idx" ON "turns" USING btree ("credential_id","started_at");--> statement-breakpoint
CREATE INDEX "turns_started_idx" ON "turns" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "uploads_message_idx" ON "uploads" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "uploads_unsent_idx" ON "uploads" USING btree ("created_at") WHERE "uploads"."message_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "task_comments_task_id_id_unique" ON "task_comments" USING btree ("task_id","id");--> statement-breakpoint
CREATE INDEX "task_comments_task_created_idx" ON "task_comments" USING btree ("task_id","created_at","id");--> statement-breakpoint
CREATE INDEX "task_dependencies_depends_on_idx" ON "task_dependencies" USING btree ("depends_on_task_id");--> statement-breakpoint
CREATE INDEX "task_events_task_at_idx" ON "task_events" USING btree ("task_id","at","id");--> statement-breakpoint
CREATE INDEX "task_links_task_position_idx" ON "task_links" USING btree ("task_id","position");--> statement-breakpoint
CREATE INDEX "tasks_status_updated_idx" ON "tasks" USING btree ("status","updated_at" DESC NULLS LAST,"id");--> statement-breakpoint
CREATE INDEX "tasks_assignee_status_idx" ON "tasks" USING btree ("assignee_agent_id","status");--> statement-breakpoint
CREATE INDEX "tasks_created_by_idx" ON "tasks" USING btree ("created_by_id");--> statement-breakpoint
CREATE INDEX "schedules_due_idx" ON "schedules" USING btree ("next_run_at") WHERE "schedules"."deleted_at" is null and "schedules"."paused_at" is null and "schedules"."next_run_at" is not null;--> statement-breakpoint
CREATE INDEX "schedules_target_idx" ON "schedules" USING btree ("target_agent_id") WHERE "schedules"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "schedules_creator_idx" ON "schedules" USING btree ("created_by_id") WHERE "schedules"."deleted_at" is null;--> statement-breakpoint
-- Hand-written, not in the drizzle schema: the messages and inbox_items checks, the messages (task_id, comment_id)
-- foreign key to task_comments, and two partial indexes on messages.
ALTER TABLE inbox_items ADD CONSTRAINT inbox_items_kind_check CHECK ((kind = ANY (ARRAY['message'::text, 'mention'::text, 'task_event'::text, 'credential'::text, 'member_update'::text])));--> statement-breakpoint
ALTER TABLE messages ADD CONSTRAINT messages_recipient_check CHECK ((num_nonnulls(to_id, NULLIF(to_all_humans, false)) = 1));--> statement-breakpoint
ALTER TABLE messages ADD CONSTRAINT messages_sender_kind_check CHECK ((((kind = 'message'::text) AND (from_id IS NOT NULL) AND (notice IS NULL) AND (subject_agent_id IS NULL) AND (task_id IS NULL) AND (comment_id IS NULL) AND (schedule_id IS NULL) AND (author_id IS NULL) AND (due_at IS NULL) AND (firings IS NULL) AND (late IS NULL)) OR ((kind = 'system'::text) AND ((from_id IS NULL) OR (notice = ANY (ARRAY['handoff_requested'::text, 'chat_action'::text, 'form_requested'::text]))) AND (notice IS NOT NULL) AND (task_id IS NULL) AND (comment_id IS NULL) AND (schedule_id IS NULL) AND (author_id IS NULL) AND (due_at IS NULL) AND (firings IS NULL) AND (late IS NULL)) OR ((kind = 'member_update'::text) AND (to_id IS NOT NULL) AND (task_id IS NULL) AND (comment_id IS NULL) AND (schedule_id IS NULL) AND (author_id IS NULL) AND (due_at IS NULL) AND (firings IS NULL) AND (late IS NULL) AND (((from_id IS NOT NULL) AND (subject_agent_id IS NULL) AND (notice IS NULL)) OR ((from_id IS NULL) AND (subject_agent_id IS NOT NULL) AND (notice IS NOT NULL)))) OR ((kind = ANY (ARRAY['peer_joined'::text, 'peer_left'::text])) AND (from_id IS NULL) AND (subject_agent_id IS NOT NULL) AND (notice IS NOT NULL) AND (to_id IS NOT NULL) AND (task_id IS NULL) AND (comment_id IS NULL) AND (schedule_id IS NULL) AND (author_id IS NULL) AND (due_at IS NULL) AND (firings IS NULL) AND (late IS NULL)) OR ((kind = 'task_assigned'::text) AND (from_id IS NULL) AND (notice IS NULL) AND (subject_agent_id IS NULL) AND (task_id IS NOT NULL) AND (comment_id IS NULL) AND (to_id IS NOT NULL) AND (schedule_id IS NULL) AND (author_id IS NULL) AND (due_at IS NULL) AND (firings IS NULL) AND (late IS NULL)) OR ((kind = 'task_comment'::text) AND (from_id IS NOT NULL) AND (notice IS NULL) AND (subject_agent_id IS NULL) AND (task_id IS NOT NULL) AND (comment_id IS NOT NULL) AND (schedule_id IS NULL) AND (author_id IS NULL) AND (due_at IS NULL) AND (firings IS NULL) AND (late IS NULL)) OR ((kind = 'task_update'::text) AND (from_id IS NULL) AND (notice = ANY (ARRAY['done'::text, 'cancelled'::text, 'unblocked'::text, 'unassigned'::text, 'status_changed'::text, 'edited'::text])) AND (subject_agent_id IS NULL) AND (task_id IS NOT NULL) AND (comment_id IS NULL) AND (to_all_humans = false) AND (schedule_id IS NULL) AND (author_id IS NULL) AND (due_at IS NULL) AND (firings IS NULL) AND (late IS NULL)) OR ((kind = 'scheduled'::text) AND (from_id IS NULL) AND (notice IS NULL) AND (subject_agent_id IS NULL) AND (task_id IS NULL) AND (comment_id IS NULL) AND (to_id IS NOT NULL) AND (to_all_humans = false) AND (schedule_id IS NOT NULL) AND (author_id IS NOT NULL) AND (due_at IS NOT NULL) AND (firings IS NOT NULL) AND (firings >= 1) AND (late IS NOT NULL))));--> statement-breakpoint
ALTER TABLE messages ADD CONSTRAINT messages_state_check CHECK ((state = ANY (ARRAY['pending'::text, 'delivered'::text, 'rejected'::text, 'cancelled'::text, 'loop_held'::text])));--> statement-breakpoint
ALTER TABLE messages ADD CONSTRAINT messages_task_comment_fk FOREIGN KEY (task_id, comment_id) REFERENCES task_comments(task_id, id);--> statement-breakpoint
CREATE INDEX messages_schedule_idx ON messages USING btree (schedule_id) WHERE (schedule_id IS NOT NULL);--> statement-breakpoint
CREATE INDEX messages_task_idx ON messages USING btree (task_id) WHERE (task_id IS NOT NULL);
