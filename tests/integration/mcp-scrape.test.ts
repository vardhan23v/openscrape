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

async function withLocalServer(
  handler: (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => void,
  run: (baseUrl: string, port: number) => Promise<void>,
) {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = address && typeof address === "object" ? address.port : 0;
  try {
    await run(`http://127.0.0.1:${port}`, port);
  } finally {
    server.close();
    await once(server, "close").catch(() => undefined);
  }
}

function managerForPort(port: number): BrowserManager {
  return createBrowserManager({
    headless: true,
    timeoutMs: 30_000,
    maxConcurrency: 2,
    blockAds: true,
    allowPrivateNetwork: true,
    allowedPorts: [port],
  });
}

function htmlPage(body: string): string {
  return `<!doctype html><html><head><title>Test Page</title></head><body>${body}</body></html>`;
}

describe("browser rendering diagnostics and waiting", () => {
  it("selector waiting succeeds for JS-injected content", async () => {
    const rendered = await browser.render({
      url: `${fixture.baseUrl}/spa`,
      timeoutMs: 30_000,
      waitForSelector: "#app article",
      requireSelector: true,
      selectorTimeoutMs: 10_000,
    });
    expect(rendered.diagnostics.selectorFound).toBe(true);
    expect(rendered.html).toContain("Rendered SPA");
  }, 60_000);

  it("missing required selector fails with diagnostics, then browser still works", async () => {
    await expect(
      browser.render({
        url: `${fixture.baseUrl}/`,
        timeoutMs: 15_000,
        waitForSelector: "#missing-selector-xyz",
        requireSelector: true,
        selectorTimeoutMs: 1200,
      }),
    ).rejects.toMatchObject({ code: "EXTRACTION_ERROR" });
    // Contexts are cleaned up after failure: the manager stays usable.
    const rendered = await browser.render({
      url: `${fixture.baseUrl}/`,
      timeoutMs: 30_000,
    });
    expect(rendered.statusCode).toBe(200);
  }, 60_000);

  it("networkidle timeout degrades gracefully instead of failing", async () => {
    await withLocalServer(
      (req, res) => {
        if (req.url === "/ping") {
          res.writeHead(200, { "content-type": "text/plain" });
          res.end("pong");
          return;
        }
        res.writeHead(200, { "content-type": "text/html" });
        res.end(
          htmlPage(
            `<main><h1>Busy Page</h1><p>content-marker</p></main>` +
              `<script>setInterval(() => fetch('/ping').catch(() => undefined), 200);</script>`,
          ),
        );
      },
      async (baseUrl, port) => {
        const local = managerForPort(port);
        try {
        const rendered = await local.render({
          url: `${baseUrl}/`,
          timeoutMs: 8000,
          waitUntil: "networkidle",
        });
        expect(rendered.statusCode).toBe(200);
        expect(rendered.html).toContain("content-marker");
        expect(rendered.diagnostics.networkIdleTimedOut).toBe(true);
        expect(rendered.diagnostics.waitUntil).toBe("networkidle");
        } finally {
          await local.close();
        }
      },
    );
  }, 60_000);

  it("lazy-loaded content is retrieved and scrolling stops when height stabilizes", async () => {
    await withLocalServer(
      (_req, res) => {
        res.writeHead(200, { "content-type": "text/html" });
        res.end(
          htmlPage(
            `<div style="height:1200px">top</div>` +
              `<script>
                let n = 0;
                addEventListener('scroll', () => {
                  if (n >= 3) return;
                  if (innerHeight + scrollY >= document.documentElement.scrollHeight - 50) {
                    n += 1;
                    const d = document.createElement('div');
                    d.style.height = '800px';
                    d.textContent = 'lazy-chunk-' + n;
                    document.body.appendChild(d);
                  }
                });
              </script>`,
          ),
        );
      },
      async (baseUrl, port) => {
        const local = managerForPort(port);
        try {
        const rendered = await local.render({
          url: `${baseUrl}/`,
          timeoutMs: 30_000,
          scrollToBottom: true,
          maxScrolls: 20,
          scrollDelayMs: 100,
        });
        expect(rendered.html).toContain("lazy-chunk-3");
        expect(rendered.diagnostics.scrollEnabled).toBe(true);
        expect(rendered.diagnostics.scrollIterations).toBeGreaterThan(1);
        expect(rendered.diagnostics.scrollIterations).toBeLessThan(20);
        } finally {
          await local.close();
        }
      },
    );
  }, 60_000);

  it("infinite scrolling stops at maxScrolls", async () => {
    await withLocalServer(
      (_req, res) => {
        res.writeHead(200, { "content-type": "text/html" });
        res.end(
          htmlPage(
            `<div style="height:1200px">top</div>` +
              `<script>
                let n = 0;
                addEventListener('scroll', () => {
                  n += 1;
                  const d = document.createElement('div');
                  d.style.height = '800px';
                  d.textContent = 'inf-chunk-' + n;
                  document.body.appendChild(d);
                });
              </script>`,
          ),
        );
      },
      async (baseUrl, port) => {
        const local = managerForPort(port);
        try {
        const rendered = await local.render({
          url: `${baseUrl}/`,
          timeoutMs: 30_000,
          scrollToBottom: true,
          maxScrolls: 4,
          scrollDelayMs: 300,
        });
        expect(rendered.diagnostics.scrollIterations).toBe(4);
        expect(rendered.html).toContain("inf-chunk-");
        } finally {
          await local.close();
        }
      },
    );
  }, 60_000);

  it("custom viewport and full-page screenshots report real dimensions", async () => {
    const viewportShot = await browser.render({
      url: `${fixture.baseUrl}/`,
      timeoutMs: 30_000,
      viewport: { width: 800, height: 600 },
      screenshot: true,
    });
    expect(viewportShot.screenshot?.width).toBe(800);
    expect(viewportShot.screenshot?.height).toBe(600);

    await withLocalServer(
      (_req, res) => {
        res.writeHead(200, { "content-type": "text/html" });
        res.end(htmlPage(`<div style="height:2400px">tall page</div>`));
      },
      async (baseUrl, port) => {
        const local = managerForPort(port);
        try {
        const full = await local.render({
          url: `${baseUrl}/`,
          timeoutMs: 30_000,
          viewport: { width: 800, height: 600 },
          screenshot: true,
          fullPageScreenshot: true,
        });
        expect(full.screenshot?.fullPage).toBe(true);
        expect(full.screenshot?.height ?? 0).toBeGreaterThan(600);
        } finally {
          await local.close();
        }
      },
    );
  }, 90_000);
});
