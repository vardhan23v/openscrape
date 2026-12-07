import { loadConfig, type OpenScrapeConfig } from "@openscrape/config";

export function testConfig(
  port: number,
  overrides: Partial<OpenScrapeConfig> = {},
): OpenScrapeConfig {
  const config = loadConfig({
    OPENSCRAPE_SKIP_DOTENV: "true",
    OPENSCRAPE_ENV: "test",
    OPENSCRAPE_LOG_LEVEL: "silent",
    OPENSCRAPE_STORAGE: "memory",
    OPENSCRAPE_BROWSER_ENABLED: "false",
    OPENSCRAPE_RATE_LIMIT_ENABLED: "false",
    OPENSCRAPE_ALLOW_PRIVATE_NETWORK: "true",
    OPENSCRAPE_ALLOWED_PORTS: String(port),
    OPENSCRAPE_REQUEST_TIMEOUT_MS: "10000",
    OPENSCRAPE_RESPECT_ROBOTS: "true",
  });

  return {
    ...config,
    ...overrides,
    server: { ...config.server, ...overrides.server },
    auth: { ...config.auth, ...overrides.auth },
    rateLimit: { ...config.rateLimit, ...overrides.rateLimit },
    request: { ...config.request, ...overrides.request },
    browser: { ...config.browser, ...overrides.browser },
    crawl: { ...config.crawl, ...overrides.crawl },
    storage: { ...config.storage, ...overrides.storage },
    search: { ...config.search, ...overrides.search },
    llm: { ...config.llm, ...overrides.llm },
    webhooks: { ...config.webhooks, ...overrides.webhooks },
    mcp: { ...config.mcp, ...overrides.mcp },
    queue: { ...config.queue, ...overrides.queue },
  };
}
