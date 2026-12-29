import type { BrowserManager } from "@openscrape/browser";
import {
  OpenScrapeError,
  chunkContent,
  estimateTokens,
  noopLogger,
  normalizeUrl,
  sanitizeText,
  truncateContent,
  validateUrlForFetch,
  type Logger,
  type OutputFormat,
  type ScrapeDiagnostics,
  type ScrapeRequest,
  type ScrapeResult,
  type ScreenshotResult,
  type StructuredDataEntry,
  type UrlSecurityOptions,
} from "@openscrape/shared";
import { SafeHttpClient, looksLikeHtml, type HttpFetchOptions, type HttpFetchResult } from "./http.js";
import {
  compactMarkdown,
  ensureTitleInMarkdown,
  extractHtml,
  needsBrowserRendering,
  type HtmlExtraction,
} from "./html.js";
import { RobotsManager } from "./robots.js";
import { extractPdfText } from "./pdf.js";

export interface ScraperServiceOptions {
  userAgent: string;
  timeoutMs: number;
  maxBytes?: number;
  maxRedirects: number;
  allowPrivateNetwork: boolean;
  allowedPorts: number[];
  allowedHosts: string[];
  browser?: BrowserManager;
  logger?: Logger;
  minContentChars?: number;
  pdfMaxPages?: number;
  pdfMaxChars?: number;
  pdfTimeoutMs?: number;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}



function rawMarkdown(body: string, contentType: string): string {
  const normalized = contentType.split(";")[0]!.trim().toLowerCase();
  if (normalized.includes("json")) {
    try {
      return `\`\`\`json\n${JSON.stringify(JSON.parse(body), null, 2)}\n\`\`\``;
    } catch {
      return `\`\`\`json\n${body}\n\`\`\``;
    }
  }
  if (normalized.includes("xml")) {
    return `\`\`\`xml\n${body}\n\`\`\``;
  }
  return body;
}

export class ScraperService {
  readonly http: SafeHttpClient;
  readonly robots: RobotsManager;
  private readonly logger: Logger;
  private readonly security: UrlSecurityOptions;
  private readonly minContentChars: number;
  private readonly pdfMaxPages: number;
  private readonly pdfMaxChars: number;
  private readonly pdfTimeoutMs: number;

  constructor(private readonly options: ScraperServiceOptions) {
    this.logger = options.logger?.child({ component: "scraper" }) ?? noopLogger;
    this.security = {
      allowPrivateNetwork: options.allowPrivateNetwork,
      allowedPorts: options.allowedPorts,
      allowedHosts: options.allowedHosts,
    };
    const defaults: HttpFetchOptions = {
      timeoutMs: options.timeoutMs,
      maxBytes: options.maxBytes ?? 10 * 1024 * 1024,
      maxRedirects: options.maxRedirects,
      userAgent: options.userAgent,
      security: this.security,
      logger: this.logger,
    };
    this.http = new SafeHttpClient(defaults);
    this.robots = new RobotsManager(this.http, {
      userAgent: options.userAgent,
      timeoutMs: options.timeoutMs,
      allowPrivateNetwork: options.allowPrivateNetwork,
      logger: this.logger,
    });
    this.minContentChars = options.minContentChars ?? 250;
    this.pdfMaxPages = options.pdfMaxPages ?? 200;
    this.pdfMaxChars = options.pdfMaxChars ?? 2_000_000;
    this.pdfTimeoutMs = options.pdfTimeoutMs ?? 15_000;
  }

  async fetchDocument(
    url: string,
    options: { timeoutMs?: number; signal?: AbortSignal; accept?: string; maxBytes?: number } = {},
  ): Promise<HttpFetchResult> {
    return this.http.fetchPage(url, {
      timeoutMs: options.timeoutMs ?? this.options.timeoutMs,
      signal: options.signal,
      accept: options.accept,
      maxBytes: options.maxBytes,
    });
  }

  async checkRobots(url: string): Promise<boolean> {
    return this.robots.isAllowed(url);
  }

  private ensureSuccessForStatus(result: ScrapeResult, warnings: string[]): void {
    if (result.statusCode && result.statusCode >= 400) {
      warnings.push(`Target returned HTTP ${result.statusCode}.`);
      result.success = false;
    } else {
      result.success = true;
    }
  }

  async scrape(request: ScrapeRequest, signal?: AbortSignal): Promise<ScrapeResult> {
    const startedAt = Date.now();
    const warnings: string[] = [];
    const formats = new Set<OutputFormat>(request.formats);
    const respectRobots = request.respectRobotsTxt;

    if (respectRobots) {
      await this.robots.assertAllowed(request.url);
    }

    const browserAvailable = Boolean(this.options.browser);
    if (request.render === "browser" && !browserAvailable) {
      throw new OpenScrapeError(
        "BROWSER_UNAVAILABLE",
        "Browser rendering was requested but the browser is not configured",
      );
    }
    if (request.screenshot && !browserAvailable) {
      warnings.push("Screenshot requested but browser rendering is unavailable; screenshot skipped.");
    }

    let httpResult: HttpFetchResult | null = null;
    let httpError: unknown = null;

    if (request.render !== "browser") {
      try {
        httpResult = await this.http.fetchPage(request.url, {
          timeoutMs: request.timeoutMs,
          headers: request.headers,
          signal,
        });
      } catch (error) {
        httpError = error;
      }
    }

    let html: string | null = null;
    let finalUrl = httpResult?.finalUrl ?? request.url;
    let statusCode = httpResult?.statusCode;
    let contentType = httpResult?.contentType ?? "text/html";
    let engine: "http" | "browser" = "http";
    let screenshot: ScreenshotResult | undefined;
    let browserDiagnostics: ScrapeDiagnostics | undefined;
    let httpExtraction: HtmlExtraction | null = null;

    if (httpResult) {
      // Robots.txt is evaluated for the requested URL before the fetch, but a
      // redirect can land on a disallowed path. Re-check the final URL.
      if (respectRobots) {
        await this.robots.assertAllowed(httpResult.finalUrl);
      }
      const normalizedType = httpResult.contentType.split(";")[0]!.trim().toLowerCase();
      const isPdf =
        normalizedType === "application/pdf" ||
        httpResult.bodyBuffer.subarray(0, 5).toString("latin1") === "%PDF-";
      if (isPdf) {
        const pdf = await extractPdfText(httpResult.bodyBuffer, {
          maxPages: this.pdfMaxPages,
          maxChars: this.pdfMaxChars,
          maxParseMs: this.pdfTimeoutMs,
          pageRanges: request.pdfPages,
        });
        warnings.push(...pdf.warnings);
        let markdown = pdf.text;
        let text = pdf.text;
        const originalContentLength = markdown.length;
        let truncated = pdf.truncated;
        let truncatedAt: number | undefined;
        if (request.maxChars) {
          const truncatedMarkdown = truncateContent(markdown, request.maxChars);
          markdown = truncatedMarkdown.text;
          text = truncateContent(text, request.maxChars).text;
          truncated = truncatedMarkdown.truncated;
          if (truncated) {
            truncatedAt = request.maxChars;
            warnings.push(
              `Content was truncated to ${request.maxChars} characters; originalContentLength reports the full size.`,
            );
          }
        }
        const html = `<pre>${escapeHtml(text)}</pre>`;
        const metadata: Record<string, unknown> = {
          ...pdf.metadata,
          statusCode: httpResult.statusCode,
          contentType: httpResult.contentType,
        };
        const title =
          typeof pdf.metadata.title === "string" ? pdf.metadata.title : undefined;
        const author =
          typeof pdf.metadata.author === "string" ? pdf.metadata.author : undefined;
        const description =
          typeof pdf.metadata.description === "string"
            ? pdf.metadata.description
            : undefined;
        const jsonOutput: Record<string, unknown> = {
          url: httpResult.finalUrl,
          requestedUrl: request.url,
          contentType: httpResult.contentType,
          title,
          author,
          description,
          pages: pdf.pages,
          extractedPages: pdf.extractedPages,
          selectedPages: pdf.selectedPages,
          scannedLikely: pdf.scannedLikely,
          metadata: pdf.metadata,
          content: markdown,
          text,
        };
        const result: ScrapeResult = {
          success: false,
          url: request.url,
          finalUrl: httpResult.finalUrl,
          statusCode: httpResult.statusCode,
          contentType: httpResult.contentType,
          ...(httpResult.redirects.length > 0 ? { redirects: httpResult.redirects } : {}),
          engine: "http",
          requestedRender: request.render,
          mode: request.mode,
          ...(request.includeMetadata !== false
            ? {
                ...(title ? { title } : {}),
                ...(description ? { description } : {}),
                ...(author ? { author } : {}),
              }
            : {}),
          metadata,
          ...(formats.has("markdown") ? { markdown } : {}),
          ...(formats.has("text") ? { text } : {}),
          ...(formats.has("html") ? { html } : {}),
          ...(formats.has("json") || request.mode === "structured"
            ? { json: jsonOutput }
            : {}),
          truncated,
          ...(truncatedAt ? { truncatedAt } : {}),
          originalContentLength,
          contentLength: markdown.length,
          tokenEstimate: estimateTokens(markdown),
          tookMs: Date.now() - startedAt,
          cached: false,
          warnings,
          untrusted: true,
        };
        if (request.chunk) {
          result.chunks = chunkContent(markdown, request.chunk.maxChars, request.chunk.overlap);
        }
        this.ensureSuccessForStatus(result, warnings);
        this.logger.debug("PDF scrape complete", {
          url: request.url,
          pages: pdf.pages,
          tookMs: result.tookMs,
        });
        return result;
      }

      const isHtml =
        normalizedType === "text/html" ||
        normalizedType === "application/xhtml+xml" ||
        normalizedType === "" ||
        (["text/plain", "text/markdown", "application/octet-stream"].includes(normalizedType) &&
          looksLikeHtml(httpResult.bodyBuffer));
      if (isHtml) {
        html = httpResult.body;
        try {
          httpExtraction = extractHtml(html, finalUrl, {
            includeImages: request.includeImages,
          });
        } catch (error) {
          warnings.push(
            `HTML extraction failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    }

    const autoNeedsBrowser =
      request.render === "auto" &&
      (httpResult === null ||
        (html !== null &&
          httpExtraction !== null &&
          needsBrowserRendering(httpExtraction, html, this.minContentChars)));

    const needBrowser =
      Boolean(this.options.browser) &&
      (request.render === "browser" || autoNeedsBrowser || request.screenshot);

    if (needBrowser && this.options.browser) {
      // Validate the top-level URL before handing it to the browser. The browser
      // additionally validates every subresource host.
      await validateUrlForFetch(request.url, this.security);
      try {
        const rendered = await this.options.browser.render({
          url: request.url,
          timeoutMs: request.timeoutMs,
          waitForSelector: request.waitForSelector,
          waitForTimeout: request.waitForTimeout,
          actions: request.actions,
          mobile: request.mobile,
          locale: request.locale,
          scrollToBottom: request.scrollToBottom,
          maxScrolls: request.maxScrolls,
          scrollDelayMs: request.scrollDelayMs,
          screenshot: request.screenshot,
          fullPageScreenshot: request.fullPageScreenshot,
          viewport: request.viewport,
          signal,
          maxHtmlChars: this.options.maxBytes,
        });
        html = rendered.html;
        finalUrl = rendered.finalUrl;
        statusCode = rendered.statusCode;
        contentType = "text/html; charset=utf-8";
        if (respectRobots) {
          await this.robots.assertAllowed(rendered.finalUrl);
        }
        engine = "browser";
        screenshot = rendered.screenshot;
        browserDiagnostics = rendered.diagnostics;
        if (rendered.actionLog.length > 0) {
          warnings.push(`Browser actions executed: ${rendered.actionLog.join(", ")}`);
        }
        if (request.render === "auto") {
          warnings.push("JavaScript rendering was required; Playwright was used.");
        }
      } catch (error) {
        // A caller cancellation (crawl cancel, shutdown, client disconnect)
        // is never masked by the HTTP fallback below.
        if (signal?.aborted) throw error;
        if (request.render === "auto" && httpResult && html) {
          warnings.push(
            `Browser rendering failed, returning HTTP-rendered content: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        } else if (request.render === "auto" && request.screenshot) {
          warnings.push("Browser screenshot failed; returning HTTP-rendered content.");
        } else {
          throw error;
        }
      }
    }

    if (!html) {
      if (!httpResult) {
        if (httpError) throw httpError;
        throw new OpenScrapeError("FETCH_ERROR", "No content could be fetched");
      }
      // Raw non-HTML content (text/JSON/XML).
      const rawText = httpResult.body;
      let jsonValue: Record<string, unknown> | undefined;
      const normalizedType = httpResult.contentType.split(";")[0]!.trim().toLowerCase();
      if (normalizedType.includes("json")) {
        try {
          const parsed: unknown = JSON.parse(rawText);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            jsonValue = parsed as Record<string, unknown>;
          } else {
            jsonValue = { value: parsed };
          }
        } catch {
          warnings.push("Content-Type declared JSON but the body was not valid JSON.");
        }
      }

      let markdown = rawMarkdown(rawText, httpResult.contentType);
      let text = sanitizeText(rawText);
      let truncated = false;
      let truncatedAt: number | undefined;
      const originalContentLength = markdown.length;
      if (request.maxChars) {
        const truncatedMarkdown = truncateContent(markdown, request.maxChars);
        markdown = truncatedMarkdown.text;
        const truncatedText = truncateContent(text, request.maxChars);
        text = truncatedText.text;
        truncated = truncatedMarkdown.truncated || truncatedText.truncated;
        if (truncated) {
          truncatedAt = request.maxChars;
          warnings.push("Content was truncated to respect maxChars; full length is reported.");
        }
      }

      const result: ScrapeResult = {
        success: false,
        url: request.url,
        finalUrl: httpResult.finalUrl,
        statusCode: httpResult.statusCode,
        contentType: httpResult.contentType,
        ...(httpResult.redirects.length > 0 ? { redirects: httpResult.redirects } : {}),
        engine: "http",
        requestedRender: request.render,
        mode: request.mode,
        metadata: {
          statusCode: httpResult.statusCode,
          contentType: httpResult.contentType,
        },
        ...(formats.has("markdown") ? { markdown } : {}),
        ...(formats.has("text") ? { text } : {}),
        ...(formats.has("html") ? { html: rawText } : {}),
        ...(jsonValue && (formats.has("json") || request.mode === "structured")
          ? { json: jsonValue }
          : {}),
        truncated,
        ...(truncatedAt ? { truncatedAt } : {}),
        originalContentLength,
        contentLength: markdown.length,
        tokenEstimate: estimateTokens(markdown),
        tookMs: Date.now() - startedAt,
        cached: false,
        warnings,
        untrusted: true,
      };
      if (request.chunk) {
        result.chunks = chunkContent(
          markdown,
          request.chunk.maxChars,
          request.chunk.overlap,
        );
      }
      this.ensureSuccessForStatus(result, warnings);
      return result;
    }

    const useFull = request.mode === "full" || request.onlyMainContent === false;
    let extraction: ReturnType<typeof extractHtml>;
    try {
      extraction = extractHtml(html, finalUrl, {
        includeImages: request.includeImages,
        computeFull: useFull,
      });
    } catch (error) {
      // Normalize like the HTTP-path extraction above: raw parser errors
      // must not leak as untyped failures.
      throw new OpenScrapeError(
        "EXTRACTION_ERROR",
        `HTML extraction failed: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
    warnings.push(...extraction.warnings);

    let markdown = useFull ? extraction.fullMarkdown : extraction.cleanMarkdown;
    let text = useFull ? extraction.fullText : extraction.cleanText;
    let contentHtml = useFull ? extraction.fullHtml : extraction.cleanHtml;

    markdown = ensureTitleInMarkdown(markdown, extraction.title);
    if (extraction.title && !text.trim().toLowerCase().includes(extraction.title.toLowerCase())) {
      text = `${extraction.title}\n\n${text}`;
    }

    if (request.mode === "compact") {
      markdown = compactMarkdown(markdown);
      text = text
        .split("\n")
        .map((line) => line.trimEnd())
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    }

    if (!markdown.trim()) {
      warnings.push("No readable main content was detected in this page.");
    }

    const originalContentLength = markdown.length;
    let truncated = false;
    let truncatedAt: number | undefined;
    if (request.maxChars) {
      const truncatedMarkdown = truncateContent(markdown, request.maxChars);
      markdown = truncatedMarkdown.text;
      const truncatedText = truncateContent(text, request.maxChars);
      text = truncatedText.text;
      truncated = truncatedMarkdown.truncated || truncatedText.truncated;
      if (truncated) {
        truncatedAt = request.maxChars;
        warnings.push(
          `Content was truncated to ${request.maxChars} characters; originalContentLength reports the full size.`,
        );
      }
      if (formats.has("html")) {
        // Bound the html copy too: with maxChars set by the caller, an
        // unbounded html field (up to the 10MB fetch cap) defeated the
        // caller's size budget, especially across batch scrapes.
        const truncatedHtml = truncateContent(contentHtml, request.maxChars);
        contentHtml = truncatedHtml.text;
        truncated = truncated || truncatedHtml.truncated;
        warnings.push("Content was truncated to maxChars characters, including the html output.");
      }
    }

    const structuredData: StructuredDataEntry[] = extraction.structuredData;
    const primary = formats.has("markdown")
      ? markdown
      : formats.has("text")
        ? text
        : formats.has("html")
          ? contentHtml
          : markdown;

    const jsonOutput: Record<string, unknown> = {
      url: finalUrl,
      requestedUrl: request.url,
      title: extraction.title,
      description: extraction.description,
      language: extraction.language,
      author: extraction.author,
      publishedAt: extraction.publishedAt,
      canonicalUrl: extraction.canonicalUrl,
      favicon: extraction.favicon,
      metadata: extraction.metadata,
      headings: extraction.headings,
      ...(request.includeStructuredData !== false
        ? { structuredData }
        : {}),
      ...(request.includeLinks ? { links: extraction.links } : {}),
      ...(request.includeImages ? { images: extraction.images } : {}),
      content: markdown,
      text,
    };

    const result: ScrapeResult = {
      success: false,
      url: request.url,
      finalUrl,
      statusCode,
      contentType,
      ...(engine === "http" && httpResult && httpResult.redirects.length > 0
        ? { redirects: httpResult.redirects }
        : {}),
      engine,
      requestedRender: request.render,
      mode: request.mode,
      ...(request.includeMetadata !== false
        ? {
            title: extraction.title,
            description: extraction.description,
            language: extraction.language,
            author: extraction.author,
            publishedAt: extraction.publishedAt,
            canonicalUrl: extraction.canonicalUrl,
            favicon: extraction.favicon,
          }
        : {}),
      metadata: request.includeMetadata !== false
        ? { ...extraction.metadata, statusCode, contentType }
        : { statusCode, contentType },
      ...(formats.has("markdown") ? { markdown } : {}),
      ...(formats.has("text") ? { text } : {}),
      ...(formats.has("html") ? { html: contentHtml } : {}),
      ...(formats.has("json") || request.mode === "structured" ? { json: jsonOutput } : {}),
      ...(request.includeLinks ? { links: extraction.links } : {}),
      ...(request.includeImages ? { images: extraction.images } : {}),
      ...(request.includeMetadata !== false ? { headings: extraction.headings } : {}),
      ...(request.includeStructuredData !== false ? { structuredData } : {}),
      truncated,
      ...(truncatedAt ? { truncatedAt } : {}),
      originalContentLength,
      contentLength: primary.length,
      tokenEstimate: estimateTokens(primary),
      tookMs: Date.now() - startedAt,
      cached: false,
      ...(screenshot ? { screenshot } : {}),
      ...(browserDiagnostics ? { diagnostics: browserDiagnostics } : {}),
      warnings,
      untrusted: true,
    };

    if (request.chunk) {
      result.chunks = chunkContent(markdown, request.chunk.maxChars, request.chunk.overlap);
    }

    if (screenshot && screenshot.base64.length > 8 * 1024 * 1024) {
      warnings.push("Screenshot is large; consider using a viewport screenshot instead.");
    }

    this.ensureSuccessForStatus(result, warnings);
    this.logger.debug("Scrape complete", {
      url: request.url,
      engine,
      statusCode,
      tookMs: result.tookMs,
    });
    return result;
  }

  async close(): Promise<void> {
    await this.http.close();
  }
}

export function createScraperService(options: ScraperServiceOptions): ScraperService {
  return new ScraperService(options);
}

export function normalizeForDuplicate(url: string): string {
  return normalizeUrl(url, undefined, { removeTracking: true });
}

export { SafeHttpClient } from "./http.js";
export type { HttpFetchOptions, HttpFetchResult } from "./http.js";
export type { HtmlExtraction } from "./html.js";
export { RobotsManager } from "./robots.js";
export { extractHtml, needsBrowserRendering, compactMarkdown, ensureTitleInMarkdown } from "./html.js";
export { extractPdfText, parsePdfPageSelection } from "./pdf.js";
export type { PdfTextOptions, PdfTextResult } from "./pdf.js";
