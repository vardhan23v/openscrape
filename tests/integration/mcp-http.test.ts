import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startHttpMcpServer, type HttpMcpServer } from "@openscrape/mcp-server";

let http: HttpMcpServer;
let baseUrl: string;

beforeAll(async () => {
  process.env.OPENSCRAPE_MCP_PORT = "0";
  process.env.OPENSCRAPE_MCP_HOST = "127.0.0.1";
  http = await startHttpMcpServer();
  baseUrl = `http://127.0.0.1:${http.port}`;
}, 60_000);

afterAll(async () => {
  await http?.close();
});

describe("MCP HTTP transport (optional loopback mode)", () => {
  it("serves /health without any credentials", async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { tools: string[] } };
    expect(body.data.tools).toEqual(["scrape_url","batch_scrape","crawl_website","extract_structured","get_sitemap","extract_metadata","get_page_links","extract_page_outline","get_robots_txt","inspect_url","extract_forms","extract_media","youtube_trending","capture_screenshot"]);
  });

  it("answers initialize and tools/list over Streamable HTTP", async () => {
    const headers = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    };
    const init = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "http-test", version: "1.0.0" },
        },
      }),
    });
    expect(init.status).toBe(200);

    const list = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    expect(list.status).toBe(200);
    const body = (await list.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    expect(body.result.tools.map((tool) => tool.name).sort()).toEqual([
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
    ]);
  }, 60_000);

  it("lists resources and prompts and reads the tool catalog", async () => {
    const headers = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    };
    const rpc = async (id: number, method: string, params: Record<string, unknown> = {}) => {
      const res = await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      });
      expect(res.status).toBe(200);
      return (await res.json()) as {
        result: {
          resources?: Array<{ uri: string }>;
          prompts?: Array<{ name: string }>;
          contents?: Array<{ text: string }>;
        };
      };
    };
    await rpc(1, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "http-test", version: "1.0.0" },
    });
    const resources = await rpc(2, "resources/list");
    expect(resources.result.resources?.map((r) => r.uri)).toEqual([
      "openscrape://tools",
      "openscrape://capabilities",
    ]);
    const prompts = await rpc(3, "prompts/list");
    expect(prompts.result.prompts?.map((p) => p.name)).toContain("scrape-and-summarize");
    const catalog = await rpc(4, "resources/read", { uri: "openscrape://tools" });
    const parsed = JSON.parse(catalog.result.contents?.[0]?.text ?? "{}") as { tools: string[] };
    expect(parsed.tools).toHaveLength(14);
    expect(parsed.tools).toContain("scrape_url");
  }, 60_000);
});
