import * as cheerio from "cheerio";
import type { OpenScrapeConfig } from "@openscrape/config";
import {
  OpenScrapeError,
  normalizeUrl,
  type Logger,
  type SearchRequest,
  type SearchResult,
  type SearchResultItem,
} from "@openscrape/shared";
import type { SafeHttpClient } from "@openscrape/scraper";

const SEARCH_NOTE =
  "These are search-result metadata from an external provider, not scraped page content. Use scrape_url to read a result before relying on it.";

function unwrapDuckDuckGoUrl(href: string): string {
  try {
    const url = new URL(href, "https://duckduckgo.com");
    const uddg = url.searchParams.get("uddg");
    // URLSearchParams already percent-decodes; decoding again corrupts
    // literal percent sequences and can throw URIError.
    if (uddg) return uddg;
    return url.toString();
  } catch {
    return href;
  }
}

function looksLikeSearchChallenge(body: string): boolean {
  return /unfortunately,\s*bots use duckduckgo|anomaly|captcha|are you a robot|challenge-form/i.test(
    body,
  );
}

function domainOf(url: string): string | undefined {
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
}

function domainMatches(host: string, domains: string[] | undefined): boolean {
  if (!domains || domains.length === 0) return false;
  const normalizedHost = host.toLowerCase();
  return domains.some((entry) => {
    const domain = entry.trim().toLowerCase().replace(/^www\./, "").replace(/^\*\./, "");
    return domain.length > 0 && (normalizedHost === domain || normalizedHost.endsWith(`.${domain}`));
  });
}

function passesDomainFilter(
  host: string | undefined,
  includeDomains: string[] | undefined,
  excludeDomains: string[] | undefined,
): boolean {
  if (!host) return !(includeDomains && includeDomains.length > 0);
  if (includeDomains && includeDomains.length > 0 && !domainMatches(host, includeDomains)) {
    return false;
  }
  if (excludeDomains && excludeDomains.length > 0 && domainMatches(host, excludeDomains)) {
    return false;
  }
  return true;
}

/** Deterministic lexical relevance in [0,1]; see SearchResultItem.score. */
function lexicalScore(query: string, title: string, snippet: string): number {
  const terms = [
    ...new Set(query.toLowerCase().split(/[^a-z0-9]+/).filter((term) => term.length > 1)),
  ];
  if (terms.length === 0) return 0;
  const titleLower = title.toLowerCase();
  const snippetLower = snippet.toLowerCase();
  let hits = 0;
  for (const term of terms) {
    if (titleLower.includes(term)) hits += 2;
    if (snippetLower.includes(term)) hits += 1;
  }
  return hits / (terms.length * 3);
}

function normalizeResults(
  raw: Array<{ title?: unknown; url?: unknown; snippet?: unknown; description?: unknown; content?: unknown }>,
  limit: number,
  filters?: Pick<SearchRequest, "includeDomains" | "excludeDomains">,
): SearchResultItem[] {
  const results: SearchResultItem[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (results.length >= limit) break;
    const url = typeof item.url === "string" ? item.url : "";
    const title = typeof item.title === "string" ? item.title.trim() : "";
    if (!url || !/^https?:/i.test(url)) continue;
    let canonical: string;
    try {
      canonical = normalizeUrl(url);
    } catch {
      try {
        const parsed = new URL(url);
        parsed.hash = "";
        canonical = parsed.toString();
      } catch {
        continue;
      }
    }
    if (seen.has(canonical)) continue;
    if (!passesDomainFilter(domainOf(canonical), filters?.includeDomains, filters?.excludeDomains)) {
      continue;
    }
    seen.add(canonical);
    const snippetRaw = item.snippet ?? item.description ?? item.content ?? "";
    const snippet = typeof snippetRaw === "string" ? snippetRaw.replace(/\s+/g, " ").trim() : "";
    results.push({
      title: title || canonical,
      url: canonical,
      snippet,
      position: results.length + 1,
      ...(domainOf(canonical) ? { sourceDomain: domainOf(canonical) } : {}),
    });
  }
  return results;
}

export class SearchService {
  constructor(
    private readonly config: OpenScrapeConfig,
    private readonly http: SafeHttpClient,
    private readonly logger: Logger,
  ) {}

  private async fetch(
    url: string,
    options: {
      headers?: Record<string, string>;
      method?: "GET" | "POST";
      body?: string;
      timeoutMs?: number;
    } = {},
  ): Promise<{ statusCode: number; body: string }> {
    return this.http.fetchPage(url, {
      timeoutMs: Math.min(Math.max(options.timeoutMs ?? 20_000, 1000), 120_000),
      maxBytes: 5 * 1024 * 1024,
      maxRedirects: 3,
      accept: "text/html,application/json;q=0.9,*/*;q=0.5",
      headers: options.headers,
      method: options.method ?? "GET",
      body: options.body,
    });
  }

  private async duckduckgo(request: SearchRequest, warnings: string[]): Promise<SearchResultItem[]> {
    const params = new URLSearchParams({ q: request.query });
    if (request.country || request.language) {
      params.set(
        "kl",
        `${(request.country ?? "us").toLowerCase()}-${(request.language ?? "en").toLowerCase()}`,
      );
    }
    if (request.safeSearch) params.set("kp", "1");
    const response = await this.fetch(`https://html.duckduckgo.com/html/?${params.toString()}`, {
      timeoutMs: request.timeoutMs,
    });
    if (response.statusCode >= 400 || looksLikeSearchChallenge(response.body)) {
      throw new OpenScrapeError(
        "SEARCH_ERROR",
        `DuckDuckGo returned HTTP ${response.statusCode} or a bot challenge. ` +
          "Configure SearXNG, Tavily, or Brave for reliable search.",
        { statusCode: 502, retryable: response.statusCode === 429 },
      );
    }
    const $ = cheerio.load(response.body);
    const raw: Array<{ title: string; url: string; snippet: string }> = [];
    $(".result").each((_, element) => {
      if (raw.length >= request.limit) return;
      const anchor = $(element).find(".result__a").first();
      const href = anchor.attr("href");
      if (!href) return;
      raw.push({
        title: anchor.text().replace(/\s+/g, " ").trim(),
        url: unwrapDuckDuckGoUrl(href),
        snippet: $(element).find(".result__snippet").first().text().replace(/\s+/g, " ").trim(),
      });
    });
    if (raw.length === 0) {
      warnings.push(
        "DuckDuckGo returned no parseable results. It may be rate-limiting this host; configure SearXNG, Tavily, or Brave for reliable search.",
      );
    }
    return normalizeResults(raw, request.limit, request);
  }

  private async searxng(request: SearchRequest, warnings: string[]): Promise<SearchResultItem[]> {
    if (!this.config.search.searxngUrl) {
      throw new OpenScrapeError("SEARCH_ERROR", "SearXNG URL is not configured");
    }
    const base = this.config.search.searxngUrl.replace(/\/$/, "");
    const params = new URLSearchParams({
      q: request.query,
      format: "json",
      limit: String(request.limit),
    });
    if (request.language) params.set("language", request.language);
    if (request.safeSearch) params.set("safesearch", "1");
    const response = await this.fetch(`${base}/search?${params.toString()}`, {
      headers: { accept: "application/json" },
      timeoutMs: request.timeoutMs,
    });
    if (response.statusCode >= 400) {
      throw new OpenScrapeError(
        "SEARCH_ERROR",
        `SearXNG returned HTTP ${response.statusCode}. Ensure the instance enables the JSON API.`,
      );
    }
    let payload: unknown;
    try {
      payload = JSON.parse(response.body);
    } catch {
      throw new OpenScrapeError(
        "SEARCH_ERROR",
        "SearXNG returned invalid JSON. Enable the JSON format in the instance configuration.",
      );
    }
    const raw = (payload as { results?: unknown[] }).results ?? [];
    const results = normalizeResults(
      raw as Array<{ title?: unknown; url?: unknown; content?: unknown }>,
      request.limit,
      request,
    );
    if (results.length === 0) warnings.push("SearXNG returned no results.");
    return results;
  }

  private async brave(request: SearchRequest, warnings: string[]): Promise<SearchResultItem[]> {
    if (!this.config.search.braveApiKey) {
      throw new OpenScrapeError("SEARCH_ERROR", "Brave Search API key is not configured");
    }
    const params = new URLSearchParams({ q: request.query, count: String(request.limit) });
    if (request.country) params.set("country", request.country.toUpperCase());
    if (request.language) params.set("search_lang", request.language);
    params.set("safesearch", request.safeSearch ? "strict" : "moderate");
    const response = await this.fetch(
      `https://api.search.brave.com/res/v1/web/search?${params.toString()}`,
      {
        headers: {
          accept: "application/json",
          "x-subscription-token": this.config.search.braveApiKey,
        },
        timeoutMs: request.timeoutMs,
      },
    );
    if (response.statusCode >= 400) {
      throw new OpenScrapeError(
        "SEARCH_ERROR",
        `Brave Search returned HTTP ${response.statusCode}`,
        { statusCode: 502 },
      );
    }
    let payload: { web?: { results?: Array<{ title?: string; url?: string; description?: string }> } };
    try {
      payload = JSON.parse(response.body) as typeof payload;
    } catch {
      throw new OpenScrapeError("SEARCH_ERROR", "Brave Search returned invalid JSON", {
        statusCode: 502,
      });
    }
    const results = normalizeResults(
      (payload.web?.results ?? []).map((item) => ({
        title: item.title,
        url: item.url,
        snippet: item.description,
      })),
      request.limit,
      request,
    );
    if (results.length === 0) warnings.push("Brave Search returned no results.");
    return results;
  }

  private async tavily(request: SearchRequest, warnings: string[]): Promise<SearchResultItem[]> {
    if (!this.config.search.tavilyApiKey) {
      throw new OpenScrapeError("SEARCH_ERROR", "Tavily API key is not configured");
    }
    const response = await this.fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.config.search.tavilyApiKey}`,
      },
      timeoutMs: request.timeoutMs,
      body: JSON.stringify({
        query: request.query,
        max_results: request.limit,
        search_depth: "basic",
        include_answer: false,
        include_raw_content: false,
      }),
    });
    if (response.statusCode >= 400) {
      throw new OpenScrapeError(
        "SEARCH_ERROR",
        `Tavily returned HTTP ${response.statusCode}`,
        { statusCode: 502 },
      );
    }
    let payload: { results?: Array<{ title?: string; url?: string; content?: string }> };
    try {
      payload = JSON.parse(response.body) as typeof payload;
    } catch {
      throw new OpenScrapeError("SEARCH_ERROR", "Tavily returned invalid JSON", {
        statusCode: 502,
      });
    }
    const results = normalizeResults(
      (payload.results ?? []).map((item) => ({
        title: item.title,
        url: item.url,
        snippet: item.content,
      })),
      request.limit,
      request,
    );
    if (results.length === 0) warnings.push("Tavily returned no results.");
    return results;
  }

  private mock(request: SearchRequest): SearchResultItem[] {
    return Array.from({ length: Math.min(3, request.limit) }, (_, index) => {
      const url = `https://example.com/results/${encodeURIComponent(request.query)}/${index + 1}`;
      return {
        title: `Mock result ${index + 1} for "${request.query}"`,
        url,
        snippet: `Deterministic mock search result ${index + 1}. The mock provider performs no network requests.`,
        position: index + 1,
        sourceDomain: "example.com",
      };
    });
  }

  async search(request: SearchRequest): Promise<SearchResult> {
    const startedAt = Date.now();
    const provider = request.provider ?? this.config.search.provider;
    let effectiveProvider = provider;
    const warnings: string[] = [];
    let results: SearchResultItem[];

    try {
      switch (provider) {
        case "duckduckgo":
          results = await this.duckduckgo(request, warnings);
          break;
        case "searxng":
          results = await this.searxng(request, warnings);
          break;
        case "brave":
          results = await this.brave(request, warnings);
          break;
        case "tavily":
          results = await this.tavily(request, warnings);
          break;
        case "mock":
          results = this.mock(request);
          warnings.push("Mock search provider used; results are synthetic.");
          break;
        default:
          throw new OpenScrapeError("SEARCH_ERROR", `Unknown search provider: ${String(provider)}`);
      }
    } catch (error) {
      this.logger.warn("Search provider failed", {
        provider,
        error: error instanceof Error ? error.message : String(error),
      });
      if (provider === "duckduckgo" || provider === "mock") {
        if (error instanceof OpenScrapeError) throw error;
        throw new OpenScrapeError(
          "SEARCH_ERROR",
          `Search provider ${provider} failed: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error, statusCode: 502 },
        );
      }
      // A configured API provider can be down, rate-limited, or misconfigured.
      // DuckDuckGo's HTML endpoint is a best-effort fallback.
      try {
        results = await this.duckduckgo(request, warnings);
        effectiveProvider = "duckduckgo";
        warnings.unshift(
          `${provider} search failed, so DuckDuckGo HTML results were used instead: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      } catch (fallbackError) {
        throw new OpenScrapeError(
          "SEARCH_ERROR",
          `Search provider ${provider} failed (${
            error instanceof Error ? error.message : String(error)
          }) and the DuckDuckGo fallback also failed (${
            fallbackError instanceof Error ? fallbackError.message : String(fallbackError)
          }).`,
          { cause: error, statusCode: 502 },
        );
      }
    }

    // Domain filters already ran inside normalizeResults for network
    // providers; this pass covers the mock provider (and is a no-op otherwise).
    const filtered = results.filter((item) =>
      passesDomainFilter(item.sourceDomain, request.includeDomains, request.excludeDomains),
    );
    return {
      success: true,
      query: request.query,
      provider: effectiveProvider,
      results: filtered.slice(0, request.limit).map((item, index) => ({
        ...item,
        position: index + 1,
        score: lexicalScore(request.query, item.title, item.snippet),
      })),
      tookMs: Date.now() - startedAt,
      note: SEARCH_NOTE,
      untrusted: true,
      warnings,
    };
  }
}
