import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMcpServer, type McpServerBundle } from "@openscrape/mcp-server";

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

describe("MCP server (slim)", () => {
  it("exposes exactly two tools", async () => {
    const tools = await client.listTools();
    const names = tools.tools.map((tool) => tool.name).sort();
    expect(names).toEqual(["batch_scrape", "scrape_url"]);
    for (const tool of tools.tools) {
      expect(tool.description?.length ?? 0).toBeGreaterThan(10);
      expect(tool.inputSchema).toBeTruthy();
    }
  });

  it("scrapes example.com through local Playwright", async () => {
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
    expect(metadata.rendered).toBe(true);
    expect(result.structuredContent).toBeTruthy();
  }, 60_000);

  it("extracts only the selected element when selector is given", async () => {
    // example.com's first <p> is its main paragraph (the page has no <h1>).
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
    expect(links.some((link) => link.includes("iana.org"))).toBe(true);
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
});
