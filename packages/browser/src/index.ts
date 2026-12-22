import type { Browser, BrowserContext, Page } from "playwright";
import {
  OpenScrapeError,
  Semaphore,
  isHostnameAllowed,
  isObviouslyBlockedUrl,
  noopLogger,
  sleep,
  throwIfAborted,
  validateUrlForFetch,
  type BrowserAction,
  type Logger,
  type ScreenshotResult,
  type UrlSecurityOptions,
} from "@openscrape/shared";
import { SafeBrowserProxy } from "./proxy.js";

export { SafeBrowserProxy } from "./proxy.js";

const AD_HOSTS = [
  "doubleclick.net",
  "googlesyndication.com",
  "googleadservices.com",
  "google-analytics.com",
  "googletagmanager.com",
  "adservice.google.com",
  "facebook.net",
  "connect.facebook.net",
  "hotjar.com",
  "segment.io",
  "segment.com",
  "mixpanel.com",
  "amplitude.com",
  "bat.bing.com",
  "adsrvr.org",
  "taboola.com",
  "outbrain.com",
  "criteo.com",
  "criteo.net",
  "scorecardresearch.com",
  "quantserve.com",
  "clarity.ms",
];

export interface BrowserManagerOptions {
  headless: boolean;
  executablePath?: string;
  timeoutMs: number;
  maxConcurrency: number;
  blockAds: boolean;
  allowPrivateNetwork?: boolean;
  allowedPorts?: number[];
  allowedHosts?: string[];
  logger?: Logger;
  /** Allow launching Chromium as root (which requires disabling the sandbox). */
  allowRoot?: boolean;
  /** Max rendered HTML length in chars (default 10,000,000, matching the HTTP fetch cap). */
  maxHtmlChars?: number;
}

export interface BrowserRenderOptions {
  url: string;
  timeoutMs?: number;
  /** Page-readiness condition for navigation. Defaults to domcontentloaded. */
  waitUntil?: "domcontentloaded" | "load" | "networkidle";
  waitForSelector?: string;
  /** Fail the render when waitForSelector cannot be found in time (default false: warn only). */
  requireSelector?: boolean;
  /** Selector wait budget in ms (defaults to timeoutMs). */
  selectorTimeoutMs?: number;
  /** Wait until the page's visible text contains this string (warn-only on timeout). */
  waitForText?: string;
  waitForTimeout?: number;
  actions?: BrowserAction[];
  mobile?: boolean;
  locale?: string;
  scrollToBottom?: boolean;
  maxScrolls?: number;
  /** Delay between scroll iterations in ms (default 300, capped 5000). */
  scrollDelayMs?: number;
  screenshot?: boolean;
  fullPageScreenshot?: boolean;
  viewport?: { width: number; height: number };
  userAgent?: string;
  signal?: AbortSignal;
  /** Per-call override of the rendered-HTML size cap (chars). */
  maxHtmlChars?: number;
}

/** Heuristic page-state flags (detection only — nothing is bypassed). */
export interface PageStateInfo {
  consentWall: boolean;
  loginRequired: boolean;
  captchaChallenge: boolean;
  unavailable: boolean;
}

export interface BrowserRenderDiagnostics {
  waitUntil: "domcontentloaded" | "load" | "networkidle";
  navigationStatus: number;
  selectorFound?: boolean;
  textFound?: boolean;
  /** True when networkidle was requested but timed out gracefully (render continued). */
  networkIdleTimedOut: boolean;
  scrollEnabled: boolean;
  scrollIterations: number;
  durationMs: number;
  pageState: PageStateInfo;
}

export interface BrowserRenderResult {
  html: string;
  finalUrl: string;
  statusCode: number;
  title?: string;
  actionLog: string[];
  screenshot?: ScreenshotResult;
  diagnostics: BrowserRenderDiagnostics;
}

const DESKTOP_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MOBILE_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

export class BrowserManager {
  private browser: Browser | null = null;
  private launching: Promise<Browser> | null = null;
  private readonly semaphore: Semaphore;
  private readonly logger: Logger;
  private readonly hostCache = new Map<string, { allowed: boolean; expiresAt: number }>();
  private static readonly HOST_CACHE_TTL_MS = 5_000;
  private static readonly HOST_CACHE_MAX = 512;
  private closed = false;
  private lastError: string | null = null;
  private proxy: SafeBrowserProxy | null = null;

  constructor(private readonly options: BrowserManagerOptions) {
    this.semaphore = new Semaphore(options.maxConcurrency);
    this.logger = options.logger?.child({ component: "browser" }) ?? noopLogger;
  }

  get enabled(): boolean {
    return true;
  }

  get available(): boolean {
    return this.browser !== null && !this.closed;
  }

  getLastError(): string | null {
    return this.lastError;
  }

  private securityOptions(): UrlSecurityOptions {
    return {
      allowPrivateNetwork: this.options.allowPrivateNetwork,
      allowedPorts: this.options.allowedPorts,
      allowedHosts: this.options.allowedHosts,
    };
  }

  private async getBrowser(): Promise<Browser> {
    if (this.closed) {
      throw new OpenScrapeError("BROWSER_UNAVAILABLE", "Browser manager has been closed");
    }
    if (this.browser?.isConnected()) return this.browser;
    if (this.launching) return this.launching;

    this.launching = (async () => {
      let playwright: typeof import("playwright");
      try {
        playwright = await import("playwright");
      } catch (error) {
        throw new OpenScrapeError(
          "BROWSER_UNAVAILABLE",
          "Playwright is not installed. Run `pnpm playwright:install` (or `npx playwright install chromium`).",
          { cause: error },
        );
      }

      const args = [
        "--disable-dev-shm-usage",
        "--disable-gpu",
        "--mute-audio",
        "--disable-extensions",
        "--disable-sync",
        "--no-first-run",
        "--disable-background-networking",
        // Prevent WebRTC/STUN/TURN UDP from bypassing the HTTP/WS host guard.
        "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
        // The guarding proxy is TCP-only; QUIC (UDP) must not bypass it.
        "--disable-quic",
      ];
      // All browser traffic goes through a local proxy that pins the vetted
      // DNS address, closing the Chromium DNS-rebinding TOCTOU window.
      const proxy = this.proxy ?? new SafeBrowserProxy(this.securityOptions());
      if (!this.proxy) {
        await proxy.start();
        this.proxy = proxy;
      }
      args.push(`--proxy-server=http://127.0.0.1:${proxy.listeningPort}`);
      args.push("--proxy-bypass-list=<-loopback>");
      if (typeof process.getuid === "function" && process.getuid() === 0) {
        if (!this.options.allowRoot) {
          throw new OpenScrapeError(
            "BROWSER_UNAVAILABLE",
            "Refusing to launch Chromium as root, which requires disabling the sandbox. " +
              "Run the process as a non-root user, or set OPENSCRAPE_BROWSER_ALLOW_ROOT=true to opt in.",
          );
        }
        args.push("--no-sandbox", "--disable-setuid-sandbox");
      }

      try {
        const browser = await playwright.chromium.launch({
          headless: this.options.headless,
          executablePath: this.options.executablePath,
          args,
          timeout: Math.max(this.options.timeoutMs, 15_000),
        });
        this.browser = browser;
        this.lastError = null;
        browser.on("disconnected", () => {
          this.logger.warn("Browser disconnected");
          if (this.browser === browser) this.browser = null;
        });
        this.logger.info("Browser launched");
        return browser;
      } catch (error) {
        this.lastError = error instanceof Error ? error.message : String(error);
        throw new OpenScrapeError(
          "BROWSER_UNAVAILABLE",
          `Could not launch Chromium: ${this.lastError}. Install it with \`npx playwright install chromium\`.`,
          { cause: error },
        );
      } finally {
        this.launching = null;
      }
    })();

    return this.launching;
  }

  private isAdHost(hostname: string): boolean {
    return AD_HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`));
  }

  private async hostAllowed(url: string): Promise<boolean> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return false;
    }
    const hostname = parsed.hostname;
    const port = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
    // Cache by origin, not hostname: a host that is allowed on :443 must not
    // make the same host allowed on an unlisted port.
    const cacheKey = `${parsed.protocol}//${hostname}:${port}`;
    const cached = this.hostCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.allowed;
    try {
      await validateUrlForFetch(url, this.securityOptions());
      if (this.hostCache.size >= BrowserManager.HOST_CACHE_MAX) this.hostCache.clear();
      this.hostCache.set(cacheKey, {
        allowed: true,
        expiresAt: Date.now() + BrowserManager.HOST_CACHE_TTL_MS,
      });
      return true;
    } catch {
      if (this.hostCache.size >= BrowserManager.HOST_CACHE_MAX) this.hostCache.clear();
      this.hostCache.set(cacheKey, {
        allowed: false,
        expiresAt: Date.now() + BrowserManager.HOST_CACHE_TTL_MS,
      });
      return false;
    }
  }

  private blockWebSockets(context: BrowserContext): void {
    const routeWebSocket = (
      context as unknown as {
        routeWebSocket?: (
          url: string,
          handler: (socket: {
            url(): string;
            connectToServer(): Promise<void> | void;
            close(options?: { code?: number; reason?: string }): Promise<void> | void;
          }) => Promise<void> | void,
        ) => Promise<void>;
      }
    ).routeWebSocket;
    if (typeof routeWebSocket !== "function") return;
    void routeWebSocket.call(context, "**/*", async (socket) => {
      const url = socket.url();
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        await socket.close({ code: 1008, reason: "Blocked WebSocket URL" });
        return;
      }
      if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
        await socket.close({ code: 1008, reason: "Blocked WebSocket protocol" });
        return;
      }
      if (this.options.blockAds && this.isAdHost(parsed.hostname)) {
        await socket.close({ code: 1008, reason: "Blocked WebSocket host" });
        return;
      }
      if (!(await this.hostAllowed(url.replace(/^ws/, "http")))) {
        this.logger.warn("Blocked browser WebSocket", { url });
        await socket.close({ code: 1008, reason: "Blocked WebSocket host" });
        return;
      }
      await socket.connectToServer();
    }).catch((error) => {
      this.logger.warn("Could not install WebSocket route guard", {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  private async installGuards(context: BrowserContext): Promise<void> {
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = request.url();
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        await route.abort("blockedbyclient");
        return;
      }

      if (!["http:", "https:", "data:", "blob:", "about:"].includes(parsed.protocol)) {
        await route.abort("blockedbyclient");
        return;
      }
      if (parsed.protocol === "data:" || parsed.protocol === "blob:" || parsed.protocol === "about:") {
        await route.continue();
        return;
      }
      const bypassPrivate =
        this.options.allowPrivateNetwork === true ||
        isHostnameAllowed(parsed.hostname, this.options.allowedHosts ?? []);
      if (!bypassPrivate && isObviouslyBlockedUrl(url)) {
        this.logger.warn("Blocked browser request", { url });
        await route.abort("blockedbyclient");
        return;
      }
      if (this.options.blockAds && this.isAdHost(parsed.hostname)) {
        await route.abort("blockedbyclient");
        return;
      }
      if (!(await this.hostAllowed(url))) {
        this.logger.warn("Blocked browser request to disallowed host", { url });
        await route.abort("blockedbyclient");
        return;
      }
      await route.continue();
    });
  }

  private async runAction(
    page: Page,
    action: BrowserAction,
    timeout: number,
    log: string[],
    signal?: AbortSignal,
  ): Promise<void> {
    const selector = action.selector;
    switch (action.type) {
      case "click": {
        if (!selector) throw new OpenScrapeError("RENDER_ERROR", "click action requires selector");
        await page.locator(selector).first().click({ timeout });
        log.push(`click ${selector}`);
        break;
      }
      case "type": {
        if (!selector) throw new OpenScrapeError("RENDER_ERROR", "type action requires selector");
        const locator = page.locator(selector).first();
        if (action.text === undefined) throw new OpenScrapeError("RENDER_ERROR", "type action requires text");
        await locator.fill(action.text, { timeout });
        log.push(`type ${selector}`);
        break;
      }
      case "press": {
        await page.keyboard.press(action.key ?? "Enter");
        log.push(`press ${action.key ?? "Enter"}`);
        break;
      }
      case "select": {
        if (!selector) throw new OpenScrapeError("RENDER_ERROR", "select action requires selector");
        await page.locator(selector).first().selectOption(action.value ?? "", { timeout });
        log.push(`select ${selector}`);
        break;
      }
      case "hover": {
        if (!selector) throw new OpenScrapeError("RENDER_ERROR", "hover action requires selector");
        await page.locator(selector).first().hover({ timeout });
        log.push(`hover ${selector}`);
        break;
      }
      case "scroll": {
        const direction = action.direction ?? "down";
        const amount = action.ms && action.ms > 0 ? action.ms : 800;
        await page.evaluate(
          ({ dir, px }) => {
            if (dir === "top") window.scrollTo(0, 0);
            else if (dir === "bottom") window.scrollTo(0, document.body.scrollHeight);
            else window.scrollBy(0, dir === "down" ? px : -px);
          },
          { dir: direction, px: amount },
        );
        log.push(`scroll ${direction}`);
        break;
      }
      case "wait": {
        await sleep(Math.min(action.ms ?? 1000, 30_000), signal);
        log.push(`wait ${action.ms ?? 1000}ms`);
        break;
      }
      default:
        throw new OpenScrapeError("RENDER_ERROR", `Unsupported action: ${String((action as BrowserAction).type)}`);
    }
  }

  async render(options: BrowserRenderOptions): Promise<BrowserRenderResult> {
    const timeout = options.timeoutMs ?? this.options.timeoutMs;
    const signal = options.signal;
    throwIfAborted(signal);
    return this.semaphore.run(
      async () => {
        throwIfAborted(signal);
      const startedAt = Date.now();
      const browser = await this.getBrowser();
      let context: BrowserContext | null = null;
      const actionLog: string[] = [];
      let onAbort: (() => void) | undefined;
      try {
        const mobile = options.mobile ?? false;
        context = await browser.newContext({
          viewport: options.viewport ?? (mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }),
          userAgent:
            options.userAgent ?? (mobile ? MOBILE_USER_AGENT : DESKTOP_USER_AGENT),
          locale: options.locale,
          javaScriptEnabled: true,
          ignoreHTTPSErrors: false,
          serviceWorkers: "block",
          acceptDownloads: false,
          permissions: [],
          isMobile: mobile,
        });
        context.setDefaultTimeout(timeout);
        context.setDefaultNavigationTimeout(timeout);
        await this.installGuards(context);
        this.blockWebSockets(context);

        // Abort an in-flight navigation when the caller cancels or the server
        // shuts down; closing the context rejects pending Playwright calls.
        const activeContext = context;
        onAbort = () => {
          void activeContext.close().catch(() => undefined);
        };
        if (signal) {
          if (signal.aborted) onAbort();
          else signal.addEventListener("abort", onAbort, { once: true });
        }

        const page = await context.newPage();
        page.on("dialog", (dialog) => {
          void dialog.dismiss().catch(() => undefined);
        });

        let statusCode = 0;
        let selectorFound: boolean | undefined;
        let networkIdleTimedOut = false;
        let scrollIterations = 0;
        const requestedWaitUntil = options.waitUntil ?? "domcontentloaded";
        throwIfAborted(signal);
        // Defense in depth: validate the top-level URL before navigation,
        // mirroring the scraper's pre-check. The route guard and pinning
        // proxy remain authoritative for every subresource.
        await validateUrlForFetch(options.url, this.securityOptions());
        // networkidle: navigate on domcontentloaded, then wait a bounded
        // grace period for idle — pages with long-lived connections must
        // degrade gracefully instead of failing the whole render.
        const response = await page.goto(options.url, {
          waitUntil: requestedWaitUntil === "networkidle" ? "domcontentloaded" : requestedWaitUntil,
          timeout,
        });
        statusCode = response?.status() ?? 0;
        if (requestedWaitUntil === "networkidle") {
          try {
            await page.waitForLoadState("networkidle", { timeout: Math.min(3000, timeout) });
          } catch {
            networkIdleTimedOut = true;
          }
        }
        throwIfAborted(signal);

        if (options.waitForSelector) {
          const selectorTimeout = Math.min(
            options.selectorTimeoutMs ?? timeout,
            timeout,
          );
          try {
            await page.waitForSelector(options.waitForSelector, {
              timeout: selectorTimeout,
              state: "attached",
            });
            selectorFound = true;
          } catch (error) {
            selectorFound = false;
            if (options.requireSelector) {
              throw new OpenScrapeError(
                "EXTRACTION_ERROR",
                `Required selector not found within ${selectorTimeout}ms: ${options.waitForSelector}`,
                { cause: error },
              );
            }
            this.logger.warn("waitForSelector timed out", {
              selector: options.waitForSelector,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        }
        let textFound: boolean | undefined;
        if (options.waitForText) {
          const textTimeout = Math.min(options.selectorTimeoutMs ?? timeout, timeout);
          try {
            await page.waitForFunction(
              (needle) => document.body?.innerText?.includes(needle ?? "") ?? false,
              options.waitForText,
              { timeout: textTimeout },
            );
            textFound = true;
          } catch {
            textFound = false;
            this.logger.warn("waitForText timed out", {
              text: options.waitForText.slice(0, 80),
              timeoutMs: textTimeout,
            });
          }
        }
        if (options.waitForTimeout && options.waitForTimeout > 0) {
          await sleep(Math.min(options.waitForTimeout, 30_000), signal);
        }

        for (const action of options.actions ?? []) {
          await this.runAction(page, action, timeout, actionLog, signal);
        }

        if (options.scrollToBottom) {
          const maxScrolls = Math.min(Math.max(options.maxScrolls ?? 5, 0), 50);
          const scrollDelay = Math.min(
            Math.max(options.scrollDelayMs ?? 300, 0),
            5000,
          );
          let lastHeight = await page.evaluate(() => document.documentElement.scrollHeight);
          for (let i = 0; i < maxScrolls; i += 1) {
            await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
            scrollIterations += 1;
            // Poll for a height change up to the delay window: scroll
            // listeners append asynchronously and can lag on loaded runners.
            let newHeight = lastHeight;
            let waited = 0;
            while (waited < scrollDelay) {
              const step = Math.min(50, scrollDelay - waited);
              await sleep(step, signal);
              waited += step;
              newHeight = await page.evaluate(
                () => document.documentElement.scrollHeight,
              );
              if (newHeight !== lastHeight) break;
            }
            if (scrollDelay === 0) {
              newHeight = await page.evaluate(
                () => document.documentElement.scrollHeight,
              );
            }
            if (newHeight === lastHeight) break;
            lastHeight = newHeight;
          }
          actionLog.push(`scrollToBottom ${scrollIterations}`);
        }

        // Give late JS a short chance to settle without blocking on infinite connections.
        try {
          await page.waitForLoadState("networkidle", { timeout: Math.min(3000, timeout) });
        } catch {
          networkIdleTimedOut = true;
        }

        throwIfAborted(signal);
        const pageState: PageStateInfo = await page
          .evaluate(() => {
            const text = document.body?.innerText ?? "";
            const has = (re: RegExp) => re.test(text);
            const any = (sel: string) => document.querySelector(sel) !== null;
            return {
              consentWall:
                any('form[action*="consent"]') ||
                window.location.hostname.startsWith("consent.") ||
                has(/before you continue/i),
              loginRequired: has(
                /sign in to confirm|sign in to continue|please log in|please sign in|log in to continue/i,
              ),
              captchaChallenge:
                any('iframe[src*="captcha"], .g-recaptcha, #captcha, form[action*="sorry"]') ||
                has(/unusual traffic from your computer|are you a robot|not a robot/i),
              unavailable: has(
                /this video is unavailable|video unavailable|this page isn.t available|this content isn.t available|removed for violating/i,
              ),
            };
          })
          .catch(() => ({
            consentWall: false,
            loginRequired: false,
            captchaChallenge: false,
            unavailable: false,
          }));

        const html = await page.content();
        const maxHtmlChars = options.maxHtmlChars ?? this.options.maxHtmlChars ?? 10_000_000;
        if (html.length > maxHtmlChars) {
          throw new OpenScrapeError(
            "TOO_LARGE",
            `Rendered HTML exceeds the ${maxHtmlChars} character limit`,
            { details: { htmlChars: html.length, maxHtmlChars } },
          );
        }
        const finalUrl = page.url();
        const title = await page.title().catch(() => undefined);
        throwIfAborted(signal);

        // Re-validate the final destination after all redirects.
        if (!(await this.hostAllowed(finalUrl))) {
          throw new OpenScrapeError(
            "BLOCKED_HOST",
            `Browser navigation ended on a disallowed host: ${finalUrl}`,
          );
        }

        let screenshot: ScreenshotResult | undefined;
        if (options.screenshot) {
          const fullPage = options.fullPageScreenshot ?? false;
          if (fullPage) {
            // Bound full-page captures before allocating the PNG: an
            // attacker page with an enormous body height would otherwise
            // force a huge allocation (then base64-inflated by 4/3).
            const scrollHeight = await page
              .evaluate(() => document.documentElement.scrollHeight)
              .catch(() => 0);
            if (scrollHeight > 50_000) {
              throw new OpenScrapeError(
                "TOO_LARGE",
                `Page height ${scrollHeight}px exceeds the 50000px full-page screenshot limit`,
                { details: { height: scrollHeight } },
              );
            }
          }
          const buffer = await page.screenshot({
            fullPage,
            type: "png",
            timeout,
          });
          if (buffer.length > 25 * 1024 * 1024) {
            throw new OpenScrapeError(
              "TOO_LARGE",
              `Screenshot exceeds the 25MB limit (${buffer.length} bytes)`,
              { details: { bytes: buffer.length } },
            );
          }
          const viewport = page.viewportSize();
          screenshot = {
            mimeType: "image/png",
            base64: buffer.toString("base64"),
            width: viewport?.width,
            height: fullPage
              ? await page
                  .evaluate(() => document.documentElement.scrollHeight)
                  .catch(() => viewport?.height)
              : viewport?.height,
            fullPage,
          };
        }

        return {
          html,
          finalUrl,
          statusCode,
          title: title || undefined,
          actionLog,
          screenshot,
          diagnostics: {
            waitUntil: requestedWaitUntil,
            navigationStatus: statusCode,
            selectorFound,
            ...(textFound !== undefined ? { textFound } : {}),
            networkIdleTimedOut,
            scrollEnabled: options.scrollToBottom ?? false,
            scrollIterations,
            durationMs: Date.now() - startedAt,
            pageState,
          },
        };
      } catch (error) {
        if (signal?.aborted) {
          throw new OpenScrapeError("CANCELLED", "Browser rendering cancelled", {
            cause: error,
          });
        }
        if (error instanceof OpenScrapeError) throw error;
        const message = error instanceof Error ? error.message : String(error);
        if (/timeout/i.test(message)) {
          throw new OpenScrapeError("TIMEOUT", `Browser navigation timed out after ${timeout}ms`, {
            cause: error,
            retryable: true,
          });
        }
        throw new OpenScrapeError("RENDER_ERROR", `Browser rendering failed: ${message}`, {
          cause: error,
        });
        } finally {
          if (onAbort) signal?.removeEventListener("abort", onAbort);
          if (context) {
            await context.close().catch(() => undefined);
          }
        }
      },
      // Queued renders honor the caller's abort signal and timeout budget
      // instead of waiting unbounded behind long-running renders.
      { signal, queueTimeoutMs: timeout },
    );
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.launching) {
      await this.launching.catch(() => undefined);
    }
    const browser = this.browser;
    this.browser = null;
    this.hostCache.clear();
    if (browser) {
      await browser.close().catch(() => undefined);
    }
    const proxy = this.proxy;
    this.proxy = null;
    if (proxy) {
      await proxy.close().catch(() => undefined);
    }
  }
}

export function createBrowserManager(
  options: BrowserManagerOptions,
): BrowserManager {
  return new BrowserManager(options);
}
