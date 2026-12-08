# Security Policy

## Supported versions

OpenScrape is pre-1.0. Security fixes are applied to the latest release and `main`.

| Version | Supported |
| --- | --- |
| `0.1.x` | Yes |
| `< 0.1` | No |

## Reporting a vulnerability

**Do not open a public GitHub issue for a vulnerability.**

Report privately through GitHub's [Security Advisories](https://github.com/vardhan23v/openscrape/security/advisories/new) for this repository. If that is unavailable, email the maintainers listed in the repository profile.

Please include:

- A description of the issue and its impact.
- Steps to reproduce, ideally with a minimal request or proof of concept.
- The affected version/commit and configuration.
- Whether the issue is exploitable without authentication.
- Any suggested fix or mitigation.

You can expect an acknowledgement within **3 business days** and a status update within **10 business days**. Please give us a reasonable window to ship a fix before public disclosure. We will credit reporters who want attribution.

## Scope

In scope:

- SSRF bypasses (loopback, private ranges, metadata endpoints, DNS rebinding, redirects, IPv4/IPv6 obfuscation).
- Authentication or rate-limit bypasses in the REST API or MCP HTTP transport.
- Browser route-guard bypasses.
- Prompt-injection defenses failing in a way that causes unintended tool execution.
- Arbitrary file read/write, command injection, or secret disclosure.
- Denial of service caused by unbounded input, memory or response size.

Out of scope:

- Vulnerabilities in Chromium or Playwright that require a compromised browser process.
- Container/kernel escape.
- Findings that require `OPENSCRAPE_ALLOW_PRIVATE_NETWORK=true` to reach a private host (that switch is explicitly unsafe).
- Missing OAuth/OIDC in `0.1.0`; it is documented as not implemented.
- Rate-limit bypass using many source IPs against a single instance.

## Deployment guidance

- Never expose an unauthenticated instance to the internet. Set `OPENSCRAPE_API_KEYS`.
- Keep `OPENSCRAPE_ALLOW_PRIVATE_NETWORK=false` and a tight `OPENSCRAPE_ALLOWED_PORTS` in production.
- Put MCP HTTP behind TLS and, for multi-user use, an OAuth-aware gateway.
- Run untrusted scraping workloads in isolated containers with restricted egress.
- Rotate keys and use long random values; secrets are redacted from logs but should still be managed as secrets.
- Keep dependencies patched (`pnpm audit`, Dependabot/renovate).

See [docs/security.md](docs/security.md) for the full threat model and controls.
