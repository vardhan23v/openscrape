import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEngine, type OpenScrapeEngine } from "@openscrape/core";
import { createLogger } from "@openscrape/config";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";
import { testConfig } from "../helpers/config.js";

let fixture: FixtureServer;
let engine: OpenScrapeEngine;

beforeAll(async () => {
  fixture = await startFixtureServer();
  const config = testConfig(fixture.port);
  engine = await createEngine({
    config,
    browser: null,
    logger: createLogger(config),
  });
});

afterAll(async () => {
  await engine?.close();
  await fixture?.close();
});

describe("structured extraction", () => {
  it("extracts JSON-LD product fields deterministically", async () => {
    const result = await engine.extract({
      url: `${fixture.baseUrl}/jsonld`,
      mode: "deterministic",
      schema: {
        type: "object",
        properties: {
          name: { type: "string" },
          brand: { type: "string" },
          sku: { type: "string" },
        },
        required: ["name"],
      },
    });
    expect(result.success).toBe(true);
    expect(result.llmUsed).toBe(false);
    expect(result.results[0]?.success).toBe(true);
    expect(result.results[0]?.data).toMatchObject({
      name: "Acme Widget Pro",
      brand: "Acme",
      sku: "WIDGET-1",
    });
  });

  it("extracts nested object fields from JSON-LD", async () => {
    const result = await engine.extract({
      url: `${fixture.baseUrl}/jsonld`,
      mode: "deterministic",
      schema: {
        type: "object",
        properties: {
          name: { type: "string" },
          offers: {
            type: "object",
            properties: {
              price: { type: "string" },
              priceCurrency: { type: "string" },
            },
          },
        },
      },
    });
    expect(result.results[0]?.success).toBe(true);
    expect(result.results[0]?.data).toMatchObject({
      name: "Acme Widget Pro",
      offers: { price: "49.99", priceCurrency: "USD" },
    });
  });

  it("extracts arrays of objects from JSON-LD", async () => {
    const result = await engine.extract({
      url: `${fixture.baseUrl}/jsonld-array`,
      mode: "deterministic",
      schema: {
        type: "object",
        properties: {
          headline: { type: "string" },
          authors: {
            type: "array",
            items: {
              type: "object",
              properties: { name: { type: "string" } },
            },
          },
          keywords: { type: "array", items: { type: "string" } },
        },
      },
    });
    const data = result.results[0]?.data as {
      headline?: string;
      authors?: Array<{ name: string }>;
      keywords?: string[];
    };
    expect(data.headline).toBe("Multi Author Article");
    expect(data.authors).toHaveLength(2);
    expect(data.authors?.map((author) => author.name)).toEqual(["Ada Lovelace", "Grace Hopper"]);
    expect(data.keywords).toEqual(["scraping", "crawling", "extraction"]);
  });

  it("warns about missing required fields and schema violations", async () => {
    const result = await engine.extract({
      url: `${fixture.baseUrl}/about`,
      mode: "deterministic",
      schema: {
        type: "object",
        properties: { price: { type: "number" } },
        required: ["price"],
      },
    });
    const warnings = result.results[0]?.warnings.join(" ") ?? "";
    expect(warnings).toContain('Required field "price"');
    expect(warnings).toContain("Schema validation");
  });

  it("returns generic page data when no schema is supplied", async () => {
    const result = await engine.extract({
      url: `${fixture.baseUrl}/about`,
      mode: "auto",
      prompt: "Extract the page title and headings",
    });
    expect(result.success).toBe(true);
    const data = result.results[0]?.data as Record<string, unknown>;
    expect(data.title).toContain("About OpenScrape");
    expect(Array.isArray(data.headings)).toBe(true);
    expect(result.warnings.join(" ")).toContain("No JSON Schema");
  });

  it("refuses LLM mode without a configured provider", async () => {
    await expect(
      engine.extract({
        url: `${fixture.baseUrl}/about`,
        mode: "llm",
        prompt: "Extract the title",
      }),
    ).rejects.toMatchObject({ code: "LLM_ERROR" });
  });

  it("reports per-page failures without failing the whole batch", async () => {
    const result = await engine.extract({
      urls: [`${fixture.baseUrl}/about`, `${fixture.baseUrl}/private/secret`],
      mode: "deterministic",
      maxPages: 2,
      prompt: "Extract page details",
    });
    expect(result.results).toHaveLength(2);
    expect(result.results[0]?.success).toBe(true);
    expect(result.results[1]?.success).toBe(false);
  });
});

describe("search", () => {
  it("uses the deterministic mock provider without network access", async () => {
    const result = await engine.search({ query: "openscrape", provider: "mock", limit: 2 });
    expect(result.success).toBe(true);
    expect(result.provider).toBe("mock");
    expect(result.results).toHaveLength(2);
    expect(result.untrusted).toBe(true);
    expect(result.warnings.join(" ")).toContain("synthetic");
  });

  it("scrapes search results when scrapeOptions is set", async () => {
    const config = testConfig(fixture.port, {
      search: {
        ...testConfig(fixture.port).search,
        provider: "searxng",
        searxngUrl: fixture.baseUrl,
      },
    });
    const scoped = await createEngine({
      config,
      browser: null,
      logger: createLogger(config),
    });
    try {
      const result = await scoped.search({
        query: "openscrape",
        provider: "searxng",
        limit: 2,
        scrapeOptions: { formats: ["markdown"], includeMetadata: true },
        scrapeLimit: 1,
      });
      expect(result.results[0]?.scraped?.markdown).toContain("OpenScrape");
      expect(result.results[1]?.scraped).toBeUndefined();
      expect(result.warnings.join(" ")).toContain("scrapeLimit=1");
    } finally {
      await scoped.close();
    }
  });
});
