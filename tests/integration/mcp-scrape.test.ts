import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createBrowserManager, type BrowserManager } from "@openscrape/browser";
import { createMcpServer } from "@openscrape/mcp-server";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";

let fixture: FixtureServer;
let browser: BrowserManager;

beforeAll(async () => {
  fixture = await startFixtureServer();
  browser = createBrowserManager({
    headless: true,
    timeoutMs: 30_000,
    maxConcurrency: 2,
    blockAds: true,
    // Test-only: the fixture lives on loopback (and a random port, which the
    // port allowlist must permit). The MCP tools themselves never enable
    // this (see mcp.test.ts BLOCKED_URL coverage).
    allowPrivateNetwork: true,
    allowedPorts: [fixture.port],
  });
});

afterAll(async () => {
  await browser?.close().catch(() => undefined);
  await fixture?.close();
});

describe("local Playwright rendering", () => {
  it("genuinely executes JavaScript (SPA fixture)", async () => {
    const rendered = await browser.render({
      url: `${fixture.baseUrl}/spa`,
      timeoutMs: 30_000,
      waitUntil: "networkidle",
    });
    // The static HTML only contains "Loading..."; the injected article
    // exists only if Chromium actually ran the page's JavaScript.
    expect(rendered.html).toContain("Rendered SPA");
    expect(rendered.html).not.toContain("Loading...");
    expect(rendered.statusCode).toBe(200);
  }, 60_000);

  it("renders a page with multiple links", async () => {
    const rendered = await browser.render({
      url: `${fixture.baseUrl}/`,
      timeoutMs: 30_000,
    });
    expect(rendered.html).toContain('href="/about"');
    expect(rendered.html).toContain('href="/"');
  }, 60_000);

  it("times out navigation on a slow page", async () => {
    const slow = createServer((_req, res) => {
      setTimeout(() => {
        res.writeHead(200, { "content-type": "text/html" });
        res.end("<html><head><title>Slow</title></head><body>slow</body></html>");
      }, 3000);
    });
    await new Promise<void>((resolve) => slow.listen(0, "127.0.0.1", resolve));
    const address = slow.address();
    const port = address && typeof address === "object" ? address.port : 0;
    const slowBrowser = createBrowserManager({
      headless: true,
      timeoutMs: 30_000,
      maxConcurrency: 1,
      blockAds: true,
      allowPrivateNetwork: true,
      allowedPorts: [port],
    });
    try {
      await expect(
        slowBrowser.render({
          url: `http://127.0.0.1:${port}/slow`,
          timeoutMs: 600,
        }),
      ).rejects.toMatchObject({ code: "TIMEOUT" });
    } finally {
      await slowBrowser.close().catch(() => undefined);
      slow.close();
      await once(slow, "close").catch(() => undefined);
    }
  }, 60_000);

  it("cleans up browser resources on close", async () => {
    const bundle = createMcpServer();
    expect(bundle.browser.available).toBe(false); // lazy: not launched yet
    await bundle.close();
    // After close the manager refuses new work instead of leaking processes.
    await expect(
      bundle.browser.render({ url: "https://example.com", timeoutMs: 5000 }),
    ).rejects.toMatchObject({ code: "BROWSER_UNAVAILABLE" });
  }, 60_000);
});

describe("stateless operation (no persistent writes)", () => {
  it("writes nothing to disk while scraping from a scratch cwd", async () => {
    const dir = mkdtempSync(join(tmpdir(), "openscrape-stateless-"));
    const env: Record<string, string> = {};
    for (const key of ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "USER", "SHELL"]) {
      const value = process.env[key];
      if (value) env[key] = value;
    }
    // Spawn from source (tsx with the repo tsconfig for path aliases), like
    // mcp-stdio.test.ts: CI runs tests before build, so dist may not exist.
    const repoRoot = process.cwd();
    const transport = new StdioClientTransport({
      command: join(repoRoot, "node_modules/.bin/tsx"),
      args: [
        "--tsconfig",
        join(repoRoot, "tsconfig.json"),
        join(repoRoot, "apps/mcp-server/src/index.ts"),
      ],
      cwd: dir,
      env,
      stderr: "pipe",
    });
    const client = new Client({ name: "openscrape-stateless-test", version: "1.0.0" });
    try {
      await client.connect(transport);
      const result = await client.callTool({
        name: "scrape_url",
        arguments: { url: "https://example.com" },
      });
      expect(result.isError).toBeFalsy();
      const payload = JSON.parse(
        (result.content as Array<{ text: string }>)[0]!.text,
      ) as { success: boolean };
      expect(payload.success).toBe(true);
    } finally {
      await client.close().catch(() => undefined);
      await transport.close().catch(() => undefined);
    }
    // No database, cache, or stored results may appear in the working dir.
    expect(readdirSync(dir)).toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  }, 90_000);
});
