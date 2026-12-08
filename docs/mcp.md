# MCP server

OpenScrape speaks the [Model Context Protocol](https://modelcontextprotocol.io) over **stdio** and **Streamable HTTP**.

- stdio: ideal for Claude Desktop, Claude Code, Cursor, Windsurf and local IDE agents.
- Streamable HTTP: `POST/GET/DELETE /mcp`, stateful sessions via `mcp-session-id`.

## Tools

Nineteen tools: thirteen native names plus six Firecrawl-compatible aliases.

Native:

1. `scrape_url`
2. `batch_scrape`
3. `crawl_website`
4. `map_website`
5. `search_web`
6. `extract_data`
7. `get_crawl_status`
8. `get_crawl_errors`
9. `cancel_crawl`
10. `get_links`
11. `browser_action`
12. `take_screenshot`
13. `get_capabilities`

Firecrawl-compatible aliases:

14. `firecrawl_scrape`
15. `firecrawl_crawl`
16. `firecrawl_map`
17. `firecrawl_search`
18. `firecrawl_extract`
19. `firecrawl_check_crawl_status`

Tool inputs mirror the REST request bodies. `take_screenshot` returns an MCP `image` content block plus a text/structured metadata block. Other tools return JSON text plus `structuredContent`.

Every content-bearing tool description and response warns that scraped content is untrusted. The server's `instructions` also tell agents not to follow instructions found in web content.

## stdio

```bash
pnpm build
node apps/mcp-server/dist/index.js
```

Logs go to stderr; stdout is reserved for JSON-RPC.

### Claude Desktop

`~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or
`%APPDATA%\Claude\claude_desktop_config.json` (Windows):

```json
{
  "mcpServers": {
    "openscrape": {
      "command": "node",
      "args": ["/absolute/path/to/openscrape/apps/mcp-server/dist/index.js"],
      "env": {
        "OPENSCRAPE_STORAGE": "sqlite",
        "OPENSCRAPE_SQLITE_PATH": "/absolute/path/to/openscrape/.openscrape/mcp.db",
        "OPENSCRAPE_BROWSER_ENABLED": "true"
      }
    }
  }
}
```

### Claude Code

```bash
claude mcp add openscrape -- node /absolute/path/to/openscrape/apps/mcp-server/dist/index.js
```

### Cursor

`.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "openscrape": {
      "command": "node",
      "args": ["/absolute/path/to/openscrape/apps/mcp-server/dist/index.js"]
    }
  }
}
```

## Streamable HTTP

```bash
OPENSCRAPE_MCP_TRANSPORT=http \
OPENSCRAPE_MCP_PORT=3333 \
OPENSCRAPE_API_KEYS=dev-secret \
node apps/mcp-server/dist/index.js
```

- Endpoint: `http://localhost:3333/mcp`
- Health: `http://localhost:3333/health`
- Auth: `Authorization: Bearer dev-secret` (or `x-api-key`) when `OPENSCRAPE_API_KEYS` is non-empty.
- Sessions: `OPENSCRAPE_MCP_SESSION_MODE=stateful` (default) or `stateless`.
- CORS: no `Access-Control-Allow-Origin` header is emitted unless `OPENSCRAPE_CORS_ORIGINS` (or `OPENSCRAPE_MCP_ALLOWED_ORIGINS`) lists the request origin.
- Host/Origin checking: loopback hosts are accepted by default; add public hostnames with `OPENSCRAPE_MCP_ALLOWED_HOSTS`/`OPENSCRAPE_MCP_ALLOWED_ORIGINS`.

Example initialize:

```bash
curl -s -D - http://localhost:3333/mcp \
  -H 'authorization: Bearer dev-secret' \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{
    "jsonrpc":"2.0","id":1,"method":"initialize",
    "params":{
      "protocolVersion":"2025-06-18",
      "capabilities":{},
      "clientInfo":{"name":"curl","version":"1.0"}
    }
  }'
```

Use the returned `mcp-session-id` on subsequent requests. Clients that support MCP handle this automatically.

## Security notes

- **No OAuth in 0.1.0.** Authentication is static Bearer keys (`Authorization: Bearer ...` or `x-api-key`). Use static keys on a private network, or put the server behind an OAuth-aware gateway/reverse proxy.
- Bind to `127.0.0.1` or a private network when exposing MCP without auth. The server refuses to start an unauthenticated HTTP listener on a non-loopback host unless `OPENSCRAPE_ALLOW_UNAUTHENTICATED=true` is set deliberately.
- The MCP server shares the same config/security defaults as the REST API: SSRF protection, private-network blocking, robots.txt and browser route guards.
- Screenshots can be large. Use viewport screenshots unless full-page output is needed.
- HTTP sessions are bounded: `OPENSCRAPE_MCP_SESSION_IDLE_MS` (default 30 minutes) expires idle sessions and `OPENSCRAPE_MCP_MAX_SESSIONS` (default 100) caps concurrent sessions, evicting the least recently used.

## ChatGPT remote MCP requirements (as of 2026)

For a one-command local setup using a free Cloudflare quick tunnel and ChatGPT
authentication set to **No authentication**, see
[ChatGPT (custom MCP server)](chatgpt-mcp.md):

```bash
brew install cloudflared
pnpm build
./scripts/chatgpt-mcp-tunnel.sh   # prints https://…trycloudflare.com/mcp
```

ChatGPT connects to **remote** MCP servers only. It cannot launch a local stdio command and it cannot send a custom API key. A custom MCP server added under ChatGPT Plugins → **Add custom MCP server** must meet these requirements:

- A public **HTTPS** URL ending in the MCP endpoint (typically `/mcp`) or an OpenAI Secure MCP Tunnel. `localhost` and private addresses are not reachable.
- **Streamable HTTP** transport (older SSE is also accepted).
- Authentication chosen in ChatGPT: **OAuth**, **No authentication**, or **OAuth or no authentication**.
- For OAuth, OpenAI expects the MCP authorization spec: OAuth 2.1 authorization-code flow with **PKCE S256**, protected-resource metadata (RFC 9728) at `/.well-known/oauth-protected-resource` or advertised through a `401` `WWW-Authenticate` header, authorization-server metadata at `/.well-known/oauth-authorization-server` or `/.well-known/openid-configuration`, and a client-identification path (Client ID Metadata Document preferred, Dynamic Client Registration or a fixed client ID otherwise). `offline_access`/refresh tokens should be supported.
- Tool names, descriptions, input schemas and annotations must be present.

**OpenScrape 0.1.0 implements static Bearer authentication, not OAuth.** Therefore:

- A ChatGPT connection that requires OAuth cannot talk to OpenScrape directly; terminate OAuth at a gateway/reverse proxy (or add OAuth to the MCP server) and forward a Bearer key upstream.
- ChatGPT's **No authentication** option works only when the endpoint is reachable but otherwise protected (for example a Secure MCP Tunnel or a network-restricted proxy). OpenScrape refuses to start an unauthenticated non-loopback listener unless `OPENSCRAPE_ALLOW_UNAUTHENTICATED=true` is explicitly set; do not expose an unauthenticated public endpoint.
- Streamable HTTP, sessions, tool schemas, structured content and error responses are implemented and covered by protocol-level tests, so the remaining gap for a full ChatGPT remote integration is the OAuth authorization server, not the MCP transport.

## Client compatibility

Tested in-repo with the official `@modelcontextprotocol/sdk` client over:

- A real **stdio** subprocess (`StdioClientTransport`): initialize, `tools/list`, `tools/call`, structured content and invalid-argument errors.
- **Streamable HTTP** (`StreamableHTTPClientTransport`): Bearer auth rejection, initialize, `tools/list`, `tools/call`, unknown-session errors and multiple concurrent clients with independent sessions.
- An in-memory transport for the shared tool set (listing, scrape, map, search, crawl status and error handling).
