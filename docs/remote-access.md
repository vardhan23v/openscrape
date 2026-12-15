# Remote access & deployment

How to expose OpenScrape to remote agents reliably — without ever exposing
an unauthenticated public scraping endpoint by default.

```
remote MCP client ──https──▶ https://mcp.openscrape.dev/mcp
                                  │  Cloudflare edge (TLS, DNS)
                                  ▼
                        cloudflared named tunnel
                                  ▼
                     127.0.0.1:3333  (loopback origin, API key required)
```

Local development stays simple: stdio needs no keys and no `.env`, and the
loopback HTTP listener needs no keys either. Authentication, rate limiting,
and host checks engage automatically once keys/allowlist are configured —
and a non-loopback bind without keys refuses to start.

> **Status (verified 2026-12-15): the public hostname is NOT operational
> yet.** The `openscrape.dev` Cloudflare zone is still `pending`
> (`activation_failure_reason: unresolvable`); public NS lookups return
> nothing, so `mcp.openscrape.dev` does not resolve. The loopback origin,
> gateway auth/limits, and Docker/Compose wiring below are implemented and
> tested locally; the remaining step is delegating the domain's nameservers
> at the registrar (see [Cloudflare setup](#cloudflare-named-tunnel)). Do
> not point clients at the hostname until the checks in
> [Verification](#verification) pass.

## The remote MCP gateway

`OPENSCRAPE_MCP_TRANSPORT=http` serves stateless Streamable HTTP:

| Route | Auth | Purpose |
| --- | --- | --- |
| `POST /mcp` | API key when keys configured | MCP protocol (initialize, tools/list, tools/call) |
| `GET /health` | public | Liveness: status, version, tool names, browser availability |
| `GET /ready` | public | Readiness: 200 when listening and browser not in failed-launch state |
| `GET /version` | public | Name, version, transport, tool count, Node version |

Controls on `/mcp`:

- **API-key auth** — `Authorization: Bearer <key>` or `x-api-key: <key>`,
  compared by SHA-256 hash + `timingSafeEqual` (no length/timing leakage).
  Missing/wrong key → `401` with `WWW-Authenticate: Bearer`.
- **Rate limiting** — fixed window per client IP (default 120/min),
  `429` + `Retry-After`. Set `OPENSCRAPE_TRUST_PROXY=true` behind a
  tunnel/proxy so `cf-connecting-ip`/`x-forwarded-for` identifies clients;
  leave it off for direct listeners (headers would be spoofable).
- **Body cap** — POST bodies over `OPENSCRAPE_MCP_MAX_BODY_BYTES`
  (default 2 MiB) → `413`; malformed JSON → `400`.
- **CORS** — only origins in `OPENSCRAPE_MCP_ALLOWED_ORIGINS` are echoed;
  with no allowlist, no CORS headers are emitted (server-to-server clients
  don't need them).
- **Host/origin validation** — `OPENSCRAPE_MCP_ALLOWED_HOSTS` /
  `OPENSCRAPE_MCP_ALLOWED_ORIGINS` enable the MCP SDK's DNS-rebinding
  protection. Behind a tunnel, allowlist the public hostname.
- **Timeouts** — header timeout 20s, request timeout 180s, keep-alive 5s.
- **Graceful shutdown** — SIGINT/SIGTERM drains the listener, force-closes
  stragglers after 10s, closes the browser, exits 0 (second signal exits 1).
- **Logs** — one structured JSON line per request on stderr
  (`route`, `status`, `durationMs`, `requestId`). Bodies, headers, keys,
  and scraped content are never logged.

### Environment variables (MCP HTTP)

| Variable | Default | Meaning |
| --- | --- | --- |
| `OPENSCRAPE_MCP_TRANSPORT` | `stdio` | `http` for the remote gateway |
| `OPENSCRAPE_MCP_HOST` | `127.0.0.1` | Bind address. Non-loopback requires keys (or explicit `OPENSCRAPE_ALLOW_UNAUTHENTICATED=true`) |
| `OPENSCRAPE_MCP_PORT` | `3333` | Listen port |
| `OPENSCRAPE_API_KEYS` | — | Comma-separated keys; setting any enables auth on `/mcp` |
| `OPENSCRAPE_REQUIRE_AUTH` | `false` | `true` without keys = fail fast at startup |
| `OPENSCRAPE_ALLOW_UNAUTHENTICATED` | `false` | Explicit opt-in for an open non-loopback listener (not for production) |
| `OPENSCRAPE_MCP_ALLOWED_HOSTS` | — | Comma-separated Host allowlist |
| `OPENSCRAPE_MCP_ALLOWED_ORIGINS` | — | Comma-separated Origin allowlist (CORS + validation) |
| `OPENSCRAPE_MCP_RATE_LIMIT_MAX` | `120` | Requests per window per IP (`0` disables) |
| `OPENSCRAPE_MCP_RATE_LIMIT_WINDOW_MS` | `60000` | Rate-limit window |
| `OPENSCRAPE_MCP_MAX_BODY_BYTES` | `2097152` | Max POST body |
| `OPENSCRAPE_TRUST_PROXY` | `false` | Trust `cf-connecting-ip`/`x-forwarded-for` for rate limiting |
| `OPENSCRAPE_CACHE_TTL_MS` | `0` (off) | Optional in-memory scrape cache TTL |

Generate a key: `openssl rand -hex 32` (store it in your secret manager /
`.env` on the host only — never commit it).

## Run it

Local loopback (dev, no auth):

```bash
OPENSCRAPE_MCP_TRANSPORT=http OPENSCRAPE_MCP_PORT=3333 node apps/mcp-server/dist/index.js
```

Remote-ready loopback origin (auth on, tunnel in front):

```bash
OPENSCRAPE_MCP_TRANSPORT=http \
OPENSCRAPE_MCP_HOST=127.0.0.1 OPENSCRAPE_MCP_PORT=3333 \
OPENSCRAPE_API_KEYS="$(cat ~/.openscrape-key)" \
OPENSCRAPE_MCP_ALLOWED_HOSTS="mcp.openscrape.dev,127.0.0.1:3333" \
OPENSCRAPE_TRUST_PROXY=true \
node apps/mcp-server/dist/index.js
```

## Docker (self-hosting)

```bash
cp .env.example .env   # set OPENSCRAPE_API_KEYS to a long random value
docker compose up -d --build
```

- `api` — REST API (`:3000`, auth required, SQLite volume).
- `mcp` — Streamable HTTP, published on **127.0.0.1:3333** by default
  (loopback-only on the host; reach it through your tunnel/proxy).
  Override the bind with `OPENSCRAPE_MCP_BIND=0.0.0.0` only behind your own
  authenticated gateway. The MCP service is stateless — no database volume,
  no dependency on the API container.
- Healthchecks: API → `/v1/health`, MCP → `/health` (both public probes).
- The slim MCP image alone (registry/stdio): root `Dockerfile`, or remote:
  `docker run -e OPENSCRAPE_MCP_TRANSPORT=http -e OPENSCRAPE_API_KEYS=… -p 127.0.0.1:3333:3333 <image>`.

Put TLS in front (Caddy/nginx/Traefik or Cloudflare Tunnel below), set
`OPENSCRAPE_TRUST_PROXY=true` only when the proxy is trusted, and keep the
origin port off the public interface.

## Cloudflare named tunnel

Prerequisites: a Cloudflare account (free tier is enough), the domain's zone
active in Cloudflare, `cloudflared` installed, and the loopback origin
running with API keys as above. **Never commit tunnel tokens or the
credentials JSON** — they live only on the host
(`~/.cloudflared/<tunnel-id>.json`, mode 600).

1. **Delegate DNS** (one-time, at the registrar): point `openscrape.dev` to
   the nameservers Cloudflare assigned to the zone, then activate:

   ```bash
   cf zones activation-check activate -z <zone-id>
   dig +short NS openscrape.dev @1.1.1.1   # must print the assigned NS
   ```

2. **Create the tunnel** (once):

   ```bash
   cloudflared tunnel create openscrape
   ```

3. **Route the hostname** — dashboard (Zero Trust → Networks → Tunnels →
   `openscrape` → Public Hostname → `mcp.openscrape.dev` →
   `http://127.0.0.1:3333`), or a local config file:

   ```yaml
   # ~/.cloudflared/config.yml  (host-only, not in git)
   tunnel: <TUNNEL_UUID>
   credentials-file: /home/you/.cloudflared/<TUNNEL_UUID>.json
   ingress:
     - hostname: mcp.openscrape.dev
       service: http://127.0.0.1:3333
     - service: http_status:404
   ```

4. **Run it as a service** so it survives restarts:

   ```bash
   cloudflared tunnel run openscrape        # foreground test
   sudo cloudflared service install          # persistent service
   ```

5. **Verify** (below). Until step 1 lands, skip the public hostname and use
   the loopback origin or the ephemeral `pnpm chatgpt:mcp` quick tunnel for
   private testing.

For ChatGPT specifically: its connector offers OAuth or *No authentication*,
not arbitrary bearer headers. For a stable ChatGPT deployment put OAuth
(Cloudflare Access or another IdP) in front of the tunnel hostname; use the
API-key gateway for programmatic clients (below), and the quick-tunnel
script only for throwaway personal testing.

## Client configuration (remote)

Replace `YOUR_KEY` with a configured API key. `https://mcp.openscrape.dev/mcp`
below assumes the tunnel is active (see status note at the top).

OpenCode (`opencode.json`):

```json
{
  "mcp": {
    "openscrape": {
      "type": "remote",
      "url": "https://mcp.openscrape.dev/mcp",
      "headers": { "Authorization": "Bearer YOUR_KEY" },
      "enabled": true
    }
  }
}
```

Claude Code:

```bash
claude mcp add --transport http openscrape https://mcp.openscrape.dev/mcp \
  --header "Authorization: Bearer YOUR_KEY"
```

Cursor (`.cursor/mcp.json`) / Windsurf / Cline / VS Code — remote HTTP shape
(verify field names against your client's current docs):

```json
{
  "mcpServers": {
    "openscrape": {
      "url": "https://mcp.openscrape.dev/mcp",
      "headers": { "Authorization": "Bearer YOUR_KEY" }
    }
  }
}
```

ChatGPT: **Settings → Plugins → + → Add custom MCP server** → URL above →
Authentication: *No authentication* only works against an unauthenticated
endpoint (the quick-tunnel script); against the stable gateway use the
OAuth fronting described above.

## Verification

```bash
BASE=https://mcp.openscrape.dev
curl -fsS $BASE/health     # 200: status ok, tools, browserAvailable
curl -fsS $BASE/ready      # 200: status ready
curl -fsS $BASE/version    # 200: name/version/transport/toolCount

# MCP initialize without a key must be 401 once keys are configured:
curl -si -X POST $BASE/mcp -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"verify","version":"1"}}}'

# …and 200 with one (then call tools/list the same way):
curl -fsS -X POST $BASE/mcp -H "Authorization: Bearer YOUR_KEY" \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}'
```

Local evidence for this implementation (2026-12-15): gateway test suite
covers auth accept/reject (Bearer + `x-api-key`), non-loopback refusal,
429 + `Retry-After`, 413 body cap, CORS allow/deny, and public
`/health`/`/ready`/`/version`; `pnpm smoke` covers stdio + HTTP tools/list;
full unit/integration suite green. Docker Compose wiring is exercised by
CI's Docker build job; a local `docker build` was not run on the
authoring machine (no Docker CLI there). Public-hostname checks above are
**blocked** until DNS delegation activates the zone.

## Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| `401` on `/mcp` | Key missing/wrong — send `Authorization: Bearer <key>` (or `x-api-key`). Probes (`/health` etc.) never need a key. |
| Server refuses to start: "without authentication" | Non-loopback bind with no keys. Set `OPENSCRAPE_API_KEYS`, or keep the bind on loopback behind a tunnel. |
| `429` | Rate limit hit — wait for `Retry-After`, or raise `OPENSCRAPE_MCP_RATE_LIMIT_MAX`. Behind a tunnel without `OPENSCRAPE_TRUST_PROXY=true`, all clients share one bucket. |
| `413` | Body over `OPENSCRAPE_MCP_MAX_BODY_BYTES` (default 2 MiB). |
| `403`/host errors from the MCP SDK | Host not in `OPENSCRAPE_MCP_ALLOWED_HOSTS` — add the public hostname (port-less and with `:443` if clients send it). |
| `502` through the tunnel | Origin down or tunnel not running: `curl 127.0.0.1:3333/health` locally, check `cloudflared` service/logs. |
| Hostname doesn't resolve | Zone still pending — finish registrar NS delegation (step 1), then re-check with `dig`. |
| `BLOCKED_URL` from tools | By design: private/localhost/metadata targets and non-standard ports are refused. SSRF protections are never weakened by remote mode. |
| Browser tools fail, HTTP tools fine | Chromium not installed in the image/host: `pnpm playwright:install` locally; the Docker images bundle it. `/ready` reports `browserAvailable`. |
