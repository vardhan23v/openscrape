import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMcpServer } from "@openscrape/mcp-server";
import { createEngine, type OpenScrapeEngine } from "@openscrape/core";
import { createLogger } from "@openscrape/config";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";
import { testConfig } from "../helpers/config.js";

let fixture: FixtureServer;
let engine: OpenScrapeEngine;
let client: Client;

beforeAll(async () => {
  fixture = await startFixtureServer();
  const config = testConfig(fixture.port);
  const logger = createLogger(config);
  engine = await createEngine({ config, browser: null, logger });
  const bundle = createMcpServer({ engine, logger });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await bundle.server.connect(serverTransport);
  client = new Client({ name: "openscrape-test", version: "1.0.0" });
  await client.connect(clientTransport);
});

afterAll(async () => {
  await client?.close().catch(() => undefined);
  await engine?.close();
  await fixture?.close();
});

describe("MCP server", () => {
  it("exposes exactly the documented tool set", async () => {
    const tools = await client.listTools();
    const names = tools.tools.map((tool) => tool.name).sort();
    expect(names).toEqual(
      [
        "batch_scrape",
        "browser_action",
        "cancel_crawl",
        "crawl_website",
        "extract_data",
        "firecrawl_check_crawl_status",
        "firecrawl_crawl",
        "firecrawl_extract",
        "firecrawl_map",
        "firecrawl_scrape",
        "firecrawl_search",
        "get_capabilities",
        "get_crawl_errors",
        "get_crawl_status",
        "get_links",
        "map_website",
        "scrape_url",
        "search_web",
        "take_screenshot",
      ].sort(),
    );
    for (const tool of tools.tools) {
      expect(tool.description?.length ?? 0).toBeGreaterThan(10);
      expect(tool.inputSchema).toBeTruthy();
    }
  });

  it("scrapes a URL through the scrape_url tool", async () => {
    const result = await client.callTool({
      name: "scrape_url",
      arguments: {
        url: fixture.baseUrl,
        formats: ["markdown"],
        includeLinks: true,
      },
    });
    const content = result.content as Array<{ type: string; text?: string }>;
    expect(content[0]?.type).toBe("text");
    const payload = JSON.parse(content[0]!.text!) as {
      success: boolean;
      markdown: string;
      untrusted: boolean;
    };
    expect(payload.success).toBe(true);
    expect(payload.markdown).toContain("OpenScrape");
    expect(payload.untrusted).toBe(true);
    expect(result.structuredContent).toBeTruthy();
  });

  it("serves Firecrawl-compatible tool aliases", async () => {
    const result = await client.callTool({
      name: "firecrawl_scrape",
      arguments: { url: fixture.baseUrl, formats: ["markdown"] },
    });
    expect(result.isError).toBeFalsy();
    const content = result.content as Array<{ type: string; text?: string }>;
    const payload = JSON.parse(content[0]!.text!) as { success: boolean; markdown: string };
    expect(payload.success).toBe(true);
    expect(payload.markdown).toContain("OpenScrape");
  });

  it("maps a website and searches with the mock provider", async () => {
    const map = await client.callTool({
      name: "map_website",
      arguments: { url: fixture.baseUrl, limit: 20, includeSitemaps: true },
    });
    const mapPayload = JSON.parse((map.content as Array<{ text: string }>)[0]!.text) as {
      total: number;
    };
    expect(mapPayload.total).toBeGreaterThan(0);

    const search = await client.callTool({
      name: "search_web",
      arguments: { query: "openscrape", provider: "mock", limit: 2 },
    });
    const searchPayload = JSON.parse((search.content as Array<{ text: string }>)[0]!.text) as {
      results: unknown[];
    };
    expect(searchPayload.results).toHaveLength(2);
  });

  it("starts and reads a crawl job", async () => {
    const started = await client.callTool({
      name: "crawl_website",
      arguments: { url: fixture.baseUrl, limit: 2, maxDepth: 1, sitemap: false },
    });
    const job = JSON.parse((started.content as Array<{ text: string }>)[0]!.text) as {
      id: string;
    };
    expect(job.id).toMatch(/^crawl_/);

    let status: { status: string } | undefined;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const result = await client.callTool({
        name: "get_crawl_status",
        arguments: { id: job.id },
      });
      const payload = JSON.parse((result.content as Array<{ text: string }>)[0]!.text) as {
        status: string;
      };
      if (["completed", "failed", "cancelled"].includes(payload.status)) {
        status = payload;
        break;
      }
    }
    expect(status?.status).toBe("completed");
  });

  it("returns tool errors as MCP errors", async () => {
    const result = await client.callTool({
      name: "scrape_url",
      arguments: { url: "http://127.0.0.1:1/" },
    });
    expect(result.isError).toBe(true);
    const text = (result.content as Array<{ text: string }>)[0]!.text;
    expect(text.length).toBeGreaterThan(0);
  });
});
