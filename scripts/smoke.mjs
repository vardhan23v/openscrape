#!/usr/bin/env node
/**
 * End-to-end smoke test against built artifacts.
 *
 * Run `pnpm build` first. Uses a local fixture server, so it does not touch
 * the public internet. Exits non-zero on the first failed check.
 */
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

const ROOT = process.cwd();
const checks = [];

// Keep in sync with the tool registrations in apps/mcp-server/src/server.ts
// (HTTP-first slim server: scrape/batch/crawl/extract/sitemap/metadata/screenshot).
const EXPECTED_MCP_TOOLS = ["batch_scrape", "capture_screenshot", "crawl_website", "extract_metadata", "extract_structured", "get_sitemap", "scrape_url"].sort();

function ok(name, detail = "") {
  checks.push({ name, detail });
  process.stdout.write(`  ok  ${name}${detail ? ` — ${detail}` : ""}\n`);
}

function fail(name, error) {
  process.stderr.write(`  FAIL ${name}\n${error instanceof Error ? error.stack : String(error)}\n`);
  process.exit(1);
}

async function freePort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  await once(server, "close");
  return port;
}

const PAGE = `<!doctype html>
<html lang="en">
  <head>
    <title>Smoke Fixture</title>
    <meta name="description" content="OpenScrape smoke fixture page">
    <script type="application/ld+json">
      {"@context":"https://schema.org","@type":"Article","headline":"Smoke Fixture","author":{"@type":"Person","name":"OpenScrape"}}
    </script>
  </head>
  <body>
    <main>
      <h1>Smoke Fixture</h1>
      <p>OpenScrape smoke tests run against this local page. It contains enough
      readable text for main-content extraction to behave like a real article,
      including crawling, mapping, Markdown conversion and metadata detection.</p>
      <p><a href="/about">About</a> · <a href="/private">Private</a></p>
    </main>
  </body>
</html>`;

const ABOUT = `<!doctype html>
<html lang="en">
  <head><title>About Smoke</title><meta name="description" content="About page"></head>
  <body><main><h1>About Smoke</h1><p>About this smoke fixture. It exists so crawlers and
  mappers have a second local page to discover and extract.</p></main></body>
</html>`;

async function startFixture() {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/robots.txt") {
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("User-agent: *\nAllow: /\nDisallow: /private\n");
      return;
    }
    if (url.pathname === "/about") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(ABOUT);
      return;
    }
    if (url.pathname === "/private") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end("<html><body><p>private</p></body></html>");
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(PAGE);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server;
}

async function waitFor(url, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.json();
    } catch {
      // not up yet
    }
    await delay(150);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function requestJson(base, path, init) {
  const response = await fetch(`${base}${path}`, {
    headers: { "content-type": "application/json", ...init?.headers },
    ...init,
  });
  const payload = await response.json().catch(() => undefined);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${path}: ${JSON.stringify(payload)}`);
  }
  return payload;
}

function spawnService(command, args, env) {
  const child = spawn(command, args, {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
    if (stderr.length > 8000) stderr = stderr.slice(-8000);
  });
  return {
    child,
    getStderr: () => stderr,
  };
}

async function checkMcpStdio(apiBase) {
  const { child, getStderr } = spawnService("node", ["apps/mcp-server/dist/index.js"], {
    OPENSCRAPE_MCP_TRANSPORT: "stdio",
  });

  const pending = new Map();
  let buffer = "";
  child.stdout.on("data", (chunk) => {
    buffer += chunk.toString();
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      try {
        const message = JSON.parse(line);
        if (message.id !== undefined && pending.has(message.id)) {
          pending.get(message.id)(message);
          pending.delete(message.id);
        }
      } catch {
        // ignore non-JSON stdout noise
      }
    }
  });

  const call = (message, timeoutMs = 15_000) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(message.id);
        reject(new Error(`MCP timeout waiting for id=${message.id}. stderr: ${getStderr()}`));
      }, timeoutMs);
      pending.set(message.id, (response) => {
        clearTimeout(timer);
        resolve(response);
      });
      child.stdin.write(`${JSON.stringify(message)}\n`);
    });

  try {
    const init = await call({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "smoke", version: "1.0.0" },
      },
    });
    if (init.error) throw new Error(`MCP initialize failed: ${JSON.stringify(init.error)}`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    const list = await call({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    const tools = list.result?.tools ?? [];
    const names = tools.map((tool) => tool.name).sort();
    if (JSON.stringify(names) !== JSON.stringify(EXPECTED_MCP_TOOLS)) {
      throw new Error(`Unexpected MCP tools: ${names.join(", ")}`);
    }
    ok(`MCP stdio lists the ${EXPECTED_MCP_TOOLS.length} tools`);

    // The slim server blocks private destinations by design: scraping the
    // local fixture must return a structured BLOCKED_URL error, offline.
    const scrape = await call({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "scrape_url", arguments: { url: apiBase } },
    });
    const scrapeText = scrape.result?.content?.[0]?.text ?? "";
    const scrapePayload = JSON.parse(scrapeText);
    if (scrapePayload.success !== false || scrapePayload.error?.code !== "BLOCKED_URL") {
      throw new Error(`MCP stdio scrape of private URL not blocked: ${scrapeText.slice(0, 200)}`);
    }
    ok("MCP stdio blocks private destinations (BLOCKED_URL)");
  } finally {
    child.kill("SIGTERM");
    await Promise.race([once(child, "exit"), delay(2000)]);
  }
}

async function checkMcpHttp() {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const { child, getStderr } = spawnService("node", ["apps/mcp-server/dist/index.js"], {
    OPENSCRAPE_MCP_TRANSPORT: "http",
    OPENSCRAPE_MCP_HOST: "127.0.0.1",
    OPENSCRAPE_MCP_PORT: String(port),
  });

  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };

  try {
    await waitFor(`${base}/health`);
    const ready = await (await fetch(`${base}/ready`)).json();
    if (ready.data?.status !== "ready") throw new Error(`MCP HTTP /ready not ready: ${JSON.stringify(ready)}`);
    const version = await (await fetch(`${base}/version`)).json();
    if (version.data?.transport !== "streamable-http") throw new Error(`MCP HTTP /version unexpected: ${JSON.stringify(version)}`);
    ok("MCP HTTP /ready + /version");
    const initResponse = await fetch(`${base}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "smoke", version: "1.0.0" },
        },
      }),
    });
    if (!initResponse.ok) {
      throw new Error(`MCP HTTP initialize failed: ${initResponse.status} ${await initResponse.text()}`);
    }
    const init = await initResponse.json();
    if (init.error) throw new Error(`MCP HTTP initialize error: ${JSON.stringify(init.error)}`);

    const listResponse = await fetch(`${base}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    const list = await listResponse.json();
    const names = (list.result?.tools ?? []).map((tool) => tool.name).sort();
    if (JSON.stringify(names) !== JSON.stringify(EXPECTED_MCP_TOOLS)) {
      throw new Error(`MCP HTTP returned unexpected tools: ${names.join(", ")}`);
    }
    ok(`MCP HTTP (no auth, stateless) lists the ${EXPECTED_MCP_TOOLS.length} tools`);
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)}. stderr: ${getStderr()}`);
  } finally {
    child.kill("SIGTERM");
    await Promise.race([once(child, "exit"), delay(2000)]);
  }
}

async function checkCli(apiBase) {
  const { child, getStderr } = spawnService("node", ["apps/cli/dist/index.js", "health", "--json"], {
    OPENSCRAPE_API_URL: apiBase,
    OPENSCRAPE_SKIP_DOTENV: "true",
    OPENSCRAPE_LOG_LEVEL: "silent",
  });
  let stdout = "";
  child.stdout.on("data", (chunk) => {
    stdout += chunk.toString();
  });
  const [code] = await once(child, "exit");
  if (code !== 0) throw new Error(`CLI exited ${code}: ${getStderr()}`);
  const parsed = JSON.parse(stdout);
  if (parsed.status !== "ok") throw new Error(`Unexpected CLI health: ${stdout}`);
  ok("CLI health command");
}

async function main() {
  process.stdout.write("OpenScrape smoke test\n");

  const fixture = await startFixture();
  const fixturePort = fixture.address().port;
  const apiPort = await freePort();
  const apiBase = `http://127.0.0.1:${apiPort}`;

  const api = spawnService("node", ["apps/api/dist/index.js"], {
    OPENSCRAPE_SKIP_DOTENV: "true",
    OPENSCRAPE_ENV: "test",
    OPENSCRAPE_HOST: "127.0.0.1",
    OPENSCRAPE_PORT: String(apiPort),
    OPENSCRAPE_LOG_LEVEL: "silent",
    OPENSCRAPE_STORAGE: "memory",
    OPENSCRAPE_BROWSER_ENABLED: "false",
    OPENSCRAPE_RATE_LIMIT_ENABLED: "false",
    OPENSCRAPE_ALLOW_PRIVATE_NETWORK: "true",
    OPENSCRAPE_ALLOWED_PORTS: String(fixturePort),
    OPENSCRAPE_RESPECT_ROBOTS: "true",
    OPENSCRAPE_SEARCH_PROVIDER: "mock",
  });

  try {
    const health = await waitFor(`${apiBase}/v1/health`);
    if (health.data.status !== "ok") throw new Error(`Health status: ${JSON.stringify(health)}`);
    ok("GET /v1/health", `storage=${health.data.storage}`);

    const scrape = await requestJson(apiBase, "/v1/scrape", {
      method: "POST",
      body: JSON.stringify({
        url: `http://127.0.0.1:${fixturePort}/`,
        formats: ["markdown", "json"],
        includeLinks: true,
      }),
    });
    if (!scrape.data.markdown?.includes("OpenScrape smoke tests")) {
      throw new Error(`Scrape markdown missing content: ${JSON.stringify(scrape.data.markdown)}`);
    }
    if (scrape.data.untrusted !== true) throw new Error("Scrape response is not marked untrusted");
    ok("POST /v1/scrape", `engine=${scrape.data.engine}`);

    const map = await requestJson(apiBase, "/v1/map", {
      method: "POST",
      body: JSON.stringify({ url: `http://127.0.0.1:${fixturePort}/`, includeSitemaps: false }),
    });
    const mapped = (map.data.urls ?? []).map((entry) => entry.url);
    if (!mapped.some((url) => url.endsWith("/about"))) {
      throw new Error(`Map did not find /about: ${JSON.stringify(mapped)}`);
    }
    ok("POST /v1/map", `${mapped.length} URL(s)`);

    const crawl = await requestJson(apiBase, "/v1/crawl", {
      method: "POST",
      body: JSON.stringify({
        url: `http://127.0.0.1:${fixturePort}/`,
        limit: 5,
        maxDepth: 1,
        sitemap: false,
        respectRobotsTxt: true,
      }),
    });
    const jobId = crawl.data.id;
    let status;
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const response = await requestJson(apiBase, `/v1/crawl/${jobId}?pageSize=100`);
      status = response.data;
      if (["completed", "failed", "cancelled"].includes(status.status)) break;
      await delay(200);
    }
    if (status?.status !== "completed") {
      throw new Error(`Crawl did not complete: ${JSON.stringify(status)}`);
    }
    if (!(status.pages ?? []).length) throw new Error("Crawl returned no pages");
    const blocked = status.pages.find((page) => String(page.url).endsWith("/private"));
    if (blocked && blocked.status === "completed") {
      throw new Error(`Crawl fetched a robots-disallowed URL: ${JSON.stringify(blocked)}`);
    }
    ok(
      "POST /v1/crawl + GET status",
      `${status.pages.filter((page) => page.status === "completed").length} page(s), robots respected`,
    );

    const extract = await requestJson(apiBase, "/v1/extract", {
      method: "POST",
      body: JSON.stringify({
        url: `http://127.0.0.1:${fixturePort}/`,
        prompt: "Extract the page title",
        mode: "deterministic",
      }),
    });
    if (!extract.data.results?.[0]?.data?.title) {
      throw new Error(`Extraction returned no title: ${JSON.stringify(extract.data)}`);
    }
    ok("POST /v1/extract", `method=${extract.data.method}`);

    await checkCli(apiBase);
    await checkMcpStdio(apiBase);
    await checkMcpHttp();

    process.stdout.write(`\nAll ${checks.length} smoke checks passed.\n`);
  } finally {
    api.child.kill("SIGTERM");
    fixture.close();
    await Promise.race([once(api.child, "exit"), delay(2000)]);
  }
}

main().catch((error) => fail("smoke", error));
