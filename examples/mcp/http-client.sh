#!/usr/bin/env bash
# Minimal Streamable HTTP MCP exchange with curl.
# Start the server first:
#   OPENSCRAPE_MCP_TRANSPORT=http \
#   OPENSCRAPE_MCP_PORT=3333 \
#   OPENSCRAPE_API_KEYS=dev-secret \
#   node apps/mcp-server/dist/index.js
set -euo pipefail

BASE="${OPENSCRAPE_MCP_URL:-http://localhost:3333}"
KEY="${OPENSCRAPE_API_KEY:-dev-secret}"

curl -s "$BASE/health" | jq .

SESSION=$(curl -s -D - "$BASE/mcp" \
  -H "authorization: Bearer $KEY" \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{
    "jsonrpc":"2.0","id":1,"method":"initialize",
    "params":{
      "protocolVersion":"2025-06-18",
      "capabilities":{},
      "clientInfo":{"name":"curl","version":"1.0"}
    }
  }' | awk 'BEGIN{IGNORECASE=1} /^mcp-session-id:/ {print $2}' | tr -d '\r')

echo "session: $SESSION"

curl -s "$BASE/mcp" \
  -H "authorization: Bearer $KEY" \
  -H "mcp-session-id: $SESSION" \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' | jq .
