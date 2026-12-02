import {
  OpenScrapeError,
  categorizeUrl,
  getDomain,
  isAssetUrl,
  matchesUrlFilters,
  noopLogger,
  normalizeUrl,
  type LinkInfo,
  type MapRequest,
  type MapResult,
  type MappedUrl,
  type Logger,
} from "@openscrape/shared";
import type { DocumentFetcher } from "./sitemap.js";
import { discoverSitemapEntries } from "./sitemap.js";

export interface MapDependencies {
  fetchLinks: (
    url: string,
    signal: AbortSignal,
  ) => Promise<{
    finalUrl: string;
    title?: string;
    statusCode?: number;
    links: LinkInfo[];
  }>;
  fetchDocument: DocumentFetcher;
  signal?: AbortSignal;
  logger?: Logger;
  concurrency?: number;
  maxPageFetches?: number;
}

export interface MapOptions extends MapRequest {
  includePaths?: string[];
  excludePaths?: string[];
}

export async function mapSite(
  request: MapOptions,
  deps: MapDependencies,
): Promise<MapResult> {
  const startedAt = Date.now();
  const logger = deps.logger?.child({ component: "mapper" }) ?? noopLogger;
  const signal = deps.signal ?? new AbortController().signal;
  const warnings: string[] = [];
  const urls = new Map<string, MappedUrl>();
  const sitemaps: string[] = [];

  let seedUrl: string;
  try {
    seedUrl = normalizeUrl(request.url, undefined, {
      removeTracking: true,
      removeTrailingSlash: true,
    });
  } catch {
    throw new OpenScrapeError("INVALID_URL", `Invalid map URL: ${request.url}`);
  }
  const seedHost = getDomain(seedUrl);

  const normalize = (url: string): string | null => {
    try {
      return normalizeUrl(url, seedUrl, {
        removeTracking: true,
        removeTrailingSlash: true,
        ignoreQueryParameters: request.ignoreQueryParameters,
      });
    } catch {
      return null;
    }
  };

  const domainAllowed = (url: string): boolean => {
    const host = getDomain(url);
    if (host === seedHost) return true;
    if (request.includeSubdomains && host.endsWith(`.${seedHost}`)) return true;
    return false;
  };

  const addUrl = (rawUrl: string, source: MappedUrl["source"], extra: Partial<MappedUrl> = {}): string | null => {
    const normalized = normalize(rawUrl);
    if (!normalized) return null;
    if (!/^https?:/i.test(normalized)) return null;
    if (isAssetUrl(normalized)) return null;
    if (!domainAllowed(normalized)) return null;
    if (!matchesUrlFilters(normalized, request)) return null;
    if (urls.has(normalized)) return normalized;
    urls.set(normalized, {
      url: normalized,
      source,
      category: categorizeUrl(normalized),
      ...extra,
    });
    return normalized;
  };

  addUrl(seedUrl, "seed");

  let finalUrl = seedUrl;
  let seedTitle: string | undefined;
  try {
    const seed = await deps.fetchLinks(seedUrl, signal);
    finalUrl = seed.finalUrl;
    seedTitle = seed.title;
    const existing = urls.get(seedUrl);
    if (existing && seed.title) existing.title = seed.title;
    for (const link of seed.links) {
      addUrl(link.url, "link");
    }
  } catch (error) {
    if (signal.aborted) throw error;
    warnings.push(
      `Could not fetch the seed page for link discovery: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  if (request.includeSitemaps) {
    try {
      const discovery = await discoverSitemapEntries(deps.fetchDocument, seedUrl, {
        limit: Math.min(request.limit * 10, 20_000),
        timeoutMs: request.timeoutMs,
        signal,
        logger,
      });
      sitemaps.push(...discovery.sitemaps);
      warnings.push(...discovery.warnings);
      for (const entry of discovery.entries) {
        addUrl(entry.url, "sitemap", entry.lastmod ? { lastmod: entry.lastmod } : {});
      }
    } catch (error) {
      warnings.push(
        `Sitemap discovery failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  if (request.includeLinks && request.maxDepth > 0) {
    const seedLinks = urls.get(seedUrl);
    void seedLinks;
    const queue: Array<{ url: string; depth: number }> = [];
    if (seedTitle !== undefined || urls.size > 0) {
      queue.push({ url: seedUrl, depth: 0 });
    }
    const fetched = new Set<string>();
    const maxPageFetches = deps.maxPageFetches ?? Math.min(50, request.limit);
    const concurrency = Math.max(1, deps.concurrency ?? 5);
    let index = 0;
    let active = 0;

    // Include already-discovered link URLs as crawl candidates at depth 1.
    for (const [url, entry] of urls) {
      if (entry.source === "link" && request.maxDepth > 1) {
        queue.push({ url, depth: 1 });
      }
    }

    await new Promise<void>((resolve) => {
      let resolved = false;
      const finish = () => {
        if (!resolved && active === 0 && (index >= queue.length || fetched.size >= maxPageFetches)) {
          resolved = true;
          resolve();
        }
      };
      const launchNext = (): void => {
        if (signal.aborted) {
          if (active === 0) {
            resolved = true;
            resolve();
          }
          return;
        }
        if (active >= concurrency || fetched.size >= maxPageFetches) {
          finish();
          return;
        }
        const item = queue[index];
        index += 1;
        if (!item) {
          finish();
          return;
        }
        if (fetched.has(item.url)) {
          launchNext();
          return;
        }
        fetched.add(item.url);
        active += 1;
        void (async () => {
          try {
            const page = await deps.fetchLinks(item.url, signal);
            const existing = urls.get(item.url);
            if (existing && page.title) existing.title = page.title;
            for (const link of page.links) {
              const added = addUrl(link.url, "link");
              if (added && item.depth + 1 <= request.maxDepth && !fetched.has(added)) {
                queue.push({ url: added, depth: item.depth + 1 });
              }
            }
          } catch (error) {
            if (!signal.aborted) {
              logger.debug("Map page fetch failed", {
                url: item.url,
                error: error instanceof Error ? error.message : String(error),
              });
            }
          } finally {
            active -= 1;
            launchNext();
          }
        })();
        launchNext();
      };
      launchNext();
      finish();
    });

    if (index < queue.length && fetched.size >= maxPageFetches) {
      warnings.push(
        `Link discovery stopped after ${maxPageFetches} page fetches. Sitemap results may be more complete.`,
      );
    }
    if (queue.length > 0 && request.maxDepth > 1) {
      warnings.push(
        "Mapping crawls link layers up to maxDepth; increase maxDepth for deeper discovery.",
      );
    }
  }

  let resultUrls = [...urls.values()];
  if (request.search) {
    const needle = request.search.toLowerCase();
    resultUrls = resultUrls.filter(
      (entry) =>
        entry.url.toLowerCase().includes(needle) ||
        (entry.title ?? "").toLowerCase().includes(needle) ||
        entry.category.toLowerCase().includes(needle),
    );
  }

  const totalDiscovered = resultUrls.length;
  if (resultUrls.length > request.limit) {
    resultUrls = resultUrls.slice(0, request.limit);
    warnings.push(
      `Map limited to ${request.limit} of ${totalDiscovered} discovered URLs. Increase limit for more.`,
    );
  }

  return {
    success: true,
    url: request.url,
    finalUrl,
    total: resultUrls.length,
    urls: resultUrls,
    sitemaps,
    tookMs: Date.now() - startedAt,
    warnings,
  };
}
