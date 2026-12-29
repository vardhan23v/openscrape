import { BrowserManager, createBrowserManager } from "@openscrape/browser";
import { ProviderRegistry } from "./providers/provider.registry.js";
import { TaskOrchestrator } from "./orchestration/task.orchestrator.js";
import {
  createLogger,
  loadConfig,
  type OpenScrapeConfig,
} from "@openscrape/config";
import {
  crawlSite,
  mapSite,
  resolveSeedUrls,
  type DocumentFetcher,
} from "@openscrape/crawler";
import { createExtractorService, extractEntities, ExtractorService } from "@openscrape/extractor";
import { createScraperService, ScraperService } from "@openscrape/scraper";
import { WebhookDispatcher } from "./webhooks.js";
import { createTextDiff } from "./change.js";
import { createStorage, toSummary, type StorageAdapter } from "@openscrape/storage";
import {
  BatchScrapeRequestSchema,
  CrawlRequestSchema,
  ExtractRequestSchema,
  LinksRequestSchema,
  MapRequestSchema,
  MAX_BATCH_URLS,
  OpenScrapeError,
  ScrapeRequestSchema,
  SearchRequestSchema,
  ScreenshotRequestSchema,
  BrowserActionRequestSchema,
  clamp,
  createLimiter,
  generateId,
  isOpenScrapeError,
  stableHash,
  toOpenScrapeError,
  type BatchScrapeRequestInput,
  type BatchScrapeResult,
  type CapabilitiesResult,
  type ChangeTrackingResult,
  type CrawlErrorsResult,
  type CrawlJob,
  type CrawlJobSummary,
  type CrawlRequest,
  type CrawlStatusResult,
  type CrawlWebhookEvent,
  type ExtractMethod,
  type ExtractPageResult,
  type ExtractRequestInput,
  type ExtractResult,
  type HealthResult,
  type LinksRequestInput,
  type LinksResult,
  type MapRequestInput,
  type MapResult,
  type ProviderCapability,
  type ReadinessResult,
  type ScrapeRequest,
  type ScrapeRequestInput,
  type ScrapeResult,
  type ScreenshotRequestInput,
  type ScreenshotResponse,
  type SearchRequestInput,
  type SearchResult,
  type BrowserActionRequestInput,
  type CrawlRequestInput,
  type Logger,
} from "@openscrape/shared";
import { SearchService } from "./search.js";
import { LocalJobRunner, RedisJobRunner, type JobRunner } from "./queue.js";

export interface OpenScrapeEngineOptions {
  config?: OpenScrapeConfig;
  storage?: StorageAdapter;
  browser?: BrowserManager | null;
  scraper?: ScraperService;
  extractor?: ExtractorService;
  logger?: Logger;
  jobRunner?: JobRunner;
}

export class OpenScrapeEngine {
  private readonly startedAt = Date.now();
  private readonly controllers = new Map<string, AbortController>();
  private closed = false;

  /** Phase 2 provider registry (built-ins registered at creation). */
  readonly providers!: ProviderRegistry;
  /** Phase 2 orchestration seam over this engine's scrape execution. */
  readonly orchestrator!: TaskOrchestrator;

  private constructor(
    readonly config: OpenScrapeConfig,
    readonly storage: StorageAdapter,
    readonly browser: BrowserManager | null,
    readonly scraper: ScraperService,
    readonly extractor: ExtractorService,
    private readonly searchService: SearchService,
    readonly logger: Logger,
    private readonly jobRunner: JobRunner,
    private readonly webhooks: WebhookDispatcher,
    private readonly ownsStorage: boolean,
    private readonly ownsBrowser: boolean,
    private readonly ownsScraper: boolean,
  ) {
    this.providers = new ProviderRegistry();
    this.registerBuiltinProviders();
    this.orchestrator = new TaskOrchestrator({
      registry: this.providers,
      executeScrape: (request, signal) => this.scrapeRequest(request, signal),
    });
  }

  /**
   * Registers the built-in providers wrapping existing components.
   * Exactly one default per kind; descriptors match what
   * `capabilities()` has always reported (no output change).
   */
  private registerBuiltinProviders(): void {
    const config = this.config;
    this.providers.register(
      {
        id: this.storage.name,
        kind: "storage",
        name: this.storage.name,
        descriptor: () => ({
          id: this.storage.name,
          kind: "storage",
          available: true,
          requires: this.storage.name === "postgres" ? ["OPENSCRAPE_DATABASE_URL"] : [],
        }),
      },
      { default: true },
    );
    this.providers.register(
      {
        id: this.jobRunner.name,
        kind: "queue",
        name: this.jobRunner.name,
        descriptor: () => ({
          id: this.jobRunner.name,
          kind: "queue",
          available: true,
          requires: this.jobRunner.name === "redis" ? ["OPENSCRAPE_REDIS_URL"] : [],
        }),
      },
      { default: true },
    );
    this.providers.register(
      {
        id: "playwright",
        kind: "browser",
        render: (renderOptions) => {
          if (!this.browser) throw new Error("Browser rendering is disabled");
          return this.browser.render(renderOptions as never) as never;
        },
        descriptor: () => ({
          id: "playwright",
          kind: "browser",
          available: Boolean(this.browser),
          requires: ["OPENSCRAPE_BROWSER_ENABLED", "Playwright Chromium"],
          ...(this.browser ? {} : { detail: "Browser rendering is disabled or unavailable." }),
        }),
      },
      { default: true },
    );
    for (const id of ["duckduckgo", "searxng", "brave", "tavily", "mock"] as const) {
      this.providers.register({
        id,
        kind: "search",
        search: async (input) => {
          if (input.signal?.aborted) {
            throw new OpenScrapeError("CANCELLED", "Search cancelled before start");
          }
          const result = await this.searchService.search({
            query: input.query,
            limit: input.limit,
            provider: id,
            country: input.country,
            language: input.language,
            safeSearch: input.safeSearch ?? false,
            includeDomains: input.includeDomains,
            excludeDomains: input.excludeDomains,
            scrapeLimit: 3,
            timeoutMs: input.timeoutMs,
          });
          if (input.signal?.aborted) {
            throw new OpenScrapeError("CANCELLED", "Search cancelled");
          }
          return result;
        },
        descriptor: () => ({
          id,
          kind: "search",
          capabilities:
            id === "duckduckgo" || id === "searxng" || id === "brave"
              ? ["country", "language", "safeSearch", "includeDomains", "excludeDomains"]
              : id === "tavily"
                ? ["includeDomains", "excludeDomains"]
                : ["includeDomains", "excludeDomains"],
          ...(id === "duckduckgo"
            ? { detail: "Keyless HTML search; best-effort and subject to provider rate limits." }
            : id === "mock"
              ? { detail: "Deterministic synthetic results for tests." }
              : {}),
          available:
            id === "duckduckgo" || id === "mock"
              ? true
              : id === "searxng"
                ? Boolean(config.search.searxngUrl)
                : id === "brave"
                  ? Boolean(config.search.braveApiKey)
                  : Boolean(config.search.tavilyApiKey),
          requires:
            id === "searxng"
              ? ["OPENSCRAPE_SEARXNG_URL"]
              : id === "brave"
                ? ["BRAVE_SEARCH_API_KEY"]
                : id === "tavily"
                  ? ["TAVILY_API_KEY"]
                  : [],
        }),
      });
    }
    this.providers.setDefault("search", config.search.provider);
    this.providers.register(
      {
        id: "deterministic",
        kind: "extraction",
        extract: async (input) => {
          if (input.signal?.aborted) {
            throw new OpenScrapeError("CANCELLED", "Extraction cancelled before start");
          }
          const result = input.entity
            ? await (async () => {
                const { entities, warnings } = extractEntities(
                  {
                    html: input.html ?? "",
                    structuredData: input.structuredData ?? [],
                    metadata: input.metadata,
                    title: input.title,
                    cleanText: input.cleanText ?? input.text,
                    headings: input.headings,
                    canonicalUrl: input.canonicalUrl,
                    baseUrl: input.url,
                  },
                  input.entity!,
                );
                return { data: entities, method: "json-ld" as const, warnings };
              })()
            : await this.extractor.extract({
                url: input.url,
                html: input.html,
                markdown: input.markdown,
                text: input.text ?? input.cleanText,
                headings: input.headings,
                structuredData: input.structuredData,
                metadata: input.metadata,
                title: input.title,
                prompt: input.prompt,
                schema: input.schema as never,
                mode: "deterministic",
              });
          if (input.signal?.aborted) {
            throw new OpenScrapeError("CANCELLED", "Extraction cancelled");
          }
          return result;
        },
        descriptor: () => ({
          id: "deterministic",
          kind: "extraction",
          available: true,
          requires: [],
        }),
      },
      { default: true },
    );
  }

  static async create(options: OpenScrapeEngineOptions = {}): Promise<OpenScrapeEngine> {
    const config = options.config ?? loadConfig();
    const logger = options.logger ?? createLogger(config);

    const storage = options.storage ?? (await createStorage({
      type: config.storage.type,
      sqlitePath: config.storage.sqlitePath,
      databaseUrl: config.storage.databaseUrl,
      cacheMaxEntries: config.request.cacheMaxEntries,
      maxCrawlJobs: config.storage.maxCrawlJobs,
    }));

    const browser =
      options.browser !== undefined
        ? options.browser
        : config.browser.enabled
          ? createBrowserManager({
              headless: config.browser.headless,
              executablePath: config.browser.executablePath,
              timeoutMs: config.browser.timeoutMs,
              maxConcurrency: config.browser.maxConcurrency,
              blockAds: config.browser.blockAds,
              allowPrivateNetwork: config.request.allowPrivateNetwork,
              allowedPorts: config.request.allowedPorts,
              allowedHosts: config.request.allowedHosts,
              allowRoot: config.browser.allowRoot,
              logger,
            })
          : null;

    const scraper =
      options.scraper ??
      createScraperService({
        userAgent: config.request.userAgent,
        timeoutMs: config.request.timeoutMs,
        maxBytes: config.request.maxBytes,
        maxRedirects: config.request.maxRedirects,
        allowPrivateNetwork: config.request.allowPrivateNetwork,
        allowedPorts: config.request.allowedPorts,
        allowedHosts: config.request.allowedHosts,
        browser: browser ?? undefined,
        logger,
        pdfMaxPages: config.request.pdfMaxPages,
        pdfMaxChars: config.request.pdfMaxChars,
        pdfTimeoutMs: config.request.pdfTimeoutMs,
      });

    const extractor =
      options.extractor ??
      createExtractorService({
        llm: {
          provider: config.llm.provider,
          baseUrl: config.llm.baseUrl,
          apiKey: config.llm.apiKey,
          model: config.llm.model,
          maxContentChars: config.llm.maxContentChars,
          timeoutMs: config.llm.timeoutMs,
          maxRetries: config.llm.maxRetries,
        },
        logger,
      });

    const search = new SearchService(config, scraper.http, logger);
    const webhooks = new WebhookDispatcher(config, scraper.http, logger);

    // The queue handler needs the engine instance. A lazily-bound reference
    // avoids the construction cycle.
    let engineRef: OpenScrapeEngine | undefined;
    const handler = async (jobId: string): Promise<void> => {
      if (!engineRef) throw new Error("Engine is not initialized");
      await engineRef.processCrawlJob(jobId);
    };

    let jobRunner: JobRunner;
    try {
      jobRunner =
        options.jobRunner ??
        (config.queue.type === "redis" && config.queue.redisUrl
          ? await RedisJobRunner.create(
              config.queue.redisUrl,
              config.queue.concurrency,
              handler,
              logger,
              (jobId, message) => engineRef?.markCrawlJobFailed(jobId, message),
            )
          : new LocalJobRunner(config.queue.concurrency, handler, logger, (jobId, message) =>
              engineRef?.markCrawlJobFailed(jobId, message),
            ));
    } catch (error) {
      // Partial-init cleanup: storage (SQLite handle) and scraper agents
      // were already created; release them instead of leaking on failure.
      await storage.close().catch(() => undefined);
      await scraper.close().catch(() => undefined);
      if (browser) await browser.close().catch(() => undefined);
      throw error;
    }

    const engine = new OpenScrapeEngine(
      config,
      storage,
      browser,
      scraper,
      extractor,
      search,
      logger,
      jobRunner,
      webhooks,
      !options.storage,
      options.browser === undefined && browser !== null,
      options.scraper === undefined,
    );
    engineRef = engine;
    return engine;
  }

  private parseScrape(input: ScrapeRequestInput | ScrapeRequest): ScrapeRequest {
    return ScrapeRequestSchema.parse(input) as unknown as ScrapeRequest;
  }

  private async cacheKey(request: ScrapeRequest): Promise<string> {
    return `scrape:v1:${stableHash({
      url: request.url,
      formats: request.formats,
      mode: request.mode,
      render: request.render,
      onlyMainContent: request.onlyMainContent,
      includeLinks: request.includeLinks,
      includeImages: request.includeImages,
      includeMetadata: request.includeMetadata,
      includeStructuredData: request.includeStructuredData,
      maxChars: request.maxChars,
      pdfPages: request.pdfPages,
      chunk: request.chunk,
      mobile: request.mobile,
      scrollToBottom: request.scrollToBottom,
      maxScrolls: request.maxScrolls,
      actions: request.actions,
      waitForSelector: request.waitForSelector,
      waitForTimeout: request.waitForTimeout,
      respectRobotsTxt: request.respectRobotsTxt,
      headers: request.headers,
      locale: request.locale,
      viewport: request.viewport,
    })}`;
  }

  private async trackChange(
    request: ScrapeRequest,
    result: ScrapeResult,
  ): Promise<ChangeTrackingResult> {
    const options =
      typeof request.changeTracking === "object" ? request.changeTracking : {};
    const modes = options.modes ?? ["diff"];
    const maxDiffChars = options.maxDiffChars ?? 20_000;
    const content = result.markdown ?? result.text ?? "";
    const key = `change:v1:${stableHash({
      url: result.finalUrl,
      formats: request.formats,
      mode: request.mode,
      onlyMainContent: request.onlyMainContent,
    })}`;
    const now = new Date().toISOString();
    const currentHash = stableHash(content);
    let previous: { at?: string; hash?: string; content?: string } | undefined;
    try {
      const raw = await this.storage.cacheGet(key);
      if (raw) previous = JSON.parse(raw) as typeof previous;
    } catch (error) {
      this.logger.warn("Change tracking snapshot read failed", {
        url: result.finalUrl,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    const changeStatus = !previous
      ? "new"
      : previous.hash === currentHash
        ? "same"
        : "changed";
    const diff =
      changeStatus === "changed" && modes.includes("diff")
        ? createTextDiff(previous?.content ?? "", content, maxDiffChars)
        : undefined;

    let snapshotStored = false;
    try {
      await this.storage.cacheSet(
        key,
        JSON.stringify({ at: now, hash: currentHash, content }),
        30 * 24 * 60 * 60,
      );
      snapshotStored = true;
    } catch (error) {
      this.logger.warn("Change tracking snapshot write failed", {
        url: result.finalUrl,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    return {
      changeStatus,
      currentScrapedAt: now,
      ...(previous?.at ? { previousScrapeAt: previous.at } : {}),
      ...(diff !== undefined ? { diff } : {}),
      snapshotStored,
      note:
        "Deterministic content comparison only. OpenScrape does not judge whether a change is meaningful.",
    };
  }

  async scrape(input: ScrapeRequestInput | ScrapeRequest): Promise<ScrapeResult> {
    return this.scrapeRequest(this.parseScrape(input));
  }

  async batchScrape(input: BatchScrapeRequestInput): Promise<BatchScrapeResult> {
    const startedAt = Date.now();
    const parsed = BatchScrapeRequestSchema.parse(input);
    const { urls: requestedUrls, concurrency, ...scrapeOptions } = parsed;
    const urls = [...new Set(requestedUrls)];
    const warnings: string[] = [];
    if (urls.length !== requestedUrls.length) {
      warnings.push("Duplicate URLs were de-duplicated.");
    }
    if (urls.length > MAX_BATCH_URLS) {
      throw new OpenScrapeError(
        "VALIDATION_ERROR",
        `Batch scrape accepts at most ${MAX_BATCH_URLS} URLs`,
      );
    }

    const limit = createLimiter(concurrency);
    const items: Array<{ index: number; item: BatchScrapeResult["results"][number] }> = [];
    await Promise.all(
      urls.map((url, index) =>
        limit(async () => {
          try {
            const result = await this.scrape({ ...scrapeOptions, url });
            items.push({ index, item: { url, success: true, result } });
          } catch (error) {
            const normalized = toOpenScrapeError(error);
            items.push({
              index,
              item: {
                url,
                success: false,
                error: {
                  code: normalized.code,
                  message: normalized.expose ? normalized.message : "Internal server error",
                },
              },
            });
          }
        }),
      ),
    );

    const results = items.sort((a, b) => a.index - b.index).map((entry) => entry.item);
    const completed = results.filter((item) => item.success).length;
    return {
      success: completed > 0,
      total: results.length,
      completed,
      failed: results.length - completed,
      results,
      tookMs: Date.now() - startedAt,
      warnings,
      untrusted: true,
    };
  }

  private async scrapeRequest(
    request: ScrapeRequest,
    signal?: AbortSignal,
  ): Promise<ScrapeResult> {
    const ttl = request.cacheTtlSeconds ?? this.config.request.cacheTtlSeconds;
    const cacheable = request.cache && !request.screenshot && ttl > 0;
    let key: string | null = null;

    if (cacheable) {
      key = await this.cacheKey(request);
      try {
        const cached = await this.storage.cacheGet(key);
        if (cached) {
          const result = JSON.parse(cached) as ScrapeResult;
          result.cached = true;
          result.warnings = [...(result.warnings ?? []), "Served from cache."];
          if (request.changeTracking) result.changeTracking = await this.trackChange(request, result);
          return result;
        }
      } catch (error) {
        this.logger.warn("Cache read failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    const result = await this.scraper.scrape(request, signal);

    if (request.changeTracking && result.success) {
      result.changeTracking = await this.trackChange(request, result);
    }

    if (cacheable && key && result.success && !result.screenshot) {
      try {
        await this.storage.cacheSet(key, JSON.stringify(result), ttl);
      } catch (error) {
        this.logger.warn("Cache write failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return result;
  }

  private crawlScrapeRequest(url: string, request: CrawlRequest): ScrapeRequest {
    return {
      url,
      formats: request.formats,
      mode: request.mode,
      render: request.render,
      onlyMainContent: true,
      includeLinks: request.includeLinks,
      includeImages: false,
      includeMetadata: true,
      includeStructuredData: false,
      ...(request.maxCharsPerPage ? { maxChars: request.maxCharsPerPage } : {}),
      timeoutMs: request.timeoutMs,
      mobile: false,
      screenshot: false,
      fullPageScreenshot: false,
      scrollToBottom: false,
      maxScrolls: 5,
      cache: request.useCache,
      respectRobotsTxt: request.respectRobotsTxt,
    };
  }

  async crawl(input: CrawlRequestInput | CrawlRequest): Promise<CrawlJobSummary> {
    const request = CrawlRequestSchema.parse(input) as unknown as CrawlRequest;
    if (request.webhook) this.webhooks.resolveSecret(request.webhook);
    const seeds = resolveSeedUrls(request);
    const now = new Date().toISOString();
    const job: CrawlJob = {
      id: generateId("crawl"),
      status: "queued",
      startUrl: seeds[0]!,
      startUrls: seeds,
      options: request,
      createdAt: now,
      updatedAt: now,
      progress: {
        discovered: seeds.length,
        completed: 0,
        failed: 0,
        skipped: 0,
        queued: seeds.length,
        total: seeds.length,
      },
      pages: [],
      errors: [],
      robotsBlocked: [],
      warnings: [],
      cancelRequested: false,
    };

    await this.storage.createCrawlJob(job);
    try {
      await this.jobRunner.enqueue(job.id);
    } catch (error) {
      job.status = "failed";
      job.error = error instanceof Error ? error.message : String(error);
      job.completedAt = new Date().toISOString();
      job.updatedAt = job.completedAt;
      await this.storage.updateCrawlJob(job);
      if (error instanceof OpenScrapeError && error.code === "RATE_LIMITED") throw error;
      throw new OpenScrapeError("INTERNAL", `Could not enqueue crawl job: ${job.error}`, {
        cause: error,
      });
    }
    this.logger.info("Crawl job queued", { jobId: job.id, seeds: seeds.length });
    return toSummary(job);
  }

  // oxlint-disable-next-line -- live via the lazily-bound queue handler in create() (engineRef.processCrawlJob); oxlint cannot see the closure call.
  private async processCrawlJob(jobId: string): Promise<void> {
    // Atomically claim the job so concurrent workers cannot process it twice.
    const job = await this.storage.claimCrawlJob(jobId);
    if (!job) {
      this.logger.debug("Crawl job was already claimed, cancelled or finished", { jobId });
      return;
    }

    const controller = new AbortController();
    this.controllers.set(jobId, controller);

    let writeChain: Promise<void> = Promise.resolve();
    let lastProgressWrite = 0;
    const save = (): Promise<void> => {
      job.updatedAt = new Date().toISOString();
      writeChain = writeChain
        .then(() => this.storage.updateCrawlJob(job))
        .catch((error) => {
          this.logger.error("Failed to persist crawl job", {
            jobId,
            error: error instanceof Error ? error.message : String(error),
          });
        });
      return writeChain;
    };

    const webhook = job.options.webhook;
    const deliver = async (event: CrawlWebhookEvent, data: unknown): Promise<void> => {
      if (!webhook) return;
      try {
        const delivery = await this.webhooks.deliver(job, webhook, event, data);
        if (delivery) {
          job.webhookDeliveries ??= [];
          job.webhookDeliveries.push(delivery);
          await save();
        }
      } catch (error) {
        this.logger.warn("Webhook delivery failed", {
          jobId,
          event,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    };

    // Cross-process cancellation: poll persisted state and mirror the flag into
    // the local job before aborting, so the next full-job save cannot clear it.
    const cancelPoll = setInterval(() => {
      void (async () => {
        try {
          const latest = await this.storage.getCrawlJob(jobId);
          if (latest?.cancelRequested) {
            job.cancelRequested = true;
            if (!controller.signal.aborted) {
              controller.abort(new OpenScrapeError("CANCELLED", "Crawl cancelled by user"));
            }
          }
        } catch {
          // transient storage errors are ignored for cancellation polling
        }
      })();
    }, 1500);
    cancelPoll.unref?.();

    const fetchDocument: DocumentFetcher = (url, options) =>
      this.scraper.fetchDocument(url, options);

    try {
      await deliver("crawl.started", { urls: job.startUrls });
      const outcome = await crawlSite(job.options, {
        scrapePage: (url, request, signal) =>
          this.scrapeRequest(this.crawlScrapeRequest(url, request), signal),
        fetchDocument,
        signal: controller.signal,
        perDomainConcurrency: this.config.crawl.perDomainConcurrency,
        logger: this.logger,
        onPage: async (page) => {
          job.pages.push(page);
          await save();
          await deliver("crawl.page", [page]);
        },
        onProgress: (progress) => {
          job.progress = progress;
          const now = Date.now();
          if (now - lastProgressWrite > 500) {
            lastProgressWrite = now;
            void save();
          }
        },
      });

      job.pages = outcome.pages;
      job.errors = outcome.errors;
      job.robotsBlocked = outcome.robotsBlocked;
      job.warnings = outcome.warnings;
      job.progress = outcome.progress;
      job.status = outcome.status;
      job.completedAt = new Date().toISOString();
    } catch (error) {
      const cancelled =
        (isOpenScrapeError(error) && error.code === "CANCELLED") ||
        controller.signal.aborted;
      if (cancelled) job.cancelRequested = true;
      job.status = cancelled ? "cancelled" : "failed";
      job.error = error instanceof Error ? error.message : String(error);
      job.completedAt = new Date().toISOString();
      this.logger.error("Crawl job failed", { jobId, error: job.error });
    } finally {
      clearInterval(cancelPoll);
      this.controllers.delete(jobId);
      // Re-read once before the final write: a cancellation may have landed
      // after the last poll, and it must win over stale in-memory state.
      try {
        const latest = await this.storage.getCrawlJob(jobId);
        if (latest?.cancelRequested) {
          job.cancelRequested = true;
          if (job.status === "running" || job.status === "queued") {
            job.status = "cancelled";
            job.completedAt = job.completedAt ?? new Date().toISOString();
          }
        }
      } catch {
        // best-effort merge; proceed with the local state
      }
      await save();
      await deliver("crawl.completed", {
        status: job.status,
        pages: job.pages.length,
        errors: job.errors.length,
        ...(job.error ? { error: job.error } : {}),
      });
      this.logger.info("Crawl job finished", { jobId, status: job.status });
    }
  }

  async getCrawlJob(id: string): Promise<CrawlJob> {
    const job = await this.storage.getCrawlJob(id);
    if (!job) {
      throw new OpenScrapeError("CRAWL_NOT_FOUND", `Crawl job not found: ${id}`);
    }
    return job;
  }

  /** Marks a non-terminal job failed, e.g. after a queue-level worker failure. */
  async markCrawlJobFailed(id: string, message: string): Promise<void> {
    const job = await this.storage.getCrawlJob(id);
    if (!job) return;
    if (["completed", "failed", "cancelled"].includes(job.status)) return;
    job.status = "failed";
    job.error = message;
    job.completedAt = new Date().toISOString();
    job.updatedAt = job.completedAt;
    await this.storage.updateCrawlJob(job);
    this.logger.error("Crawl job marked failed by queue", { jobId: id, error: message });
  }

  async getCrawlStatus(
    id: string,
    options: { page?: number; pageSize?: number; includeContent?: boolean } = {},
  ): Promise<CrawlStatusResult> {
    const job = await this.getCrawlJob(id);
    const pageSize = clamp(options.pageSize ?? 20, 1, 100);
    const totalPages = Math.max(1, Math.ceil(job.pages.length / pageSize));
    const page = clamp(options.page ?? 1, 1, totalPages);
    const start = (page - 1) * pageSize;
    const includeContent = options.includeContent ?? false;
    const pages = job.pages.slice(start, start + pageSize).map((item) => {
      if (includeContent) return item;
      const { markdown, text, links, ...rest } = item;
      void markdown;
      void text;
      void links;
      return rest;
    });

    return {
      ...toSummary(job),
      pages,
      errors: job.errors,
      ...(job.robotsBlocked && job.robotsBlocked.length > 0
        ? { robotsBlocked: job.robotsBlocked }
        : {}),
      ...(job.webhookDeliveries ? { webhookDeliveries: job.webhookDeliveries } : {}),
      ...(job.warnings ? { warnings: job.warnings } : {}),
      page,
      pageSize,
      totalPages,
    };
  }

  async listCrawlJobs(limit = 20): Promise<CrawlJobSummary[]> {
    return this.storage.listCrawlJobs(clamp(limit, 1, 100));
  }

  async getCrawlErrors(id: string): Promise<CrawlErrorsResult> {
    const job = await this.getCrawlJob(id);
    return {
      success: true,
      id: job.id,
      status: job.status,
      errors: job.errors.map((entry) => ({
        url: entry.url,
        error: entry.error,
      })),
      robotsBlocked: job.robotsBlocked ?? [],
      total: job.errors.length + (job.robotsBlocked?.length ?? 0),
      untrusted: false,
    };
  }

  async cancelCrawl(id: string): Promise<CrawlJobSummary> {
    const job = await this.getCrawlJob(id);
    if (["completed", "failed", "cancelled"].includes(job.status)) {
      return toSummary(job);
    }
    job.cancelRequested = true;
    job.updatedAt = new Date().toISOString();
    if (job.status === "queued") {
      job.status = "cancelled";
      job.completedAt = job.updatedAt;
    }
    await this.storage.updateCrawlJob(job);
    this.controllers.get(id)?.abort(new OpenScrapeError("CANCELLED", "Crawl cancelled by user"));
    this.logger.info("Crawl cancellation requested", { jobId: id });
    return toSummary(job);
  }

  async map(input: MapRequestInput): Promise<MapResult> {
    const request = MapRequestSchema.parse(input);
    const controller = new AbortController();
    const controllerKey = generateId("map");
    this.controllers.set(controllerKey, controller);

    try {
      return await mapSite(request, {
        fetchLinks: async (url, signal) => {
          const result = await this.scrapeRequest(
            {
              url,
              formats: ["text"],
              mode: "clean",
              render: "auto",
              onlyMainContent: true,
              includeLinks: true,
              includeImages: false,
              includeMetadata: true,
              includeStructuredData: false,
              maxChars: 2000,
              timeoutMs: request.timeoutMs,
              mobile: false,
              screenshot: false,
              fullPageScreenshot: false,
              scrollToBottom: false,
              maxScrolls: 5,
              cache: true,
              respectRobotsTxt: this.config.request.respectRobotsTxt,
            },
            signal,
          );
          return {
            finalUrl: result.finalUrl,
            title: result.title,
            statusCode: result.statusCode,
            success: result.success,
            links: result.links ?? [],
          };
        },
        fetchDocument: (url, options) => this.scraper.fetchDocument(url, options),
        signal: controller.signal,
        logger: this.logger,
        concurrency: 5,
      });
    } finally {
      this.controllers.delete(controllerKey);
    }
  }

  async search(input: SearchRequestInput): Promise<SearchResult> {
    const request = SearchRequestSchema.parse(input);
    const result = await this.searchService.search(request);
    if (!request.scrapeOptions) return result;

    const selected = result.results.slice(0, request.scrapeLimit);
    if (selected.length < result.results.length) {
      result.warnings.push(
        `Only the first ${selected.length} of ${result.results.length} search results were scraped (scrapeLimit=${request.scrapeLimit}).`,
      );
    }

    const limit = createLimiter(2);
    await Promise.all(
      selected.map((item) =>
        limit(async () => {
          try {
            item.scraped = await this.scrape({ ...request.scrapeOptions, url: item.url });
          } catch (error) {
            const normalized = toOpenScrapeError(error);
            result.warnings.push(
              `Failed to scrape search result ${item.url}: ${
                normalized.expose ? normalized.message : "internal error"
              }`,
            );
          }
        }),
      ),
    );

    return result;
  }

  async extract(input: ExtractRequestInput): Promise<ExtractResult> {
    const startedAt = Date.now();
    const request = ExtractRequestSchema.parse(input);
    const urls = [...new Set([...(request.url ? [request.url] : []), ...(request.urls ?? [])])];
    if (urls.length === 0) {
      throw new OpenScrapeError("VALIDATION_ERROR", "Extraction requires at least one URL");
    }
    if (request.entity && (request.schema || request.prompt || request.mode === "llm")) {
      throw new OpenScrapeError(
        "VALIDATION_ERROR",
        "entity cannot be combined with schema/prompt or mode=llm; use one extraction mode",
      );
    }
    if (request.mode === "llm" && !this.extractor.llmConfigured) {
      throw new OpenScrapeError("LLM_ERROR", "LLM extraction requested but no provider is configured");
    }

    const selected = urls.slice(0, request.maxPages);
    const limit = createLimiter(3);
    const collected: Array<{ index: number; result: ExtractPageResult }> = [];
    const aggregateWarnings: string[] = [];
    if (selected.length < urls.length) {
      aggregateWarnings.push(
        `Only the first ${selected.length} of ${urls.length} URLs were extracted (maxPages=${request.maxPages}).`,
      );
    }

    const run = async (url: string, index: number): Promise<void> => {
      try {
        const page = await this.scrapeRequest({
          url,
          formats: ["markdown", "html"],
          mode: "clean",
          render: "auto",
          onlyMainContent: true,
          includeLinks: false,
          includeImages: false,
          includeMetadata: true,
          includeStructuredData: true,
          timeoutMs: request.timeoutMs,
          mobile: false,
          screenshot: false,
          fullPageScreenshot: false,
          scrollToBottom: false,
          maxScrolls: 5,
          cache: true,
          respectRobotsTxt: this.config.request.respectRobotsTxt,
        });

        const extraction = request.entity
          ? await (async () => {
              const kind =
                request.entity === "job_posting" ? "jobPosting" : request.entity!;
              const { entities, warnings } = extractEntities(
                {
                  html: page.html ?? "",
                  structuredData: page.structuredData ?? [],
                  metadata: page.metadata as Record<string, unknown>,
                  title: page.title,
                  cleanText: page.text,
                  headings: page.headings,
                  canonicalUrl: page.finalUrl,
                  baseUrl: page.finalUrl,
                },
                kind,
              );
              return { data: entities, method: "json-ld" as const, warnings };
            })()
          : await this.extractor.extract({
              url: page.finalUrl,
              html: page.html,
              markdown: page.markdown,
              text: page.text,
              title: page.title,
              description: page.description,
              metadata: page.metadata as Record<string, unknown>,
              structuredData: page.structuredData,
              headings: page.headings,
              prompt: request.prompt,
              schema: request.schema,
              mode: request.mode,
            });
        collected.push({
          index,
          result: {
            url: page.finalUrl,
            success: page.success,
            data: extraction.data,
            method: extraction.method,
            warnings: extraction.warnings,
          },
        });
        aggregateWarnings.push(...extraction.warnings.map((warning) => `${url}: ${warning}`));
      } catch (error) {
        const normalized = toOpenScrapeError(error);
        collected.push({
          index,
          result: {
            url,
            success: false,
            // Same expose-gating as batchScrape/search: internal errors
            // must not leak raw provider/parser text to callers.
            error: normalized.expose ? normalized.message : "Internal server error",
            method: "none",
            warnings: [],
          },
        });
      }
    };

    await Promise.all(selected.map((url, index) => limit(() => run(url, index))));
    const results = collected.sort((a, b) => a.index - b.index).map((entry) => entry.result);

    const methods = new Set(results.filter((item) => item.success).map((item) => item.method));
    const method: ExtractMethod =
      methods.size === 0
        ? "none"
        : methods.size === 1
          ? ([...methods][0] as ExtractMethod)
          : "hybrid";
    const llmUsed = results.some((item) => item.success && item.method === "llm");

    return {
      success: results.some((item) => item.success),
      results,
      ...(request.schema ? { schema: request.schema } : {}),
      ...(request.prompt ? { prompt: request.prompt } : {}),
      ...(request.entity ? { entity: request.entity } : {}),
      method,
      llmUsed,
      tookMs: Date.now() - startedAt,
      warnings: aggregateWarnings,
      untrusted: true,
    };
  }

  async browserAction(input: BrowserActionRequestInput): Promise<ScrapeResult> {
    const request = BrowserActionRequestSchema.parse(input);
    if (!this.browser) {
      throw new OpenScrapeError(
        "BROWSER_UNAVAILABLE",
        "Browser actions require browser rendering to be enabled",
      );
    }
    const scrapeRequest = ScrapeRequestSchema.parse({
      ...request,
      render: "browser",
      onlyMainContent: true,
      includeLinks: true,
      includeImages: false,
      includeMetadata: true,
      includeStructuredData: false,
      cache: false,
      mobile: false,
      fullPageScreenshot: request.fullPageScreenshot,
    }) as unknown as ScrapeRequest;
    return this.scrapeRequest(scrapeRequest);
  }

  async takeScreenshot(input: ScreenshotRequestInput): Promise<ScreenshotResponse> {
    const request = ScreenshotRequestSchema.parse(input);
    if (!this.browser) {
      throw new OpenScrapeError(
        "BROWSER_UNAVAILABLE",
        "Screenshots require browser rendering to be enabled",
      );
    }
    const scrapeRequest = ScrapeRequestSchema.parse({
      url: request.url,
      formats: ["text"],
      mode: "clean",
      render: "browser",
      onlyMainContent: true,
      includeLinks: false,
      includeImages: false,
      includeMetadata: true,
      includeStructuredData: false,
      timeoutMs: request.timeoutMs,
      waitForSelector: request.waitForSelector,
      waitForTimeout: request.waitForTimeout,
      mobile: false,
      screenshot: true,
      fullPageScreenshot: request.fullPage,
      scrollToBottom: false,
      maxScrolls: 5,
      cache: false,
      respectRobotsTxt: request.respectRobotsTxt,
      viewport: { width: request.width, height: request.height },
    }) as unknown as ScrapeRequest;

    const result = await this.scrapeRequest(scrapeRequest);
    if (!result.screenshot) {
      throw new OpenScrapeError("RENDER_ERROR", "Screenshot was not produced");
    }
    return {
      success: true,
      url: result.url,
      finalUrl: result.finalUrl,
      statusCode: result.statusCode,
      screenshot: result.screenshot,
      tookMs: result.tookMs,
      warnings: result.warnings,
      untrusted: true,
    };
  }

  async getLinks(input: LinksRequestInput): Promise<LinksResult> {
    const startedAt = Date.now();
    const request = LinksRequestSchema.parse(input);
    const result = await this.scrapeRequest(
      ScrapeRequestSchema.parse({
        url: request.url,
        formats: ["text"],
        mode: "clean",
        render: request.render,
        onlyMainContent: true,
        includeLinks: true,
        includeImages: false,
        includeMetadata: true,
        includeStructuredData: false,
        timeoutMs: request.timeoutMs,
        mobile: false,
        screenshot: false,
        fullPageScreenshot: false,
        scrollToBottom: false,
        maxScrolls: 5,
        cache: true,
        respectRobotsTxt: request.respectRobotsTxt,
      }) as unknown as ScrapeRequest,
    );
    const allLinks = result.links ?? [];
    const links = request.includeExternal
      ? allLinks
      : allLinks.filter((link) => link.internal);
    return {
      success: result.success,
      url: request.url,
      finalUrl: result.finalUrl,
      total: links.length,
      internal: links.filter((link) => link.internal).length,
      external: links.filter((link) => !link.internal).length,
      links,
      tookMs: Date.now() - startedAt,
      untrusted: true,
    };
  }

  async health(): Promise<HealthResult> {
    return {
      status: "ok",
      version: this.config.version,
      uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000),
      storage: this.storage.name,
      browser: {
        available: Boolean(this.browser),
        ...(this.browser ? { engine: "playwright" } : {}),
      },
      features: {
        httpScraping: true,
        browserRendering: Boolean(this.browser),
        crawling: true,
        mapping: true,
        search: true,
        structuredExtraction: true,
        llmExtraction: this.extractor.llmConfigured,
        redisQueue: this.jobRunner.name === "redis",
        caching: true,
      },
    };
  }

  async capabilities(): Promise<CapabilitiesResult> {
    const health = await this.health();
    // Registry-backed descriptors (Phase 2) — identical ids/fields to the
    // historical hand-built list. The legacy "llm" entry is appended below
    // to preserve the wire contract exactly.
    // Wire contract (unchanged): storage, queue, browser, search×5, llm.
    // The registry's internal "extraction" descriptor is not projected
    // here — capabilities() consumers see the historical kind set.
    const byKind = new Map(this.providers.descriptors().map((d) => [`${d.kind}:${d.id}`, d]));
    const historicalOrder: Array<[string, string]> = [
      ["storage", this.storage.name],
      ["queue", this.jobRunner.name],
      ["browser", "playwright"],
      ["search", "duckduckgo"],
      ["search", "searxng"],
      ["search", "brave"],
      ["search", "tavily"],
      ["search", "mock"],
    ];
    const providers: ProviderCapability[] = historicalOrder.flatMap(([kind, id]) => {
      const d = byKind.get(`${kind}:${id}`);
      return d
        ? [
            {
              id: d.id,
              kind: d.kind as ProviderCapability["kind"],
              available: d.available,
              requires: d.requires ?? [],
              ...(d.detail ? { detail: d.detail } : {}),
            } as ProviderCapability,
          ]
        : [];
    });
    providers.push({
      id: this.config.llm.provider === "none" ? "none" : this.config.llm.provider,
      kind: "llm",
      available: this.extractor.llmConfigured,
      requires: ["OPENSCRAPE_LLM_PROVIDER", "OPENSCRAPE_LLM_BASE_URL"],
    });


    return {
      name: "OpenScrape",
      version: this.config.version,
      apiVersion: "v1",
      features: {
        ...health.features,
        batchScrape: true,
        changeTracking: true,
        searchScrapeOptions: true,
        crawlErrors: true,
        webhooks: true,
        schedules: false,
        firecrawlV2Compat: false,
      },
      providers,
      formats: ["markdown", "html", "text", "json"],
      modes: ["full", "clean", "compact", "structured"],
      renderModes: ["auto", "http", "browser"],
      limits: {
        maxBatchUrls: MAX_BATCH_URLS,
        maxCrawlLimit: this.config.crawl.maxLimit,
        maxSearchLimit: 20,
        maxResponseBytes: this.config.request.maxBytes,
        maxRedirects: this.config.request.maxRedirects,
      },
    };
  }

  async readiness(): Promise<ReadinessResult> {
    const checks: ReadinessResult["checks"] = [];

    try {
      await this.storage.listCrawlJobs(1);
      checks.push({ name: "storage", ok: true, detail: this.storage.name });
    } catch {
      // Generic detail only: /ready is unauthenticated by design (infra
      // probes), so raw error text (paths, DSNs) must not leak here.
      checks.push({ name: "storage", ok: false, detail: "unavailable" });
    }

    try {
      await this.jobRunner.ping?.();
      checks.push({ name: "queue", ok: true, detail: this.jobRunner.name });
    } catch {
      checks.push({ name: "queue", ok: false, detail: "unavailable" });
    }

    checks.push({
      name: "browser",
      ok: Boolean(this.browser) || !this.config.browser.enabled,
      detail: this.browser ? "playwright" : this.config.browser.enabled ? "unavailable" : "disabled",
    });

    return {
      status: checks.every((check) => check.ok) ? "ready" : "degraded",
      version: this.config.version,
      checks,
    };
  }

  /**
   * Reconciles persisted crawl jobs at startup.
   *
   * `queued` jobs are enqueued again (idempotent for Redis because BullMQ
   * de-duplicates by job id). For the in-process queue, every `running` job
   * belonged to a process that died, so it cannot be resumed and is marked
   * failed. With Redis, another instance may still own a running job, so only
   * jobs that have not been updated for `staleRunningMs` are failed.
   */
  async recoverCrawls(options: { staleRunningMs?: number } = {}): Promise<{
    requeued: number;
    failed: number;
    skipped: boolean;
  }> {
    const staleRunningMs = Math.max(
      60_000,
      options.staleRunningMs ?? (this.jobRunner.name === "local" ? 0 : 2 * 60 * 60 * 1000),
    );
    const summaries = await this.storage.listCrawlJobs(1000);
    let requeued = 0;
    let failed = 0;
    for (const summary of summaries) {
      if (summary.status === "queued") {
        try {
          await this.jobRunner.enqueue(summary.id);
          requeued += 1;
        } catch (error) {
          this.logger.warn("Could not requeue crawl job after restart", {
            jobId: summary.id,
            error: error instanceof Error ? error.message : String(error),
          });
        }
        continue;
      }
      if (summary.status === "running") {
        if (this.jobRunner.name !== "local") {
          const updated = Date.parse(summary.updatedAt);
          if (Number.isFinite(updated) && Date.now() - updated < staleRunningMs) continue;
        }
        const job = await this.storage.getCrawlJob(summary.id);
        if (!job || job.status !== "running") continue;
        job.status = "failed";
        job.error =
          "Crawl was interrupted by a server restart. Start a new crawl to retry.";
        job.completedAt = new Date().toISOString();
        job.updatedAt = job.completedAt;
        await this.storage.updateCrawlJob(job);
        failed += 1;
      }
    }
    if (requeued > 0 || failed > 0) {
      this.logger.info("Recovered persisted crawl jobs", { requeued, failed });
    }
    return { requeued, failed, skipped: false };
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    for (const controller of this.controllers.values()) {
      controller.abort(new OpenScrapeError("CANCELLED", "Server shutting down"));
    }
    this.controllers.clear();
    await this.jobRunner.close().catch(() => undefined);
    if (this.ownsBrowser && this.browser) await this.browser.close().catch(() => undefined);
    if (this.ownsScraper) await this.scraper.close().catch(() => undefined);
    if (this.ownsStorage) await this.storage.close().catch(() => undefined);
  }
}

export async function createEngine(
  options: OpenScrapeEngineOptions = {},
): Promise<OpenScrapeEngine> {
  return OpenScrapeEngine.create(options);
}

export type {
  BrowserActionRequestInput,
  CrawlRequestInput,
  ExtractRequestInput,
  MapRequestInput,
  ScrapeRequestInput,
  ScreenshotRequestInput,
  SearchRequestInput,
} from "@openscrape/shared";
