#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { Command } from "commander";
import {
  OpenScrapeApiError,
  OpenScrapeClient,
  type CrawlStatusResult,
  type ScrapeResult,
} from "@openscrape/sdk";

const program = new Command();

const apiUrl = process.env.OPENSCRAPE_API_URL ?? "http://localhost:3000";
const apiKey = process.env.OPENSCRAPE_API_KEY;
let cachedClient: OpenScrapeClient | undefined;
let cachedClientUrl: string | undefined;

function getClient(): OpenScrapeClient {
  const configuredUrl = (program.opts().apiUrl as string | undefined) ?? apiUrl;
  const baseUrl = configuredUrl.replace(/\/+$/, "");
  if (!cachedClient || cachedClientUrl !== baseUrl) {
    cachedClient = new OpenScrapeClient({ baseUrl, apiKey });
    cachedClientUrl = baseUrl;
  }
  return cachedClient;
}

function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function fail(error: unknown): never {
  if (error instanceof OpenScrapeApiError) {
    process.stderr.write(`Error [${error.code}]: ${error.message}\n`);
    if (error.details) process.stderr.write(`${JSON.stringify(error.details, null, 2)}\n`);
    if (error.code === "NETWORK_ERROR") {
      process.stderr.write(`Hint: start the API with "openscrape serve" or set OPENSCRAPE_API_URL.\n`);
    }
    process.exit(1);
  }
  process.stderr.write(`Error: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}

function contentOf(result: ScrapeResult, prefer: "markdown" | "text" | "html"): string {
  if (prefer === "markdown" && result.markdown) return result.markdown;
  if (prefer === "html" && result.html) return result.html;
  return result.text ?? result.markdown ?? "";
}

async function humanScrape(result: ScrapeResult, prefer: "markdown" | "text" | "html"): Promise<void> {
  process.stdout.write(`${contentOf(result, prefer).trim()}\n`);
  const meta = [
    `source: ${result.finalUrl}`,
    `engine: ${result.engine}`,
    `status: ${result.statusCode ?? "n/a"}`,
    `took: ${result.tookMs}ms`,
    result.cached ? "cache: HIT" : undefined,
    ...(result.warnings ?? []).map((warning) => `warning: ${warning}`),
  ].filter(Boolean);
  process.stderr.write(`\n${meta.join("\n")}\n`);
}

program
  .name("openscrape")
  .description("OpenScrape CLI: scrape, crawl, map, search and extract from the command line")
  .version("0.1.0")
  .option("--json", "Print machine-readable JSON output")
  .option("--api-url <url>", "OpenScrape API URL", apiUrl);

function jsonFlag(command: Command): boolean {
  return Boolean(command.optsWithGlobals().json);
}

program
  .command("scrape")
  .description("Scrape a single URL")
  .argument("<url>", "URL to scrape")
  .option("-f, --format <format>", "preferred output: markdown, text or html", "markdown")
  .option("-m, --mode <mode>", "full, clean, compact or structured", "clean")
  .option("-r, --render <render>", "auto, http or browser", "auto")
  .option("--no-main-content", "keep the entire page instead of main content")
  .option("--max-chars <n>", "maximum characters to return", (value) => Number.parseInt(value, 10))
  .option("--json-output", "shortcut for --json")
  .action(async (url: string, options, command: Command) => {
    try {
      const result = await getClient().scrape({
        url,
        formats: [options.format === "html" ? "html" : options.format === "text" ? "text" : "markdown"],
        mode: options.mode,
        render: options.render,
        onlyMainContent: options.mainContent !== false,
        ...(Number.isFinite(options.maxChars) ? { maxChars: options.maxChars } : {}),
      });
      if (jsonFlag(command) || options.jsonOutput) printJson(result);
      else await humanScrape(result, options.format === "html" ? "html" : options.format === "text" ? "text" : "markdown");
    } catch (error) {
      fail(error);
    }
  });

program
  .command("batch")
  .description("Scrape multiple URLs in one request")
  .argument("<urls...>", "URLs to scrape (max 50)")
  .option("-f, --format <format>", "markdown, text, html or json", "markdown")
  .option("-c, --concurrency <n>", "parallel requests (1-10)", (value) => Number.parseInt(value, 10), 3)
  .option("--json-output", "shortcut for --json")
  .action(async (urls: string[], options, command: Command) => {
    try {
      const result = await getClient().batchScrape({
        urls,
        formats: [options.format === "html" ? "html" : options.format === "text" ? "text" : options.format === "json" ? "json" : "markdown"],
        concurrency: options.concurrency,
      });
      if (jsonFlag(command) || options.jsonOutput) {
        printJson(result);
        return;
      }
      process.stdout.write(
        `Batch: ${result.completed}/${result.total} succeeded, ${result.failed} failed in ${result.tookMs}ms\n`,
      );
      for (const item of result.results) {
        if (!item.success) {
          process.stdout.write(`- [failed] ${item.url}: ${item.error?.message ?? "unknown error"}\n`);
          continue;
        }
        process.stdout.write(`- [ok] ${item.url} (${item.result?.engine ?? "unknown"})\n`);
      }
    } catch (error) {
      fail(error);
    }
  });

program
  .command("capabilities")
  .description("Show available capabilities and providers")
  .option("--json-output", "shortcut for --json")
  .action(async (options, command: Command) => {
    try {
      const result = await getClient().capabilities();
      if (jsonFlag(command) || options.jsonOutput) {
        printJson(result);
        return;
      }
      process.stdout.write(`OpenScrape ${result.version} (${result.apiVersion})\n`);
      for (const provider of result.providers) {
        process.stdout.write(
          `- ${provider.kind}/${provider.id}: ${provider.available ? "available" : "unavailable"}${provider.detail ? ` (${provider.detail})` : ""}\n`,
        );
      }
    } catch (error) {
      fail(error);
    }
  });

program
  .command("crawl")
  .description("Crawl a website (starts a job and optionally waits)")
  .argument("<url>", "Seed URL")
  .option("-l, --limit <n>", "maximum pages", (value) => Number.parseInt(value, 10), 20)
  .option("-d, --max-depth <n>", "maximum link depth", (value) => Number.parseInt(value, 10), 2)
  .option("-c, --concurrency <n>", "parallel requests", (value) => Number.parseInt(value, 10), 5)
  .option("--wait", "wait for the crawl to finish and print pages")
  .option("--content", "include page content (with --wait)")
  .option("--webhook <url>", "send signed crawl events to this URL")
  .option("--json-output", "shortcut for --json")
  .action(async (url: string, options, command: Command) => {
    try {
      const job = await getClient().crawl({
        url,
        limit: options.limit,
        maxDepth: options.maxDepth,
        concurrency: options.concurrency,
        ...(options.webhook ? { webhook: { url: options.webhook } } : {}),
      });
      if (!options.wait) {
        if (jsonFlag(command) || options.jsonOutput) printJson(job);
        else {
          process.stdout.write(`Crawl ${job.id} started (${job.status}).\n`);
          process.stdout.write(`Check status: openscrape status ${job.id}\n`);
        }
        return;
      }
      process.stderr.write(`Crawl ${job.id} running...\n`);
      let result: CrawlStatusResult = await getClient().waitForCrawl(job.id, {
        pollIntervalMs: 1000,
      });
      if (options.content) {
        result = await getClient().getCrawlStatus(job.id, {
          pageSize: 100,
          includeContent: true,
        });
      }
      if (jsonFlag(command) || options.jsonOutput) {
        printJson(result);
        return;
      }
      process.stdout.write(`Status: ${result.status}\n`);
      process.stdout.write(
        `Pages: ${result.progress.completed} completed, ${result.progress.failed} failed, ${result.progress.skipped} skipped\n`,
      );
      for (const page of result.pages) {
        process.stdout.write(`\n## ${page.title ?? page.url}\n${page.url}\n`);
        if (options.content && page.markdown) {
          process.stdout.write(`\n${page.markdown.trim()}\n`);
        }
      }
      if (result.error) process.stderr.write(`Error: ${result.error}\n`);
    } catch (error) {
      fail(error);
    }
  });

program
  .command("status")
  .description("Show crawl job status")
  .argument("<id>", "Crawl job id")
  .option("--content", "include page content")
  .option("--json-output", "shortcut for --json")
  .action(async (id: string, options, command: Command) => {
    try {
      const result = await getClient().getCrawlStatus(id, {
        pageSize: 100,
        includeContent: Boolean(options.content),
      });
      if (jsonFlag(command) || options.jsonOutput) {
        printJson(result);
        return;
      }
      process.stdout.write(`Status: ${result.status}\n`);
      process.stdout.write(
        `Progress: ${result.progress.completed}/${result.progress.total} completed, ${result.progress.failed} failed, ${result.progress.skipped} skipped\n`,
      );
      for (const page of result.pages) {
        process.stdout.write(`- [${page.status}] ${page.url}${page.title ? ` - ${page.title}` : ""}\n`);
        if (options.content && page.markdown) process.stdout.write(`\n${page.markdown.trim()}\n\n`);
      }
    } catch (error) {
      fail(error);
    }
  });

program
  .command("cancel")
  .description("Cancel a crawl job")
  .argument("<id>", "Crawl job id")
  .action(async (id: string) => {
    try {
      const job = await getClient().cancelCrawl(id);
      printJson(job);
    } catch (error) {
      fail(error);
    }
  });

program
  .command("map")
  .description("Discover a website's URLs")
  .argument("<url>", "Website URL")
  .option("-l, --limit <n>", "maximum URLs", (value) => Number.parseInt(value, 10), 200)
  .option("-s, --search <term>", "filter URLs by text, title or category")
  .option("--json-output", "shortcut for --json")
  .action(async (url: string, options, command: Command) => {
    try {
      const result = await getClient().map({
        url,
        limit: options.limit,
        ...(options.search ? { search: options.search } : {}),
      });
      if (jsonFlag(command) || options.jsonOutput) {
        printJson(result);
        return;
      }
      process.stdout.write(`${result.total} URLs discovered for ${result.finalUrl}\n`);
      for (const entry of result.urls) {
        process.stdout.write(`${entry.url}\t${entry.category}${entry.title ? `\t${entry.title}` : ""}\n`);
      }
      for (const warning of result.warnings) process.stderr.write(`warning: ${warning}\n`);
    } catch (error) {
      fail(error);
    }
  });

program
  .command("search")
  .description("Search the web")
  .argument("<query>", "Search query")
  .option("-l, --limit <n>", "maximum results", (value) => Number.parseInt(value, 10), 10)
  .option("-p, --provider <provider>", "duckduckgo, searxng, tavily, brave or mock")
  .option("--scrape", "scrape the top results and include their Markdown")
  .option("--scrape-limit <n>", "maximum results to scrape (1-10)", (value) => Number.parseInt(value, 10), 3)
  .option("--json-output", "shortcut for --json")
  .action(async (query: string, options, command: Command) => {
    try {
      const result = await getClient().search({
        query,
        limit: options.limit,
        ...(options.provider ? { provider: options.provider } : {}),
        ...(options.scrape
          ? { scrapeOptions: { formats: ["markdown" as const] }, scrapeLimit: options.scrapeLimit }
          : {}),
      });
      if (jsonFlag(command) || options.jsonOutput) {
        printJson(result);
        return;
      }
      for (const item of result.results) {
        process.stdout.write(`${item.position}. ${item.title}\n   ${item.url}\n   ${item.snippet}\n\n`);
      }
      for (const warning of result.warnings) process.stderr.write(`warning: ${warning}\n`);
    } catch (error) {
      fail(error);
    }
  });

program
  .command("extract")
  .description("Extract structured data using a JSON schema and/or prompt")
  .argument("<url>", "URL to extract from")
  .option("-s, --schema <file>", "JSON Schema file")
  .option("-p, --prompt <text>", "natural-language extraction prompt")
  .option("-m, --mode <mode>", "auto, deterministic or llm", "auto")
  .option("--json-output", "shortcut for --json")
  .action(async (url: string, options, command: Command) => {
    try {
      const schema = options.schema
        ? (JSON.parse(readFileSync(options.schema, "utf8")) as Record<string, unknown>)
        : undefined;
      const result = await getClient().extract({
        url,
        mode: options.mode,
        ...(options.prompt ? { prompt: options.prompt } : {}),
        ...(schema ? { schema } : {}),
      });
      if (jsonFlag(command) || options.jsonOutput) {
        printJson(result);
        return;
      }
      for (const item of result.results) {
        process.stdout.write(`${item.url} (${item.method})\n${JSON.stringify(item.data ?? item.error, null, 2)}\n\n`);
      }
      for (const warning of result.warnings) process.stderr.write(`warning: ${warning}\n`);
    } catch (error) {
      fail(error);
    }
  });

program
  .command("links")
  .description("List links on a page")
  .argument("<url>", "URL")
  .option("--internal-only", "only same-site links")
  .option("--json-output", "shortcut for --json")
  .action(async (url: string, options, command: Command) => {
    try {
      const result = await getClient().getLinks({
        url,
        includeExternal: !options.internalOnly,
      });
      if (jsonFlag(command) || options.jsonOutput) {
        printJson(result);
        return;
      }
      process.stdout.write(`${result.total} links (${result.internal} internal, ${result.external} external)\n`);
      for (const link of result.links) {
        process.stdout.write(`${link.internal ? "internal" : "external"}\t${link.url}\t${link.text}\n`);
      }
    } catch (error) {
      fail(error);
    }
  });

program
  .command("metadata")
  .description("Extract page metadata (title, description, favicon, OG image, timestamps)")
  .argument("<url>", "URL")
  .option("--json-output", "shortcut for --json")
  .action(async (url: string, options, command: Command) => {
    try {
      const result = await getClient().extractMetadata({ url });
      if (jsonFlag(command) || options.jsonOutput) {
        printJson(result);
        return;
      }
      for (const [key, value] of Object.entries(result)) {
        if (value !== undefined && value !== null && value !== "") {
          process.stdout.write(`${key}: ${typeof value === "object" ? JSON.stringify(value) : String(value)}\n`);
        }
      }
    } catch (error) {
      fail(error);
    }
  });

program
  .command("sitemap")
  .description("List URLs from a site's sitemap(s)")
  .argument("<url>", "URL")
  .option("-l, --limit <n>", "maximum URLs to return", (value) => Number.parseInt(value, 10), 500)
  .option("--json-output", "shortcut for --json")
  .action(async (url: string, options, command: Command) => {
    try {
      const result = await getClient().getSitemap({ url, limit: options.limit });
      if (jsonFlag(command) || options.jsonOutput) {
        printJson(result);
        return;
      }
      process.stdout.write(`${result.count} URLs from ${result.sitemaps.length} sitemap(s)\n`);
      for (const entry of result.entries) {
        process.stdout.write(`${entry.url}${entry.lastmod ? `\t${entry.lastmod}` : ""}\n`);
      }
      for (const warning of result.warnings) process.stderr.write(`warning: ${warning}\n`);
    } catch (error) {
      fail(error);
    }
  });

program
  .command("screenshot")
  .description("Take a page screenshot")
  .argument("<url>", "URL")
  .requiredOption("-o, --out <file>", "output PNG file")
  .option("--full-page", "capture the full scrollable page")
  .option("--width <n>", "viewport width", (value) => Number.parseInt(value, 10), 1280)
  .option("--height <n>", "viewport height", (value) => Number.parseInt(value, 10), 720)
  .action(async (url: string, options) => {
    try {
      const result = await getClient().screenshot({
        url,
        fullPage: Boolean(options.fullPage),
        width: options.width,
        height: options.height,
      });
      writeFileSync(options.out, Buffer.from(result.screenshot.base64, "base64"));
      process.stdout.write(`Saved ${options.out} (${result.screenshot.width}x${result.screenshot.height})\n`);
      for (const warning of result.warnings) process.stderr.write(`warning: ${warning}\n`);
    } catch (error) {
      fail(error);
    }
  });

program
  .command("health")
  .description("Check API health and capabilities")
  .action(async () => {
    try {
      printJson(await getClient().health());
    } catch (error) {
      fail(error);
    }
  });

program
  .command("serve")
  .description("Run the REST API and MCP server locally from this machine")
  .option("--port <n>", "API port", (value) => Number.parseInt(value, 10))
  .option("--mcp", "also run the MCP HTTP server")
  .action(async (options) => {
    if (options.port !== undefined) process.env.OPENSCRAPE_PORT = String(options.port);
    process.env.OPENSCRAPE_MCP_TRANSPORT = options.mcp ? "http" : "stdio";
    const { startServer } = (await import("@openscrape/api")) as typeof import("@openscrape/api");
    const server = await startServer();
    let mcpServer: { close(): Promise<void> } | undefined;
    try {
      if (options.mcp) {
        const { startHttpMcpServer } = (await import("@openscrape/mcp-server")) as typeof import("@openscrape/mcp-server");
        mcpServer = await startHttpMcpServer();
      }
    } catch (error) {
      await server.close().catch(() => undefined);
      throw error;
    }
    const shutdown = async (): Promise<void> => {
      try {
        await mcpServer?.close().catch(() => undefined);
        await server.close();
      } finally {
        process.exit(0);
      }
    };
    process.on("SIGINT", () => void shutdown());
    process.on("SIGTERM", () => void shutdown());
    await new Promise<void>(() => undefined);
  });

program.parseAsync(process.argv).catch((error: unknown) => {
  fail(error);
});
