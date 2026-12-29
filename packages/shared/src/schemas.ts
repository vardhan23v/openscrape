import { z } from "zod";
import type {
  BrowserAction,
  JsonSchema,
  OutputFormat,
  OutputMode,
  RenderMode,
  SearchProviderName,
} from "./types.js";

export const OutputFormatSchema = z.enum(["markdown", "html", "text", "json"]);
export const OutputModeSchema = z.enum(["full", "clean", "compact", "structured"]);
export const RenderModeSchema = z.enum(["auto", "http", "browser"]);
export const ExtractModeSchema = z.enum(["auto", "deterministic", "llm"]);
export const SearchProviderSchema = z.enum([
  "duckduckgo",
  "searxng",
  "tavily",
  "brave",
  "mock",
]);

export const BrowserActionSchema = z.object({
  type: z
    .enum(["click", "type", "press", "scroll", "wait", "select", "hover"])
    .describe("Action to perform in the browser"),
  selector: z.string().max(1000).optional().describe("CSS selector for the target element"),
  text: z.string().max(10000).optional().describe("Text to type (for type actions)"),
  value: z.string().max(10000).optional().describe("Value for select actions"),
  key: z.string().max(100).optional().describe("Keyboard key for press actions, e.g. Enter"),
  ms: z.number().int().min(0).max(30000).optional().describe("Wait duration in milliseconds"),
  direction: z.enum(["up", "down", "top", "bottom"]).optional(),
});

const HeaderMapSchema = z
  .record(z.string(), z.string().max(8000))
  .optional()
  .describe(
    "Optional request headers. Host, Content-Length, Connection and Transfer-Encoding are ignored.",
  );

const HttpUrlSchema = z
  .string()
  .min(1)
  .max(4096)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (url.protocol === "http:" || url.protocol === "https:") && Boolean(url.hostname);
    } catch {
      return false;
    }
  }, "Must be an absolute http(s) URL");

export const ChangeTrackingSchema = z.union([
  z.boolean(),
  z.object({
    modes: z.array(z.enum(["diff", "snapshot"])).min(1).max(2),
    maxDiffChars: z.number().int().min(500).max(200_000),
  }),
]);

export const ScrapeRequestSchema = z.object({
  url: HttpUrlSchema.describe("Absolute http(s) URL to scrape"),
  formats: z
    .array(OutputFormatSchema)
    .min(1)
    .max(4)
    .default(["markdown"])
    .describe("Output formats. json returns structured page data."),
  mode: OutputModeSchema.default("clean").describe(
    "full = whole page, clean = main content, compact = token-efficient, structured = JSON-first",
  ),
  render: RenderModeSchema.default("auto").describe(
    "auto tries HTTP and falls back to a real browser; http forces HTTP; browser forces Playwright",
  ),
  onlyMainContent: z.boolean().default(true),
  includeLinks: z.boolean().default(true),
  includeImages: z.boolean().default(false),
  includeMetadata: z.boolean().default(true),
  includeStructuredData: z.boolean().default(true),
  maxChars: z.number().int().min(200).max(2_000_000).optional(),
  chunk: z
    .object({
      maxChars: z.number().int().min(500).max(200_000),
      overlap: z.number().int().min(0).max(10_000).optional(),
    })
    .optional(),
  timeoutMs: z.number().int().min(1000).max(120_000).default(30_000),
  waitForSelector: z.string().max(1000).optional(),
  waitForTimeout: z.number().int().min(0).max(30_000).optional(),
  actions: z.array(BrowserActionSchema).max(20).optional(),
  mobile: z.boolean().default(false),
  screenshot: z.boolean().default(false),
  fullPageScreenshot: z.boolean().default(false),
  scrollToBottom: z.boolean().default(false),
  maxScrolls: z.number().int().min(1).max(50).default(5),
  scrollDelayMs: z.number().int().min(0).max(5000).optional(),
  cache: z.boolean().default(true),
  cacheTtlSeconds: z.number().int().min(0).max(86_400).optional(),
  respectRobotsTxt: z.boolean().default(true),
  headers: HeaderMapSchema,
  locale: z.string().max(20).optional(),
  viewport: z
    .object({
      width: z.number().int().min(320).max(3840),
      height: z.number().int().min(200).max(2160),
    })
    .optional(),
  changeTracking: ChangeTrackingSchema.optional(),
  pdfPages: z
    .union([z.string().max(200), z.array(z.number().int().min(1)).max(1000)])
    .optional()
    .describe(
      "PDF page selection: \"1-3,5,9-11\" or 1-based page numbers. Applies only when the target is a PDF; out-of-range pages are skipped with a warning.",
    ),
});

export const MAX_BATCH_URLS = 50;

export const BatchScrapeRequestSchema = ScrapeRequestSchema.omit({ url: true }).extend({
  urls: z
    .array(HttpUrlSchema)
    .min(1)
    .max(MAX_BATCH_URLS)
    .describe(`URLs to scrape (max ${MAX_BATCH_URLS})`),
  concurrency: z.number().int().min(1).max(10).default(3),
});

export const CrawlWebhookEventSchema = z.enum([
  "crawl.started",
  "crawl.page",
  "crawl.completed",
]);

export const CrawlWebhookSchema = z.object({
  url: HttpUrlSchema.describe("HTTPS endpoint that receives crawl events"),
  headers: HeaderMapSchema.optional(),
  events: z
    .array(CrawlWebhookEventSchema)
    .min(1)
    .max(3)
    .default(["crawl.started", "crawl.page", "crawl.completed"]),
  secret: z
    .string()
    .min(16)
    .max(200)
    .optional()
    .describe("HMAC secret; falls back to OPENSCRAPE_WEBHOOK_SECRET"),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const CrawlRequestSchema = z.object({
  url: HttpUrlSchema.optional().describe("Seed URL"),
  urls: z.array(HttpUrlSchema).min(1).max(10).optional().describe("Multiple seed URLs"),
  limit: z.number().int().min(1).max(1000).default(50),
  maxDepth: z.number().int().min(0).max(10).default(2),
  sameDomain: z.boolean().default(true),
  allowSubdomains: z.boolean().default(false),
  includePaths: z.array(z.string().max(500)).max(50).optional(),
  excludePaths: z.array(z.string().max(500)).max(50).optional(),
  sitemap: z.boolean().default(true),
  respectRobotsTxt: z.boolean().default(true),
  concurrency: z.number().int().min(1).max(20).default(5),
  delayMs: z.number().int().min(0).max(10_000).default(0),
  render: RenderModeSchema.default("auto"),
  mode: OutputModeSchema.default("clean"),
  formats: z.array(OutputFormatSchema).min(1).max(4).default(["markdown"]),
  includeLinks: z.boolean().default(true),
  maxCharsPerPage: z.number().int().min(200).max(500_000).optional(),
  timeoutMs: z.number().int().min(1000).max(120_000).default(30_000),
  retries: z.number().int().min(0).max(5).default(1),
  useCache: z.boolean().default(true),
  webhook: CrawlWebhookSchema.optional(),
});

export const MapRequestSchema = z.object({
  url: HttpUrlSchema,
  limit: z.number().int().min(1).max(5000).default(500),
  maxDepth: z.number().int().min(0).max(5).default(2),
  includeSubdomains: z.boolean().default(false),
  includeSitemaps: z.boolean().default(true),
  includeLinks: z.boolean().default(true),
  search: z.string().max(500).optional(),
  ignoreQueryParameters: z.boolean().default(true),
  timeoutMs: z.number().int().min(1000).max(120_000).default(30_000),
});

export const SearchScrapeOptionsSchema = z.object({
  formats: z.array(OutputFormatSchema).min(1).max(4).optional(),
  mode: OutputModeSchema.optional(),
  onlyMainContent: z.boolean().optional(),
  includeLinks: z.boolean().optional(),
  includeImages: z.boolean().optional(),
  includeMetadata: z.boolean().optional(),
  includeStructuredData: z.boolean().optional(),
  render: RenderModeSchema.optional(),
  timeoutMs: z.number().int().min(1000).max(120_000).optional(),
  cache: z.boolean().optional(),
});

export const SearchRequestSchema = z.object({
  query: z.string().min(1).max(1000),
  limit: z.number().int().min(1).max(20).default(10),
  provider: SearchProviderSchema.optional(),
  language: z.string().max(20).optional(),
  country: z.string().max(10).optional(),
  safeSearch: z.boolean().default(false),
  includeDomains: z.array(z.string().min(1).max(253)).max(50).optional(),
  excludeDomains: z.array(z.string().min(1).max(253)).max(50).optional(),
  timeoutMs: z.number().int().min(1000).max(120_000).optional(),
  scrapeOptions: SearchScrapeOptionsSchema.optional().describe(
    "Scrape each search result and attach the document to it",
  ),
  scrapeLimit: z.number().int().min(1).max(10).default(3),
});

export const JsonSchemaSchema = z
  .record(z.string(), z.unknown())
  .describe("Standard JSON Schema describing the desired extracted object");

export const ExtractRequestSchema = z.object({
  url: HttpUrlSchema.optional(),
  urls: z.array(HttpUrlSchema).min(1).max(20).optional(),
  prompt: z
    .string()
    .max(4000)
    .optional()
    .describe("Natural-language extraction instruction"),
  schema: JsonSchemaSchema.optional(),
  entity: z
    .enum(["product", "article", "job_posting"])
    .optional()
    .describe(
      "Typed entity extraction with per-field provenance; mutually exclusive with schema/prompt and mode=llm",
    ),
  mode: ExtractModeSchema.default("auto"),
  maxPages: z.number().int().min(1).max(20).default(1),
  includeMetadata: z.boolean().default(true),
  timeoutMs: z.number().int().min(1000).max(120_000).default(30_000),
});

export const BrowserActionRequestSchema = z.object({
  url: HttpUrlSchema,
  actions: z.array(BrowserActionSchema).min(1).max(25),
  formats: z.array(OutputFormatSchema).min(1).max(4).default(["markdown"]),
  mode: OutputModeSchema.default("clean"),
  timeoutMs: z.number().int().min(1000).max(120_000).default(30_000),
  waitForSelector: z.string().max(1000).optional(),
  waitForTimeout: z.number().int().min(0).max(30_000).optional(),
  screenshot: z.boolean().default(false),
  fullPageScreenshot: z.boolean().default(false),
  scrollToBottom: z.boolean().default(false),
  maxScrolls: z.number().int().min(1).max(50).default(5),
  scrollDelayMs: z.number().int().min(0).max(5000).optional(),
  respectRobotsTxt: z.boolean().default(true),
});

export const ScreenshotRequestSchema = z.object({
  url: HttpUrlSchema,
  fullPage: z.boolean().default(true),
  width: z.number().int().min(320).max(3840).default(1440),
  height: z.number().int().min(200).max(2160).default(900),
  waitForSelector: z.string().max(1000).optional(),
  waitForTimeout: z.number().int().min(0).max(30_000).optional(),
  timeoutMs: z.number().int().min(1000).max(120_000).default(30_000),
  respectRobotsTxt: z.boolean().default(true),
});

export const LinksRequestSchema = z.object({
  url: HttpUrlSchema,
  timeoutMs: z.number().int().min(1000).max(120_000).default(30_000),
  render: RenderModeSchema.default("auto"),
  respectRobotsTxt: z.boolean().default(true),
  includeExternal: z.boolean().default(true),
});

const BooleanStringSchema = z
  .union([z.boolean(), z.enum(["true", "false"])])
  .transform((value) => value === true || value === "true");

export const CrawlStatusQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  includeContent: BooleanStringSchema.default(false),
});

export type ScrapeRequestParsed = z.infer<typeof ScrapeRequestSchema>;
export type BatchScrapeRequestParsed = z.infer<typeof BatchScrapeRequestSchema>;
export type CrawlRequestParsed = z.infer<typeof CrawlRequestSchema>;
export type MapRequestParsed = z.infer<typeof MapRequestSchema>;
export type SearchRequestParsed = z.infer<typeof SearchRequestSchema>;
export type ExtractRequestParsed = z.infer<typeof ExtractRequestSchema>;
export type BrowserActionRequestParsed = z.infer<typeof BrowserActionRequestSchema>;
export type ScreenshotRequestParsed = z.infer<typeof ScreenshotRequestSchema>;
export type LinksRequestParsed = z.infer<typeof LinksRequestSchema>;

export const MetadataRequestSchema = z.object({
  url: HttpUrlSchema,
  timeoutMs: z.number().int().min(1000).max(120_000).default(30_000),
  respectRobotsTxt: z.boolean().default(true),
});

export const SitemapRequestSchema = z.object({
  url: HttpUrlSchema,
  limit: z.number().int().min(1).max(5000).default(500),
  timeoutMs: z.number().int().min(1000).max(120_000).default(30_000),
});

export type MetadataRequestParsed = z.infer<typeof MetadataRequestSchema>;
export type SitemapRequestParsed = z.infer<typeof SitemapRequestSchema>;

export function assertNever(value: never): never {
  throw new Error(`Unhandled value: ${String(value)}`);
}

export const SUPPORTED_OUTPUT_FORMATS: OutputFormat[] = ["markdown", "html", "text", "json"];
export const SUPPORTED_OUTPUT_MODES: OutputMode[] = ["full", "clean", "compact", "structured"];
export const SUPPORTED_RENDER_MODES: RenderMode[] = ["auto", "http", "browser"];
export const SUPPORTED_SEARCH_PROVIDERS: SearchProviderName[] = [
  "duckduckgo",
  "searxng",
  "tavily",
  "brave",
  "mock",
];

export type { BrowserAction, JsonSchema };
