import { Agent, fetch as undiciFetch } from "undici";
import {
  OpenScrapeError,
  createGuardedLookup,
  sanitizeText,
  validateUrlForFetch,
  type Logger,
  type UrlSecurityOptions,
} from "@openscrape/shared";

const TEXT_CONTENT_TYPES = [
  "text/html",
  "application/xhtml+xml",
  "text/plain",
  "text/markdown",
  "text/xml",
  "application/xml",
  "application/json",
  "application/ld+json",
  "application/rss+xml",
  "application/atom+xml",
  "text/csv",
  "application/pdf",
];

export interface HttpFetchOptions {
  timeoutMs: number;
  maxBytes: number;
  maxRedirects: number;
  headers?: Record<string, string>;
  userAgent: string;
  security: UrlSecurityOptions;
  signal?: AbortSignal;
  logger?: Logger;
  accept?: string;
  method?: "GET" | "POST";
  body?: string;
}

export interface HttpFetchResult {
  statusCode: number;
  finalUrl: string;
  headers: Record<string, string>;
  contentType: string;
  body: string;
  /** Raw response bytes. Always populated so binary formats such as PDF can be parsed. */
  bodyBuffer: Buffer;
  redirects: string[];
}

function looksLikeText(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, 512).toString("utf8").trimStart().toLowerCase();
  return (
    sample.startsWith("<!doctype html") ||
    sample.startsWith("<html") ||
    sample.startsWith("<?xml") ||
    sample.startsWith("{") ||
    sample.startsWith("[") ||
    sample.startsWith("%pdf-")
  );
}

function isPdfContentType(contentType: string): boolean {
  return contentType.split(";")[0]!.trim().toLowerCase() === "application/pdf";
}

function isTextContentType(contentType: string): boolean {
  const normalized = contentType.split(";")[0]!.trim().toLowerCase();
  if (!normalized) return true;
  if (normalized.endsWith("+json") || normalized.endsWith("+xml")) return true;
  return TEXT_CONTENT_TYPES.includes(normalized);
}

function headerCharset(contentType: string): string | undefined {
  const match = contentType.match(/charset\s*=\s*"?([^";\s]+)"?/i);
  return match?.[1];
}

export function decodeBody(buffer: Buffer, contentType: string): string {
  const charset = headerCharset(contentType)?.toLowerCase();
  const candidates = charset ? [charset, "utf-8"] : ["utf-8"];
  for (const candidate of candidates) {
    try {
      return new TextDecoder(candidate).decode(buffer);
    } catch {
      // try next
    }
  }
  return buffer.toString("utf8");
}

function mapNetworkError(error: unknown, url: string): OpenScrapeError {
  const code = (error as { code?: string })?.code ?? "";
  const message = error instanceof Error ? error.message : String(error);
  if (code === "EBLOCKED") {
    return new OpenScrapeError("BLOCKED_HOST", `Blocked request to ${url}: ${message}`, {
      cause: error,
    });
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return new OpenScrapeError("DNS_ERROR", `DNS lookup failed for ${url}`, {
      cause: error,
      retryable: true,
    });
  }
  if (code.includes("TIMEOUT") || /timeout/i.test(message)) {
    return new OpenScrapeError("TIMEOUT", `Request timed out: ${url}`, {
      cause: error,
      retryable: true,
    });
  }
  if (code === "ECONNREFUSED" || code === "ECONNRESET" || code === "EPIPE") {
    return new OpenScrapeError("FETCH_ERROR", `Connection failed for ${url}: ${message}`, {
      cause: error,
      retryable: true,
    });
  }
  if (code === "CERT_HAS_EXPIRED" || code.startsWith("ERR_TLS")) {
    return new OpenScrapeError("FETCH_ERROR", `TLS error for ${url}: ${message}`, {
      cause: error,
    });
  }
  return new OpenScrapeError("FETCH_ERROR", `Failed to fetch ${url}: ${message}`, {
    cause: error,
    retryable: true,
  });
}

function createDeadline(
  timeoutMs: number,
  signal?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new OpenScrapeError("TIMEOUT", `Request timed out after ${timeoutMs}ms`));
  }, timeoutMs);
  timer.unref?.();
  const onAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason);
    else signal.addEventListener("abort", onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    },
  };
}

export class SafeHttpClient {
  private readonly agent: Agent;

  constructor(private readonly defaultOptions: HttpFetchOptions) {
    this.agent = new Agent({
      connect: {
        timeout: Math.min(defaultOptions.timeoutMs, 30_000),
        lookup: createGuardedLookup(defaultOptions.security) as never,
      },
      headersTimeout: defaultOptions.timeoutMs,
      bodyTimeout: defaultOptions.timeoutMs,
      keepAliveTimeout: 10_000,
      keepAliveMaxTimeout: 30_000,
      connections: 32,
    });
  }

  async fetchPage(url: string, options: Partial<HttpFetchOptions> = {}): Promise<HttpFetchResult> {
    const config: HttpFetchOptions = { ...this.defaultOptions, ...options };
    const redirects: string[] = [];
    let currentUrl = url;
    let method = config.method ?? "GET";
    let requestBody = config.body;

    for (let hop = 0; hop <= config.maxRedirects; hop += 1) {
      // Validate the initial URL and every redirect target (SSRF protection).
      await validateUrlForFetch(currentUrl, config.security);
      const { signal, cleanup } = createDeadline(config.timeoutMs, config.signal);
      try {
        const headers: Record<string, string> = {
          "user-agent": config.userAgent,
          accept:
            config.accept ??
            "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,application/json;q=0.7,*/*;q=0.5",
          "accept-language": "en-US,en;q=0.9",
          ...config.headers,
        };
        for (const [key, value] of Object.entries(headers)) {
          if (/[\r\n]/.test(value)) {
            throw new OpenScrapeError("VALIDATION_ERROR", `Invalid header value for ${key}`);
          }
        }
        // Never allow callers to override the connection target.
        delete headers.host;
        delete headers.Host;

        let response: Awaited<ReturnType<typeof undiciFetch>>;
        try {
          response = await undiciFetch(currentUrl, {
            method,
            headers,
            body: requestBody,
            redirect: "manual",
            dispatcher: this.agent,
            signal,
          });
        } catch (error) {
          if (signal.aborted) {
            if (config.signal?.aborted) {
              throw new OpenScrapeError("CANCELLED", "Request cancelled", { cause: error });
            }
            throw new OpenScrapeError("TIMEOUT", `Request timed out after ${config.timeoutMs}ms`, {
              cause: error,
              retryable: true,
            });
          }
          throw mapNetworkError(error, currentUrl);
        }

        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get("location");
          await response.body?.cancel().catch(() => undefined);
          if (!location) {
            throw new OpenScrapeError("HTTP_ERROR", `Redirect without Location from ${currentUrl}`, {
              statusCode: response.status,
            });
          }
          if (hop >= config.maxRedirects) {
            throw new OpenScrapeError(
              "HTTP_ERROR",
              `Too many redirects (max ${config.maxRedirects})`,
            );
          }
          let next: URL;
          try {
            next = new URL(location, currentUrl);
          } catch {
            throw new OpenScrapeError("HTTP_ERROR", `Invalid redirect location: ${location}`);
          }
          if (next.protocol !== "http:" && next.protocol !== "https:") {
            throw new OpenScrapeError(
              "BLOCKED_PROTOCOL",
              `Redirect to unsupported protocol: ${next.protocol}`,
            );
          }
          // Each hop is re-validated (SSRF and redirect validation).
          await validateUrlForFetch(next.toString(), config.security);
          redirects.push(next.toString());
          if (method === "POST" && [301, 302, 303].includes(response.status)) {
            method = "GET";
            requestBody = undefined;
          }
          currentUrl = next.toString();
          cleanup();
          continue;
        }

        const contentType = response.headers.get("content-type") ?? "";
        const declaredLength = Number(response.headers.get("content-length") ?? "0");
        if (declaredLength > config.maxBytes) {
          await response.body?.cancel().catch(() => undefined);
          throw new OpenScrapeError(
            "TOO_LARGE",
            `Response exceeds the ${config.maxBytes} byte limit`,
            { details: { contentLength: declaredLength, maxBytes: config.maxBytes } },
          );
        }

        const reader = response.body?.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        if (reader) {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > config.maxBytes) {
              await reader.cancel().catch(() => undefined);
              throw new OpenScrapeError(
                "TOO_LARGE",
                `Response exceeds the ${config.maxBytes} byte limit`,
                { details: { maxBytes: config.maxBytes } },
              );
            }
            chunks.push(value);
          }
        }
        const buffer = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));

        if (!isTextContentType(contentType) && !looksLikeText(buffer)) {
          throw new OpenScrapeError(
            "UNSUPPORTED_CONTENT",
            `Unsupported content type: ${contentType || "unknown"}. Supported formats are HTML, text, XML, JSON and PDF.`,
            { details: { contentType } },
          );
        }

        if (isPdfContentType(contentType) && !buffer.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
          throw new OpenScrapeError(
            "UNSUPPORTED_CONTENT",
            "Response declared application/pdf but the body does not start with %PDF-.",
            { details: { contentType } },
          );
        }

        const headersObject: Record<string, string> = {};
        response.headers.forEach((value, key) => {
          headersObject[key.toLowerCase()] = value;
        });

        return {
          statusCode: response.status,
          finalUrl: currentUrl,
          headers: headersObject,
          contentType,
          body: isPdfContentType(contentType) ? "" : sanitizeText(decodeBody(buffer, contentType)),
          bodyBuffer: buffer,
          redirects,
        };
      } finally {
        cleanup();
      }
    }

    throw new OpenScrapeError("HTTP_ERROR", `Too many redirects (max ${config.maxRedirects})`);
  }

  async close(): Promise<void> {
    await this.agent.close();
  }
}
