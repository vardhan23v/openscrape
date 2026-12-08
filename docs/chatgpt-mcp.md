# ChatGPT (custom MCP server)

ChatGPT can call OpenScrape's MCP tools directly: you ask it to scrape, map,
crawl, search or extract, and OpenScrape does the work and returns the data.
This is the same "tool server" shape as the Playwright MCP, except the tool
performs web scraping.

ChatGPT only connects to **remote** MCP servers. It cannot launch a local
stdio process, and it cannot send OpenScrape's static Bearer key. For a local
install the easiest path is a **free Cloudflare quick tunnel** with ChatGPT
authentication set to **No authentication**.

> This is intended for personal testing. The tunnel URL is public while it
> runs, so anyone with the link can use your proxy. Stop it when you are done.
> For a stable/private setup, see [Alternatives](#stable-or-private-deployments).

## One command

Requirements: Node.js >= 22.5, pnpm, a built `apps/mcp-server`, and
`cloudflared`.

```bash
brew install cloudflared        # macOS (Linux: see Cloudflare downloads)
pnpm install
pnpm build
./scripts/chatgpt-mcp-tunnel.sh
```

The script:

1. starts a Cloudflare quick tunnel to `http://127.0.0.1:3333`,
2. starts the OpenScrape MCP server in HTTP mode with no API key,
3. adds the tunnel hostname to the MCP Host allowlist,
4. prints the public `https://…trycloudflare.com/mcp` URL.

No Cloudflare account, OpenAI API key or OAuth app is needed.

> Quick tunnels get a new random hostname every time they start. If you restart
> the script, update the URL in ChatGPT (Plugins → OpenScrape → edit) or
> delete and re-add the plugin. For a stable hostname, use a named Cloudflare
> tunnel (free Cloudflare account, `cloudflared tunnel login`) or OpenAI Secure
> MCP Tunnel.

## Add it in ChatGPT

1. Open <https://chatgpt.com/plugins>.
2. Click **+** → **Add custom MCP server**.
3. Name: `OpenScrape`.
4. URL: the printed `https://…trycloudflare.com/mcp` (it must end in `/mcp`).
5. Authentication: **No authentication**.
6. Review the risk warning → **I understand and want to continue**.
7. **Create as a plugin**, then start a new conversation and `@`-mention
   OpenScrape.

Then try:

- "Scrape https://example.com and summarise it"
- "Map https://example.com and list the URLs"
- "Search the web for the latest Node.js release"
- "Extract the title, description and links from https://example.com as JSON"

OpenScrape exposes `scrape_url`, `batch_scrape`, `crawl_website`,
`get_crawl_status`, `map_website`, `search_web`, `extract_data`, `get_links`,
`browser_action`, `take_screenshot`, `get_capabilities` and the
Firecrawl-compatible aliases.

## Manual setup

If you prefer to run the pieces yourself:

```bash
# 1. Tunnel first so you know the public hostname.
cloudflared tunnel --no-autoupdate --url http://127.0.0.1:3333

# 2. In another terminal, start MCP with that hostname allowed.
export OPENSCRAPE_MCP_TRANSPORT=http
export OPENSCRAPE_MCP_HOST=127.0.0.1
export OPENSCRAPE_MCP_PORT=3333
export OPENSCRAPE_MCP_ALLOWED_HOSTS="YOUR-TUNNEL.trycloudflare.com,127.0.0.1:3333,localhost:3333"
export OPENSCRAPE_MCP_ALLOWED_ORIGINS="https://chatgpt.com,https://chat.openai.com,https://platform.openai.com"
export OPENSCRAPE_STORAGE=sqlite
export OPENSCRAPE_SQLITE_PATH=.openscrape/chatgpt-mcp.db
unset OPENSCRAPE_API_KEYS OPENSCRAPE_REQUIRE_AUTH OPENSCRAPE_CORS_ORIGINS
node apps/mcp-server/dist/index.js
```

Use the printed `https://YOUR-TUNNEL.trycloudflare.com/mcp` in ChatGPT.

## Verify before adding to ChatGPT

```bash
curl -s https://YOUR-TUNNEL.trycloudflare.com/health

curl -s -D - https://YOUR-TUNNEL.trycloudflare.com/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1.0"}}}'
```

The initialize response should advertise the `openscrape` server and its
tools. From a second terminal you can also run
`npx @modelcontextprotocol/inspector@latest` and connect with
**Streamable HTTP** to the public `/mcp` URL.

## Security notes

- **The quick tunnel is public and unauthenticated.** Treat the URL as a
  temporary secret, keep the session short, and press `Ctrl+C` when finished.
  Do not use it on an untrusted network or with sensitive accounts.
- The local listener still binds `127.0.0.1`; only cloudflared can reach it.
- OpenScrape's scrape-side protections still apply: SSRF/private-IP blocking,
  DNS-rebinding protection, robots.txt, size and time limits. Scraped content
  is labelled untrusted in tool output.
- The tunnel is for testing, not for public plugin submission. Public plugins
  need a stable public HTTPS endpoint and OAuth (or OpenAI-managed mTLS).

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `cloudflared: command not found` | `brew install cloudflared` (macOS) or install from Cloudflare. |
| ChatGPT shows a connection error | Confirm the URL ends in `/mcp`, opens over HTTPS, and the terminal is still running. |
| `403 Invalid Host header` | Add the exact tunnel hostname to `OPENSCRAPE_MCP_ALLOWED_HOSTS` (the script does this). |
| `403 Invalid Origin header` | Add the reported origin to `OPENSCRAPE_MCP_ALLOWED_ORIGINS`. |
| `401 Unauthorized` | Unset `OPENSCRAPE_API_KEYS`/`OPENSCRAPE_REQUIRE_AUTH`, or set ChatGPT auth to a matching scheme. |
| `502` from the tunnel | The MCP server is not up yet; wait for `/health` to return 200. |
| Tools are missing | Refresh the plugin in ChatGPT Plugins, then start a new chat. |

## Stable or private deployments

- **OpenAI Secure MCP Tunnel** — keeps the server private and needs no inbound
  ports. It requires an OpenAI Platform API key and a `tunnel_id`
  (Tunnels Read + Use), so it is not the "no API" path.
- **Public HTTPS + OAuth** — for a stable public endpoint. OpenScrape 0.1.0
  implements static Bearer auth, not OAuth; terminate OAuth at a gateway or add
  it to the MCP server.
- **Public HTTPS + no auth** — only behind an unguessable, short-lived URL or a
  network-restricted proxy. Never expose an unauthenticated endpoint long-term.
