import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { OpenScrapeEngine } from "@openscrape/core";
import {
  OpenScrapeError,
  type CrawlStatus,
  type MapRequestInput,
  type OutputFormat,
  type ScrapeRequestInput,
  type ScrapeResult,
  type SearchResultItem,
  type SearchScrapeOptions,
} from "@openscrape/shared";

/**
 * Firecrawl-compatible `/v2` adapter.
 *
 * These routes are pure mappers over the same engine used by `/v1`. They exist
 * so Firecrawl-shaped clients can migrate; they do not claim behavioral parity
 * beyond the fields mapped here. Unsupported options are reported in a
 * top-level `warning` string instead of being silently dropped.
 */

const V2_CRAWL_KEYS = new Set([
  "url",
  "urls",
  "limit",
  "maxDiscoveryDepth",
  "includePaths",
  "excludePaths",
  "allowSubdomains",
  "crawlEntireDomain",
  "ignoreQueryParameters",
  "sitemap",
  "maxConcurrency",
  "delay",
  "formats",
  "render",
  "mode",
  "webhook",
]);

const V2_MAP_KEYS = new Set([
  "url",
  "search",
  "limit",
  "sitemap",
  "includeSubdomains",
  "ignoreQueryParameters",
  "timeout",
]);

const V2_SEARCH_KEYS = new Set([
  "query",
  "limit",
  "sources",
  "scrapeOptions",
  "location",
  "tbs",
  "provider",
]);

const V2_SCRAPE_KEYS = new Set([
  "url",
  "formats",
  "onlyMainContent",
  "headers",
  "waitFor",
  "timeout",
  "mobile",
  "location",
  "storeInCache",
  "maxAge",
  "screenshot",
  "fullPageScreenshot",
]);

// ---------------------------------------------------------------------------
// Request schemas (loose on purpose: unknown fields are reported, not fatal)
// ---------------------------------------------------------------------------

export const V2ScrapeRequestSchema = z
  .object({
    url: z.string().min(1).max(4096),
    formats: z.array(z.string().min(1).max(40)).min(1).max(12).optional(),
    onlyMainContent: z.boolean().optional(),
    headers: z.record(z.string(), z.string()).optional(),
    waitFor: z.number().int().min(0).max(60_000).optional(),
    timeout: z.number().int().min(1000).max(120_000).optional(),
    mobile: z.boolean().optional(),
    location: z
      .object({
        country: z.string().max(10).optional(),
        languages: z.array(z.string().max(20)).max(5).optional(),
      })
      .optional(),
    storeInCache: z.boolean().optional(),
    maxAge: z.number().int().min(0).max(86_400_000).optional(),
    screenshot: z.boolean().optional(),
    fullPageScreenshot: z.boolean().optional(),
  })
  .passthrough();

export const V2CrawlRequestSchema = z
  .object({
    url: z.string().min(1).max(4096).optional(),
    urls: z.array(z.string().min(1).max(4096)).min(1).max(10).optional(),
    limit: z.number().int().min(1).max(100_000).optional(),
    maxDiscoveryDepth: z.number().int().min(0).max(20).optional(),
    includePaths: z.array(z.string().max(500)).max(50).optional(),
    excludePaths: z.array(z.string().max(500)).max(50).optional(),
    allowSubdomains: z.boolean().optional(),
    crawlEntireDomain: z.boolean().optional(),
    ignoreQueryParameters: z.boolean().optional(),
    sitemap: z.enum(["include", "skip", "only"]).optional(),
    maxConcurrency: z.number().int().min(1).max(20).optional(),
    delay: z.number().min(0).max(10_000).optional(),
    formats: z.array(z.string()).optional(),
    render: z.enum(["auto", "http", "browser"]).optional(),
    mode: z.enum(["full", "clean", "compact", "structured"]).optional(),
    webhook: z
      .object({
        url: z.string().min(1).max(4096),
        headers: z.record(z.string(), z.string()).optional(),
        metadata: z.record(z.string(), z.unknown()).optional(),
        events: z.array(z.string().max(40)).max(3).optional(),
        secret: z.string().min(16).max(200).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export const V2MapRequestSchema = z
  .object({
    url: z.string().min(1).max(4096),
    search: z.string().max(500).optional(),
    limit: z.number().int().min(1).max(5000).optional(),
    sitemap: z.enum(["include", "skip", "only"]).optional(),
    includeSubdomains: z.boolean().optional(),
    ignoreQueryParameters: z.boolean().optional(),
    timeout: z.number().int().min(1000).max(120_000).optional(),
  })
  .passthrough();

export const V2SearchRequestSchema = z
  .object({
    query: z.string().min(1).max(1000),
    limit: z.number().int().min(1).max(100).optional(),
    sources: z.array(z.string().max(20)).max(5).optional(),
    scrapeOptions: z
      .object({
        formats: z.array(z.string()).optional(),
        onlyMainContent: z.boolean().optional(),
        timeout: z.number().int().min(1000).max(120_000).optional(),
        headers: z.record(z.string(), z.string()).optional(),
      })
      .passthrough()
      .optional(),
    location: z.string().max(20).optional(),
    tbs: z.string().max(50).optional(),
    provider: z
      .enum(["duckduckgo", "searxng", "tavily", "brave", "mock"])
      .optional()
      .describe("OpenScrape extension: choose a search provider"),
  })
  .passthrough();

// ---------------------------------------------------------------------------
// Mappers
// ---------------------------------------------------------------------------

function unsupported(
  body: Record<string, unknown>,
  supported: Set<string>,
): string[] {
  return Object.keys(body).filter((key) => !supported.has(key) && body[key] !== undefined);
}

function warningFor(parts: string[]): string | undefined {
  const unique = [...new Set(parts.filter(Boolean))];
  return unique.length > 0 ? unique.join(" ") : undefined;
}

interface MappedFormats {
  formats: OutputFormat[];
  includeLinks: boolean;
  includeImages: boolean;
  screenshot: boolean;
  warnings: string[];
}

function mapFormats(raw: string[] | undefined): MappedFormats {
  const requested = raw && raw.length > 0 ? raw : ["markdown"];
  const formats = new Set<OutputFormat>();
  let includeLinks = false;
  let includeImages = false;
  let screenshot = false;
  const warnings: string[] = [];

  for (const format of requested) {
    const value = format.toLowerCase();
    switch (value) {
      case "markdown":
      case "html":
      case "text":
      case "json":
        formats.add(value);
        break;
      case "links":
        includeLinks = true;
        break;
      case "images":
        includeImages = true;
        break;
      case "screenshot":
        screenshot = true;
        break;
      case "rawhtml":
      case "rawbase64":
        warnings.push(`Format "${format}" is not supported; html output is cleaned HTML.`);
        break;
      default:
        warnings.push(`Format "${format}" is not supported by OpenScrape.`);
    }
  }

  if (formats.size === 0) formats.add("markdown");
  return {
    formats: [...formats],
    includeLinks,
    includeImages,
    screenshot,
    warnings,
  };
}

function mapScrapeRequest(
  body: z.infer<typeof V2ScrapeRequestSchema>,
): { request: ScrapeRequestInput; warnings: string[] } {
  const warnings = unsupported(body as Record<string, unknown>, V2_SCRAPE_KEYS).map(
    (key) => `Option "${key}" is not supported and was ignored.`,
  );
  const mapped = mapFormats(body.formats);
  warnings.push(...mapped.warnings);
  if (body.location?.country) {
    warnings.push("Location/country-based proxying is not supported.");
  }
  if (body.maxAge !== undefined) {
    warnings.push("maxAge is approximated as cacheTtlSeconds; conditional revalidation is not implemented.");
  }

  return {
    request: {
      url: body.url,
      formats: mapped.formats,
      onlyMainContent: body.onlyMainContent ?? true,
      includeLinks: mapped.includeLinks,
      includeImages: mapped.includeImages,
      includeMetadata: true,
      includeStructuredData: true,
      screenshot: mapped.screenshot || body.screenshot === true,
      fullPageScreenshot: body.fullPageScreenshot === true,
      headers: body.headers,
      mobile: body.mobile ?? false,
      timeoutMs: body.timeout,
      waitForTimeout: body.waitFor,
      cache: body.storeInCache !== false,
      cacheTtlSeconds:
        body.maxAge !== undefined ? Math.min(86_400, Math.max(0, Math.round(body.maxAge / 1000))) : undefined,
      locale: body.location?.languages?.[0],
    } as ScrapeRequestInput,
    warnings,
  };
}

function mapScrapeResult(
  result: ScrapeResult,
  warnings: string[],
): Record<string, unknown> {
  const data: Record<string, unknown> = {
    metadata: {
      title: result.title,
      description: result.description,
      language: result.language,
      sourceURL: result.url,
      url: result.finalUrl,
      statusCode: result.statusCode,
      contentType: result.contentType,
      ...(result.author ? { author: result.author } : {}),
      ...(result.publishedAt ? { publishedAt: result.publishedAt } : {}),
      ...(result.canonicalUrl ? { canonicalUrl: result.canonicalUrl } : {}),
    },
  };
  if (result.markdown !== undefined) data.markdown = result.markdown;
  if (result.html !== undefined) data.html = result.html;
  if (result.text !== undefined) data.text = result.text;
  if (result.json !== undefined) data.json = result.json;
  if (result.links !== undefined) data.links = result.links;
  if (result.images !== undefined) data.images = result.images;
  if (result.screenshot) data.screenshot = result.screenshot.base64;
  const warning = warningFor([...warnings, ...result.warnings]);
  if (warning) data.warning = warning;
  return { success: true, data };
}

function firecrawlStatus(status: CrawlStatus): "scraping" | "completed" | "failed" | "cancelled" {
  switch (status) {
    case "queued":
    case "running":
      return "scraping";
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "cancelled":
      return "cancelled";
  }
}

function mapCrawlRequest(body: z.infer<typeof V2CrawlRequestSchema>): {
  request: Record<string, unknown>;
  warnings: string[];
} {
  const warnings = unsupported(body as Record<string, unknown>, V2_CRAWL_KEYS).map(
    (key) => `Option "${key}" is not supported and was ignored.`,
  );
  if (!body.url && !body.urls) {
    throw new OpenScrapeError("VALIDATION_ERROR", "Provide `url` or `urls` for a crawl.");
  }
  if (body.limit !== undefined && body.limit > 1000) {
    warnings.push(`limit ${body.limit} exceeds the OpenScrape maximum of 1000; using 1000.`);
  }
  if (body.crawlEntireDomain !== undefined) {
    warnings.push(
      "crawlEntireDomain is approximated: OpenScrape crawls the same host and its subdomains only when allowSubdomains is set.",
    );
  }
  if (body.ignoreQueryParameters !== undefined) {
    warnings.push("ignoreQueryParameters is not supported for crawls yet.");
  }
  if (body.sitemap === "only") {
    warnings.push('sitemap "only" is not supported; sitemaps are included with the crawl.');
  }
  const formats = (body.formats ?? ["markdown"]).filter((format) =>
    ["markdown", "text"].includes(format.toLowerCase()),
  ) as OutputFormat[];
  if (formats.length === 0) formats.push("markdown");
  const ignoredFormats = (body.formats ?? []).filter(
    (format) => !["markdown", "text"].includes(format.toLowerCase()),
  );
  if (ignoredFormats.length > 0) {
    warnings.push(`Crawl formats ${ignoredFormats.join(", ")} are not supported; only markdown/text are stored.`);
  }

  let webhook: Record<string, unknown> | undefined;
  if (body.webhook) {
    const mapEvent = (event: string): string => {
      if (event.startsWith("crawl.")) return event;
      return `crawl.${event}`;
    };
    const unknownEvents = (body.webhook.events ?? []).filter(
      (event) => !["started", "page", "completed", "crawl.started", "crawl.page", "crawl.completed"].includes(event),
    );
    if (unknownEvents.length > 0) {
      warnings.push(`Unsupported webhook events ignored: ${unknownEvents.join(", ")}.`);
    }
    webhook = {
      url: body.webhook.url,
      ...(body.webhook.headers ? { headers: body.webhook.headers } : {}),
      ...(body.webhook.metadata ? { metadata: body.webhook.metadata } : {}),
      ...(body.webhook.secret ? { secret: body.webhook.secret } : {}),
      ...(body.webhook.events
        ? {
            events: body.webhook.events
              .filter((event) =>
                ["started", "page", "completed", "crawl.started", "crawl.page", "crawl.completed"].includes(event),
              )
              .map(mapEvent),
          }
        : {}),
    };
  }

  return {
    request: {
      url: body.url,
      urls: body.urls,
      limit: Math.min(body.limit ?? 50, 1000),
      maxDepth: body.maxDiscoveryDepth ?? 2,
      sameDomain: true,
      allowSubdomains: body.allowSubdomains ?? false,
      includePaths: body.includePaths,
      excludePaths: body.excludePaths,
      sitemap: body.sitemap !== "skip",
      concurrency: body.maxConcurrency ?? 5,
      // `delay` is already milliseconds (schema max 10_000); the previous
      // *1000 made a 10s delay hold crawl slots for ~2.7 hours per page.
      delayMs: body.delay !== undefined ? Math.min(Math.max(Math.round(body.delay), 0), 10_000) : 0,
      formats,
      render: body.render ?? "auto",
      mode: body.mode ?? "clean",
      ...(webhook ? { webhook } : {}),
    },
    warnings,
  };
}

function mapV2ScrapeOptions(
  raw: z.infer<typeof V2SearchRequestSchema>["scrapeOptions"],
): { options: SearchScrapeOptions | undefined; warnings: string[] } {
  if (!raw) return { options: undefined, warnings: [] };
  const mapped = mapFormats(raw.formats);
  return {
    options: {
      formats: mapped.formats,
      onlyMainContent: raw.onlyMainContent ?? true,
      includeLinks: mapped.includeLinks,
      includeImages: mapped.includeImages,
      timeoutMs: raw.timeout,
      cache: true,
    },
    warnings: mapped.warnings,
  };
}

function mapSearchItem(item: SearchResultItem): Record<string, unknown> {
  return {
    url: item.url,
    title: item.title,
    description: item.snippet,
    position: item.position,
    ...(item.scraped ? { markdown: item.scraped.markdown } : {}),
    ...(item.scraped ? { metadata: { sourceURL: item.scraped.url, title: item.scraped.title } } : {}),
  };
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export function registerV2Routes(app: FastifyInstance, engine: OpenScrapeEngine): void {
  const jsonSchema = (schema: z.ZodType): Record<string, unknown> | undefined => {
    try {
      return z.toJSONSchema(schema, { target: "draft-7", io: "input" }) as Record<string, unknown>;
    } catch {
      return undefined;
    }
  };
  const bodySchema = (schema: z.ZodType): Record<string, unknown> => {
    const json = jsonSchema(schema);
    return json ? { body: json } : {};
  };

  app.post<{ Body: unknown }>(
    "/v2/scrape",
    {
      schema: {
        tags: ["v2"],
        summary: "Firecrawl-compatible scrape",
        operationId: "v2Scrape",
        description:
          "Accepts a Firecrawl-shaped scrape request and returns a Firecrawl-shaped result. Unsupported options are reported in data.warning.",
        ...bodySchema(V2ScrapeRequestSchema),
      },
    },
    async (request) => {
      const body = V2ScrapeRequestSchema.parse(request.body ?? {});
      const { request: mapped, warnings } = mapScrapeRequest(body);
      const result = await engine.scrape(mapped);
      return mapScrapeResult(result, warnings);
    },
  );

  app.post<{ Body: unknown }>(
    "/v2/crawl",
    {
      schema: {
        tags: ["v2"],
        summary: "Firecrawl-compatible crawl start",
        operationId: "v2Crawl",
        ...bodySchema(V2CrawlRequestSchema),
      },
    },
    async (request, reply) => {
      const body = V2CrawlRequestSchema.parse(request.body ?? {});
      const { request: mapped, warnings } = mapCrawlRequest(body);
      const job = await engine.crawl(mapped);
      reply.status(200);
      const host = request.headers.host ?? "localhost";
      return {
        success: true,
        id: job.id,
        url: `${request.protocol}://${host}/v2/crawl/${job.id}`,
        ...(warningFor(warnings) ? { warning: warningFor(warnings) } : {}),
      };
    },
  );

  app.get<{ Params: { id: string }; Querystring: { page?: string; pageSize?: string } }>(
    "/v2/crawl/:id",
    {
      schema: {
        tags: ["v2"],
        summary: "Firecrawl-compatible crawl status",
        operationId: "v2CrawlStatus",
        params: {
          type: "object",
          properties: { id: { type: "string" } },
          required: ["id"],
        },
      },
    },
    async (request) => {
      const page = request.query?.page ? Number.parseInt(request.query.page, 10) : 1;
      const pageSize = request.query?.pageSize ? Number.parseInt(request.query.pageSize, 10) : 50;
      const status = await engine.getCrawlStatus(request.params.id, {
        page: Number.isFinite(page) ? page : 1,
        pageSize: Number.isFinite(pageSize) ? pageSize : 50,
        includeContent: true,
      });
      return {
        status: firecrawlStatus(status.status),
        total: status.progress.total,
        completed: status.progress.completed,
        creditsUsed: status.progress.completed,
        data: status.pages.map((page) => ({
          markdown: page.markdown,
          ...(page.text !== undefined ? { text: page.text } : {}),
          metadata: {
            sourceURL: page.url,
            url: page.url,
            title: page.title,
            statusCode: page.statusCode,
            ...(page.error ? { error: page.error } : {}),
          },
        })),
        ...(status.page < status.totalPages ? { next: String(status.page + 1) } : {}),
      };
    },
  );

  app.get<{ Params: { id: string } }>(
    "/v2/crawl/:id/errors",
    {
      schema: {
        tags: ["v2"],
        summary: "Firecrawl-compatible crawl errors",
        operationId: "v2CrawlErrors",
        params: {
          type: "object",
          properties: { id: { type: "string" } },
          required: ["id"],
        },
      },
    },
    async (request) => {
      const result = await engine.getCrawlErrors(request.params.id);
      return {
        success: true,
        errors: result.errors,
        robotsBlocked: result.robotsBlocked,
      };
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/v2/crawl/:id",
    {
      schema: {
        tags: ["v2"],
        summary: "Firecrawl-compatible crawl cancellation",
        operationId: "v2CrawlDelete",
        params: {
          type: "object",
          properties: { id: { type: "string" } },
          required: ["id"],
        },
      },
    },
    async (request) => {
      await engine.cancelCrawl(request.params.id);
      return { success: true };
    },
  );

  app.post<{ Body: unknown }>(
    "/v2/map",
    {
      schema: {
        tags: ["v2"],
        summary: "Firecrawl-compatible site map",
        operationId: "v2Map",
        ...bodySchema(V2MapRequestSchema),
      },
    },
    async (request) => {
      const body = V2MapRequestSchema.parse(request.body ?? {});
      const warnings = unsupported(body as Record<string, unknown>, V2_MAP_KEYS).map(
        (key) => `Option "${key}" is not supported and was ignored.`,
      );
      if (body.sitemap === "only") {
        warnings.push('sitemap "only" is not supported; sitemaps and page links are both used.');
      }
      const mapped: MapRequestInput = {
        url: body.url,
        ...(body.search ? { search: body.search } : {}),
        ...(body.limit ? { limit: body.limit } : {}),
        ...(body.includeSubdomains !== undefined ? { includeSubdomains: body.includeSubdomains } : {}),
        ...(body.ignoreQueryParameters !== undefined
          ? { ignoreQueryParameters: body.ignoreQueryParameters }
          : {}),
        ...(body.timeout ? { timeoutMs: body.timeout } : {}),
        includeSitemaps: body.sitemap !== "skip",
      };
      const result = await engine.map(mapped);
      return {
        success: true,
        links: result.urls.map((entry) => ({
          url: entry.url,
          ...(entry.title ? { title: entry.title } : {}),
        })),
        ...(warningFor([...warnings, ...result.warnings])
          ? { warning: warningFor([...warnings, ...result.warnings]) }
          : {}),
      };
    },
  );

  app.post<{ Body: unknown }>(
    "/v2/search",
    {
      schema: {
        tags: ["v2"],
        summary: "Firecrawl-compatible search",
        operationId: "v2Search",
        ...bodySchema(V2SearchRequestSchema),
      },
    },
    async (request) => {
      const body = V2SearchRequestSchema.parse(request.body ?? {});
      const warnings = unsupported(body as Record<string, unknown>, V2_SEARCH_KEYS).map(
        (key) => `Option "${key}" is not supported and was ignored.`,
      );
      const sources = body.sources ?? ["web"];
      const nonWeb = sources.filter((source) => source !== "web");
      if (nonWeb.length > 0) {
        warnings.push(`Only the web source is supported; ignored: ${nonWeb.join(", ")}.`);
      }
      if (body.limit !== undefined && body.limit > 20) {
        warnings.push(`limit ${body.limit} exceeds the OpenScrape maximum of 20; using 20.`);
      }
      if (body.tbs) warnings.push("tbs is provider-dependent and is not exposed yet.");
      const { options, warnings: scrapeWarnings } = mapV2ScrapeOptions(body.scrapeOptions);
      warnings.push(...scrapeWarnings);
      const result = await engine.search({
        query: body.query,
        limit: Math.min(body.limit ?? 10, 20),
        ...(body.provider ? { provider: body.provider } : {}),
        ...(body.location ? { country: body.location } : {}),
        ...(options ? { scrapeOptions: options, scrapeLimit: 20 } : {}),
      });
      return {
        success: true,
        data: { web: result.results.map(mapSearchItem) },
        ...(warningFor([...warnings, ...result.warnings])
          ? { warning: warningFor([...warnings, ...result.warnings]) }
          : {}),
      };
    },
  );

  // Firecrawl's batch scrape is asynchronous. OpenScrape has a synchronous
  // implementation at /v1/batch/scrape; pretending otherwise would break
  // clients that expect a job id, so this surface fails explicitly.
  for (const path of ["/v2/batch/scrape", "/v2/batch/scrape/:id"]) {
    app.post<{ Params: { id?: string } }>(
      path,
      { schema: { tags: ["v2"], summary: "Not implemented", hide: true } },
      async () => {
        throw new OpenScrapeError(
          "NOT_IMPLEMENTED",
          "Asynchronous v2 batch scrape is not implemented. Use POST /v1/batch/scrape, which returns results synchronously.",
        );
      },
    );
    app.get<{ Params: { id?: string } }>(
      path,
      { schema: { tags: ["v2"], summary: "Not implemented", hide: true } },
      async () => {
        throw new OpenScrapeError(
          "NOT_IMPLEMENTED",
          "Asynchronous v2 batch scrape is not implemented. Use POST /v1/batch/scrape.",
        );
      },
    );
  }
}
