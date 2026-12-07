import { createServer } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createEngine, type OpenScrapeEngine } from "@openscrape/core";
import { createLogger } from "@openscrape/config";
import {
  startHttpMcpServer,
  type HttpMcpServer,
} from "@openscrape/mcp-server";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";
import { testConfig } from "../helpers/config.js";

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

let fixture: FixtureServer;
let engine: OpenScrapeEngine;
let http: HttpMcpServer;
let port: number;
let url: string;
const apiKey = "test-secret-key";

beforeAll(async () => {
  fixture = await startFixtureServer();
  port = await freePort();
  const config = testConfig(fixture.port, {
    auth: {
      apiKeys: [apiKey],
      required: true,
    },
    mcp: {
      transport: "http",
      host: "127.0.0.1",
      port,
      sessionMode: "stateful",
      sessionIdleTimeoutMs: 60_000,
      maxSessions: 10,
    },
  });
  const logger = createLogger(config);
  engine = await createEngine({ config, browser: null, logger });
  http = await startHttpMcpServer(config, engine, logger);
  url = http.url;
});

afterAll(async () => {
  await http?.close();
  await engine?.close();
  await fixture?.close();
});

async function connect(): Promise<Client> {
  const client = new Client({ name: "openscrape-http-test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { authorization: `Bearer ${apiKey}` } },
  });
  await client.connect(transport);
  return client;
}

describe("MCP Streamable HTTP", () => {
  it("rejects unauthenticated requests", async () => {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "test", version: "1" },
        },
      }),
    });
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("Bearer");
  });

  it("initializes, lists tools and calls a tool over HTTP", async () => {
    const client = await connect();
    try {
      const tools = await client.listTools();
      expect(tools.tools).toHaveLength(13);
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
    } finally {
      await client.close();
    }
  });

  it("supports multiple concurrent clients with independent sessions", async () => {
    const clients = await Promise.all([connect(), connect(), connect()]);
    try {
      const results = await Promise.all(
        clients.map((client) =>
          client.callTool({
            name: "map_website",
            arguments: { url: fixture.baseUrl, limit: 10, includeSitemaps: false },
          }),
        ),
      );
      for (const result of results) {
        expect(result.isError).toBeFalsy();
        const payload = JSON.parse(
          (result.content as Array<{ text: string }>)[0]!.text,
        ) as { total: number };
        expect(payload.total).toBeGreaterThan(0);
      }
    } finally {
      await Promise.all(clients.map((client) => client.close()));
    }
  });

  it("returns a protocol error for a request with an unknown session", async () => {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${apiKey}`,
        "mcp-session-id": "does-not-exist",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });
    expect(response.status).toBe(404);
  });

  it("rejects non-initialize requests that omit the session id", async () => {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" }),
    });
    expect(response.status).toBe(400);
  });

  it("distinguishes a missing session id from an unknown one on GET and DELETE", async () => {
    for (const method of ["GET", "DELETE"]) {
      const missing = await fetch(url, {
        method,
        headers: { authorization: `Bearer ${apiKey}` },
      });
      expect(missing.status, `${method} without session`).toBe(400);

      const unknown = await fetch(url, {
        method,
        headers: {
          authorization: `Bearer ${apiKey}`,
          "mcp-session-id": "does-not-exist",
        },
      });
      expect(unknown.status, `${method} with unknown session`).toBe(404);
    }
  });

  it("keeps the health probe public but hides capability details", async () => {
    const anonymous = await fetch(new URL("/health", url));
    expect(anonymous.status).toBe(200);
    const anonymousBody = (await anonymous.json()) as {
      data: { status: string; features?: unknown; browser?: unknown };
    };
    expect(anonymousBody.data.status).toBe("ok");
    expect(anonymousBody.data.features).toBeUndefined();
    expect(anonymousBody.data.browser).toBeUndefined();

    const authenticated = await fetch(new URL("/health", url), {
      headers: { authorization: `Bearer ${apiKey}` },
    });
    const authenticatedBody = (await authenticated.json()) as {
      data: { features?: Record<string, boolean> };
    };
    expect(authenticatedBody.data.features?.httpScraping).toBe(true);
  });
});

describe("MCP HTTP startup safety", () => {
  it("refuses an unauthenticated non-loopback listener unless explicitly allowed", async () => {
    const config = testConfig(fixture.port, {
      auth: { apiKeys: [], required: false },
      mcp: {
        transport: "http",
        host: "0.0.0.0",
        port: await freePort(),
        sessionMode: "stateful",
        sessionIdleTimeoutMs: 60_000,
        maxSessions: 10,
      },
    });
    const logger = createLogger(config);
    const localEngine = await createEngine({ config, browser: null, logger });
    try {
      await expect(startHttpMcpServer(config, localEngine, logger)).rejects.toThrow(
        /Refusing to start an unauthenticated MCP HTTP listener/,
      );
    } finally {
      await localEngine.close();
    }
  });
});
