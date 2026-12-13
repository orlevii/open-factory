-- Brownie (spec §5.6, Or's approved exception 2026-12-12): stored "factory" kind and identity tokens become the
-- system's, so old history parses with the current schemas. Exact structured tokens only, never free text. A string
-- replace on the jsonb text form is exact: jsonb prints `"key": "value"` and escapes every quote inside a string
-- (`\"`), so a pattern with bare quotes never matches inside a body, a text or a tool argument string. Tool inputs
-- and arguments may hold objects, so tool rows are rewritten on exact paths with jsonb_set.
-- Envelopes in a message_in: the sender, its kind and the restart notice's name.
UPDATE "session_events"
SET "payload" = replace(replace(replace("payload"::text,
      '"fromKind": "factory"', '"fromKind": "system"'),
      '"from": "@factory"', '"from": "@brownie"'),
      '"notice": "factory_restarted"', '"notice": "server_restarted"')::jsonb
WHERE "type" = 'message_in'
  AND ("payload"::text LIKE '%"fromKind": "factory"%'
    OR "payload"::text LIKE '%"from": "@factory"%'
    OR "payload"::text LIKE '%"notice": "factory\_restarted"%');
--> statement-breakpoint
-- `by: "@factory"`: every event type whose schema has a `by` (a message_in's envelope `by` and a peer_left
-- subject's `left.by`, the server events' own `by`). Tool and harness notice rows are not listed: their objects are
-- free-form.
UPDATE "session_events"
SET "payload" = replace("payload"::text, '"by": "@factory"', '"by": "@brownie"')::jsonb
WHERE "type" IN ('message_in', 'control', 'session_reset', 'config_changed', 'spawned', 'terminated', 'hibernated',
    'background_work_lost', 'viewport_takeover', 'viewport_handback', 'viewport_turn_interrupted',
    'viewport_tasks_stopped', 'viewport_driver_moved', 'operator_input')
  AND "payload"::text LIKE '%"by": "@factory"%';
--> statement-breakpoint
-- An MCP tool call's server (Claude and Codex); `args.tool` is the bare tool name and stays.
UPDATE "session_events"
SET "payload" = jsonb_set("payload", '{args,server}', '"brownie"')
WHERE "type" = 'tool_call'
  AND "payload"->'args'->>'op' = 'mcp'
  AND "payload"->'args'->>'server' = 'factory';
--> statement-breakpoint
-- Claude's MCP tool name `mcp__factory__<tool>` (14 characters before the tool).
UPDATE "session_events"
SET "payload" = jsonb_set("payload", '{name}', to_jsonb('mcp__brownie__' || substr("payload"->>'name', 15)))
WHERE "type" = 'tool_call'
  AND "payload"->>'name' LIKE 'mcp\_\_factory\_\_%';
--> statement-breakpoint
-- A refused call's tool name, the same Claude name.
UPDATE "session_events"
SET "payload" = jsonb_set("payload", '{toolName}', to_jsonb('mcp__brownie__' || substr("payload"->>'toolName', 15)))
WHERE "type" = 'permission_denied'
  AND "payload"->>'toolName' LIKE 'mcp\_\_factory\_\_%';
--> statement-breakpoint
-- The MCP server's name in a session start's `mcpServers` (the only `name` key a session_started holds).
UPDATE "session_events"
SET "payload" = replace("payload"::text, '"name": "factory"', '"name": "brownie"')::jsonb
WHERE "type" = 'session_started'
  AND "payload"::text LIKE '%"name": "factory"%';
--> statement-breakpoint
UPDATE "session_events"
SET "payload" = jsonb_set("payload", '{reason}', '"server_restarted"')
WHERE "type" = 'background_work_lost'
  AND "payload"->>'reason' = 'factory_restarted';
--> statement-breakpoint
UPDATE "session_events"
SET "payload" = jsonb_set("payload", '{terminalReason}', '"server_restarted"')
WHERE "type" = 'turn_end'
  AND "payload"->>'terminalReason' = 'factory_restarted';
--> statement-breakpoint
-- A chat_action's actor (a branch's idle end).
UPDATE "messages"
SET "action" = jsonb_set("action", '{actor,kind}', '"system"')
WHERE "notice" = 'chat_action'
  AND "action"->'actor'->>'kind' = 'factory';
--> statement-breakpoint
-- The settings subject only: another subject kind's `subject` is a name (a project may be called "factory").
UPDATE "messages"
SET "action" = jsonb_set("action", '{subject}', '"team"')
WHERE "notice" = 'chat_action'
  AND "action"->>'subjectKind' = 'settings'
  AND "action"->>'subject' = 'factory';
--> statement-breakpoint
UPDATE "messages" SET "notice" = 'server_restarted' WHERE "notice" = 'factory_restarted';
--> statement-breakpoint
UPDATE "turns" SET "terminal_reason" = 'server_restarted' WHERE "terminal_reason" = 'factory_restarted';
