import { describe, expect, it } from "vitest";
import { createLogger } from "@openscrape/config";
import { SearchService } from "@openscrape/core";
import type { SafeHttpClient } from "@openscrape/scraper";
import type { SearchRequest } from "@openscrape/shared";
import { testConfig } from "../helpers/config.js";

type Responder = (url: string) => { statusCode: number; body: string };

function service(responder: Responder, mutate?: (config: ReturnType<typeof testConfig>) => void) {
  const config = testConfig(3000);
  mutate?.(config);
  const http = {
    fetchPage: async (url: string) => {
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
      url.includes("api.search.brave.com")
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
    expect(result.provider).toBe("brave");
    expect(result.results[0]?.url).toBe("https://example.com/fallback");
    expect(result.warnings.join(" ")).toMatch(/brave search failed.*duckduckgo/i);
  });

  it("reports both provider and fallback failures", async () => {
    const search = service(() => ({ statusCode: 500, body: "down" }), (config) => {
      config.search = { ...config.search, provider: "brave", braveApiKey: "test-key" };
    });
    await expect(search.search(request())).rejects.toMatchObject({ code: "SEARCH_ERROR" });
  });
});
