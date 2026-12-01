DROP INDEX IF EXISTS "session_events_tool_use_idx";--> statement-breakpoint
CREATE INDEX "session_events_call_idx" ON "session_events" USING btree ("agent_id",(payload->>'callId')) WHERE "session_events"."type" = 'tool_call';
