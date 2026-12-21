import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "@openscrape/config";
import type { ScrapeResult } from "@openscrape/shared";
import {
  createEngine,
  deserializeDocument,
  normalizeCrawlPage,
  normalizeScrapeResult,
  serializeDocument,
  type Document,
} from "@openscrape/core";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";

// Architecture contracts: Document normalization, provider wiring on a
// real engine, and backward compatibility of legacy result shapes.

let fixture: FixtureServer;

function fakeResult(overrides: Partial<ScrapeResult> = {}): ScrapeResult {
  return {
    success: true,
    url: "https://example.com/a",
    finalUrl: "https://example.com/a",
    statusCode: 200,
    contentType: "text/html; charset=utf-8",
    engine: "http",
    requestedRender: "auto",
    mode: "clean",
    title: "Title",
    metadata: { title: "Title" },
    links: [{ url: "https://example.com/b", text: "B", internal: true }],
    images: [],
    truncated: false,
    untrusted: true,
    ...overrides,
  } as ScrapeResult;
}

describe("Document normalization", () => {
  it("projects a ScrapeResult without inventing fields", () => {
    const doc = normalizeScrapeResult(fakeResult());
    expect(doc.url).toBe("https://example.com/a");
    expect(doc.title).toBe("Title");
    expect(doc.status).toBe(200);
    expect(doc.contentType).toContain("text/html");
    expect(doc.links).toHaveLength(1);
    expect(doc.untrusted).toBe(true);
    expect(doc.markdown).toBeUndefined();
    expect(doc.html).toBeUndefined();
    expect(doc.error).toBeUndefined();
    expect(Number.isNaN(Date.parse(doc.fetchedAt))).toBe(false);
  });

  it("only includes html when explicitly requested", () => {
    const result = fakeResult({ html: "<p>hi</p>" });
    expect(normalizeScrapeResult(result).html).toBeUndefined();
    expect(normalizeScrapeResult(result, { includeHtml: true }).html).toBe("<p>hi</p>");
  });

  it("derives tables and code blocks from HTML", () => {
    const html = `<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table><pre><code class="language-ts">const x = 1;</code></pre>`;
    const doc = normalizeScrapeResult(fakeResult(), { sourceHtml: html, deriveTables: true });
    expect(doc.tables?.[0]).toEqual({ headers: ["A", "B"], rows: [["1", "2"]] });
    expect(doc.codeBlocks?.[0]?.code).toContain("const x = 1;");
  });

  it("extracts typed entities on request with provenance", () => {
    const html = `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify({
      "@type": "Product",
      name: "Widget",
      offers: { price: "9.99", priceCurrency: "USD" },
    })}</script></head><body></body></html>`;
    const result = fakeResult({
      structuredData: JSON.parse(JSON.stringify([{ type: "Product", data: { "@type": "Product", name: "Widget", offers: { price: "9.99", priceCurrency: "USD" } } }])),
    });
    const doc = normalizeScrapeResult(result, { sourceHtml: html, entities: ["product"] });
    expect(doc.entities?.[0]?.fields).toMatchObject({ name: "Widget", price: 9.99 });
    expect(doc.entities?.[0]?.provenance.price).toBe("json-ld");
  });

  it("round-trips through serialization and rejects invalid input", () => {
    const doc: Document = normalizeScrapeResult(fakeResult({ markdown: "# Hi" }));
    const roundTripped = deserializeDocument(serializeDocument(doc));
    expect(roundTripped).toEqual(doc);
    expect(() => deserializeDocument("{}")).toThrow(/url/);
    expect(() => deserializeDocument("not json")).toThrow();
    // Audit H3: untrusted flag and required fields are enforced.
    expect(() => deserializeDocument('{"url":"https://example.com/x","untrusted":false}')).toThrow(/untrusted/);
    expect(() => deserializeDocument('{"url":"https://example.com/x","untrusted":true}')).toThrow(/must be an array|missing/);
    const polluted = deserializeDocument(
      JSON.stringify({ ...doc, __proto__: { pollutedAudit: true } }),
    );
    expect(({} as Record<string, unknown>).pollutedAudit).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(polluted, "__proto__")).toBe(false);
  });

  it("does not derive tables/code without an entities opt-in (audit H4)", () => {
    const html = "<table><tr><td>1</td></tr></table>";
    const plain = normalizeScrapeResult(fakeResult(), { sourceHtml: html });
    expect(plain.tables).toBeUndefined();
    expect(plain.codeBlocks).toBeUndefined();
    const opted = normalizeScrapeResult(fakeResult(), { sourceHtml: html, entities: [] });
    expect(opted.tables?.[0]).toEqual({ headers: [], rows: [["1"]] });
  });

  it("normalizes crawl pages with error propagation preserved", () => {
    const doc = normalizeCrawlPage({
      url: "https://example.com/x",
      depth: 1,
      status: "failed",
      error: "HTTP 500",
      markdown: "partial",
    });
    expect(doc.url).toBe("https://example.com/x");
    expect(doc.error).toBe("HTTP 500");
    expect(doc.markdown).toBe("partial");
    expect(doc.untrusted).toBe(true);
  });
});

describe("task orchestrator (integration)", () => {
  it("runs scrape -> Document and bounded batch over a real engine", async () => {
    if (!fixture) fixture = await startFixtureServer();
    const config = loadConfig({
      OPENSCRAPE_SKIP_DOTENV: "true",
      OPENSCRAPE_ENV: "test",
      OPENSCRAPE_LOG_LEVEL: "silent",
      OPENSCRAPE_STORAGE: "memory",
      OPENSCRAPE_BROWSER_ENABLED: "false",
      OPENSCRAPE_ALLOW_PRIVATE_NETWORK: "true",
      OPENSCRAPE_ALLOWED_PORTS: String(fixture.port),
      OPENSCRAPE_ALLOWED_HOSTS: "127.0.0.1",
      OPENSCRAPE_RESPECT_ROBOTS: "false",
    });
    const engine = await createEngine({ config });
    try {
      const base = {
        formats: ["markdown" as const],
        mode: "clean" as const,
        render: "http" as const,
        onlyMainContent: true,
        includeLinks: true,
        includeImages: false,
        includeMetadata: true,
        includeStructuredData: true,
        timeoutMs: 15_000,
        mobile: false,
        screenshot: false,
        fullPageScreenshot: false,
        scrollToBottom: false,
        maxScrolls: 5,
        cache: false,
        respectRobotsTxt: false,
      };
      const single = await engine.orchestrator.runScrape({
        request: { ...base, url: `${fixture.baseUrl}/rich-article` },
      });
      expect(single.result.success).toBe(true);
      expect(single.document?.url).toBe(`${fixture.baseUrl}/rich-article`);
      expect(single.document?.title).toBeTruthy();

      const batch = await engine.orchestrator.runBatch(
        [
          { ...base, url: `${fixture.baseUrl}/about` },
          { ...base, url: `${fixture.baseUrl}/jsonld` },
          { ...base, url: "http://127.0.0.1:9/down" },
        ],
        { concurrency: 2 },
      );
      expect(batch).toHaveLength(3);
      expect(batch.filter((b) => b.result?.success)).toHaveLength(2);
      expect(batch[2]?.error).toBeTruthy(); // blocked port isolated, not fatal
    } finally {
      await engine.close();
    }
  }, 120_000);
});

describe("engine provider wiring (contract)", () => {
  it("registers built-in defaults and keeps capabilities stable", async () => {
    fixture = await startFixtureServer();
    const config = loadConfig({
      OPENSCRAPE_SKIP_DOTENV: "true",
      OPENSCRAPE_ENV: "test",
      OPENSCRAPE_LOG_LEVEL: "silent",
      OPENSCRAPE_STORAGE: "memory",
      OPENSCRAPE_BROWSER_ENABLED: "false",
      OPENSCRAPE_ALLOW_PRIVATE_NETWORK: "true",
      OPENSCRAPE_ALLOWED_PORTS: String(fixture.port),
      OPENSCRAPE_ALLOWED_HOSTS: "127.0.0.1",
    });
    const engine = await createEngine({ config });
    try {
      expect(engine.providers.select({ kind: "extraction" }).id).toBe("deterministic");
      expect(engine.providers.select({ kind: "browser" }).id).toBe("playwright");
      const caps = await engine.capabilities();
      const searchIds = caps.providers.filter((p) => p.kind === "search").map((p) => p.id);
      expect(searchIds).toContain("duckduckgo");
      // Historical wire kinds only — internal registry "extraction" is not projected.
      expect(caps.providers.some((p) => p.id === "deterministic")).toBe(false);
      expect(caps.providers.some((p) => p.kind === "llm")).toBe(true);
      expect(new Set(caps.providers.map((p) => p.kind))).toEqual(
        new Set(["storage", "queue", "browser", "search", "llm"]),
      );
    } finally {
      await engine.close();
    }
  }, 60_000);
});

afterAll(async () => {
  await fixture?.close();
});
