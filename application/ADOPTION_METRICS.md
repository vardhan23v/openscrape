# Adoption Metrics

All figures measured 2026-12-20 (see `EVIDENCE_LINKS.md` for commands).

| Metric | Value | Notes |
| --- | ---: | --- |
| GitHub stars | 9 | — |
| Forks | 1 (`sapeya-dev`, 2026-12-20) | — |
| Dependent repositories | 0 | Nothing to depend on: unpublished |
| Dependent packages | 0 | npm/PyPI reverse-deps empty |
| Monthly downloads | 0 | `@openscrape/mcp-server` 404 on npm; `openscrape` 404 on PyPI |
| npm name availability | `@openscrape/*` scoped names free | Unscoped `openscrape` on npm is an unrelated package (rantsroamer, v1.0.8) — will not squat/confuse; scoped publish planned |
| PyPI name | `openscrape` returns 404 (2026-12-21) — appears available; re-verify at registration (similarity/reservation checks may apply) |
| Website | live (Vercel) | openscrape-two.vercel.app |

## Distribution plan (legitimate, in order)

1. Merge Phase 1/2 (#38/#39), cut `v0.1.0` tag → release workflow
   (already automated: version-match check, pack verification, GitHub
   release, gated npm publish).
2. Maintainer creates `@openscrape` npm org + token; enable
   `PUBLISH_NPM=true`; first publish via CI (provenance-ready).
3. Re-verify PyPI `openscrape` availability at registration time; publish the dependency-free Python SDK under that name if available.
4. Listings: MCP directories that accept self-hosted servers,
   awesome-lists, framework example integrations (LangChain/CrewAI/
   LlamaIndex/AutoGen/Google ADK examples already in-repo, marked
   verified/unverified honestly in `docs/integrations.md`).
5. Downstream: propose OpenScrape as the fetch backend in agent/RAG
   framework examples (maintainer-reviewed, no spam).
