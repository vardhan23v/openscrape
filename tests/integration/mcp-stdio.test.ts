import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";

let fixture: FixtureServer;
let client: Client;

beforeAll(async () => {
  fixture = await startFixtureServer();
  const transport = new StdioClientTransport({
    command: "pnpm",
    args: ["exec", "tsx", "--tsconfig", "tsconfig.json", "apps/mcp-server/src/index.ts"],
    cwd: process.cwd(),
    env: {
      ...(process.env as Record<string, string>),
      OPENSCRAPE_SKIP_DOTENV: "true",
      OPENSCRAPE_ENV: "test",
      OPENSCRAPE_LOG_LEVEL: "silent",
      OPENSCRAPE_STORAGE: "memory",
      OPENSCRAPE_BROWSER_ENABLED: "false",
      OPENSCRAPE_RATE_LIMIT_ENABLED: "false",
      OPENSCRAPE_ALLOW_PRIVATE_NETWORK: "true",
      OPENSCRAPE_ALLOWED_PORTS: String(fixture.port),
      OPENSCRAPE_ALLOWED_HOSTS: "127.0.0.1",
      OPENSCRAPE_MCP_TRANSPORT: "stdio",
    },
    stderr: "pipe",
  });
  client = new Client({ name: "openscrape-stdio-test", version: "1.0.0" });
  await client.connect(transport);
}, 60_000);

afterAll(async () => {
  await client?.close().catch(() => undefined);
  await fixture?.close();
});

describe("MCP stdio transport", () => {
  it("initializes and lists the documented tools", async () => {
    expect(client.getServerVersion()?.name).toBeTruthy();
    const tools = await client.listTools();
    expect(tools.tools).toHaveLength(13);
    expect(tools.tools.map((tool) => tool.name)).toContain("scrape_url");
    expect(tools.tools.map((tool) => tool.name)).toContain("batch_scrape");
  }, 60_000);

  it("calls a tool and returns text plus structured content", async () => {
    const result = await client.callTool({
      name: "scrape_url",
      arguments: { url: fixture.baseUrl, formats: ["markdown"] },
    });
    expect(result.isError).toBeFalsy();
    const content = result.content as Array<{ type: string; text?: string }>;
    const payload = JSON.parse(content[0]!.text!) as { success: boolean; markdown: string };
    expect(payload.success).toBe(true);
    expect(payload.markdown).toContain("OpenScrape");
    expect(result.structuredContent).toBeTruthy();
  }, 60_000);

  it("returns an error result for invalid tool arguments", async () => {
    const result = await client.callTool({
      name: "scrape_url",
      arguments: { url: "not a url" },
    });
    expect(result.isError).toBe(true);
    const content = result.content as Array<{ type: string; text?: string }>;
    expect(content[0]?.text ?? "").toMatch(/invalid|url|validation/i);
  }, 60_000);
});
