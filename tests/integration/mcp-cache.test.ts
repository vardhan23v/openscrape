import { afterAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMcpServer, type McpServerBundle } from "@openscrape/mcp-server";
import { TtlLruCache } from "../../apps/mcp-server/src/cache.js";

describe("TtlLruCache", () => {
  it("stores, promotes on get, and evicts least-recently-used at capacity", () => {
    const cache = new TtlLruCache<string>({ maxEntries: 2, ttlMs: 60_000 });
    cache.set("a", "1");
    cache.set("b", "2");
    expect(cache.get("a")).toBe("1"); // promote a
    cache.set("c", "3"); // evicts b (LRU)
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe("1");
    expect(cache.get("c")).toBe("3");
    expect(cache.size).toBe(2);
  });

  it("expires entries after TTL", async () => {
    const cache = new TtlLruCache<string>({ maxEntries: 10, ttlMs: 40 });
    cache.set("x", "v");
    expect(cache.get("x")).toBe("v");
    await new Promise((resolve) => setTimeout(resolve, 70));
    expect(cache.get("x")).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it("updating an existing key refreshes its value and position", () => {
    const cache = new TtlLruCache<number>({ maxEntries: 2, ttlMs: 60_000 });
    cache.set("a", 1);
    cache.set("b", 2);
    cache.set("a", 10);
    cache.set("c", 3);
    expect(cache.get("a")).toBe(10);
    expect(cache.get("b")).toBeUndefined();
  });
});

async function connect(bundle: McpServerBundle): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await bundle.server.connect(serverTransport);
  const client = new Client({ name: "openscrape-cache-test", version: "1.0.0" });
  await client.connect(clientTransport);
  return client;
}

function payloadOf(result: Awaited<ReturnType<Client["callTool"]>>) {
  const content = result.content as Array<{ type: string; text?: string }>;
  return JSON.parse(content[0]!.text!) as {
    success: boolean;
    content: string;
    metadata: Record<string, unknown>;
  };
}

describe("scrape cache (tool level)", () => {
  const bundles: McpServerBundle[] = [];
  afterAll(async () => {
    for (const bundle of bundles) await bundle.close().catch(() => undefined);
  });

  it("second identical scrape is served from cache when enabled", async () => {
    const bundle = createMcpServer({ cacheTtlMs: 60_000, cacheMaxEntries: 10 });
    bundles.push(bundle);
    const client = await connect(bundle);
    const first = payloadOf(
      await client.callTool({ name: "scrape_url", arguments: { url: "https://example.com" } }),
    );
    expect(first.success).toBe(true);
    expect(first.metadata.cacheHit).toBeUndefined();
    const second = payloadOf(
      await client.callTool({ name: "scrape_url", arguments: { url: "https://example.com" } }),
    );
    expect(second.success).toBe(true);
    expect(second.metadata.cacheHit).toBe(true);
    expect(second.content).toBe(first.content);
    await client.close().catch(() => undefined);
  }, 60_000);

  it("caching is disabled by default", async () => {
    const bundle = createMcpServer();
    bundles.push(bundle);
    const client = await connect(bundle);
    // Repeat on the disabled-default server that other suites share shape-wise:
    // a fresh instance must not report cache hits.
    const first = payloadOf(
      await client.callTool({ name: "scrape_url", arguments: { url: "https://example.com" } }),
    );
    const second = payloadOf(
      await client.callTool({ name: "scrape_url", arguments: { url: "https://example.com" } }),
    );
    expect(first.metadata.cacheHit).toBeUndefined();
    expect(second.metadata.cacheHit).toBeUndefined();
    await client.close().catch(() => undefined);
  }, 60_000);
});
