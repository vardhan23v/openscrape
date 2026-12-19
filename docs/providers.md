# Providers & Document architecture (Phase 2)

How OpenScrape's pluggable seams work: explicit provider registration,
the normalized `Document` projection, and the task orchestrator that
ties validation → selection → execution → normalization together.
Everything here is additive: existing REST/MCP/CLI/SDK response shapes
are unchanged.

## Provider registry

`@openscrape/core` exports `ProviderRegistry` (`packages/core/src/providers/`).
Providers are **instance-scoped objects** — no globals, no dynamic
loading from config strings or scraped content.

```ts
import { ProviderRegistry, type ExtractionProvider } from "@openscrape/core";

const registry = new ProviderRegistry();

const mine: ExtractionProvider = {
  id: "mine",
  kind: "extraction",
  descriptor: () => ({ id: "mine", kind: "extraction", available: true }),
  extract: async (input) => ({ /* your deterministic result */ }),
};

registry.register(mine);                       // throws on duplicate (kind,id)
registry.register(plain, { default: true });   // default per kind
const provider = registry.select({ kind: "extraction" });            // explicit -> default -> first
const other = registry.select({ kind: "extraction", providerId: "mine" });
registry.configure("extraction", "mine", { apiKey: "..." });          // validate + configure
```

Rules:

- **Duplicate registration is an error** — silently overwriting a slot
  would hide wiring bugs.
- **Unknown provider/kind errors name what's available** (`Unknown
  extraction provider "x". Available: …`).
- **Selection is deterministic**: explicit id → registered default →
  first registered. No environment lookups inside the registry.
- **Factories are lazy**: `registerFactory(kind, id, factory, config)`
  only runs the factory when you call it; optional providers cost
  nothing until constructed.
- **Validation**: `configure()` runs the provider's `validate` then
  `configure` hooks; a config whose `id` doesn't match the provider is
  rejected before either runs.

### Built-in providers

Registered by `createEngine`/`OpenScrapeEngine.create` (and used by
`capabilities()`, whose output is unchanged):

| Kind | Built-ins | Default |
| --- | --- | --- |
| browser | `playwright` (wraps BrowserManager) | playwright |
| search | `duckduckgo`, `searxng`, `brave`, `tavily`, `mock` | from config (`OPENSCRAPE_SEARCH_PROVIDER`) |
| extraction | `deterministic` (wraps ExtractorService) | deterministic |
| storage | current adapter name (memory/sqlite/postgres) | the constructed adapter |
| queue | `local` / `redis` | the constructed runner |

Storage and queue are **interface-only** in this phase: the registry
reports them, no new backends were added, and nothing loads Redis/PG
unless config already selected them.

### Writing a custom provider

Implement the kind's interface from `provider.types.ts`
(`BrowserProvider`, `SearchProvider`, `ExtractionProvider`,
`StorageProvider`, `QueueProvider`), keep it deterministic and
side-effect-light, and register it on an engine's registry:

```ts
engine.providers.register(myProvider);
engine.providers.setDefault("extraction", "mine");
```

Providers receive already-validated inputs; URL/SSRF validation,
timeouts, and normalization stay in the orchestrator/engine around
them — a provider cannot bypass fetch policy by construction.

## Document projection

`Document` (`packages/core/src/document/document.types.ts`) is the
normalized, serializable representation shared across transports:

```ts
interface Document {
  url: string;
  canonicalUrl?: string;
  title?: string; description?: string; language?: string;
  text?: string; markdown?: string;
  html?: string;              // only when explicitly requested
  metadata: PageMetadata;
  links: LinkInfo[]; images: ImageInfo[]; headings: HeadingInfo[];
  structuredData: StructuredDataEntry[];
  entities?: ExtractedEntity[];
  tables?: { headers: string[]; rows: string[][] }[];
  codeBlocks?: { language?: string; code: string }[];
  status?: number; contentType?: string;
  fetchedAt: string;
  source: { providerId?: string; providerKind?: string; engine?: RenderEngine | "http"; retrievedAt: string };
  warnings: string[];
  error?: string;
  truncated: boolean; truncatedAt?: number; originalContentLength?: number;
  untrusted: true;
}
```

Optional means optional: absent fields are **omitted**, never empty
strings or invented values. `normalizeScrapeResult(result, options)`
and `normalizeCrawlPage(page, options)` project provider output;
`{ includeHtml: true }` avoids duplicating large HTML/Markdown;
`{ entities: ["product", ...] }` and table/code derivation run only
when requested (from the result's HTML or `sourceHtml`).
`serializeDocument`/`deserializeDocument` round-trip JSON (invalid
payloads throw). `toScrapeResult` is the identity adapter proving
legacy shapes are untouched.

## Task orchestration

`TaskOrchestrator` (`packages/core/src/orchestration/task.orchestrator.ts`)
is a thin seam, not a worker system:

```
runScrape({ request, signal, document?, normalize? })
  1. validate  — signal pre-check; extraction provider selection
                 resolved up-front (misconfiguration fails before fetch)
  2. execute   — engine.scrapeRequest (cache/robots/fallback unchanged),
                 AbortSignal propagated
  3. normalize — Document projection when requested
  4. return    — { result, document? } (legacy result always present)

runBatch(requests, { concurrency })   // bounded, per-item failures isolated
```

The engine still owns lifecycle (storage, browser pool, crawl jobs).
No background queues, no persistent tasks, no new state.

## Errors & configuration

- Provider/config errors throw plain `Error`s with actionable messages
  at registration/selection time (fail fast at startup, not mid-scrape).
- Operation errors keep flowing through the existing typed
  `OpenScrapeError` taxonomy (`toOpenScrapeError` at the edges).
- Config validation remains in `@openscrape/config` (env parsing +
  fail-fast throws for inconsistent combinations); provider ids in
  config are validated against the registry when selected.

## Compatibility

`capabilities()` is registry-backed with byte-identical entries
(plus the legacy `llm` descriptor appended). MCP tools, REST routes,
CLI commands, both SDKs, SSRF policy, and response envelopes are
unchanged. New surface is library-level only:
`engine.providers`, `engine.orchestrator`, `normalize*`,
`serializeDocument`/`deserializeDocument`.
