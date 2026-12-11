#!/usr/bin/env bash
# Minimal Streamable HTTP MCP exchange with curl (stateless, no auth).
# Start the server first:
#   OPENSCRAPE_MCP_TRANSPORT=http \
#   OPENSCRAPE_MCP_PORT=3333 \
#   node apps/mcp-server/dist/index.js
set -euo pipefail

BASE="${OPENSCRAPE_MCP_URL:-http://127.0.0.1:3333}"

curl -s "$BASE/health" | jq .

curl -s "$BASE/mcp" \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{
    "jsonrpc":"2.0","id":1,"method":"initialize",
    "params":{
      "protocolVersion":"2025-06-18",
      "capabilities":{},
      "clientInfo":{"name":"curl","version":"1.0"}
    }
  }' | jq .

curl -s "$BASE/mcp" \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' | jq .
