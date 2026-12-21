import {
  createLimiter,
  OpenScrapeError,
  toOpenScrapeError,
  type ScrapeRequest,
  type ScrapeResult,
} from "@openscrape/shared";
import { normalizeScrapeResult, type NormalizeOptions } from "../document/document.normalizer.js";
import type { Document } from "../document/document.types.js";
import { ProviderRegistry } from "../providers/provider.registry.js";
import type { ExtractionProvider } from "../providers/provider.types.js";

/**
 * Lightweight task orchestration seam (Phase 2).
 *
 * Separates validate → select → execute → normalize → return for the
 * operations OpenScrape already has, without background workers, queues,
 * or new state. The engine keeps owning lifecycle (storage, browser
 * pool, crawl jobs); the orchestrator owns per-call concerns:
 * provider selection, timeout propagation, batch bounded concurrency,
 * and Document normalization. Existing engine methods remain the
 * execution path — this wraps them, it does not replace them.
 */

export interface ScrapeExecutor {
  scrape(request: ScrapeRequest, signal?: AbortSignal): Promise<ScrapeResult>;
}

export interface OrchestratorDeps {
  registry: ProviderRegistry;
  /** Existing engine scrape execution (cache, robots, fallback included). */
  executeScrape: ScrapeExecutor["scrape"];
}

export interface OrchestratedScrapeInput {
  request: ScrapeRequest;
  signal?: AbortSignal;
  /** Normalize to Document on success (default true). */
  document?: boolean;
  normalize?: NormalizeOptions;
}

export interface OrchestratedScrapeOutput {
  result: ScrapeResult;
  document?: Document;
}

export class TaskOrchestrator {
  constructor(private readonly deps: OrchestratorDeps) {}

  get registry(): ProviderRegistry {
    return this.deps.registry;
  }

  async runScrape(input: OrchestratedScrapeInput): Promise<OrchestratedScrapeOutput> {
    if (input.signal?.aborted) {
      throw new OpenScrapeError("CANCELLED", "Operation cancelled before start");
    }
    // Select (but do not invoke) the extraction provider up-front so
    // misconfiguration fails before any fetch. Scraping itself stays on
    // the engine path; the Document records the selected provider only
    // when structured data was actually requested.
    const extractionProvider =
      input.request.includeStructuredData !== false
        ? this.deps.registry.select<ExtractionProvider>({ kind: "extraction" })
        : undefined;
    const result = await this.deps.executeScrape(input.request, input.signal);
    const document =
      input.document === false
        ? undefined
        : normalizeScrapeResult(result, {
            ...input.normalize,
            ...(extractionProvider
              ? { providerId: extractionProvider.id, providerKind: "extraction" }
              : {}),
          });
    return { result, document };
  }

  /** Bounded-concurrency batch over runScrape; per-item failures are isolated. */
  async runBatch(
    requests: ScrapeRequest[],
    options: { concurrency?: number; signal?: AbortSignal; normalize?: NormalizeOptions } = {},
  ): Promise<
    Array<{
      request: ScrapeRequest;
      result?: ScrapeResult;
      document?: Document;
      error?: ReturnType<typeof toOpenScrapeError>;
    }>
  > {
    const requested = options.concurrency ?? 3;
    const concurrency =
      Number.isFinite(requested) && requested > 0
        ? Math.floor(Math.min(requested, 10))
        : 3;
    const limit = createLimiter(Math.max(1, concurrency));
    return Promise.all(
      requests.map((request) =>
        limit(
          async () => {
            try {
              const out = await this.runScrape({ request, signal: options.signal, normalize: options.normalize });
              return { request, result: out.result, document: out.document };
            } catch (error) {
              return { request, error: toOpenScrapeError(error) };
            }
          },
          { signal: options.signal },
        ),
      ),
    );
  }
}
