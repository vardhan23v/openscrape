import * as cheerio from "cheerio";
import type { Logger } from "@openscrape/shared";

export interface DocumentFetchResult {
  body: string;
  statusCode: number;
  finalUrl: string;
}

export type DocumentFetcher = (
  url: string,
  options?: { timeoutMs?: number; signal?: AbortSignal },
) => Promise<DocumentFetchResult>;

export interface SitemapEntry {
  url: string;
  lastmod?: string;
}

export interface SitemapDiscoveryResult {
  entries: SitemapEntry[];
  sitemaps: string[];
  warnings: string[];
}

export interface SitemapDiscoveryOptions {
  limit?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  includeRobots?: boolean;
  logger?: Logger;
  maxSitemaps?: number;
}

export function parseSitemapXml(xml: string): {
  isIndex: boolean;
  entries: SitemapEntry[];
  sitemaps: string[];
} {
  const $ = cheerio.load(xml, { xmlMode: true });
  const sitemaps: string[] = [];
  const entries: SitemapEntry[] = [];

  $("sitemap").each((_, element) => {
    const loc = $(element).find("loc").first().text().trim();
    if (loc) sitemaps.push(loc);
  });
  $("url").each((_, element) => {
    const loc = $(element).find("loc").first().text().trim();
    if (!loc) return;
    const lastmod = $(element).find("lastmod").first().text().trim();
    entries.push({ url: loc, ...(lastmod ? { lastmod } : {}) });
  });

  if (sitemaps.length === 0 && entries.length === 0) {
    // Namespaced or unusual sitemaps: fall back to every <loc>.
    $("loc").each((_, element) => {
      const loc = $(element).text().trim();
      if (loc) entries.push({ url: loc });
    });
  }

  return {
    isIndex: sitemaps.length > 0 || $("sitemapindex").length > 0,
    entries,
    sitemaps,
  };
}

function parseRobotsSitemaps(body: string): string[] {
  const urls: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    const match = line.match(/^\s*sitemap\s*:\s*(\S+)\s*$/i);
    if (match?.[1]) urls.push(match[1]);
  }
  return urls;
}

/**
 * Discovers sitemaps from robots.txt and well-known locations, follows sitemap
 * indexes, and returns the union of page URLs found.
 */
export async function discoverSitemapEntries(
  fetchDocument: DocumentFetcher,
  seedUrl: string,
  options: SitemapDiscoveryOptions = {},
): Promise<SitemapDiscoveryResult> {
  const limit = options.limit ?? 5000;
  const maxSitemaps = options.maxSitemaps ?? 10;
  const warnings: string[] = [];
  const entries: SitemapEntry[] = [];
  const visitedSitemaps = new Set<string>();
  const seenUrls = new Set<string>();
  const origin = new URL(seedUrl).origin;

  const candidates: string[] = [];

  if (options.includeRobots !== false) {
    try {
      const robots = await fetchDocument(new URL("/robots.txt", origin).toString(), {
        timeoutMs: Math.min(options.timeoutMs ?? 15_000, 10_000),
        signal: options.signal,
      });
      if (robots.statusCode < 400) {
        for (const sitemapUrl of parseRobotsSitemaps(robots.body)) {
          try {
            candidates.push(new URL(sitemapUrl, origin).toString());
          } catch {
            // ignore malformed sitemap directive
          }
        }
      }
    } catch {
      // robots.txt is optional
    }
  }

  for (const path of ["/sitemap.xml", "/sitemap_index.xml", "/sitemap-index.xml"]) {
    candidates.push(new URL(path, origin).toString());
  }

  const queue = [...new Set(candidates)];
  let sitemapCount = 0;
  while (queue.length > 0 && sitemapCount < maxSitemaps && entries.length < limit) {
    const sitemapUrl = queue.shift()!;
    if (visitedSitemaps.has(sitemapUrl)) continue;
    visitedSitemaps.add(sitemapUrl);
    sitemapCount += 1;

    try {
      const response = await fetchDocument(sitemapUrl, {
        timeoutMs: Math.min(options.timeoutMs ?? 15_000, 15_000),
        signal: options.signal,
      });
      if (response.statusCode >= 400) continue;
      const parsed = parseSitemapXml(response.body);
      for (const child of parsed.sitemaps) {
        try {
          const childUrl = new URL(child, sitemapUrl).toString();
          if (!visitedSitemaps.has(childUrl)) queue.push(childUrl);
        } catch {
          // ignore
        }
      }
      for (const entry of parsed.entries) {
        if (entries.length >= limit) break;
        let absolute: string;
        try {
          absolute = new URL(entry.url, sitemapUrl).toString();
          if (!/^https?:/i.test(absolute)) continue;
        } catch {
          continue;
        }
        if (seenUrls.has(absolute)) continue;
        seenUrls.add(absolute);
        entries.push({ url: absolute, ...(entry.lastmod ? { lastmod: entry.lastmod } : {}) });
      }
    } catch (error) {
      warnings.push(
        `Sitemap fetch failed for ${sitemapUrl}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  if (sitemapCount >= maxSitemaps && queue.length > 0) {
    warnings.push(`Sitemap discovery stopped after ${maxSitemaps} sitemaps.`);
  }

  options.logger?.debug("Sitemap discovery complete", {
    sitemaps: sitemapCount,
    entries: entries.length,
  });

  return {
    entries,
    sitemaps: [...visitedSitemaps],
    warnings,
  };
}
