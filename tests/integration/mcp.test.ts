import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMcpServer, type McpServerBundle } from "@openscrape/mcp-server";
import { urlHosts } from "../helpers/url.js";

let bundle: McpServerBundle;
let client: Client;

beforeAll(async () => {
  bundle = createMcpServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await bundle.server.connect(serverTransport);
  client = new Client({ name: "openscrape-test", version: "1.0.0" });
  await client.connect(clientTransport);
});

afterAll(async () => {
  await client?.close().catch(() => undefined);
  await bundle?.close();
});

function payloadOf(result: Awaited<ReturnType<Client["callTool"]>>) {
  const content = result.content as Array<{ type: string; text?: string }>;
  expect(content[0]?.type).toBe("text");
  return JSON.parse(content[0]!.text!) as Record<string, unknown>;
}

describe("MCP server (slim, HTTP-first)", () => {
  it("exposes exactly the fourteen documented tools", async () => {
    const tools = await client.listTools();
    const names = tools.tools.map((tool) => tool.name).sort();
    expect(names).toEqual(
      [
        "batch_scrape",
        "capture_screenshot",
        "crawl_website",
        "extract_forms",
        "extract_media",
        "extract_metadata",
        "extract_page_outline",
        "extract_structured",
        "get_page_links",
        "get_robots_txt",
        "get_sitemap",
        "inspect_url",
        "scrape_url",
        "youtube_trending",
      ].sort(),
    );
    for (const tool of tools.tools) {
      expect(tool.description?.length ?? 0).toBeGreaterThan(10);
      expect(tool.inputSchema).toBeTruthy();
    }
  });

  it("scrapes example.com over HTTP without launching the browser", async () => {
    const result = await client.callTool({
      name: "scrape_url",
      arguments: { url: "https://example.com" },
    });
    expect(result.isError).toBeFalsy();
    const payload = payloadOf(result);
    expect(payload.success).toBe(true);
    expect(payload.status).toBe(200);
    expect(payload.title).toBe("Example Domain");
    expect(String(payload.content)).toContain("Example Domain");
    expect(payload.untrusted).toBe(true);
    const metadata = payload.metadata as Record<string, unknown>;
    expect(metadata.engine).toBe("playwright");
    expect(metadata.rendered).toBe(false);
    expect(metadata.retrievalEngine).toBe("http");
    expect(typeof metadata.retrievedAt).toBe("string");
    expect(result.structuredContent).toBeTruthy();
  }, 60_000);

  it("uses the browser when wait_until is given", async () => {
    const result = await client.callTool({
      name: "scrape_url",
      arguments: { url: "https://example.com", wait_until: "networkidle" },
    });
    const payload = payloadOf(result);
    expect(payload.success).toBe(true);
    const metadata = payload.metadata as Record<string, unknown>;
    expect(metadata.rendered).toBe(true);
    expect(metadata.retrievalEngine).toBe("browser");
    expect(metadata.fallbackReason).toBe("wait_until_requested");
    expect(metadata.navigationStrategy).toBe("networkidle");
    expect(metadata.navigationStatus).toBe(200);
    expect(typeof metadata.durationMs).toBe("number");
  }, 60_000);

  it("missing required selector fails with selectorFound=false diagnostics", async () => {
    const result = await client.callTool({
      name: "scrape_url",
      arguments: {
        url: "https://example.com",
        wait_until: "domcontentloaded",
        selector: "#definitely-not-present-xyz",
        selector_timeout: 1500,
        timeout: 15000,
      },
    });
    expect(result.isError).toBe(true);
    const payload = payloadOf(result);
    expect(payload.success).toBe(false);
    expect((payload.error as Record<string, unknown>).code).toBe(
      "CONTENT_EXTRACTION_FAILED",
    );
    expect(String((payload.error as Record<string, unknown>).message)).toMatch(/selector/i);
    const diagnostics = payload.diagnostics as Record<string, unknown>;
    expect(diagnostics.selectorFound).toBe(false);
    expect(diagnostics.fallbackReason).toBe("wait_until_requested");
  }, 60_000);

  it("extracts only the selected element when selector is given", async () => {
    const result = await client.callTool({
      name: "scrape_url",
      arguments: { url: "https://example.com", selector: "p", format: "text" },
    });
    const payload = payloadOf(result);
    expect(payload.success).toBe(true);
    expect(String(payload.content)).toContain("documentation examples");
    expect(String(payload.content).length).toBeLessThan(500);
  }, 60_000);

  it("includes links only when requested", async () => {
    const result = await client.callTool({
      name: "scrape_url",
      arguments: { url: "https://example.com", include_links: true },
    });
    const payload = payloadOf(result);
    expect(payload.success).toBe(true);
    const links = payload.links as string[];
    expect(links.length).toBeGreaterThan(0);
    expect(links.some((link) => urlHosts(link, "iana.org"))).toBe(true);
  }, 60_000);

  it("returns INVALID_URL for a malformed URL", async () => {
    const result = await client.callTool({
      name: "scrape_url",
      arguments: { url: "not a url" },
    });
    expect(result.isError).toBe(true);
    const payload = payloadOf(result);
    expect(payload.success).toBe(false);
    expect((payload.error as Record<string, unknown>).code).toBe("INVALID_URL");
  });

  it("blocks localhost/private destinations with BLOCKED_URL", async () => {
    const result = await client.callTool({
      name: "scrape_url",
      arguments: { url: "http://127.0.0.1:9/" },
    });
    expect(result.isError).toBe(true);
    const payload = payloadOf(result);
    expect(payload.success).toBe(false);
    expect((payload.error as Record<string, unknown>).code).toBe("BLOCKED_URL");
  });

  it("batch_scrape processes each URL independently", async () => {
    const result = await client.callTool({
      name: "batch_scrape",
      arguments: {
        urls: ["https://example.com", "not a url", "http://localhost:3000/"],
      },
    });
    expect(result.isError).toBeFalsy();
    const payload = payloadOf(result);
    const results = payload.results as Array<Record<string, unknown>>;
    expect(results).toHaveLength(3);
    expect(results[0]!.success).toBe(true);
    expect(String(results[0]!.content)).toContain("Example Domain");
    expect(results[1]!.success).toBe(false);
    expect((results[1]!.error as Record<string, unknown>).code).toBe("INVALID_URL");
    expect(results[2]!.success).toBe(false);
    expect((results[2]!.error as Record<string, unknown>).code).toBe("BLOCKED_URL");
    expect(payload.untrusted).toBe(true);
  }, 90_000);

  it("get_sitemap returns a structured result for a site without one", async () => {
    const result = await client.callTool({
      name: "get_sitemap",
      arguments: { url: "https://example.com" },
    });
    expect(result.isError).toBeFalsy();
    const payload = payloadOf(result);
    expect(payload.success).toBe(true);
    expect(Array.isArray(payload.entries)).toBe(true);
    expect(Array.isArray(payload.sitemaps)).toBe(true);
    expect(typeof payload.retrievedAt).toBe("string");
  }, 60_000);

  it("extract_metadata returns title and favicon for example.com", async () => {
    const result = await client.callTool({
      name: "extract_metadata",
      arguments: { url: "https://example.com" },
    });
    expect(result.isError).toBeFalsy();
    const payload = payloadOf(result);
    expect(payload.success).toBe(true);
    expect(payload.title).toBe("Example Domain");
    expect(String(payload.faviconUrl ?? "")).toContain("favicon");
    expect(payload.untrusted).toBe(true);
  }, 60_000);

  it("crawl_website fetches bounded pages in memory only", async () => {
    const result = await client.callTool({
      name: "crawl_website",
      arguments: { url: "https://example.com", max_pages: 1, max_depth: 0 },
    });
    expect(result.isError).toBeFalsy();
    const payload = payloadOf(result);
    expect(payload.success).toBe(true);
    const pages = payload.pages as Array<Record<string, unknown>>;
    expect(pages.length).toBeGreaterThanOrEqual(1);
    expect(pages[0]!.status).toBe("completed");
    expect(String(pages[0]!.content ?? "")).toContain("Example Domain");
  }, 90_000);

  it("extract_structured requires a schema or prompt", async () => {
    const result = await client.callTool({
      name: "extract_structured",
      arguments: { url: "https://example.com" },
    });
    expect(result.isError).toBe(true);
    const payload = payloadOf(result);
    expect(payload.success).toBe(false);
    expect((payload.error as Record<string, unknown>).code).toBe("INVALID_SCHEMA");
  });

  it("extract_structured fails explicitly when required fields are missing", async () => {
    const result = await client.callTool({
      name: "extract_structured",
      arguments: {
        url: "https://example.com",
        schema: {
          type: "object",
          properties: { nonexistentField123: { type: "string" } },
          required: ["nonexistentField123"],
        },
      },
    });
    expect(result.isError).toBe(true);
    const payload = payloadOf(result);
    expect(payload.success).toBe(false);
    expect((payload.error as Record<string, unknown>).code).toBe(
      "CONTENT_EXTRACTION_FAILED",
    );
  }, 60_000);

  it("extract_structured succeeds with a satisfiable schema", async () => {
    const result = await client.callTool({
      name: "extract_structured",
      arguments: {
        url: "https://example.com",
        schema: { type: "object", properties: { title: { type: "string" } } },
      },
    });
    expect(result.isError).toBeFalsy();
    const payload = payloadOf(result);
    expect(payload.success).toBe(true);
    expect(payload.data).toBeTruthy();
    expect(payload.untrusted).toBe(true);
  }, 60_000);

  it("capture_screenshot returns an image content block", async () => {
    const result = await client.callTool({
      name: "capture_screenshot",
      arguments: { url: "https://example.com" },
    });
    expect(result.isError).toBeFalsy();
    const content = result.content as Array<{ type: string; mimeType?: string; data?: string }>;
    const image = content.find((c) => c.type === "image");
    expect(image?.mimeType).toBe("image/png");
    expect((image?.data ?? "").length).toBeGreaterThan(100);
  }, 90_000);

  it("aborts a long browser wait when the client cancels", async () => {
    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 500);
    let result: Awaited<ReturnType<Client["callTool"]>> | undefined;
    let rejected = false;
    try {
      result = await client.callTool(
        {
          name: "scrape_url",
          arguments: {
            url: "https://example.com",
            wait_until: "networkidle",
            selector: "#does-not-exist-xyz",
            selector_timeout: 15000,
          },
        },
        undefined,
        { signal: controller.signal },
      );
    } catch {
      rejected = true;
    } finally {
      clearTimeout(timer);
    }
    // Without cancellation the missing-selector wait would run ~15s.
    expect(Date.now() - startedAt).toBeLessThan(10_000);
    expect(rejected || result?.isError).toBeTruthy();
  }, 30_000);

  it("capture_screenshot surfaces scroll diagnostics (#45)", async () => {
    const result = await client.callTool({
      name: "capture_screenshot",
      arguments: {
        url: "https://example.com",
        full_page: true,
        scroll_to_bottom: true,
        max_scrolls: 3,
      },
    });
    expect(result.isError).toBeFalsy();
    const structured = result.structuredContent as {
      diagnostics?: { scrollEnabled?: boolean; scrollIterations?: number };
      height?: number;
    };
    expect(structured.diagnostics?.scrollEnabled).toBe(true);
    expect(typeof structured.diagnostics?.scrollIterations).toBe("number");
    expect(structured.height).toBeGreaterThan(0);
  }, 90_000);

  it("capture_screenshot honors custom viewport dimensions", async () => {
    const result = await client.callTool({
      name: "capture_screenshot",
      arguments: { url: "https://example.com", viewport_width: 800, viewport_height: 600 },
    });
    expect(result.isError).toBeFalsy();
    const structured = result.structuredContent as Record<string, unknown>;
    expect(structured.width).toBe(800);
    expect(structured.height).toBe(600);
    expect(typeof structured.durationMs).toBe("number");
  }, 90_000);
});
