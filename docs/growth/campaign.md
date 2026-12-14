# OpenScrape Growth Campaign

Baseline (2026-12-13): **2 stars, 0 forks** · MIT · 20 GitHub topics set ·
big README badges (CI/license/website/stack) · website live ·
`skills/openscrape/SKILL.md` agent skill published in-repo.

Rule for this campaign: genuine only — no paid placements, no fake
accounts/stars, no spam. Account-gated platforms are **prepared and
pending the maintainer's login** (never bypassed).

## Tracker

| Platform | Task | Status | URL / notes |
| --- | --- | --- | --- |
| Awesome MCP Servers | Listing PR | **Submitted** (pending review) | https://github.com/punkpeye/awesome-mcp-servers/pull/22887 — added under “Search & Data Extraction” |
| GitHub repo | Topics, description, badges, screenshot, good-first issues | **Done** | 20 topics; issues #19–#21 created (`good first issue`/`help wanted`) |
| MCP Registry (official) | `server.json` + publish | Pending — needs maintainer auth | Draft below; needs npm publish of `@openscrape/mcp-server` + `mcp-publisher login github` by maintainer |
| Glama | Add server | **Submitted — Pending Review (2026-12-13)** | https://glama.ai/mcp/servers → Add Server → https://github.com/vardhan23v/openscrape. Confirmation email received (“pending review”). Root `Dockerfile` on main is ready for their checks. Next: when listed, add Glama score badge to Awesome PR #22887 entry and comment there. Note: no submission CLI exists (npm `glama` is the unrelated fastmcp framework; directory API is read-only with account API key) — web form is the submission path. |
| mcp.so | Listing | **Skipped — paid only** | $69 one-time fee; do not pay without explicit approval |
| Hacker News | Show HN | **Blocked by HN restriction (2026-12-13)** | Draft below. Submit attempt reached HN's “Update re Show HNs” restriction (new/low-participation accounts temporarily restricted). Path forward: participate genuinely on HN first (comments), retry later. Do not circumvent. |
| Reddit | r/mcp (+ r/ChatGPTCoding where allowed) | Pending — needs Reddit login | Draft below; read each sub's rules first |
| Product Hunt | Launch | Pending — needs PH login | Materials below |
| DEV Community | Article | Pending — needs DEV login | Draft below |
| LinkedIn | Launch post | **Skipped — maintainer declined (2026-12-13)** | Draft retained below, not posted |
| DevHunt / Peerlist | Listing/profile | Not started | Low priority vs. above |

## Drafts (ready to post after login)

### Show HN

Title: `Show HN: OpenScrape – stateless MCP web scraper, HTTP-first, no API keys`

```
Hi HN, I built OpenScrape (https://github.com/vardhan23v/openscrape) because
every agent scraping setup I tried wanted a paid API key, a hosted service,
or a database-backed crawl job.

OpenScrape is a small local MCP server (TypeScript + Playwright) with seven
tools: scrape_url, batch_scrape, crawl_website, extract_structured,
get_sitemap, extract_metadata, capture_screenshot.

Design choices:
- HTTP-first: static pages never launch Chromium; the browser only starts
  when a page actually needs JavaScript (or you ask for a screenshot).
- Stateless: no database, cache, or stored crawl results. Every call fetches
  fresh content, returns it, and discards it.
- Deterministic structured extraction (JSON-LD + heuristics) — no LLM costs.
- SSRF guards by default: private/metadata IPs, embedded credentials and
  odd ports blocked; DNS-rebinding protection via an egress proxy.
- Scraped content is labelled untrusted so agents don't follow page text.

Try it:
  git clone https://github.com/vardhan23v/openscrape.git
  cd openscrape && pnpm install && pnpm build && pnpm playwright:install
  # then register apps/mcp-server/dist/index.js with your MCP client
  # (OpenCode/Claude Code/Cursor/ChatGPT via the optional tunnel script)

The MCP server needs zero API keys and no .env. Feedback welcome — especially
on the HTTP-vs-browser heuristics and crawl limits.
```

### Reddit — r/mcp

Title: `I built a stateless, HTTP-first MCP scraper (7 tools, no API keys)`

```
After wiring up several MCP clients, I kept hitting the same tradeoff:
hosted scraping APIs cost money/keys, while local crawlers quickly turned
into job queues with databases.

OpenScrape (https://github.com/vardhan23v/openscrape) is a deliberately
small alternative: an MCP server that fetches fresh content per call and
stores nothing.

- scrape_url / batch_scrape — HTTP-first, Playwright fallback only for JS
- crawl_website — in-memory, same-domain, robots-respecting, bounded
- extract_structured — JSON Schema fields via JSON-LD/heuristics, no LLM
- get_sitemap, extract_metadata, capture_screenshot

Setup is clone → pnpm install/build → one-time Playwright Chromium.
Works with Claude Code, Cursor, OpenCode, and ChatGPT (via the documented
optional tunnel). Happy to answer questions about the HTTP-vs-browser
heuristics or the SSRF model.
```

Note: read r/mcp + r/ChatGPTCoding self-promotion rules before posting;
post the technical angle, not an ad. Never cross-post the same text.

### DEV article (full draft)

Title: `HTTP-first scraping for AI agents: why our MCP scraper launches Chromium last`

```
Most MCP scraping tools launch a full browser for every URL. That is slow,
heavy, and unnecessary for the large fraction of pages that are plain
server-rendered HTML.

OpenScrape (an open-source MCP server for AI agents) takes the opposite
default:

1. Validate the URL (SSRF guards: private ranges, metadata endpoints,
   credentials in URL, odd ports — all blocked).
2. Fetch over HTTP with bounded size/timeouts and redirect re-validation.
3. Extract with Readability + Turndown to clean Markdown.
4. Only if the page is a JS shell (or you pass wait_until), fall back to
   local Playwright Chromium — with a DNS-pinning egress proxy so the
   browser can't be rebinding-attacked between check and fetch.

Same contract either way: { success, url, title, status, content, links,
metadata: { engine, retrievalEngine, retrievedAt }, untrusted: true }.

And crucially: nothing is stored. No database, no cache, no crawl jobs.
An agent asks, OpenScrape fetches fresh, returns, discards. Crawl is
in-memory and bounded (default 10 pages). Structured extraction is
deterministic (JSON-LD + heuristics) so it works offline with zero keys.

Try it: github.com/vardhan23v/openscrape — feedback on the fallback
heuristics very welcome.
```

### Product Hunt listing

- **Name:** OpenScrape
- **Tagline:** Stateless web scraping for AI agents — no API keys, no storage
- **Description:** OpenScrape is a free, open-source MCP server that lets Claude, ChatGPT, Cursor and other agents scrape websites through a local Playwright browser. HTTP-first with browser fallback, plus crawl, sitemap, metadata, structured extraction and screenshots — all stateless, all free, no API keys.
- **Links:** GitHub + https://openscrape-two.vercel.app
- **Assets:** `assets/openscrape-plugin-icon.png` (logo), `assets/website-screenshot.png` (hero for gallery), `apps/web/public/og-image.svg` (social)
- **Maker comment:** “Hi PH — I’m Vardhan, a student developer. I built OpenScrape because every agent scraping tool wanted a paid key or a database. It’s MIT-licensed, runs 100% locally, and I’d love feedback on the HTTP-first heuristics.”

### LinkedIn post

```
I built OpenScrape — a lightweight, open-source MCP server that lets AI
agents scrape the web locally, with no API keys and no storage.

Why: most scraping APIs charge per request or demand accounts. OpenScrape
runs on your machine (HTTP-first, Playwright only when JavaScript is
needed), returns fresh Markdown/structured data per call, and discards
everything after responding.

7 tools: scrape, batch scrape, in-memory crawl, sitemap, metadata,
structured extraction, screenshots. MIT licensed.

Repo: https://github.com/vardhan23v/openscrape
Site: https://openscrape-two.vercel.app

Feedback and contributors welcome — good-first-issues are open.
#buildinpublic #opensource #aiagents #mcp
```

## MCP Registry (official) — draft steps

Publishing needs maintainer auth (cannot be automated here):

1. Publish `@openscrape/mcp-server` to npm (maintainer npm login).
2. Add root `server.json`:

```json
{
  "$schema": "https://modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
  "name": "io.github.vardhan23v/openscrape",
  "title": "OpenScrape",
  "description": "Stateless HTTP-first web scraping for AI agents via local Playwright. No API keys.",
  "version": "0.1.0",
  "packages": [
    {
      "registryType": "npm",
      "identifier": "@openscrape/mcp-server",
      "version": "0.1.0",
      "transport": { "type": "stdio" }
    }
  ],
  "repository": {
    "url": "https://github.com/vardhan23v/openscrape",
    "source": "github"
  }
}
```

3. `mcp-publisher login github` (maintainer completes browser auth), then `mcp-publisher publish`.

## Still pending (maintainer actions)

1. Supply/approve logins when prompted: HN, Reddit, DEV, Product Hunt, LinkedIn, Glama sign-in, MCP Registry `mcp-publisher login`.
2. Upload social preview (Settings → General → Social preview): `assets/openscrape-plugin-icon.png` or `apps/web/public/og-image.svg`.
3. Approve/skip mcp.so paid listing ($69) — currently skipped by policy.
4. Respond to comments on published posts (drafts above answer common questions).
