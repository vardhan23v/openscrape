import { afterAll, describe, expect, it } from "vitest";
import { startHttpMcpServer, type HttpMcpServer, type HttpMcpServerOptions } from "@openscrape/mcp-server";

const servers: HttpMcpServer[] = [];

async function start(options: HttpMcpServerOptions): Promise<string> {
  const server = await startHttpMcpServer({ host: "127.0.0.1", port: 0, ...options });
  servers.push(server);
  return `http://127.0.0.1:${server.port}`;
}

afterAll(async () => {
  for (const server of servers) await server.close().catch(() => undefined);
});

const INIT_BODY = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "gateway-test", version: "1.0.0" },
  },
});

function mcpInit(base: string, headers: Record<string, string> = {}) {
  return fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body: INIT_BODY,
  });
}

describe("MCP HTTP gateway authentication", () => {
  it("rejects missing/wrong keys and accepts Bearer and x-api-key", async () => {
    const base = await start({ apiKeys: ["gateway-secret-key"] });

    expect((await mcpInit(base)).status).toBe(401);
    expect((await mcpInit(base, { authorization: "Bearer wrong" })).status).toBe(401);
    expect((await mcpInit(base, { authorization: "Bearer gateway-secret-key" })).status).toBe(200);
    expect((await mcpInit(base, { "x-api-key": "gateway-secret-key" })).status).toBe(200);

    // Probes stay public so health checks need no credentials.
    expect((await fetch(`${base}/health`)).status).toBe(200);
    expect((await fetch(`${base}/ready`)).status).toBe(200);
  }, 60_000);

  it("refuses a non-loopback listener without keys", async () => {
    await expect(
      startHttpMcpServer({ host: "0.0.0.0", port: 0, apiKeys: [], allowUnauthenticated: false }),
    ).rejects.toThrow(/without authentication/);
  });

  it("serves /version and /ready without authentication", async () => {
    const base = await start({ apiKeys: ["k"] });
    const version = await (await fetch(`${base}/version`)).json();
    expect(version.data).toMatchObject({ name: "openscrape", transport: "streamable-http" });
    expect(version.data.toolCount).toBe(7);
    const ready = await (await fetch(`${base}/ready`)).json();
    expect(ready.data.status).toBe("ready");
    expect((await fetch(`${base}/health`, { method: "POST" })).status).toBe(405);
  }, 60_000);
});

describe("MCP HTTP gateway limits", () => {
  it("rate-limits /mcp per client and returns 429 with Retry-After", async () => {
    const base = await start({ apiKeys: [], rateLimitMax: 2, rateLimitWindowMs: 60_000 });
    expect((await mcpInit(base)).status).toBe(200);
    expect((await mcpInit(base)).status).toBe(200);
    const limited = await mcpInit(base);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
  }, 60_000);

  it("rejects oversized bodies with 413", async () => {
    const base = await start({ apiKeys: [], maxBodyBytes: 1024 });
    const res = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { pad: "x".repeat(4096) } }),
    });
    expect(res.status).toBe(413);
  }, 60_000);

  it("answers CORS preflight only for allowlisted origins", async () => {
    const base = await start({ apiKeys: [], allowedOrigins: ["https://app.example.com"] });
    const allowed = await fetch(`${base}/mcp`, {
      method: "OPTIONS",
      headers: { origin: "https://app.example.com", "access-control-request-method": "POST" },
    });
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("access-control-allow-origin")).toBe("https://app.example.com");

    const denied = await fetch(`${base}/mcp`, {
      method: "OPTIONS",
      headers: { origin: "https://evil.example.com", "access-control-request-method": "POST" },
    });
    expect(denied.headers.get("access-control-allow-origin")).toBeNull();
  }, 60_000);
});
