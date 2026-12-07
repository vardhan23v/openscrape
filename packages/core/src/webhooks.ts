import { createHmac } from "node:crypto";
import type { OpenScrapeConfig } from "@openscrape/config";
import type { SafeHttpClient } from "@openscrape/scraper";
import {
  OpenScrapeError,
  sleep,
  type CrawlJob,
  type CrawlWebhook,
  type CrawlWebhookEvent,
  type Logger,
  type WebhookDelivery,
} from "@openscrape/shared";

export const WEBHOOK_EVENT_HEADER = "x-openscrape-event";
export const WEBHOOK_SIGNATURE_HEADER = "x-firecrawl-signature";

/**
 * Signs and delivers crawl events to a user-supplied HTTPS endpoint.
 *
 * Delivery uses the same SSRF-safe HTTP client as scraping, follows no
 * redirects, and retries with exponential backoff. A webhook cannot be
 * configured without a secret; unsigned delivery is never silently allowed.
 */
export class WebhookDispatcher {
  constructor(
    private readonly config: OpenScrapeConfig,
    private readonly http: SafeHttpClient,
    private readonly logger: Logger,
  ) {}

  resolveSecret(webhook: CrawlWebhook): string {
    const secret = webhook.secret ?? this.config.webhooks.secret;
    if (!secret) {
      throw new OpenScrapeError(
        "VALIDATION_ERROR",
        "Crawl webhooks require a signing secret. Set OPENSCRAPE_WEBHOOK_SECRET or pass webhook.secret.",
      );
    }
    return secret;
  }

  private sign(secret: string, body: string): string {
    return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  }

  async deliver(
    job: CrawlJob,
    webhook: CrawlWebhook,
    event: CrawlWebhookEvent,
    data: unknown,
  ): Promise<WebhookDelivery | undefined> {
    if (webhook.events && !webhook.events.includes(event)) return undefined;
    const secret = this.resolveSecret(webhook);
    const body = JSON.stringify({
      type: event,
      id: job.id,
      data,
      metadata: webhook.metadata ?? {},
      status: job.status,
      createdAt: new Date().toISOString(),
    });
    const signature = this.sign(secret, body);
    const attempts = this.config.webhooks.maxRetries + 1;
    let lastError: string | undefined;
    let lastStatus: number | undefined;

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const response = await this.http.fetchPage(webhook.url, {
          method: "POST",
          body,
          headers: {
            "content-type": "application/json",
            [WEBHOOK_SIGNATURE_HEADER]: signature,
            [WEBHOOK_EVENT_HEADER]: event,
            ...webhook.headers,
          },
          accept: "application/json,*/*;q=0.5",
          timeoutMs: this.config.webhooks.timeoutMs,
          maxBytes: 64 * 1024,
          maxRedirects: 0,
        });
        lastStatus = response.statusCode;
        if (response.statusCode >= 200 && response.statusCode < 300) {
          return {
            event,
            url: webhook.url,
            status: "delivered",
            attempts: attempt,
            statusCode: response.statusCode,
            deliveredAt: new Date().toISOString(),
          };
        }
        lastError = `Webhook endpoint returned HTTP ${response.statusCode}`;
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }

      this.logger.warn("Webhook delivery attempt failed", {
        jobId: job.id,
        event,
        attempt,
        error: lastError,
      });
      if (attempt < attempts) await sleep(250 * 2 ** (attempt - 1));
    }

    return {
      event,
      url: webhook.url,
      status: "failed",
      attempts,
      ...(lastStatus !== undefined ? { statusCode: lastStatus } : {}),
      deliveredAt: new Date().toISOString(),
      ...(lastError ? { error: lastError } : {}),
    };
  }
}
