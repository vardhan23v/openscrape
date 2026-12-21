import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer, type ApiServer } from "@openscrape/api";
import { createLogger } from "@openscrape/config";
import { OpenScrapeApiError, OpenScrapeClient, type ExtractedEntity } from "@openscrape/sdk";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";
import { testConfig } from "../helpers/config.js";

let fixture: FixtureServer;
let server: ApiServer;
let baseUrl: string;
let client: OpenScrapeClient;

beforeAll(async () => {
  fixture = await startFixtureServer();
  const config = testConfig(fixture.port, {
    server: { ...testConfig(fixture.port).server, host: "127.0.0.1", port: 0 },
  });
  server = await buildServer({ config, logger: createLogger(config) });
  await server.app.listen({ host: "127.0.0.1", port: 0 });
  const address = server.app.server.address();
  if (!address || typeof address === "string") throw new Error("API did not bind");
  baseUrl = `http://127.0.0.1:${address.port}`;
  client = new OpenScrapeClient({ baseUrl, timeoutMs: 30_000 });
});

afterAll(async () => {
  await server?.close();
  await fixture?.close();
});

describe("TypeScript SDK", () => {
  it("checks health", async () => {
    const health = await client.health();
    expect(health.status).toBe("ok");
    expect(health.features.httpScraping).toBe(true);
  });

  it("scrapes using a string shorthand", async () => {
    const result = await client.scrape(fixture.baseUrl);
    expect(result.success).toBe(true);
    expect(result.markdown).toBeTruthy();
  });

  it("maps and searches", async () => {
    const map = await client.map({ url: fixture.baseUrl, includeSitemaps: false, limit: 20 });
    expect(map.total).toBeGreaterThan(0);
    const search = await client.search({ query: "hello", provider: "mock", limit: 1 });
    expect(search.results).toHaveLength(1);
  });

  it("crawls and waits for completion", async () => {
    const job = await client.crawl({
      url: fixture.baseUrl,
      limit: 2,
      maxDepth: 1,
      sitemap: false,
    });
    const result = await client.waitForCrawl(job.id, {
      pollIntervalMs: 100,
      timeoutMs: 15_000,
    });
    expect(result.status).toBe("completed");
    expect(result.pages.length).toBeGreaterThan(0);
  });

  it("surfaces API errors as typed exceptions", async () => {
    await expect(client.getCrawlStatus("crawl_missing")).rejects.toBeInstanceOf(
      OpenScrapeApiError,
    );
    try {
      await client.getCrawlStatus("crawl_missing");
    } catch (error) {
      expect((error as OpenScrapeApiError).status).toBe(404);
      expect((error as OpenScrapeApiError).code).toBe("CRAWL_NOT_FOUND");
    }
  });

  it("exposes capabilities and version", async () => {
    const capabilities = await client.capabilities();
    expect(capabilities.features.batchScrape).toBe(true);
    expect(capabilities.providers.length).toBeGreaterThan(0);
    const version = await client.version();
    expect(version.apiVersion).toBe("v1");
    const ready = await client.readiness();
    expect(["ready", "degraded"]).toContain(ready.status);
  });

  it("batch scrapes with partial failure", async () => {
    const result = await client.batchScrape({
      urls: [fixture.baseUrl, "http://127.0.0.1:1/"],
      formats: ["markdown"],
      concurrency: 2,
    });
    expect(result.total).toBe(2);
    expect(result.completed).toBe(1);
    expect(result.failed).toBe(1);
  });

  it("forwards pdfPages on scrape requests", async () => {
    const result = await client.scrape({
      url: `${fixture.baseUrl}/pdf`,
      formats: ["markdown", "json"],
      pdfPages: "1",
    });
    expect(result.success).toBe(true);
    expect(result.json?.selectedPages).toEqual([1]);
  });

  it("extracts typed entities via extractStructured", async () => {
    const result = await client.extractStructured({
      url: `${fixture.baseUrl}/product-page`,
      entity: "product",
    });
    expect(result.entity).toBe("product");
    expect(result.results).toHaveLength(1);
    expect(result.results[0]?.success).toBe(true);
    const entities = result.results[0]?.data as ExtractedEntity[];
    expect(entities[0]?.kind).toBe("product");
    expect(entities[0]?.fields).toMatchObject({ name: "Widget Pro" });
    expect(entities[0]?.provenance.price).toBe("json-ld");
  });

  it("rejects entity combined with schema", async () => {
    await expect(
      client.extractStructured({
        url: `${fixture.baseUrl}/product-page`,
        entity: "product",
        schema: { type: "object", properties: { name: { type: "string" } } },
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("supports request cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      client.scrape(fixture.baseUrl, { signal: controller.signal }),
    ).rejects.toMatchObject({ code: "CANCELLED" });
  });
});
