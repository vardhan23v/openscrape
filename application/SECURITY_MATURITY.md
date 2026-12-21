# Security Maturity

## Posture (verified in code + tests)

- **SSRF**: guarded DNS resolution (rebinding-safe), redirect
  re-validation per hop, private/reserved/metadata blocking, port
  allowlists, embedded-credential rejection; browser egress via local
  CONNECT proxy applying the same policy. SSRF + fuzz suites in
  `tests/security/`.
- **Auth**: constant-time API-key comparison (SHA-256 pre-hash),
  fail-closed non-loopback binds (REST and MCP HTTP gateway),
  rate limiting, body caps, CORS allowlists (documented, opt-in).
- **Browser**: isolated contexts, downloads/service-workers blocked,
  dialogs dismissed, hard timeouts, rendered-HTML size caps.
- **Secrets**: never logged by design (structured logs exclude
  bodies/headers/keys); git history scanned during audits.
- **Dependencies**: Dependabot grouped weekly + monthly actions;
  `pnpm audit` was not run as a CI gate (no audit step in CI); no dependency added in Phases 1–2.

## Process maturity

- `SECURITY.md`: private reporting (GitHub Advisories), scope,
  response SLAs (3 business days ack / 10 update).
- Pre-merge independent audit practice (2026-12-21): 1 critical
  (table-span OOM via hostile `colspan` — clamped + regression-tested),
  6 high, 6 medium; fixes landed on the audited branches.
- Benchmark/quality honesty: fixture-local labeling, no fabricated
  metrics (see `docs/performance.md`).

## Gaps (roadmap, not hidden)

- CodeQL workflow not yet merged/enabled; secret scanning + push protection are enabled, generic/validity checks remain off (maintainer settings visit; listed in blockers).
- No SBOM/provenance attestations yet — planned with first release.
- OpenSSF Scorecard not yet run publicly; factors (branch protection,
  code review by others) improve with external contributors.
