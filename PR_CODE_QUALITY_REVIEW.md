# PR #38 and #39 code-quality review

**Audit date:** 2026-12-21
**Scope:** PR #38 (`feat/phase-1-core-intelligence` → `main`) and PR #39
(`feat/phase-2-provider-document-architecture` → `feat/phase-1-core-intelligence`)
**Mode:** read-only review of code, tests, GitHub metadata, and executable
probes. No PR branches were modified, merged, commented on, or approved.

## Executive verdict

- **PR #38 is independently mergeable from a plumbing and CI perspective, provided the maintainer accepts the Medium findings below—especially HTML-table handling when Readability does not retain the table.** Its diff is bounded, no dependencies change, existing generic extraction remains the default, and #38 CI is fully green. I found fine-grained correctness issues but no Critical security or merge-blocking correctness defect in the newly committed #38 code.
- **PR #39 should not merge until #38 has merged and #39 has been retargeted to `main` with a full CI run.** The architecture is coherent and tests are meaningful, but there are High-severity compatibility and validation issues in provider semantics and Document deserialization. The current “wire contract unchanged” claim for `capabilities()` is not exactly true: ordering can change.
- **Neither PR introduces a new package dependency or lockfile change.** That part of the change is clean.
- **No existing SSRF boundary was weakened**: #38 does not alter URL validation, fetch, browser, robots, or response-size boundaries; #39’s providers are explicit in-process objects and do not load code dynamically.

## Evidence summary

### Ancestry and stack integrity

Verified with GitHub PR metadata and Git ancestor checks:

- #38: 8 commits, merge base/current `main` commit `5af85c6`; `git rev-list --left-right --count origin/main...origin/feat/phase-1-core-intelligence` returned `0 8`.
- #39: 5 commits, base is #38 head (`ba57831`), and #39 contains that commit.
- #38 is +1469/−13 across 15 files; #39 is +1296/−87 across 17 files relative to #38.
- No `package.json` or lockfile changes in either diff.

### CI

- #38 final checks: Docker, Node 22 Ubuntu/macOS, packed install, PostgreSQL+Redis, Vercel all pass.
- #39 currently shows only Vercel checks. This is expected because the repository CI workflow triggers pull requests only to `main` (`.github/workflows/ci.yml:5-7`). It is **not** evidence that the non-Vercel jobs passed on #39.
- Missing before #39 merge: retarget to `main`, then all five non-Vercel jobs on the exact rebased/retargeted head.

### Tests inspected and executed probes

Existing tests were read; focused hostile-input probes were executed against the built code. The probes are evidence for findings below, not proposed commits. Existing #38 tests cover product/article/job happy paths, microdata, tables, hostile span clamping, negative prices, null remote requirements, nested-table parent leakage, PDF selection, MCP entity mode, and unchanged generic extraction. Existing #39 tests cover registry basics, Document round-trip/basic validation, derivation opt-in, crawl error propagation, capabilities kinds, and one real-engine orchestrator batch.

---

# Findings

## Critical

None found in #38 or #39.

I specifically did not find a new SSRF bypass, dynamic code execution from scraped content, credential exposure, or a remaining unbounded table-span allocation. The prior span OOM is addressed by the 100 clamp in #38; see Medium finding M-04 for the remaining correctness/performance qualification.

## High

### H-01 — PR #39 changes `capabilities()` provider ordering despite documenting an identical wire contract

**Files:** `feat/phase-2-provider-document-architecture:packages/core/src/engine.ts:1152-1176`, `packages/core/src/providers/provider.registry.ts:108-112`.

`capabilities()` now derives visible providers from `ProviderRegistry.descriptors()`, which sorts by `` `${kind}:${id}` ``. Historical output order was storage, queue, browser, five search providers, llm. Registry ordering is alphabetical by kind: browser, queue, search (brave, duckduckgo, mock, searxng, tavily), storage, then appended llm. The existing contract test only asserts the **set** of kinds and selected search ids (`tests/contracts/document-contracts.test.ts:196-204`), not order or full descriptors.

This may be acceptable if ordering is explicitly not contractual, but the code/docs repeatedly claim identical output. **Recommended fix:** either restore historical ordering/kind grouping at projection time (preferred for a no-behavior-change architecture PR), or deliberately document/test a new ordering contract and update the docstring in `engine.ts:1152-1159` and `docs/providers.md`.

### H-02 — `ExtractionProvider` contract is not actually fulfilled by the built-in provider

**Files:** `feat/phase-2-provider-document-architecture:packages/core/src/providers/provider.types.ts:72-88`; `packages/core/src/engine.ts:203-227`; `packages/core/src/orchestration/task.orchestrator.ts:53-67`.

`ExtractionProvider.extract()` advertises `entity`, `canonicalUrl`, and `signal`, but the built-in deterministic adapter drops `entity`, `canonicalUrl`, and `signal`, always calls the generic extractor in deterministic mode, and returns its generic output. The orchestrator likewise only calls `registry.select({kind:"extraction"})` as a preflight; it never invokes the selected provider. Consequences:

1. A custom extraction provider registered as default is ignored by `runScrape`.
2. `Document.source.providerId` is taken from `registry.defaultId("extraction")`, so a custom default can be credited for output actually produced by the built-in engine path.
3. The public interface promises entity extraction that the registered built-in does not perform through this interface.

**Recommended fix:** either (a) wire `TaskOrchestrator`/engine extraction operations through the selected provider and teach the built-in adapter to handle `entity` using `extractEntities` plus `signal`, or (b) narrow the interface/docs to “descriptor/preflight only” and do not present custom extraction providers as executable. Option (a) matches the stated Phase 2 design.

### H-03 — Search providers are descriptor stubs whose executable method always throws

**Files:** `feat/phase-2-provider-document-architecture:packages/core/src/engine.ts:168-202`; `packages/core/src/providers/provider.types.ts:61-70`.

All five built-in search providers register `search: () => { throw new Error("... must be invoked via engine.search") }`. This makes the registry’s executable surface misleading and means `registry.select({kind:"search"}).search(...)` is broken by design. The engine’s real search path is bypassed rather than adapted.

**Recommended fix:** adapt each built-in to the existing `SearchService`/provider implementations, or remove executable `search()` from built-in registrations and expose descriptor-only providers under a distinct type. Do not leave a public provider method that unconditionally throws for its normal operation.

### H-04 — `deserializeDocument()` is a shallow structural check, not validation of a Document

**File:** `feat/phase-2-provider-document-architecture:packages/core/src/document/document.normalizer.ts:215-247`.

The function checks top-level presence/types for a subset of fields, requires `untrusted === true`, and deletes three top-level dangerous keys. Executable probes showed it accepts documents with:

- `links: [{url:"javascript:alert(1)"}]`;
- arbitrary `entities` whose `kind`, `fields`, and `provenance` do not conform to `ExtractedEntity`;
- arbitrary nested values in arrays/objects and unknown top-level fields.

Deleting `"constructor"` and `"prototype"` at the top level does not sanitize nested objects, although ordinary `JSON.parse` does not itself pollute `Object.prototype` in the probe. The security issue is therefore mainly **contract/trust-boundary integrity**, not demonstrated prototype pollution: callers cannot rely on `deserializeDocument` as validation before passing a Document to renderers, persisted workflows, or other consumers.

**Recommended fix:** validate with the shared Zod patterns already used in the repo (or a dedicated Document schema): required arrays’ element shapes, `source.engine`, entity kind/provenance enums, URL protocols for link/image/canonical fields, table/code shapes, and unknown-key policy. Add tests for nested dangerous keys and malformed elements. At minimum, rename/document this as a shallow version check—not validation—before merge.

### H-05 — Registry selection documentation/code mismatch: “first registered” actually means lexicographically first

**Files:** `feat/phase-2-provider-document-architecture:packages/core/src/providers/provider.registry.ts:18-20,70-75,90-101`; `tests/unit/provider-registry.test.ts:38-47`.

The header and method comments say fallback is “first registered.” Implementation uses `ids()` (sorted) and picks `ids(...)[0]`. The unit test registers `zeta` then `alpha` and expects `alpha`, while its comment acknowledges the mismatch. This is deterministic, but it is not registration order and can surprise custom-provider users.

**Recommended fix:** preserve insertion order for selection (iterate `providers` map values filtered by kind without sorting), or change all docs/comments/test names to “lexicographically first id.” Registration-order semantics are less surprising; either way, make code, docs, and test agree.

## Medium

### M-01 — Microdata fallback ignores `itemscope` type and crosses unrelated scopes

**File:** `feat/phase-2-provider-document-architecture:packages/extractor/src/entities.ts:416-430,471-508` (functionally introduced in #38 and retained unchanged by #39).

`hasMicrodata` is true if the document contains **any** `[itemscope]` or `[itemprop]` anywhere. Extraction then takes the first matching `itemprop` in the entire document, regardless of the scope’s `itemtype` or containment. Executable probe: an unrelated Person/itemscope `name="Bob"` produced a Product entity named Bob. Another probe combined `name` from one scope with `sku` and `price` from a different scope into one fabricated composite entity. Provenance correctly says microdata, but the entity identity is false.

This is the most significant #38 correctness issue. Product/article/job microdata should be scoped to an element whose `itemtype` matches the requested kind (or to the first matching typed scope), and each field should come from within that scope (with standard nested-item handling for brand/offers). Add tests for unrelated scopes and multiple scopes.

### M-02 — Placeholder/falsy `applicantLocationRequirements` still means remote

**File:** `feat/phase-2-provider-document-architecture:packages/extractor/src/entities.ts:368-374`.

The audit fix correctly excludes `null`, but any other present value counts: `""`, `[]`, and `false` all yielded `remote:true` in probes. The field’s mere presence with an empty/false value is not a reliable statement of remote eligibility, contrary to “only when the source states it.” This can create false job facts.

**Recommended fix:** require a non-empty string/array/object with meaningful requirement data (or explicit `isRemote`/TELECOMMUTE), and add tests for `""`, `[]`, `false`, and `{}`.

### M-03 — Salary range is emitted inverted without validation or warning

**Files:** `feat/phase-2-provider-document-architecture:packages/extractor/src/entities.ts:317-339` (`salaryFields`), and numeric parsing at lines 100-109.

Probe: `minValue:90000,maxValue:10000` produced both values verbatim. Negative single values are correctly rejected by `numberOf`, but inverted bounds are impossible data and should not be silently normalized into a confident range. Also, absent-unit salaries can lose context: if only `minValue` exists, consumers must not infer max. Current code correctly does not infer, but has no inverted-range guard.

**Recommended fix:** if both bounds exist and `min > max`, omit both (or swap only with an explicit warning/provenance note—omission is safer) and add a warning. Add tests for inverted bounds, min-only, and max-only.

### M-04 — Span clamp prevents the demonstrated OOM but a maximally spanned legitimate table can collapse in Markdown when Readability removes it

**Files:** `feat/phase-2-provider-document-architecture:packages/scraper/src/html.ts:373-454,647-685` equivalent #38 code at `packages/scraper/src/html.ts:373-454`.

A 100×100 single-cell table is clamped safely, but Readability dropped it entirely in a probe (output had no `|` rows), so the user receives prose `cell` rather than a table. The test at `tests/integration/phase1-entities.test.ts:223-233` asserts completion/length, not grid semantics. That is a content-loss scenario rather than a resource bug.

Also note the clamp is per-cell only; many cells each with span 100 can still create a large grid (bounded by HTML size, but potentially quadratic in pathological documents). The current implementation has no total expanded-cell budget. Given the existing input-size caps, I classify remaining risk as Medium, not Critical.

**Recommended fix:** add a total expanded-cell budget (for example 10,000 cells/table) with truncation warning; add a test asserting behavior for `colspan=100,rowspan=100` (currently only “completes”). Consider full-mode fallback verification for tables removed by clean-mode Readability.

### M-05 — `ratingValue`, GTIN, huge prices, and review counts accept implausible source values

**File:** `feat/phase-2-provider-document-architecture:packages/extractor/src/entities.ts:100-109,196-233`.

Negative values are rejected, but probes accepted `ratingValue:999`, `gtin:"-12"`, `price:1e+21`, and `reviewCount:19` from `"1e9"` (string cleaning strips `e`, changing semantics to 19). These are source-provided rather than invented, so this is not a security issue; nevertheless “deterministic” output should not silently transform `1e9` to 19 or emit impossible ratings without warnings.

**Recommended fix:** validate fields semantically where the schema is known: GTIN digits/length, rating bounds if the source scale is known (otherwise keep but warn), reject exponent notation rather than stripping `e`, and bound review counts to safe integers. Add field-specific tests.

### M-06 — First offer only; later priced offers are silently ignored

**File:** `feat/phase-2-provider-document-architecture:packages/extractor/src/entities.ts:214-225`.

`productFields` uses `offers[0]` only. Probe with `[{}, {price:"12", currency:"EUR"}]` produced no price. Many product pages list multiple offers; silently choosing the first (even empty placeholder) can create missing/wrong price data while provenance still claims `json-ld`.

**Recommended fix:** iterate offers in order and select the first offer with a valid price/availability, or emit the offers array as variants-structured data. Document the selection rule and test empty-first-offer and multi-offer cases.

### M-07 — Article author/publisher are single-valued and string-array handling is lossy

**File:** `feat/phase-2-provider-document-architecture:packages/extractor/src/entities.ts:270-280`.

Only the first author/publisher is retained. A probe with `author:["Alice","Bob"]` yielded only Alice. This may be an acceptable documented simplification, but the output schema gives consumers no indication additional authors existed. For journalism metadata this is material.

**Recommended fix:** either emit `authors`/`publishers` arrays (preferred) or add a warning that additional values were omitted. Update tests/docs accordingly.

### M-08 — Document table/code derivation is inconsistent with the Phase 1 table/code semantics

**File:** `feat/phase-2-provider-document-architecture:packages/core/src/document/document.normalizer.ts:32-69`.

`extractTablesAndCode` uses descendant `find("tr")`/`find("th,td")`, ignores colspan/rowspan, does not flatten nested tables the same way, and treats the first row containing any `<th>` as the sole header. Probe: a 2-column header with colspan became one header cell; nested tables generated parent, inner, and standalone table entries. For code, `$("pre code, pre")` emits both the `<code>` text and its parent `<pre>` text as separate blocks (duplicate), and language class hints (`language-ts`) are lost because only `data-language` is read.

This does not break Markdown scraping, but the normalized Document is not semantically equivalent to Phase 1’s span-aware tables/code fences. Consumers may reasonably expect consistency.

**Recommended fix:** reuse or mirror the Phase 1 grid/language logic (ideally extract a shared table/code projection helper in scraper and consume it), deduplicate `pre` vs nested `code`, and add Document tests for colspan/rowspan, nested tables, code language, and duplicate blocks.

### M-09 — `normalizeCrawlPage` derivation is not opt-in and invents empty collections

**File:** `feat/phase-2-provider-document-architecture:packages/core/src/document/document.normalizer.ts:160-204`.

Unlike `normalizeScrapeResult`, crawl normalization always calls `extractTablesAndCode` when `options.html ?? page.markdown` exists, is not gated by `deriveTables`, and always emits `metadata:{}`, `images:[]`, `headings:[]`, and `structuredData:[]`. Page markdown is not HTML, so derivation is usually a no-op, but with `options.html` it parses the full HTML without the documented opt-in. Empty arrays also blur “not collected” vs “collected and empty,” contrary to the module’s stated rule.

**Recommended fix:** apply the same opt-in gates as scrape normalization; omit fields the crawl page did not provide or explicitly type them as unavailable. Add a crawl opt-in test parallel to H4.

### M-10 — Custom-provider invocation is not normalized/ validated

**Files:** `feat/phase-2-provider-document-architecture:packages/core/src/providers/provider.types.ts:38-88`; `packages/core/src/orchestration/task.orchestrator.ts:42-90`.

Provider methods return `unknown`, and the orchestrator does not actually call extraction/search/browser providers (see H-02/H-03). If a future maintainer wires a custom provider naively, there is no runtime schema validation analogous to `deserializeDocument` (which itself is shallow, H-04). The registry also permits a custom provider object to be mutated after `registerFactory` validation because the same object reference is stored and returned by `get`.

This is currently more API-design risk than exploitable behavior (providers are trusted in-process code, not loaded from scraped content), hence Medium/High boundary. **Recommended fix before advertising custom extraction:** define return types and validate/normalize at the orchestrator boundary; document that providers are trusted code, or freeze/copy registrations.

### M-11 — Storage provider registration uses a fake id separate from its descriptor id

**File:** `feat/phase-2-provider-document-architecture:packages/core/src/engine.ts:120-135`.

The storage provider is registered as `"memory-or-sqlite-or-postgres"` but its descriptor reports `this.storage.name` (`memory`, `sqlite`, or `postgres`). Therefore:

- `providers.get("storage","sqlite")` fails_unknown even though `capabilities()` advertises sqlite.
- `descriptors()` and registry `ids()` disagree.
- `fingerprint()` uses descriptor id, which is fine, but selection semantics are confusing.

The queue registration correctly uses `this.jobRunner.name` as both ids. **Recommended fix:** register storage under the actual adapter name (or make descriptor.id match registration id). Add an engine-level test selecting each advertised storage/queue provider by descriptor id.

### M-12 — `ExtractionProvider.extract` drops major input fields: markdown/text, headings, and signal

**Files:** `feat/phase-2-provider-document-architecture:packages/core/src/providers/provider.types.ts:72-88`; `packages/core/src/engine.ts:203-218`.

The provider input has `cleanText` but the built-in adapter does not pass `markdown`, `headings`, or even `entity`/`canonicalUrl`/`signal` to `ExtractorService.extract` (which itself accepts headings/markdown/text). If H-02 is fixed by routing through this adapter, ensure the adapter forwards all relevant extraction inputs and cancellation; otherwise parity with MCP/REST extraction will drift.

### M-13 — MCP entity error path surfaces only `details.warnings` inside an error object; REST has no entity mode

**Files:** `feat/phase-1-core-intelligence:apps/mcp-server/src/server.ts:1101-1128`; no corresponding REST schema change in either PR.

MCP behavior is reasonable and tested, but Phase 1 documentation says MCP, REST and SDK consumers share one behavior (`entities.ts:17-19`). In reality, entity mode is exposed only through MCP `extract_structured`; REST `/v1/extract` has no `entity` parameter and SDKs were not changed. This is not a regression, but the claim/shared-behavior wording overstates integration breadth.

**Recommended fix:** either add REST parity in a follow-up or soften docs to say the pure extractor is shared while transport exposure is currently MCP-only. Given the mission asked for compatibility rather than new REST surface, documentation correction is sufficient for merge.

## Low

### L-01 — `warn` duplication and dead helper in #38 entities

**Files:** `feat/phase-1-core-intelligence:packages/extractor/src/entities.ts:537-551`.

There are blank-line clusters and the older `microdataBrandFix` remains useful, but code organization is slightly redundant (`targetSetter` mirrors `makeSetter`). No behavior issue. Consider collapsing setters while touching H/M findings.

### L-02 — `dedupeEntities` includes an irrelevant `videoId` key

**File:** `feat/phase-2-provider-document-architecture:packages/extractor/src/entities.ts:552-562`.

`videoId` is included in the dedupe key although entity kinds here are product/article/jobPosting. Harmless, but indicates copied logic. Remove for clarity.

### L-03 — `toScrapeResult` is a no-op public API in #39

**File:** `feat/phase-2-provider-document-architecture:packages/core/src/document/document.normalizer.ts:206-209`.

Exporting an identity function adds surface without value and may imply conversion/validation occurs. Remove it or make it perform explicit legacy-shape validation/copying; update tests/docs if retained.

### L-04 — Document provenance can misattribute engine-scraped Documents to extraction

**Files:** `feat/phase-2-provider-document-architecture:packages/core/src/orchestration/task.orchestrator.ts:59-67`; `packages/core/src/document/document.normalizer.ts:140-149`.

`runScrape` labels every normalized Document `providerKind:"extraction"` and `providerId` as the extraction default, even when no extraction provider was invoked and `includeStructuredData:false` (preflight skipped) or extraction is merely derived from scrape output. More accurate provenance would be providerKind `"scrape"`/engine plus optional extraction attribution only when entities are actually extracted.

### L-05 — Registry `configure()` can overwrite provider id through config spread ordering (actually safe, but subtle)

**Files:** `providers/provider.registry.ts:103-106`, `provider.types.ts:117-125`.

`validateProviderConfig(provider,{...config,id})` forces the registered id after user config, so later mutation hooks see the correct id. Good. However, if `config` contains a getter or hostile object from trusted in-process code, spread can execute it; providers/config are trusted boundary only. Document that provider configs are trusted code-supplied objects, not untrusted JSON. No change required for merge.

### L-06 — Duplicate `ProviderCapability` ordering/requires behavior differs for empty `requires`

**Files:** `feat/phase-2-provider-document-architecture:packages/core/src/engine.ts:1161-1176`.

Historical descriptors included `requires: []` for some providers; new projection omits empty arrays. The existing test checks kinds only. This is a minor wire-shape difference in addition to H-01. If “unchanged” is the goal, preserve empty arrays and exact order; otherwise explicitly accept/test the new shape.

### L-07 — PDF selection warning for range `"0-2"` is imprecise

**File:** `feat/phase-2-provider-document-architecture:packages/scraper/src/pdf.ts:51-65`.

Range parsing accepts start 0 and adds pages 0,1,2 to the set; page 0 later drops through the `> totalPages` filter? No—0 is not `> totalPages`, so probe behavior should be checked by maintainers. The committed tests cover `"0"` single page, arrays, floats via schema? Direct `parsePdfPageSelection([1.5,2],5)` handles invalid numbers. Add a focused test for `"0-2"` and `"0-0"` if tightening range parsing.

*Note:* I did not run this specific range probe in the final evidence set; treat as a test-gap recommendation, not a verified defect.

### L-08 — Browser provider wrapper casts through `as never` and returns `unknown`

**Files:** `feat/phase-2-provider-document-architecture:packages/core/src/engine.ts:150-157`; `packages/core/src/providers/provider.types.ts:38-59`.

This compiles but weakens type safety around a security-sensitive rendering API. Prefer `BrowserRenderOptions`/`BrowserRenderResult` types from `@openscrape/browser` in the provider contract rather than a hand-copied structural subset plus casts.

## Positive observations

- #38’s hostile-span clamp and own-row traversal are meaningful security/correctness improvements; tests cover the prior OOM class and nested tables at the parent-grid level.
- Entity extraction is pure (no fetch), has depth/cycle guards (`collectKind`, entities.ts:139-166), caps entries/images/content, and records provenance with first-writer-wins.
- Availability/canonical/image URL helpers reject non-http(s) schemes in probes.
- #39 registry is instance-scoped (no globals), duplicate registration fails, factories are lazy, and unknown-provider errors are clear.
- #39 does not add dependencies or alter fetch/SSRF code.
- #39’s `capabilities()` projection deliberately preserves the legacy kind set and appends `llm`; the existing API test caught the earlier drift and the fix is directionally correct (ordering remains H-01).

## PR #38 independent-merge assessment

**Safe to merge independently: Yes, with maintainer acceptance of M-01/M-02/M-03/M-06/M-07 correctness limitations.**

Reasons:

- Base is current `main`; CI all green.
- Change is additive to MCP (`entity` optional, mutually exclusive) and shared schemas (`pdfPages` optional).
- Generic extraction path remains default and is regression-tested.
- No dependency or SSRF changes.
- Remaining defects are localized output-quality issues, not security boundaries.

Recommended pre-merge fixes if the maintainer wants a cleaner Phase 1: scope microdata by `itemtype` (M-01), tighten remote detection (M-02), and guard inverted salary ranges (M-03). None should block an experimental `0.1.x` merge if documented as known limitations.

## PR #39 review checklist (before merge)

1. Retarget #39 from `feat/phase-1-core-intelligence` to `main` **after #38 merges**; confirm no unintended diff beyond the intended 17 files.
2. Require full CI on the retargeted head (all non-Vercel jobs).
3. Decide and fix H-01: restore historical `capabilities()` ordering and empty-`requires` shape, or explicitly approve/test the new wire ordering.
4. Fix or explicitly descope H-02/H-03: executable provider methods must not be stubs that throw or ignore the selected provider.
5. Strengthen `deserializeDocument` per H-04 or rename/document it as shallow structural validation only.
6. Resolve H-05 wording mismatch (first-registered vs lexicographic).
7. Fix M-08/M-09 Document table/code consistency and crawl opt-in behavior, or document Document tables/code as a separate lossy projection.
8. Fix M-11 storage registration/descriptor id mismatch; add selection-by-descriptor test.
9. Verify no circular imports (`core → extractor → shared`; `extractor` does not import `core`) and that public package exports in `packages/core/src/index.ts` compile from a clean build.
10. Re-run focused suites: `tests/unit/provider-registry.test.ts`, `tests/contracts/document-contracts.test.ts`, API capabilities/readiness tests, MCP entity tests, extraction eval, smoke.
11. Confirm docs (`docs/providers.md`) match implemented behavior after fixes, especially selection order, custom-provider invocation, and provenance attribution.

## Suggested fix order

1. H-01 (small projection/order fix + exact-shape test).
2. H-05 (one-line semantics/docs alignment).
3. H-04 (schema validation for Document).
4. H-02/H-03 (wire built-ins correctly or narrow the public contract).
5. M-08/M-09/M-11 (Document consistency and registry id coherence).
6. M-01/M-02/M-03/M-06/M-07 if #38 is retouched before merge; otherwise track as immediate follow-up issues.

## Bottom line

**#38: mergeable independently.**
**#39: mergeable after retarget + full CI, subject to fixing or explicitly accepting H-01 through H-05.** The architecture is directionally sound and lightweight; the remaining work is contract honesty and validation at the new seams, not a redesign.
