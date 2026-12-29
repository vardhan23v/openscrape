#!/usr/bin/env bash
#
# Start OpenScrape's MCP server behind a free Cloudflare quick tunnel so
# ChatGPT can use it as a custom MCP server.
#
# This is the "no API key, no OAuth" path: ChatGPT connects with
# Authentication = "No authentication", and OpenScrape exposes its scrape /
# crawl / map / search / extract tools over Streamable HTTP.
#
# The quick tunnel is public while it runs. Keep this terminal open and press
# Ctrl+C when you are done. For a stable/private deployment use OpenAI Secure
# MCP Tunnel or put OAuth in front of a public endpoint instead.
#
# Usage:
#   ./scripts/chatgpt-mcp-tunnel.sh
#   OPENSCRAPE_MCP_PORT=3333 ./scripts/chatgpt-mcp-tunnel.sh
#   # Named tunnel you run yourself (ingress -> http://127.0.0.1:3333):
#   OPENSCRAPE_MCP_PUBLIC_HOST=mcp.example.com ./scripts/chatgpt-mcp-tunnel.sh
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

MCP_PORT="${OPENSCRAPE_MCP_PORT:-3333}"
DATA_DIR="${OPENSCRAPE_DATA_DIR:-.openscrape}"
SQLITE_PATH="${OPENSCRAPE_SQLITE_PATH:-$DATA_DIR/chatgpt-mcp.db}"
LOG_DIR="$DATA_DIR"
mkdir -p "$LOG_DIR"

# Named-tunnel mode: the user runs cloudflared (ingress -> 127.0.0.1:$MCP_PORT)
# themselves; this script then only starts the MCP server with the public
# hostname allowlisted. Quick-tunnel mode needs the cloudflared binary.
PUBLIC_NAMED_HOST="${OPENSCRAPE_MCP_PUBLIC_HOST:-}"
if [[ -z "$PUBLIC_NAMED_HOST" ]] && ! command -v cloudflared >/dev/null 2>&1; then
  cat >&2 <<'EOF'
cloudflared is required for the public quick tunnel.

  macOS:  brew install cloudflared
  Linux:  https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/

No Cloudflare account or API key is needed for `cloudflared tunnel --url`.
EOF
  exit 1
fi

if [[ ! -f apps/mcp-server/dist/index.js ]]; then
  echo "Building @openscrape/mcp-server..."
  pnpm --filter @openscrape/mcp-server build
fi

CF_LOG="$LOG_DIR/cloudflared.log"
MCP_LOG="$LOG_DIR/chatgpt-mcp-server.log"
: >"$CF_LOG"
: >"$MCP_LOG"

MCP_PID=""
CF_PID=""

cleanup() {
  local code=$?
  trap - EXIT INT TERM
  if [[ -n "$MCP_PID" ]] && kill -0 "$MCP_PID" 2>/dev/null; then
    kill "$MCP_PID" 2>/dev/null || true
  fi
  if [[ -n "$CF_PID" ]] && kill -0 "$CF_PID" 2>/dev/null; then
    kill "$CF_PID" 2>/dev/null || true
  fi
  wait 2>/dev/null || true
  exit "$code"
}
trap cleanup EXIT INT TERM

PUBLIC_URL=""
if [[ -n "$PUBLIC_NAMED_HOST" ]]; then
  PUBLIC_URL="https://$PUBLIC_NAMED_HOST"
  echo "Using existing named tunnel $PUBLIC_URL -> http://127.0.0.1:$MCP_PORT (cloudflared not started by this script)."
else
  echo "Starting Cloudflare quick tunnel -> http://127.0.0.1:$MCP_PORT ..."
  cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:$MCP_PORT" >"$CF_LOG" 2>&1 &
  CF_PID=$!

  for _ in $(seq 1 120); do
    PUBLIC_URL="$(grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' "$CF_LOG" | head -n1 || true)"
    [[ -n "$PUBLIC_URL" ]] && break
    if ! kill -0 "$CF_PID" 2>/dev/null; then
      echo "cloudflared exited before publishing a URL. Log:" >&2
      tail -30 "$CF_LOG" >&2
      exit 1
    fi
    sleep 0.25
  done

  if [[ -z "$PUBLIC_URL" ]]; then
    echo "Timed out waiting for the cloudflared URL. Log:" >&2
    tail -30 "$CF_LOG" >&2
    exit 1
  fi
fi

PUBLIC_HOST="${PUBLIC_URL#https://}"

# The MCP SDK validates the exact Host header. cloudflared forwards the public
# host, so include it (plus loopback for local checks). Origins are validated
# only when present; include ChatGPT's origins so browser-side checks pass.
export OPENSCRAPE_MCP_TRANSPORT=http
export OPENSCRAPE_MCP_HOST=127.0.0.1
export OPENSCRAPE_MCP_PORT="$MCP_PORT"
export OPENSCRAPE_MCP_ALLOWED_HOSTS="$PUBLIC_HOST,$PUBLIC_HOST:443,127.0.0.1:$MCP_PORT,localhost:$MCP_PORT,127.0.0.1,localhost"
export OPENSCRAPE_MCP_ALLOWED_ORIGINS="${OPENSCRAPE_MCP_ALLOWED_ORIGINS:-https://chatgpt.com,https://chat.openai.com,https://platform.openai.com}"
export OPENSCRAPE_STORAGE="${OPENSCRAPE_STORAGE:-sqlite}"
export OPENSCRAPE_SQLITE_PATH="$SQLITE_PATH"

# No API key: the loopback listener is unauthenticated (only the tunnel can
# reach it). OPENSCRAPE_CORS_ORIGINS takes precedence over the MCP allowlist,
# so leave it unset here.
unset OPENSCRAPE_API_KEYS OPENSCRAPE_API_KEY OPENSCRAPE_REQUIRE_AUTH OPENSCRAPE_CORS_ORIGINS

echo "Starting OpenScrape MCP HTTP server on 127.0.0.1:$MCP_PORT ..."
node apps/mcp-server/dist/index.js >"$MCP_LOG" 2>&1 &
MCP_PID=$!

LOCAL_OK=""
for _ in $(seq 1 120); do
  # Alive check first: if another (stale) server already holds the port, our
  # node exits with EADDRINUSE while /health still answers from that process.
  if ! kill -0 "$MCP_PID" 2>/dev/null; then
    echo "OpenScrape MCP server exited (is port $MCP_PORT already in use by a manually started server? Stop it first). Log:" >&2
    tail -40 "$MCP_LOG" >&2
    exit 1
  fi
  if curl -fsS "http://127.0.0.1:$MCP_PORT/health" >/dev/null 2>&1; then
    LOCAL_OK=1
    break
  fi
  sleep 0.25
done

if [[ -z "$LOCAL_OK" ]]; then
  echo "OpenScrape MCP server did not become healthy. Log:" >&2
  tail -40 "$MCP_LOG" >&2
  exit 1
fi

# The tunnel can return 502 until the origin is ready; retry briefly.
# Probe /mcp initialize too: /health returns 200 for any Host header, so a
# public hostname missing from OPENSCRAPE_MCP_ALLOWED_HOSTS (403 on /mcp)
# would otherwise look healthy here while ChatGPT fails to connect.
PUBLIC_STATUS="not reachable yet"
for _ in $(seq 1 90); do
  if curl -fsS "$PUBLIC_URL/health" >/dev/null 2>&1 &&
    curl -fsS -X POST "$PUBLIC_URL/mcp" \
      -H 'content-type: application/json' \
      -H 'accept: application/json, text/event-stream' \
      -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"chatgpt-tunnel-probe","version":"1"}}}' \
      >/dev/null 2>&1; then
    PUBLIC_STATUS="reachable (health + MCP initialize OK)"
    break
  fi
  sleep 0.5
done

if [[ "$PUBLIC_STATUS" == "not reachable yet" ]]; then
  # Warn but keep serving: local DNS resolvers can lag/negative-cache fresh
  # trycloudflare hostnames (macOS mDNSResponder does), while ChatGPT
  # resolves remotely. A wrong ingress or missing host allowlist looks the
  # same from here, so verify from ChatGPT/another network before use.
  echo "WARNING: public MCP endpoint did not answer initialize from this machine. Check: tunnel ingress points to http://127.0.0.1:$MCP_PORT, and the public hostname is allowlisted (this script sets OPENSCRAPE_MCP_ALLOWED_HOSTS from the tunnel hostname). Local DNS lag for fresh quick-tunnel hostnames causes the same symptom." >&2
  echo "Logs: $MCP_LOG" >&2
  echo "      $CF_LOG" >&2
  PUBLIC_STATUS="not reachable yet (see WARNING above)"
fi

cat <<EOF

============================================================
 OpenScrape MCP is live for ChatGPT
============================================================
 MCP URL:  $PUBLIC_URL/mcp
 Health:   $PUBLIC_URL/health   ($PUBLIC_STATUS)

 In ChatGPT:
   1. Open https://chatgpt.com/plugins
   2. Click + -> "Add custom MCP server"
   3. Name: OpenScrape
   4. URL:  $PUBLIC_URL/mcp
   5. Authentication: No authentication
   6. Review the warning -> "I understand and want to continue"
   7. "Create as a plugin", then start a new chat and @-mention OpenScrape.

 Try:
   "Scrape https://example.com and summarise it"
   "Map https://example.com and list the URLs"
   "Search the web for the latest Node.js release"

 WARNING: this URL is public and has NO authentication. Anyone with
 the link can use this proxy. Keep this terminal open for the session
 and press Ctrl+C when you are finished.

 Logs: $MCP_LOG
       $CF_LOG
============================================================
EOF

# Keep running until either process stops or the user presses Ctrl+C.
# In named-tunnel mode CF_PID is empty (cloudflared is managed separately).
while kill -0 "$MCP_PID" 2>/dev/null && { [[ -z "$CF_PID" ]] || kill -0 "$CF_PID" 2>/dev/null; }; do
  sleep 1
done
