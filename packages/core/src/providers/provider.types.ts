import type { OpenScrapeConfig } from "@openscrape/config";
import type { ScrapeResult } from "@openscrape/shared";

/**
 * Provider contracts (Phase 2).
 *
 * Providers are explicit, instance-scoped objects — never global
 * singletons, never dynamically loaded from scraped content or config
 * strings. Custom providers receive the same validated inputs as
 * built-ins; the orchestrator owns validation, timeouts, and
 * normalization around them, so a provider cannot bypass SSRF policy.
 */

export type ProviderKind = "browser" | "search" | "extraction" | "storage" | "queue";

export interface ProviderDescriptor {
  id: string;
  kind: ProviderKind;
  available: boolean;
  requires?: string[];
  detail?: string;
  /** Feature flags a search provider supports (e.g. "country", "language", "safeSearch"). */
  capabilities?: string[];
}

export interface ProviderConfig {
  id: string;
  enabled?: boolean;
  [key: string]: unknown;
}

export interface Provider<TConfig extends ProviderConfig = ProviderConfig> {
  readonly id: string;
  readonly kind: ProviderKind;
  configure?(config: TConfig): void;
  validate?(config: TConfig): void;
  descriptor(): ProviderDescriptor;
}

/** Built-in browser provider wraps the existing BrowserManager. */
export interface BrowserProvider extends Provider {
  readonly kind: "browser";
  render(options: {
    url: string;
    timeoutMs: number;
    waitUntil?: "domcontentloaded" | "load" | "networkidle";
    waitForSelector?: string;
    requireSelector?: boolean;
    selectorTimeoutMs?: number;
    waitForText?: string;
    waitForTimeout?: number;
    screenshot?: boolean;
    fullPageScreenshot?: boolean;
    scrollToBottom?: boolean;
    maxScrolls?: number;
    scrollDelayMs?: number;
    mobile?: boolean;
    viewport?: { width: number; height: number };
    signal?: AbortSignal;
  }): Promise<unknown>;
}

/** Built-in search provider wraps the existing search implementations. */
export interface SearchProvider extends Provider {
  readonly kind: "search";
  search(input: {
    query: string;
    limit: number;
    timeoutMs: number;
    country?: string;
    language?: string;
    safeSearch?: boolean;
    includeDomains?: string[];
    excludeDomains?: string[];
    signal?: AbortSignal;
  }): Promise<unknown>;
}

/** Extraction provider wraps the deterministic extractor service. */
export interface ExtractionProvider extends Provider {
  readonly kind: "extraction";
  extract(input: {
    url: string;
    html?: string;
    markdown?: string;
    text?: string;
    headings?: Array<{ level: number; text: string }>;
    structuredData?: ScrapeResult["structuredData"];
    metadata?: Record<string, unknown>;
    title?: string;
    cleanText?: string;
    canonicalUrl?: string;
    entity?: "product" | "article" | "jobPosting";
    schema?: Record<string, unknown>;
    prompt?: string;
    signal?: AbortSignal;
  }): Promise<unknown>;
}

/** Storage/queue are interface-only in this phase (no new backends). */
export interface StorageProvider extends Provider {
  readonly kind: "storage";
  name: string;
}

export interface QueueProvider extends Provider {
  readonly kind: "queue";
  name: string;
}

export type AnyProvider =
  | BrowserProvider
  | SearchProvider
  | ExtractionProvider
  | StorageProvider
  | QueueProvider;

export type ProviderFactory<T extends AnyProvider = AnyProvider> = (
  config: OpenScrapeConfig,
) => T | Promise<T>;

export interface ProviderSelection {
  kind: ProviderKind;
  providerId?: string;
}

export function validateProviderConfig(provider: AnyProvider, config: ProviderConfig): void {
  if (!config.id || config.id !== provider.id) {
    throw new Error(
      `Provider config id "${config.id ?? ""}" does not match provider "${provider.id}"`,
    );
  }
  provider.validate?.(config);
  provider.configure?.(config);
}
