import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

let client: Client;
let transport: StdioClientTransport;

beforeAll(async () => {
  // Deliberately scrubbed environment: no OPENSCRAPE_* variables at all.
  // The slim server must work with zero configuration and zero API keys.
  const env: Record<string, string> = {};
  for (const key of ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "USER", "SHELL"]) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  transport = new StdioClientTransport({
    command: "pnpm",
    args: ["exec", "tsx", "--tsconfig", "tsconfig.json", "apps/mcp-server/src/index.ts"],
    cwd: process.cwd(),
    env,
    stderr: "pipe",
  });
  client = new Client({ name: "openscrape-stdio-test", version: "1.0.0" });
  await client.connect(transport);
}, 60_000);

afterAll(async () => {
  await client?.close().catch(() => undefined);
  await transport?.close().catch(() => undefined);
});

describe("MCP stdio transport (zero-config)", () => {
  it("initializes and lists exactly fourteen tools", async () => {
    expect(client.getServerVersion()?.name).toBe("openscrape");
    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name).sort()).toEqual([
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
  });

  it("calls scrape_url and returns text plus structured content", async () => {
    const result = await client.callTool({
      name: "scrape_url",
      arguments: { url: "https://example.com", format: "markdown" },
    });
    expect(result.isError).toBeFalsy();
    const content = result.content as Array<{ type: string; text?: string }>;
    const payload = JSON.parse(content[0]!.text!) as {
      success: boolean;
      content: string;
      untrusted: boolean;
    };
    expect(payload.success).toBe(true);
    expect(payload.content).toContain("Example Domain");
    expect(payload.untrusted).toBe(true);
    expect(result.structuredContent).toBeTruthy();
  }, 60_000);

  it("returns an error result for invalid tool arguments", async () => {
    const result = await client.callTool({
      name: "scrape_url",
      arguments: { url: "not a url" },
    });
    expect(result.isError).toBe(true);
    const content = result.content as Array<{ type: string; text?: string }>;
    expect(content[0]?.text ?? "").toMatch(/INVALID_URL/);
  });
});
