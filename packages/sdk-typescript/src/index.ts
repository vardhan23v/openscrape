import type {
  ApiErrorBody,
  ApiSuccess,
  BatchScrapeRequestInput,
  BatchScrapeResult,
  BrowserActionRequestInput,
  CapabilitiesResult,
  CrawlErrorsResult,
  CrawlJobSummary,
  CrawlRequestInput,
  CrawlStatusResult,
  ExtractRequestInput,
  ExtractResult,
  HealthResult,
  LinksRequestInput,
  LinksResult,
  MapRequestInput,
  MapResult,
  MetadataRequestInput,
  MetadataResult,
  ReadinessResult,
  ScrapeRequestInput,
  ScrapeResult,
  ScreenshotRequestInput,
  ScreenshotResponse,
  SearchRequestInput,
  SearchResult,
  SitemapRequestInput,
  SitemapResult,
  VersionResult,
} from "@openscrape/shared";

export class OpenScrapeApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;
  readonly retryable: boolean;

  constructor(
    message: string,
    options: { code: string; status: number; details?: unknown; retryable?: boolean },
  ) {
    super(message);
    this.name = "OpenScrapeApiError";
    this.code = options.code;
    this.status = options.status;
    this.details = options.details;
    this.retryable = options.retryable ?? false;
  }
}

export interface OpenScrapeOptions {
  baseUrl?: string;
  apiKey?: string;
  timeoutMs?: number;
  headers?: Record<string, string>;
  fetch?: typeof globalThis.fetch;
}

export interface RequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface CrawlStatusOptions {
  page?: number;
  pageSize?: number;
  includeContent?: boolean;
}

export interface WaitForCrawlOptions {
  pollIntervalMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

const DEFAULT_BASE_URL = "http://localhost:3000";

async function parseJsonResponse(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { message: text };
  }
}

export class OpenScrapeClient {
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly timeoutMs: number;
  private readonly extraHeaders: Record<string, string>;
  private readonly fetchImpl: typeof globalThis.fetch;

  constructor(options: OpenScrapeOptions = {}) {
    // Strip trailing slashes in a loop (the /\/+$/ replace was flagged as a
    // potentially polynomial regex).
    const rawBaseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    let trimmedBaseUrl = rawBaseUrl;
    while (trimmedBaseUrl.endsWith("/")) trimmedBaseUrl = trimmedBaseUrl.slice(0, -1);
    this.baseUrl = trimmedBaseUrl;
    this.apiKey = options.apiKey;
    this.timeoutMs = options.timeoutMs ?? 120_000;
    this.extraHeaders = options.headers ?? {};
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  private async request<T>(
    method: "GET" | "POST" | "DELETE",
    path: string,
    body?: unknown,
    options: RequestOptions = {},
  ): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(new Error(`Request timed out after ${options.timeoutMs ?? this.timeoutMs}ms`)),
      options.timeoutMs ?? this.timeoutMs,
    );
    timeout.unref?.();
    const onAbort = () => controller.abort(options.signal?.reason);
    if (options.signal) {
      if (options.signal.aborted) controller.abort(options.signal.reason);
      else options.signal.addEventListener("abort", onAbort, { once: true });
    }

    const headers: Record<string, string> = {
      accept: "application/json",
      ...this.extraHeaders,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
    };

    try {
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
      });
      const payload = await parseJsonResponse(response);
      if (!response.ok) {
        const error = (payload as ApiErrorBody | undefined)?.error;
        throw new OpenScrapeApiError(
          error?.message ?? `HTTP ${response.status} ${response.statusText}`,
          {
            code: error?.code ?? "HTTP_ERROR",
            status: response.status,
            details: error?.details,
            retryable: error?.retryable ?? false,
          },
        );
      }
      if (payload && typeof payload === "object" && "success" in payload && "data" in payload) {
        return (payload as ApiSuccess<T>).data;
      }
      return payload as T;
    } catch (error) {
      if (error instanceof OpenScrapeApiError) throw error;
      if (controller.signal.aborted) {
        throw new OpenScrapeApiError(
          options.signal?.aborted ? "Request cancelled" : "Request timed out",
          { code: options.signal?.aborted ? "CANCELLED" : "TIMEOUT", status: 0, retryable: true },
        );
      }
      throw new OpenScrapeApiError(
        `Could not reach OpenScrape at ${this.baseUrl}: ${
          error instanceof Error ? error.message : String(error)
        }`,
        { code: "NETWORK_ERROR", status: 0 },
      );
    } finally {
      clearTimeout(timeout);
      options.signal?.removeEventListener("abort", onAbort);
    }
  }

  async scrape(
    urlOrRequest: string | ScrapeRequestInput,
    options: RequestOptions = {},
  ): Promise<ScrapeResult> {
    const body = typeof urlOrRequest === "string" ? { url: urlOrRequest } : urlOrRequest;
    return this.request<ScrapeResult>("POST", "/v1/scrape", body, options);
  }

  async batchScrape(
    request: BatchScrapeRequestInput,
    options: RequestOptions = {},
  ): Promise<BatchScrapeResult> {
    return this.request<BatchScrapeResult>("POST", "/v1/batch/scrape", request, options);
  }

  async crawl(
    urlOrRequest: string | CrawlRequestInput,
    options: RequestOptions = {},
  ): Promise<CrawlJobSummary> {
    const body = typeof urlOrRequest === "string" ? { url: urlOrRequest } : urlOrRequest;
    return this.request<CrawlJobSummary>("POST", "/v1/crawl", body, options);
  }

  async getCrawlStatus(
    id: string,
    options: CrawlStatusOptions & RequestOptions = {},
  ): Promise<CrawlStatusResult> {
    const params = new URLSearchParams();
    if (options.page) params.set("page", String(options.page));
    if (options.pageSize) params.set("pageSize", String(options.pageSize));
    if (options.includeContent) params.set("includeContent", "true");
    const query = params.toString();
    return this.request<CrawlStatusResult>(
      "GET",
      `/v1/crawl/${encodeURIComponent(id)}${query ? `?${query}` : ""}`,
      undefined,
      options,
    );
  }

  async getCrawlErrors(id: string, options: RequestOptions = {}): Promise<CrawlErrorsResult> {
    return this.request<CrawlErrorsResult>(
      "GET",
      `/v1/crawl/${encodeURIComponent(id)}/errors`,
      undefined,
      options,
    );
  }

  async cancelCrawl(id: string, options: RequestOptions = {}): Promise<CrawlJobSummary> {
    return this.request<CrawlJobSummary>(
      "POST",
      `/v1/crawl/${encodeURIComponent(id)}/cancel`,
      {},
      options,
    );
  }

  async deleteCrawl(id: string, options: RequestOptions = {}): Promise<CrawlJobSummary> {
    return this.request<CrawlJobSummary>(
      "DELETE",
      `/v1/crawl/${encodeURIComponent(id)}`,
      undefined,
      options,
    );
  }

  async listCrawls(limit = 20, options: RequestOptions = {}): Promise<CrawlJobSummary[]> {
    return this.request<CrawlJobSummary[]>(
      "GET",
      `/v1/crawls?limit=${encodeURIComponent(String(limit))}`,
      undefined,
      options,
    );
  }

  async map(urlOrRequest: string | MapRequestInput, options: RequestOptions = {}): Promise<MapResult> {
    const body = typeof urlOrRequest === "string" ? { url: urlOrRequest } : urlOrRequest;
    return this.request<MapResult>("POST", "/v1/map", body, options);
  }

  async search(
    queryOrRequest: string | SearchRequestInput,
    options: RequestOptions = {},
  ): Promise<SearchResult> {
    const body = typeof queryOrRequest === "string" ? { query: queryOrRequest } : queryOrRequest;
    return this.request<SearchResult>("POST", "/v1/search", body, options);
  }

  async extract(
    urlOrRequest: string | ExtractRequestInput,
    options: RequestOptions = {},
  ): Promise<ExtractResult> {
    const body = typeof urlOrRequest === "string" ? { url: urlOrRequest } : urlOrRequest;
    return this.request<ExtractResult>("POST", "/v1/extract", body, options);
  }

  async getLinks(
    urlOrRequest: string | LinksRequestInput,
    options: RequestOptions = {},
  ): Promise<LinksResult> {
    const body = typeof urlOrRequest === "string" ? { url: urlOrRequest } : urlOrRequest;
    return this.request<LinksResult>("POST", "/v1/links", body, options);
  }

  async screenshot(
    urlOrRequest: string | ScreenshotRequestInput,
    options: RequestOptions = {},
  ): Promise<ScreenshotResponse> {
    const body = typeof urlOrRequest === "string" ? { url: urlOrRequest } : urlOrRequest;
    return this.request<ScreenshotResponse>("POST", "/v1/screenshot", body, options);
  }

  async extractMetadata(
    urlOrRequest: string | MetadataRequestInput,
    options: RequestOptions = {},
  ): Promise<MetadataResult> {
    const body = typeof urlOrRequest === "string" ? { url: urlOrRequest } : urlOrRequest;
    return this.request<MetadataResult>("POST", "/v1/metadata", body, options);
  }

  async getSitemap(
    urlOrRequest: string | SitemapRequestInput,
    options: RequestOptions = {},
  ): Promise<SitemapResult> {
    const body = typeof urlOrRequest === "string" ? { url: urlOrRequest } : urlOrRequest;
    return this.request<SitemapResult>("POST", "/v1/sitemap", body, options);
  }

  async browserAction(
    request: BrowserActionRequestInput,
    options: RequestOptions = {},
  ): Promise<ScrapeResult> {
    return this.request<ScrapeResult>("POST", "/v1/browser-action", request, options);
  }

  // Spec-named aliases (same REST contracts, friendlier names).
  async scrapeUrl(
    urlOrRequest: string | ScrapeRequestInput,
    options: RequestOptions = {},
  ): Promise<ScrapeResult> {
    return this.scrape(urlOrRequest, options);
  }

  async crawlWebsite(
    urlOrRequest: string | CrawlRequestInput,
    options: RequestOptions = {},
  ): Promise<CrawlJobSummary> {
    return this.crawl(urlOrRequest, options);
  }

  async extractStructured(
    urlOrRequest: string | ExtractRequestInput,
    options: RequestOptions = {},
  ): Promise<ExtractResult> {
    return this.extract(urlOrRequest, options);
  }

  async captureScreenshot(
    urlOrRequest: string | ScreenshotRequestInput,
    options: RequestOptions = {},
  ): Promise<ScreenshotResponse> {
    return this.screenshot(urlOrRequest, options);
  }

  async health(options: RequestOptions = {}): Promise<HealthResult> {
    return this.request<HealthResult>("GET", "/v1/health", undefined, options);
  }

  async capabilities(options: RequestOptions = {}): Promise<CapabilitiesResult> {
    return this.request<CapabilitiesResult>("GET", "/v1/capabilities", undefined, options);
  }

  async readiness(options: RequestOptions = {}): Promise<ReadinessResult> {
    return this.request<ReadinessResult>("GET", "/v1/ready", undefined, options);
  }

  async version(options: RequestOptions = {}): Promise<VersionResult> {
    return this.request<VersionResult>("GET", "/v1/version", undefined, options);
  }

  async waitForCrawl(id: string, options: WaitForCrawlOptions = {}): Promise<CrawlStatusResult> {
    const interval = Math.max(250, options.pollIntervalMs ?? 1000);
    const deadline = Date.now() + (options.timeoutMs ?? 300_000);
    while (true) {
      const status = await this.getCrawlStatus(id, {
        pageSize: 100,
        signal: options.signal,
      });
      if (["completed", "failed", "cancelled"].includes(status.status)) return status;
      if (Date.now() > deadline) {
        throw new OpenScrapeApiError(`Timed out waiting for crawl ${id}`, {
          code: "TIMEOUT",
          status: 0,
          retryable: true,
        });
      }
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const cleanup = (): void => {
          clearTimeout(timer);
          options.signal?.removeEventListener("abort", onAbort);
        };
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve();
        }, interval);
        const onAbort = (): void => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(
            new OpenScrapeApiError("Request cancelled", { code: "CANCELLED", status: 0 }),
          );
        };
        if (options.signal?.aborted) onAbort();
        else options.signal?.addEventListener("abort", onAbort, { once: true });
      });
    }
  }
}

export { OpenScrapeClient as OpenScrape };
export * from "./types.js";
