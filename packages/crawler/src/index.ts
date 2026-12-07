import {
  OpenScrapeError,
  PerDomainLimiter,
  getDomain,
  isAssetUrl,
  isOpenScrapeError,
  matchesUrlFilters,
  noopLogger,
  normalizeUrl,
  sleep,
  throwIfAborted,
  withRetry,
  type CrawlPage,
  type CrawlProgress,
  type CrawlRequest,
  type CrawlStatus,
  type Logger,
  type ScrapeResult,
} from "@openscrape/shared";
import type { DocumentFetcher } from "./sitemap.js";
import { discoverSitemapEntries } from "./sitemap.js";

export { discoverSitemapEntries, parseSitemapXml } from "./sitemap.js";
export type {
  DocumentFetcher,
  DocumentFetchResult,
  SitemapEntry,
  SitemapDiscoveryResult,
} from "./sitemap.js";
export { mapSite } from "./map.js";
export type { MapDependencies, MapOptions } from "./map.js";

export interface CrawlDependencies {
  scrapePage: (url: string, request: CrawlRequest, signal: AbortSignal) => Promise<ScrapeResult>;
  fetchDocument: DocumentFetcher;
  signal?: AbortSignal;
  onPage?: (page: CrawlPage) => Promise<void> | void;
  onProgress?: (progress: CrawlProgress) => void;
  perDomainConcurrency?: number;
  logger?: Logger;
}

export interface CrawlOutcome {
  status: Extract<CrawlStatus, "completed" | "cancelled">;
  pages: CrawlPage[];
  errors: Array<{ url: string; error: string }>;
  robotsBlocked: string[];
  warnings: string[];
  sitemaps: string[];
  progress: CrawlProgress;
}

export interface CrawlSeedOptions {
  url?: string;
  urls?: string[];
}

export function resolveSeedUrls(options: CrawlSeedOptions): string[] {
  const raw = [...(options.url ? [options.url] : []), ...(options.urls ?? [])];
  const seeds: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    let normalized: string;
    try {
      normalized = normalizeUrl(item, undefined, { removeTracking: true, removeTrailingSlash: true });
      if (!/^https?:/i.test(normalized)) throw new Error("not http");
    } catch {
      throw new OpenScrapeError("INVALID_URL", `Invalid crawl seed URL: ${item}`);
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      seeds.push(normalized);
    }
  }
  if (seeds.length === 0) {
    throw new OpenScrapeError("VALIDATION_ERROR", "A crawl requires at least one seed URL");
  }
  return seeds;
}

export async function crawlSite(
  request: CrawlRequest,
  deps: CrawlDependencies,
): Promise<CrawlOutcome> {
  const logger = deps.logger?.child({ component: "crawler" }) ?? noopLogger;
  const signal = deps.signal;
  const allSeeds = resolveSeedUrls(request);
  const seeds = allSeeds.slice(0, request.limit);
  const seedHosts = new Set(seeds.map((seed) => getDomain(seed)));
  const warnings: string[] = [];
  const errors: Array<{ url: string; error: string }> = [];
  const robotsBlocked: string[] = [];
  const sitemaps: string[] = [];
  if (allSeeds.length > seeds.length) {
    warnings.push(
      `Only the first ${seeds.length} of ${allSeeds.length} seed URLs were crawled (limit=${request.limit}).`,
    );
  }

  const pages: CrawlPage[] = [];
  const seen = new Set<string>(seeds);
  const queue: Array<{ url: string; depth: number }> = seeds.map((url) => ({ url, depth: 0 }));
  const limiter = new PerDomainLimiter(deps.perDomainConcurrency ?? 2);
  const lastRequestAt = new Map<string, number>();

  let completed = 0;
  let failed = 0;
  let skipped = 0;
  let started = 0;
  let cancelled = Boolean(signal?.aborted);

  const domainAllowed = (url: string): boolean => {
    if (!request.sameDomain) return true;
    const host = getDomain(url);
    for (const seed of seedHosts) {
      if (host === seed) return true;
      if (request.allowSubdomains && host.endsWith(`.${seed}`)) return true;
    }
    return false;
  };

  const eligible = (url: string): boolean => {
    if (!/^https?:/i.test(url)) return false;
    if (isAssetUrl(url)) return false;
    if (!domainAllowed(url)) return false;
    if (!matchesUrlFilters(url, { includePaths: request.includePaths, excludePaths: request.excludePaths })) {
      return false;
    }
    return true;
  };

  const enqueue = (rawUrl: string, depth: number): void => {
    if (depth > request.maxDepth) return;
    if (seen.size >= request.limit) return;
    let normalized: string;
    try {
      normalized = normalizeUrl(rawUrl, undefined, {
        removeTracking: true,
        removeTrailingSlash: true,
      });
    } catch {
      return;
    }
    if (seen.has(normalized)) return;
    if (!eligible(normalized)) return;
    seen.add(normalized);
    queue.push({ url: normalized, depth });
    emitProgress();
  };

  const progress = (): CrawlProgress => ({
    discovered: seen.size,
    completed,
    failed,
    skipped,
    queued: queue.length,
    total: Math.min(request.limit, seen.size),
  });

  function emitProgress(): void {
    deps.onProgress?.(progress());
  }

  if (request.sitemap && request.maxDepth > 0) {
    const sitemapSeeds = [...new Set(seeds.map((seed) => new URL(seed).origin))];
    for (const sitemapSeed of sitemapSeeds) {
      if (seen.size >= request.limit) break;
      try {
        const discovery = await discoverSitemapEntries(deps.fetchDocument, sitemapSeed, {
          limit: Math.min(request.limit * 5, 5000),
          timeoutMs: request.timeoutMs,
          signal,
          logger,
        });
        sitemaps.push(...discovery.sitemaps);
        warnings.push(...discovery.warnings);
        for (const entry of discovery.entries) {
          if (seen.size >= request.limit) break;
          enqueue(entry.url, 1);
        }
      } catch (error) {
        warnings.push(
          `Sitemap discovery failed for ${sitemapSeed}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  }

  emitProgress();

  const throttle = async (url: string): Promise<void> => {
    if (request.delayMs <= 0) return;
    const domain = getDomain(url);
    const now = Date.now();
    // Reserve the next slot atomically so concurrent workers cannot both start
    // at the same time after observing the same previous timestamp.
    const next = Math.max(now, lastRequestAt.get(domain) ?? 0);
    lastRequestAt.set(domain, next + request.delayMs);
    const wait = next - now;
    if (wait > 0) await sleep(wait, signal);
  };

  const persistPage = async (page: CrawlPage): Promise<void> => {
    try {
      await deps.onPage?.(page);
    } catch (error) {
      logger.error("Failed to persist crawl page", {
        url: page.url,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const handlePage = async (item: { url: string; depth: number }): Promise<void> => {
    if (signal?.aborted) {
      cancelled = true;
      return;
    }
    const domain = getDomain(item.url);
    await limiter.run(domain, async () => {
      const pageStarted = Date.now();
      try {
        await throttle(item.url);
        const result = await withRetry(
          async () => {
            throwIfAborted(signal);
            const scraped = await deps.scrapePage(item.url, request, signal ?? new AbortController().signal);
            if (scraped.statusCode && (scraped.statusCode >= 500 || scraped.statusCode === 429)) {
              throw new OpenScrapeError(
                "HTTP_ERROR",
                `Server error HTTP ${scraped.statusCode} for ${item.url}`,
                { retryable: true },
              );
            }
            return scraped;
          },
          {
            retries: request.retries,
            signal,
            isRetryable: (error) =>
              isOpenScrapeError(error) ? error.retryable : true,
            onRetry: (error, attempt, delayMs) => {
              logger.debug("Retrying crawl page", {
                url: item.url,
                attempt,
                delayMs,
                error: error instanceof Error ? error.message : String(error),
              });
            },
          },
        );

        if (result.statusCode && result.statusCode >= 400) {
          throw new OpenScrapeError(
            "HTTP_ERROR",
            `Target returned HTTP ${result.statusCode} for ${item.url}`,
            { retryable: result.statusCode === 429 || result.statusCode === 503 },
          );
        }

        // A same-domain seed may redirect off-site; never persist that content
        // under the crawl's scope.
        const finalUrl = result.finalUrl || item.url;
        if (request.sameDomain && !domainAllowed(finalUrl)) {
          const page: CrawlPage = {
            url: item.url,
            depth: item.depth,
            status: "skipped",
            statusCode: result.statusCode,
            error: `Redirected outside crawl scope: ${finalUrl}`,
            tookMs: Date.now() - pageStarted,
          };
          pages.push(page);
          skipped += 1;
          warnings.push(
            `Skipped ${item.url} because it redirected outside the allowed domain (${finalUrl}).`,
          );
          await persistPage(page);
          return;
        }

        const page: CrawlPage = {
          url: finalUrl,
          depth: item.depth,
          status: "completed",
          statusCode: result.statusCode,
          ...(result.title ? { title: result.title } : {}),
          ...(result.markdown ? { markdown: result.markdown } : {}),
          ...(result.text ? { text: result.text } : {}),
          engine: result.engine,
          ...(result.links ? { links: result.links.slice(0, 2000) } : {}),
          tookMs: Date.now() - pageStarted,
        };
        pages.push(page);
        completed += 1;

        for (const link of result.links ?? []) {
          if (seen.size >= request.limit) break;
          enqueue(link.url, item.depth + 1);
        }

        await persistPage(page);
      } catch (error) {
        if (signal?.aborted || (isOpenScrapeError(error) && error.code === "CANCELLED")) {
          cancelled = true;
          return;
        }
        const isRobots = isOpenScrapeError(error) && error.code === "ROBOTS_DISALLOWED";
        const message = error instanceof Error ? error.message : String(error);
        const page: CrawlPage = {
          url: item.url,
          depth: item.depth,
          status: isRobots ? "skipped" : "failed",
          error: message,
          tookMs: Date.now() - pageStarted,
        };
        pages.push(page);
        if (isRobots) {
          skipped += 1;
          robotsBlocked.push(item.url);
        } else {
          failed += 1;
          errors.push({ url: item.url, error: message });
        }
        await persistPage(page);
      } finally {
        emitProgress();
      }
    });
  };

  const active = new Set<Promise<void>>();
  const concurrency = Math.max(1, request.concurrency);
  const launch = (item: { url: string; depth: number }): void => {
    started += 1;
    let promise: Promise<void>;
    promise = handlePage(item)
      .catch((error) => {
        if (signal?.aborted) {
          cancelled = true;
          return;
        }
        logger.error("Crawl page task failed", {
          url: item.url,
          error: error instanceof Error ? error.message : String(error),
        });
      })
      .finally(() => {
        active.delete(promise);
      });
    active.add(promise);
  };

  try {
    while (true) {
      if (signal?.aborted) {
        cancelled = true;
        break;
      }
      while (
        active.size < concurrency &&
        queue.length > 0 &&
        started < request.limit &&
        !signal?.aborted
      ) {
        launch(queue.shift()!);
      }
      if (active.size === 0) break;
      await Promise.race(active);
    }
  } finally {
    await Promise.allSettled(active);
  }

  if (signal?.aborted) cancelled = true;

  logger.info("Crawl finished", {
    seeds: seeds.length,
    pages: pages.length,
    failed,
    skipped,
    cancelled,
  });

  return {
    status: cancelled ? "cancelled" : "completed",
    pages,
    errors,
    robotsBlocked,
    warnings,
    sitemaps,
    progress: progress(),
  };
}
