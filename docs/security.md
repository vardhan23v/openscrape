# Security

OpenScrape fetches attacker-controlled URLs, so security is part of the core design rather than an add-on.

## Threat model

In scope:

- SSRF to loopback, private networks, link-local/cloud metadata endpoints, and internal services.
- DNS rebinding between validation and connection.
- Redirect-based SSRF.
- Access to non-web ports/protocols and embedded credentials.
- Oversized or slow responses (resource exhaustion).
- Header injection.
- Prompt injection from scraped content into LLM prompts/agents.
- Unauthorized API/MCP access.
- Browser pages requesting internal resources or unsafe schemes.

Out of scope for `0.1.0`:

- Kernel/container escape or a compromised Chromium zero-day.
- Malicious sites exploiting the host OS through browser bugs. Run untrusted workloads in throwaway containers.
- Tenant isolation inside one API instance. Use one deployment/namespace per trust boundary.
- OAuth/OIDC authorization for MCP HTTP.

## SSRF controls

Every HTTP fetch calls `validateUrlForFetch`:

1. Parse as an absolute URL.
2. Reject embedded username/password.
3. Allow only `http:` and `https:`.
4. Reject blocked ports (SSH, Redis, Postgres, etc.).
5. Enforce the allowed-port list (default `80,443`) unless private networking or a host allowlist applies.
6. Reject blocked hostnames: `localhost`, `*.localhost`, `*.local`, `metadata.google.internal`, etc.
7. Detect IPv4 obfuscation: integer (`2130706433`), hex (`0x7f.0.0.1`) and octal (`0177.0.0.1`).
8. Classify IPv4/IPv6 addresses: loopback, private, link-local, CGNAT, multicast, documentation, benchmarking, Teredo, NAT64, 6to4, ULA, and IPv4 embedded in IPv6 (mapped, compatible, translated and 6to4 forms).
9. Resolve DNS and reject if **any** answer is private/reserved.
10. Pin validated addresses for the actual connection through a guarded lookup.

Redirects are followed manually. **Every hop is re-validated**, so an external URL cannot redirect into the internal network. When a redirect changes origin, caller-supplied `Authorization`, `Cookie` and proxy credentials are dropped.

Browser rendering applies the same rules to the top-level URL and every subresource. Chromium is launched through a loopback forward proxy that resolves and pins the validated address for each HTTP request, CONNECT tunnel and WebSocket upgrade; Playwright route interception remains as defense in depth.

## DNS rebinding

A naive check resolves DNS, validates, then lets the HTTP stack resolve again — allowing a rebinding attack. OpenScrape installs a custom Undici lookup that re-validates the address at connection time and returns only validated IPs. For the browser, the forward proxy resolves each hostname, validates it, and connects to the exact vetted IP, so Chromium never performs its own DNS lookup for proxied traffic. The Playwright route guard validates each request host as a second layer.

## Resource limits

- Response bytes are capped (`OPENSCRAPE_MAX_RESPONSE_BYTES`).
- `Content-Length` and streamed bytes are both checked.
- Redirect count is capped.
- Each fetch is deadline-bound; cancellations propagate.
- Crawls are bounded by page count, depth, concurrency, per-domain concurrency and optional delay.
- Structured extraction caps pages and LLM input characters.
- Screenshots warn when very large.

## robots.txt

Respect is on by default (`OPENSCRAPE_RESPECT_ROBOTS=true`, and request schemas default to `true`).

- A `401`/`403` robots response is treated as disallow.
- Network errors and `5xx` fail open so a broken robots file does not make the service unusable. This is documented deliberately; set your own policy if you need strict fail-closed behavior.

## Authentication and rate limiting

- Static API keys, compared with `crypto.timingSafeEqual`.
- `Authorization: Bearer` or `x-api-key`.
- Public: health, docs, OpenAPI, root.
- Rate limiting on non-public routes, enabled by default.
- MCP HTTP uses the same key set and constant-time comparison.

For production: terminate TLS at a reverse proxy, set `OPENSCRAPE_TRUST_PROXY` appropriately, restrict network egress, and use long random keys.

## Prompt injection

Scraped content can contain instructions aimed at an LLM. OpenScrape:

- Returns `untrusted: true` on scrape/crawl/extract/search/link/screenshot responses.
- Adds explicit warnings in MCP tool descriptions and server instructions.
- Wraps page content in `<<<UNTRUSTED_WEB_CONTENT>>>` markers when building LLM prompts.
- Instructs the extraction system prompt to ignore embedded commands and extract only supported data.
- Keeps search results labelled as metadata, not trusted page content.

Agents must still treat all web content as data. Do not let a scraped page trigger tool calls or privilege changes without independent verification.

## Header handling

Callers may pass extra headers, but `Host`, `Content-Length`, `Connection` and `Transfer-Encoding` are stripped, and CR/LF in header values is rejected.

## Secrets

The logger redacts `apiKey`, `headers.authorization`, `headers.cookie` and request equivalents. `redactedConfig()` masks API keys and provider secrets.

## Reporting

Do not open a public issue for a vulnerability. See [SECURITY.md](../SECURITY.md).
