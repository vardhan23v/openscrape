# Self-hosting

## Docker Compose (recommended)

```bash
cp .env.example .env
# Set OPENSCRAPE_API_KEYS in .env. Compose requires it for the public API and
# MCP listeners and fails fast when it is missing.
docker compose up -d --build
```

Both containers require the same `OPENSCRAPE_API_KEYS` value (the MCP
server enforces it on `/mcp`; probes stay public). Put TLS and a reverse
proxy or tunnel in front — the MCP port publishes on host loopback by
default. See [remote-access.md](remote-access.md) for the gateway,
Cloudflare Tunnel, and client-configuration guide.

Services:

- `api` — REST API on `:3000`, SQLite volume at `/data`.
- `mcp` — MCP Streamable HTTP on `:3333/mcp`, stateless (no volume, no
  dependency on the API container).
- `postgres` — optional, profile `postgres`.
- `redis` — optional, profile `redis`.

```bash
# optional infrastructure
docker compose --profile postgres --profile redis up -d

# then point OpenScrape at them
OPENSCRAPE_STORAGE=postgres \
OPENSCRAPE_DATABASE_URL=postgres://openscrape:openscrape@postgres:5432/openscrape \
OPENSCRAPE_QUEUE=redis \
OPENSCRAPE_REDIS_URL=redis://redis:6379 \
docker compose up -d api
```

## Manual Node deployment

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @openscrape/browser exec playwright install --with-deps chromium
NODE_ENV=production OPENSCRAPE_API_KEYS=... node apps/api/dist/index.js
```

The API and MCP server are separate processes. Run the MCP HTTP server if remote agents need it:

```bash
OPENSCRAPE_MCP_TRANSPORT=http OPENSCRAPE_API_KEYS=... node apps/mcp-server/dist/index.js
```

With keys set, `/mcp` requires the bearer/`x-api-key` credential; without
them the listener must stay on loopback. `/health`, `/ready`, and
`/version` are public probes on both transports.

## Reverse proxy

- Terminate TLS (Caddy, nginx, Traefik).
- Set `OPENSCRAPE_TRUST_PROXY=true` only behind a trusted proxy.
- Keep `/v1/health` reachable for load balancer checks.
- Restrict `/mcp` to known networks or put OAuth in front of it.
- Set request body and timeout limits consistent with your policy (the API caps bodies at 2 MiB).

## Persistence

- SQLite: mount `.openscrape/` or set `OPENSCRAPE_SQLITE_PATH` to a persistent volume.
- Postgres: run the schema automatically on startup (tables are created if absent).
- Cache is stored in the same database with TTL entries.

## Scaling

- Multiple API replicas with `OPENSCRAPE_QUEUE=redis` share crawl jobs through BullMQ.
- Without Redis, each replica has an independent in-process queue and local SQLite file.
- Browser rendering is the heaviest resource. Tune `OPENSCRAPE_BROWSER_CONCURRENCY`, container memory and CPU.
- Rate limiting is per instance; use an edge limiter for a global quota.

## Observability

- Logs are structured pino JSON unless `OPENSCRAPE_LOG_PRETTY=true`.
- Every request has an `x-request-id`.
- `GET /v1/health` reports storage, browser availability and feature flags (including whether LLM extraction and the Redis queue are active).
- Crawl status exposes progress, errors and warnings per job.
