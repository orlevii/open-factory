#!/bin/bash
# usage: dx.sh <agent-token> <claude args...>
. /tmp/spike-branches-2/env.sh
W=/tmp/spike-branches-2/dws
TOK=$1; shift
exec docker exec -i -u 1000:1000 -w $W -e HOME=/home/agent -e USER=agent -e CLAUDE_CONFIG_DIR=$W/.claude-config -e DISABLE_AUTOUPDATER=1 -e CLAUDE_CODE_OAUTH_TOKEN -e OPEN_FACTORY_AGENT_TOKEN=$TOK spike-branches-c1 sh -c 'echo $$ > /tmp/open-factory-harness.pid && exec "$0" "$@"' claude -p --model haiku --dangerously-skip-permissions --output-format json "$@" < /dev/null
