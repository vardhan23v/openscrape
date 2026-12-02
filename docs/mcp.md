# MCP server

OpenScrape speaks the [Model Context Protocol](https://modelcontextprotocol.io) over **stdio** and **Streamable HTTP**.

- stdio: ideal for Claude Desktop, Claude Code, Cursor, Windsurf and local IDE agents.
- Streamable HTTP: `POST/GET/DELETE /mcp`, stateful sessions via `mcp-session-id`.

## Tools

Verbatim tool names:

1. `scrape_url`
2. `crawl_website`
3. `map_website`
4. `search_web`
5. `extract_data`
6. `get_crawl_status`
7. `cancel_crawl`
8. `get_links`
9. `browser_action`
10. `take_screenshot`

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
- CORS headers are included for browser-based clients.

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

- **No OAuth in 0.1.0.** Use static keys or put the server behind an OAuth-aware gateway/reverse proxy.
- Bind to `127.0.0.1` or a private network when exposing MCP without auth.
- The MCP server shares the same config/security defaults as the REST API: SSRF protection, private-network blocking, robots.txt and browser route guards.
- Screenshots can be large. Use viewport screenshots unless full-page output is needed.

## Client compatibility

Tested in-repo with the official `@modelcontextprotocol/sdk` client over an in-memory transport (tool listing, scrape, map, search, crawl status and error handling). The HTTP transport uses the SDK's `StreamableHTTPServerTransport`.
