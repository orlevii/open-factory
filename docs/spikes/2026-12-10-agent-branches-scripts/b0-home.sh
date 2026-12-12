#!/bin/sh
# usage: home.sh <dir> <keyref> [mcp-url]
set -e
mkdir -p "$1"
ln -sfn "/tmp/branches-b0/keys/$2.json" "$1/auth.json"
{ echo 'model = "gpt-6-luna"'; echo 'model_reasoning_effort = "low"'
  if [ -n "$3" ]; then printf '[mcp_servers.factory]\nurl = "%s"\nbearer_token_env_var = "OPEN_FACTORY_AGENT_TOKEN"\n' "$3"; fi; } > "$1/config.toml"
