import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import { startHttpMcpServer, type HttpMcpServer } from "@openscrape/mcp-server";

const KEY = "mcp-secret-key-0123456789abcdef0123";
let httpServer: HttpMcpServer;
let baseUrl: string;
const savedEnv: Record<string, string | undefined> = {};

function rawPost(path: string, headers: Record<string, string>, body: unknown): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const url = new URL(baseUrl);
    const req = http.request(
      {
        host: url.hostname,
        port: url.port,
        path,
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c as Buffer));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString() }));
      },
    );
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}

const initializeBody = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
};

beforeAll(async () => {
  for (const name of ["OPENSCRAPE_API_KEYS", "OPENSCRAPE_MCP_ALLOWED_HOSTS", "OPENSCRAPE_MCP_ALLOWED_ORIGINS"]) {
    savedEnv[name] = process.env[name];
  }
  process.env.OPENSCRAPE_API_KEYS = KEY;
  process.env.OPENSCRAPE_MCP_PORT = "0";
  process.env.OPENSCRAPE_MCP_HOST = "127.0.0.1";
  delete process.env.OPENSCRAPE_MCP_ALLOWED_HOSTS;
  delete process.env.OPENSCRAPE_MCP_ALLOWED_ORIGINS;
  httpServer = await startHttpMcpServer();
  baseUrl = `http://127.0.0.1:${httpServer.port}`;
}, 60_000);

afterAll(async () => {
  await httpServer?.close().catch(() => undefined);
  for (const [name, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe("MCP HTTP authentication and DNS-rebinding protection", () => {
  it("rejects /mcp without credentials when OPENSCRAPE_API_KEYS is set", async () => {
    const res = await rawPost("/mcp", {}, initializeBody);
    expect(res.status).toBe(401);
  });

  it("accepts /mcp with a valid Bearer key", async () => {
    const res = await rawPost("/mcp", { authorization: `Bearer ${KEY}` }, initializeBody);
    expect(res.status).toBe(200);
  });

  it("rejects a spoofed Host header (DNS rebinding)", async () => {
    const res = await rawPost("/mcp", { authorization: `Bearer ${KEY}`, host: "evil.example.com" }, initializeBody);
    expect(res.status).toBe(403);
  });

  it("refuses a non-loopback bind without API keys", async () => {
    const savedKeys = process.env.OPENSCRAPE_API_KEYS;
    const savedHost = process.env.OPENSCRAPE_MCP_HOST;
    delete process.env.OPENSCRAPE_API_KEYS;
    process.env.OPENSCRAPE_MCP_HOST = "0.0.0.0";
    try {
      await expect(startHttpMcpServer()).rejects.toThrow(/non-loopback/);
    } finally {
      if (savedKeys !== undefined) process.env.OPENSCRAPE_API_KEYS = savedKeys;
      if (savedHost !== undefined) process.env.OPENSCRAPE_MCP_HOST = savedHost;
    }
  });
});
