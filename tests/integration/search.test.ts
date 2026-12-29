import { describe, expect, it } from "vitest";
import { createLogger } from "@openscrape/config";
import { SearchService } from "@openscrape/core";
import type { SafeHttpClient } from "@openscrape/scraper";
import type { SearchRequest } from "@openscrape/shared";
import { testConfig } from "../helpers/config.js";
import { urlHosts } from "../helpers/url.js";

type Responder = (url: string) => { statusCode: number; body: string };

function service(
  responder: Responder,
  mutate?: (config: ReturnType<typeof testConfig>) => void,
  capturedTimeouts?: number[],
) {
  const config = testConfig(3000);
  mutate?.(config);
  const http = {
    fetchPage: async (url: string, options?: { timeoutMs?: number }) => {
      capturedTimeouts?.push(options?.timeoutMs ?? -1);
      const response = responder(url);
      return {
        ...response,
        finalUrl: url,
        headers: {},
        contentType: "text/html",
        bodyBuffer: Buffer.from(response.body),
        redirects: [],
      };
    },
  } as unknown as SafeHttpClient;
  return new SearchService(config, http, createLogger(config));
}

const ddgHit = (url: string, title: string): string =>
  `<div class="result"><a class="result__a" href="/l/?uddg=${encodeURIComponent(url)}">${title}</a>` +
  `<div class="result__snippet">Snippet for ${title}</div></div>`;

const request = (overrides: Partial<SearchRequest> = {}): SearchRequest =>
  ({ query: "openscrape", limit: 5, ...overrides }) as SearchRequest;

describe("search providers", () => {
  it("reports a DuckDuckGo bot challenge instead of returning empty results", async () => {
    const search = service(() => ({
      statusCode: 200,
      body: "<html><body>Unfortunately, bots use DuckDuckGo too. Please complete the challenge.</body></html>",
    }));
    await expect(
      search.search(request({ provider: "duckduckgo" })),
    ).rejects.toMatchObject({ code: "SEARCH_ERROR" });
  });

  it("does not double-decode result URLs and deduplicates canonical URLs", async () => {
    const body =
      ddgHit("https://example.com/page?a=1&b=2", "First") +
      ddgHit("https://example.com/page?a=1&b=2#fragment", "Duplicate") +
      ddgHit("https://example.com/other", "Other");
    const search = service(() => ({ statusCode: 200, body }));
    const result = await search.search(request({ provider: "duckduckgo" }));
    expect(result.results).toHaveLength(2);
    expect(result.results.map((entry) => entry.url)).toEqual([
      "https://example.com/page?a=1&b=2",
      "https://example.com/other",
    ]);
    expect(result.results[0]?.position).toBe(1);
    expect(result.results[1]?.position).toBe(2);
  });

  it("falls back to DuckDuckGo when a configured API provider fails", async () => {
    const search = service((url) =>
      urlHosts(url, "api.search.brave.com")
        ? { statusCode: 503, body: "unavailable" }
        : {
            statusCode: 200,
            body: ddgHit("https://example.com/fallback", "Fallback result"),
          },
    (config) => {
      config.search = { ...config.search, provider: "brave", braveApiKey: "test-key" };
    });
    const result = await search.search(request());
    expect(result.success).toBe(true);
    // The envelope names the provider that actually answered (the fallback).
    expect(result.provider).toBe("duckduckgo");
    expect(result.results[0]?.url).toBe("https://example.com/fallback");
    expect(result.warnings.join(" ")).toMatch(/brave search failed.*duckduckgo/i);
  });

  it("reports both provider and fallback failures", async () => {
    const search = service(() => ({ statusCode: 500, body: "down" }), (config) => {
      config.search = { ...config.search, provider: "brave", braveApiKey: "test-key" };
    });
    await expect(search.search(request())).rejects.toMatchObject({ code: "SEARCH_ERROR" });
  });

  it("threads request timeoutMs to the provider fetch (default 20s)", async () => {
    const timeouts: number[] = [];
    const search = service(
      (url) =>
        urlHosts(url, "api.search.brave.com")
          ? { statusCode: 200, body: JSON.stringify({ web: { results: [] } }) }
          : { statusCode: 500, body: "down" },
      (config) => {
        config.search = { ...config.search, provider: "brave", braveApiKey: "test-key" };
      },
      timeouts,
    );
    await search.search(request({ timeoutMs: 5000 }));
    expect(timeouts[0]).toBe(5000);
    timeouts.length = 0;
    await search.search(request());
    expect(timeouts[0]).toBe(20_000);
  });

  it("converts invalid Brave JSON into SEARCH_ERROR and falls back", async () => {
    const search = service(
      (url) =>
        urlHosts(url, "api.search.brave.com")
          ? { statusCode: 200, body: "not-json{" }
          : { statusCode: 200, body: ddgHit("https://example.com/fallback", "Fallback result") },
      (config) => {
        config.search = { ...config.search, provider: "brave", braveApiKey: "test-key" };
      },
    );
    const result = await search.search(request());
    expect(result.success).toBe(true);
    expect(result.warnings.join(" ")).toMatch(/invalid JSON/i);
  });

  it("dedupes URLs that differ only by tracking parameters or trailing slash", async () => {
    const body =
      ddgHit("https://example.com/page?utm_source=news&id=7", "Tracked") +
      ddgHit("https://example.com/page?id=7", "Clean") +
      ddgHit("https://example.com/page/?id=7", "Slashed");
    const search = service(() => ({ statusCode: 200, body }));
    const result = await search.search(request({ provider: "duckduckgo" }));
    expect(result.results).toHaveLength(1);
    expect(result.results[0]?.url).toBe("https://example.com/page?id=7");
  });

  it("filters results by includeDomains and excludeDomains", async () => {
    const body =
      ddgHit("https://example.com/a", "Example A") +
      ddgHit("https://sub.example.org/b", "Sub B") +
      ddgHit("https://other.net/c", "Other C");
    const search = service(() => ({ statusCode: 200, body }));
    const included = await search.search(
      request({ provider: "duckduckgo", includeDomains: ["example.com", "example.org"] }),
    );
    expect(included.results.map((r) => r.url)).toEqual([
      "https://example.com/a",
      "https://sub.example.org/b",
    ]);
    const excluded = await search.search(
      request({ provider: "duckduckgo", excludeDomains: ["example.com"] }),
    );
    expect(excluded.results.map((r) => r.url)).toEqual([
      "https://sub.example.org/b",
      "https://other.net/c",
    ]);
  });

  it("attaches a lexical relevance score without reordering provider results", async () => {
    const body =
      ddgHit("https://example.com/first", "Unrelated heading") +
      ddgHit("https://example.com/second", "OpenScrape guide");
    const search = service(() => ({ statusCode: 200, body }));
    const result = await search.search(request({ provider: "duckduckgo", query: "openscrape" }));
    expect(result.results.map((r) => r.position)).toEqual([1, 2]);
    for (const entry of result.results) {
      expect(entry.score).toBeGreaterThanOrEqual(0);
      expect(entry.score).toBeLessThanOrEqual(1);
    }
    expect(result.results[1]?.score).toBeGreaterThan(result.results[0]?.score ?? 0);
  });
});
