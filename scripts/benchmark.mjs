import { createServer } from "node:http";
import { once } from "node:events";
import { performance } from "node:perf_hooks";
import { loadConfig } from "../packages/config/dist/index.js";
import { createEngine } from "../packages/core/dist/index.js";

const LONG = "OpenScrape benchmarking content. ".repeat(40);
function page(title, body, head = "") {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>${head}</head><body><main><article><h1>${title}</h1>${body}</article></main></body></html>`;
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
  if (url.pathname === "/robots.txt") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("User-agent: *\nAllow: /\n");
    return;
  }
  if (url.pathname === "/large") {
    const body = `<p>${"large page content ".repeat(60_000)}</p>`;
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(page("Large Page", body));
    return;
  }
  if (url.pathname === "/spa") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html><head><title>SPA</title></head><body><div id="app">Loading...</div><script>setTimeout(()=>{document.getElementById('app').innerHTML='<article><h1>Rendered</h1><p>${LONG}</p></article>'},50)</script></body></html>`);
    return;
  }
  const match = url.pathname.match(/^\/page\/(\d+)$/);
  if (match) {
    const id = Number(match[1]);
    const links = [id + 1, id + 2, id + 3]
      .filter((next) => next <= 40)
      .map((next) => `<a href="/page/${next}">next ${next}</a>`)
      .join(" ");
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(page(`Page ${id}`, `<p>${LONG}</p><p>${links}</p>`));
    return;
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(page("Benchmark Home", `<p>${LONG}</p><a href="/page/1">start</a>`));
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

const config = loadConfig({
  OPENSCRAPE_SKIP_DOTENV: "true",
  OPENSCRAPE_ENV: "test",
  OPENSCRAPE_LOG_LEVEL: "silent",
  OPENSCRAPE_STORAGE: "memory",
  OPENSCRAPE_RATE_LIMIT_ENABLED: "false",
  OPENSCRAPE_ALLOW_PRIVATE_NETWORK: "true",
  OPENSCRAPE_ALLOWED_PORTS: String(port),
  OPENSCRAPE_ALLOWED_HOSTS: "127.0.0.1",
  OPENSCRAPE_BROWSER_ENABLED: "true",
  OPENSCRAPE_BROWSER_CONCURRENCY: "2",
  OPENSCRAPE_REQUEST_TIMEOUT_MS: "30000",
  OPENSCRAPE_CACHE_TTL_SECONDS: "60",
});
const engine = await createEngine({ config });
const results = [];

async function timed(name, iterations, fn, concurrency = 1) {
  const times = Array.from({ length: iterations });
  let next = 0;
  const started = performance.now();
  const worker = async () => {
    while (true) {
      const index = next;
      next += 1;
      if (index >= iterations) return;
      const start = performance.now();
      await fn(index);
      times[index] = performance.now() - start;
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(concurrency, iterations) }, () => worker()),
  );
  const total = performance.now() - started;
  const sorted = [...times].sort((a, b) => a - b);
  results.push({
    benchmark: name,
    iterations,
    totalMs: Math.round(total),
    meanMs: Math.round(total / iterations),
    p50Ms: Math.round(sorted[Math.floor(sorted.length * 0.5)] ?? 0),
    p95Ms: Math.round(sorted[Math.floor(sorted.length * 0.95)] ?? 0),
    opsPerSecond: Number((iterations / (total / 1000)).toFixed(1)),
  });
}

function rssMb() {
  return Math.round((process.memoryUsage().rss / 1024 / 1024) * 10) / 10;
}

try {
  const rssBefore = rssMb();
  await timed("HTTP scrape (small HTML, sequential)", 50, async () => {
    const result = await engine.scrape({ url: base, formats: ["markdown"], cache: false });
    if (!result.success) throw new Error("scrape failed");
  });

  await timed("HTTP scrape (small HTML, concurrency 20)", 100, async () => {
    const result = await engine.scrape({ url: `${base}/page/1`, formats: ["markdown"], cache: false });
    if (!result.success) throw new Error("scrape failed");
  });

  await timed("HTTP scrape (large ~1.2 MB page)", 5, async () => {
    const result = await engine.scrape({ url: `${base}/large`, formats: ["markdown"], cache: false });
    if (!result.success) throw new Error("scrape failed");
  });

  await engine.scrape({ url: base, formats: ["markdown"], cache: true });
  await timed("HTTP scrape cache hit", 50, async () => {
    const result = await engine.scrape({ url: base, formats: ["markdown"], cache: true });
    if (!result.cached) throw new Error("expected cache hit");
  });

  await timed("Browser scrape (JS page)", 3, async () => {
    const result = await engine.scrape({
      url: `${base}/spa`,
      formats: ["markdown"],
      render: "browser",
      waitForTimeout: 100,
      cache: false,
    });
    if (result.engine !== "browser") throw new Error("expected browser render");
  });

  await timed("Crawl 20 pages", 1, async () => {
    const job = await engine.crawl({
      url: base,
      limit: 20,
      maxDepth: 2,
      concurrency: 5,
      sitemap: false,
    });
    const status = await engine.getCrawlStatus(job.id, { pageSize: 100 });
    const deadline = Date.now() + 120_000;
    while (["queued", "running"].includes(status.status)) {
      if (Date.now() > deadline) throw new Error("crawl timeout");
      await new Promise((resolve) => setTimeout(resolve, 50));
      Object.assign(status, await engine.getCrawlStatus(job.id, { pageSize: 100 }));
    }
    if (status.status !== "completed") throw new Error(`crawl ${status.status}`);
  });

  const rssAfter = rssMb();
  console.table(results);
  console.log(`RSS before: ${rssBefore} MB, after: ${rssAfter} MB, delta: ${Math.round((rssAfter - rssBefore) * 10) / 10} MB`);
  console.log("Benchmarks are local-fixture measurements, not a capacity guarantee.");
} finally {
  await engine.close();
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
}
