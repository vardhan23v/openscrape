import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import pino from "pino";
import type { Logger } from "@openscrape/shared";
import { noopLogger } from "@openscrape/shared";

export const VERSION = "0.1.0";

export type StorageType = "memory" | "sqlite" | "postgres";
export type QueueType = "local" | "redis";
export type LlmProvider = "none" | "openai" | "ollama";

export interface OpenScrapeConfig {
  env: "development" | "production" | "test";
  version: string;
  logLevel: string;
  logPretty: boolean;
  dataDir: string;
  server: {
    host: string;
    port: number;
    corsOrigins: string[];
    trustProxy: boolean;
  };
  auth: {
    apiKeys: string[];
    required: boolean;
    /** Explicit opt-in to run an unauthenticated listener on a non-loopback host. */
    allowUnauthenticated?: boolean;
  };
  rateLimit: {
    enabled: boolean;
    max: number;
    windowMs: number;
  };
  storage: {
    type: StorageType;
    sqlitePath: string;
    databaseUrl?: string;
    /** Retained crawl job records; oldest terminal jobs are pruned. */
    maxCrawlJobs?: number;
  };
  queue: {
    type: QueueType;
    redisUrl?: string;
    concurrency: number;
  };
  request: {
    timeoutMs: number;
    maxBytes: number;
    maxRedirects: number;
    userAgent: string;
    allowPrivateNetwork: boolean;
    allowedPorts: number[];
    allowedHosts: string[];
    cacheTtlSeconds: number;
    cacheMaxEntries: number;
    respectRobotsTxt: boolean;
    perDomainConcurrency: number;
    pdfMaxPages: number;
    pdfMaxChars: number;
    pdfTimeoutMs: number;
  };
  browser: {
    enabled: boolean;
    headless: boolean;
    executablePath?: string;
    timeoutMs: number;
    maxConcurrency: number;
    blockAds: boolean;
    allowRoot?: boolean;
  };
  crawl: {
    defaultConcurrency: number;
    perDomainConcurrency: number;
    defaultLimit: number;
    maxLimit: number;
    delayMs: number;
  };
  search: {
    provider: "duckduckgo" | "searxng" | "tavily" | "brave" | "mock";
    searxngUrl?: string;
    tavilyApiKey?: string;
    braveApiKey?: string;
  };
  llm: {
    provider: LlmProvider;
    baseUrl: string;
    apiKey?: string;
    model: string;
    maxContentChars: number;
    timeoutMs: number;
    maxRetries: number;
  };
  webhooks: {
    /** HMAC secret for crawl webhook signatures; required to enable webhooks. */
    secret?: string;
    timeoutMs: number;
    maxRetries: number;
  };
  mcp: {
    transport: "stdio" | "http";
    host: string;
    port: number;
    sessionMode: "stateful" | "stateless";
    sessionIdleTimeoutMs: number;
    maxSessions: number;
    allowedHosts?: string[];
    allowedOrigins?: string[];
  };
}

type Env = Record<string, string | undefined>;

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") return fallback;
  if (["1", "true", "yes", "on"].includes(value.toLowerCase())) return true;
  if (["0", "false", "no", "off"].includes(value.toLowerCase())) return false;
  return fallback;
}

function integer(value: string | undefined, fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (value === undefined || value === "") return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function csv(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function portList(value: string | undefined): number[] {
  const parsed = csv(value)
    .map((item) => Number.parseInt(item, 10))
    .filter((item) => Number.isFinite(item) && item > 0 && item <= 65535);
  const ports = parsed.length > 0 ? parsed : [80, 443];
  return [...new Set(ports)];
}

export function loadEnvFile(path = ".env"): void {
  try {
    const loaded = process.loadEnvFile?.bind(process);
    if (loaded) loaded(path);
  } catch {
    // .env is optional.
  }
}

export function loadConfig(env: Env = process.env): OpenScrapeConfig {
  if (env.OPENSCRAPE_SKIP_DOTENV !== "true") loadEnvFile(env.OPENSCRAPE_ENV_FILE ?? ".env");

  const envName = (env.OPENSCRAPE_ENV ?? env.NODE_ENV ?? "development") as OpenScrapeConfig["env"];
  const dataDir = resolve(env.OPENSCRAPE_DATA_DIR ?? ".openscrape");
  const apiKeys = csv(env.OPENSCRAPE_API_KEYS ?? env.OPENSCRAPE_API_KEY);
  const authRequired = bool(env.OPENSCRAPE_REQUIRE_AUTH, apiKeys.length > 0);

  const llmProvider = (env.OPENSCRAPE_LLM_PROVIDER ??
    (env.OPENAI_API_KEY ? "openai" : "none")) as LlmProvider;

  const storageType = (env.OPENSCRAPE_STORAGE ?? "sqlite") as StorageType;
  const queueType = (env.OPENSCRAPE_QUEUE ??
    (env.REDIS_URL ? "redis" : "local")) as QueueType;

  const config: OpenScrapeConfig = {
    env: ["development", "production", "test"].includes(envName) ? envName : "development",
    version: VERSION,
    logLevel: env.OPENSCRAPE_LOG_LEVEL ?? (envName === "test" ? "silent" : "info"),
    logPretty: bool(env.OPENSCRAPE_LOG_PRETTY, envName === "development"),
    dataDir,
    server: {
      host: env.OPENSCRAPE_HOST ?? "127.0.0.1",
      port: integer(env.OPENSCRAPE_PORT, 3000, 1, 65535),
      corsOrigins: csv(env.OPENSCRAPE_CORS_ORIGINS),
      trustProxy: bool(env.OPENSCRAPE_TRUST_PROXY, false),
    },
    auth: {
      apiKeys,
      required: authRequired,
      allowUnauthenticated: bool(env.OPENSCRAPE_ALLOW_UNAUTHENTICATED, false),
    },
    rateLimit: {
      enabled: bool(env.OPENSCRAPE_RATE_LIMIT_ENABLED, true),
      max: integer(env.OPENSCRAPE_RATE_LIMIT_MAX, 120, 1, 1_000_000),
      windowMs: integer(env.OPENSCRAPE_RATE_LIMIT_WINDOW_MS, 60_000, 1000, 86_400_000),
    },
    storage: {
      type: storageType,
      sqlitePath: resolve(env.OPENSCRAPE_SQLITE_PATH ?? join(dataDir, "openscrape.db")),
      databaseUrl: env.OPENSCRAPE_DATABASE_URL ?? env.DATABASE_URL,
      maxCrawlJobs: integer(env.OPENSCRAPE_MAX_CRAWL_JOBS, 1000, 1, 1_000_000),
    },
    queue: {
      type: queueType,
      redisUrl: env.OPENSCRAPE_REDIS_URL ?? env.REDIS_URL,
      concurrency: integer(env.OPENSCRAPE_QUEUE_CONCURRENCY, 2, 1, 100),
    },
    request: {
      timeoutMs: integer(env.OPENSCRAPE_REQUEST_TIMEOUT_MS, 30_000, 1000, 120_000),
      maxBytes: integer(env.OPENSCRAPE_MAX_RESPONSE_BYTES, 10 * 1024 * 1024, 1024, 200 * 1024 * 1024),
      maxRedirects: integer(env.OPENSCRAPE_MAX_REDIRECTS, 5, 0, 20),
      userAgent:
        env.OPENSCRAPE_USER_AGENT ??
        "OpenScrape/0.1 (+https://github.com/vardhan23v/openscrape; open-source web intelligence)",
      allowPrivateNetwork: bool(env.OPENSCRAPE_ALLOW_PRIVATE_NETWORK, false),
      allowedPorts: portList(env.OPENSCRAPE_ALLOWED_PORTS),
      allowedHosts: csv(env.OPENSCRAPE_ALLOWED_HOSTS),
      cacheTtlSeconds: integer(env.OPENSCRAPE_CACHE_TTL_SECONDS, 300, 0, 604_800),
      cacheMaxEntries: integer(env.OPENSCRAPE_CACHE_MAX_ENTRIES, 500, 1, 100_000),
      respectRobotsTxt: bool(env.OPENSCRAPE_RESPECT_ROBOTS, true),
      perDomainConcurrency: integer(env.OPENSCRAPE_PER_DOMAIN_CONCURRENCY, 2, 1, 50),
      pdfMaxPages: integer(env.OPENSCRAPE_PDF_MAX_PAGES, 200, 1, 5000),
      pdfMaxChars: integer(env.OPENSCRAPE_PDF_MAX_CHARS, 2_000_000, 1000, 20_000_000),
      pdfTimeoutMs: integer(env.OPENSCRAPE_PDF_TIMEOUT_MS, 15_000, 1000, 300_000),
    },
    browser: {
      enabled: bool(env.OPENSCRAPE_BROWSER_ENABLED, true),
      headless: bool(env.OPENSCRAPE_BROWSER_HEADLESS, true),
      executablePath: env.OPENSCRAPE_CHROMIUM_PATH || undefined,
      timeoutMs: integer(env.OPENSCRAPE_BROWSER_TIMEOUT_MS, 30_000, 1000, 180_000),
      maxConcurrency: integer(env.OPENSCRAPE_BROWSER_CONCURRENCY, 2, 1, 20),
      blockAds: bool(env.OPENSCRAPE_BLOCK_ADS, true),
      allowRoot: bool(env.OPENSCRAPE_BROWSER_ALLOW_ROOT, false),
    },
    crawl: {
      defaultConcurrency: integer(env.OPENSCRAPE_CRAWL_CONCURRENCY, 5, 1, 20),
      perDomainConcurrency: integer(env.OPENSCRAPE_CRAWL_PER_DOMAIN_CONCURRENCY, 2, 1, 20),
      defaultLimit: integer(env.OPENSCRAPE_CRAWL_LIMIT, 50, 1, 1000),
      maxLimit: integer(env.OPENSCRAPE_CRAWL_MAX_LIMIT, 1000, 1, 10_000),
      delayMs: integer(env.OPENSCRAPE_CRAWL_DELAY_MS, 0, 0, 60_000),
    },
    search: {
      provider: (env.OPENSCRAPE_SEARCH_PROVIDER ??
        (env.OPENSCRAPE_SEARXNG_URL ? "searxng" : "duckduckgo")) as OpenScrapeConfig["search"]["provider"],
      searxngUrl: env.OPENSCRAPE_SEARXNG_URL || undefined,
      tavilyApiKey: env.TAVILY_API_KEY || undefined,
      braveApiKey: env.BRAVE_SEARCH_API_KEY || undefined,
    },
    llm: {
      provider: ["openai", "ollama", "none"].includes(llmProvider) ? llmProvider : "none",
      baseUrl:
        env.OPENSCRAPE_LLM_BASE_URL ??
        (llmProvider === "ollama" ? "http://localhost:11434" : "https://api.openai.com/v1"),
      apiKey: env.OPENSCRAPE_LLM_API_KEY ?? env.OPENAI_API_KEY,
      model: env.OPENSCRAPE_LLM_MODEL ?? (llmProvider === "ollama" ? "llama3.1" : "gpt-4o-mini"),
      maxContentChars: integer(env.OPENSCRAPE_LLM_MAX_CHARS, 16_000, 1000, 200_000),
      timeoutMs: integer(env.OPENSCRAPE_LLM_TIMEOUT_MS, 60_000, 1000, 300_000),
      maxRetries: integer(env.OPENSCRAPE_LLM_RETRIES, 2, 0, 5),
    },
    webhooks: {
      secret: env.OPENSCRAPE_WEBHOOK_SECRET || undefined,
      timeoutMs: integer(env.OPENSCRAPE_WEBHOOK_TIMEOUT_MS, 10_000, 1000, 60_000),
      maxRetries: integer(env.OPENSCRAPE_WEBHOOK_RETRIES, 2, 0, 5),
    },
    mcp: {
      transport: (env.OPENSCRAPE_MCP_TRANSPORT ?? "stdio") as "stdio" | "http",
      host: env.OPENSCRAPE_MCP_HOST ?? "127.0.0.1",
      port: integer(env.OPENSCRAPE_MCP_PORT, 3333, 1, 65535),
      sessionMode: (env.OPENSCRAPE_MCP_SESSION_MODE ?? "stateful") as "stateful" | "stateless",
      sessionIdleTimeoutMs: integer(
        env.OPENSCRAPE_MCP_SESSION_IDLE_MS,
        30 * 60_000,
        10_000,
        24 * 60 * 60_000,
      ),
      maxSessions: integer(env.OPENSCRAPE_MCP_MAX_SESSIONS, 100, 1, 10_000),
      allowedHosts: csv(env.OPENSCRAPE_MCP_ALLOWED_HOSTS),
      allowedOrigins: csv(env.OPENSCRAPE_MCP_ALLOWED_ORIGINS),
    },
  };

  if (
    !["duckduckgo", "searxng", "tavily", "brave", "mock"].includes(config.search.provider)
  ) {
    throw new Error(
      `OPENSCRAPE_SEARCH_PROVIDER must be one of duckduckgo, searxng, tavily, brave, mock (got "${config.search.provider}")`,
    );
  }
  if (config.auth.required && config.auth.apiKeys.length === 0) {
    throw new Error(
      "OPENSCRAPE_REQUIRE_AUTH=true requires at least one OPENSCRAPE_API_KEYS value",
    );
  }
  // Reject trivially guessable keys at load: a 1-char key (e.g. "a") would
  // silently satisfy auth. Generate with: openssl rand -hex 32
  if (config.auth.apiKeys.some((key) => key.length < 32)) {
    throw new Error(
      "OPENSCRAPE_API_KEYS values must be at least 32 characters; generate one with: openssl rand -hex 32",
    );
  }

  if (config.storage.type === "postgres" && !config.storage.databaseUrl) {
    throw new Error("OPENSCRAPE_STORAGE=postgres requires OPENSCRAPE_DATABASE_URL");
  }
  if (config.queue.type === "redis" && !config.queue.redisUrl) {
    throw new Error("OPENSCRAPE_QUEUE=redis requires OPENSCRAPE_REDIS_URL");
  }
  if (config.search.provider === "searxng" && !config.search.searxngUrl) {
    throw new Error("OPENSCRAPE_SEARCH_PROVIDER=searxng requires OPENSCRAPE_SEARXNG_URL");
  }
  if (config.search.provider === "tavily" && !config.search.tavilyApiKey) {
    throw new Error("OPENSCRAPE_SEARCH_PROVIDER=tavily requires TAVILY_API_KEY");
  }
  if (config.search.provider === "brave" && !config.search.braveApiKey) {
    throw new Error("OPENSCRAPE_SEARCH_PROVIDER=brave requires BRAVE_SEARCH_API_KEY");
  }

  return config;
}

export function ensureDataDir(config: OpenScrapeConfig): void {
  mkdirSync(config.dataDir, { recursive: true });
}

export function createLogger(
  config: OpenScrapeConfig,
  options: { destination?: "stdout" | "stderr" } = {},
): Logger {
  if (config.logLevel === "silent") return noopLogger;

  const useStderr = options.destination === "stderr";
  const loggerOptions = {
    level: config.logLevel,
    base: { service: "openscrape", version: config.version },
    redact: {
      paths: [
        "apiKey",
        "*.apiKey",
        "databaseUrl",
        "*.databaseUrl",
        "redisUrl",
        "*.redisUrl",
        "searxngUrl",
        "*.searxngUrl",
        "headers.authorization",
        "headers.cookie",
        "headers.x-api-key",
        "*.headers.authorization",
        "*.headers.cookie",
        "*.headers.x-api-key",
        "req.headers.authorization",
        "req.headers.cookie",
        "req.headers.x-api-key",
        // Webhook signing secrets / custom headers must never reach logs.
        "secret",
        "*.secret",
        "webhook.secret",
        "*.webhook.secret",
        "webhook.headers",
        "*.webhook.headers",
      ],
      censor: "[REDACTED]",
    },
    ...(config.logPretty
      ? {
          transport: {
            target: "pino-pretty",
            options: {
              colorize: true,
              translateTime: "SYS:standard",
              ignore: "pid,hostname",
              ...(useStderr ? { destination: 2 } : {}),
            },
          },
        }
      : {}),
  };
  // Stdio MCP transports reserve stdout for JSON-RPC, so logs must go to stderr.
  const instance =
    useStderr && !config.logPretty
      ? pino(loggerOptions, pino.destination(2))
      : pino(loggerOptions);

  const wrap = (logger: pino.Logger): Logger => ({
    debug: (message, meta) => logger.debug(meta ?? {}, message),
    info: (message, meta) => logger.info(meta ?? {}, message),
    warn: (message, meta) => logger.warn(meta ?? {}, message),
    error: (message, meta) => logger.error(meta ?? {}, message),
    child: (bindings) => wrap(logger.child(bindings)),
  });

  return wrap(instance);
}

export function redactedConfig(config: OpenScrapeConfig): Record<string, unknown> {
  return {
    ...config,
    auth: { ...config.auth, apiKeys: config.auth.apiKeys.map(() => "[REDACTED]") },
    llm: { ...config.llm, apiKey: config.llm.apiKey ? "[REDACTED]" : undefined },
    search: {
      ...config.search,
      tavilyApiKey: config.search.tavilyApiKey ? "[REDACTED]" : undefined,
      braveApiKey: config.search.braveApiKey ? "[REDACTED]" : undefined,
    },
    webhooks: {
      ...config.webhooks,
      secret: config.webhooks.secret ? "[REDACTED]" : undefined,
    },
  };
}
