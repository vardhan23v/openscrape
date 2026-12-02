import { OpenScrapeError } from "./errors.js";

const TRACKING_PARAM_PREFIXES = ["utm_", "pk_", "mtm_", "mc_"];
const TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "gclsrc",
  "dclid",
  "msclkid",
  "yclid",
  "_ga",
  "_gl",
  "ref",
  "referrer",
  "source",
  "spm",
  "igshid",
  "mc_cid",
  "mc_eid",
  "vero_conv",
  "vero_id",
  "wickedid",
  "oly_anon_id",
  "oly_enc_id",
  "rb_clickid",
  "s_cid",
  "elqTrackId",
  "assetType",
  "assetId",
]);

export interface NormalizeUrlOptions {
  stripHash?: boolean;
  removeTracking?: boolean;
  removeDefaultPort?: boolean;
  sortQuery?: boolean;
  removeTrailingSlash?: boolean;
  ignoreQueryParameters?: boolean;
  stripWww?: boolean;
}

export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export function parseHttpUrl(input: string, base?: string): URL {
  let url: URL;
  try {
    url = base ? new URL(input, base) : new URL(input);
  } catch {
    throw new OpenScrapeError("INVALID_URL", `Invalid URL: ${input}`, {
      details: { input },
    });
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new OpenScrapeError("BLOCKED_PROTOCOL", `Unsupported protocol: ${url.protocol}`, {
      details: { protocol: url.protocol },
    });
  }
  if (!url.hostname) {
    throw new OpenScrapeError("INVALID_URL", `URL has no hostname: ${input}`);
  }
  return url;
}

/**
 * Normalize a URL for crawling/deduplication. The default keeps query strings
 * (they often select distinct content) but removes fragments and tracking noise.
 */
export function normalizeUrl(
  input: string,
  base?: string,
  options: NormalizeUrlOptions = {},
): string {
  const {
    stripHash = true,
    removeTracking = true,
    removeDefaultPort = true,
    sortQuery = true,
    removeTrailingSlash = true,
    ignoreQueryParameters = false,
    stripWww = false,
  } = options;

  let url: URL;
  try {
    url = base ? new URL(input, base) : new URL(input);
  } catch {
    throw new OpenScrapeError("INVALID_URL", `Invalid URL: ${input}`);
  }

  url.protocol = url.protocol.toLowerCase();
  url.hostname = url.hostname.toLowerCase();

  if (stripHash) url.hash = "";

  if (removeDefaultPort) {
    if (url.protocol === "http:" && url.port === "80") url.port = "";
    if (url.protocol === "https:" && url.port === "443") url.port = "";
  }

  if (stripWww && url.hostname.startsWith("www.")) {
    url.hostname = url.hostname.slice(4);
  }

  if (ignoreQueryParameters) {
    url.search = "";
  } else if (removeTracking || sortQuery) {
    const entries = [...url.searchParams.entries()].filter(([key]) => {
      if (!removeTracking) return true;
      return (
        !TRACKING_PARAMS.has(key) &&
        !TRACKING_PARAM_PREFIXES.some((prefix) => key.toLowerCase().startsWith(prefix))
      );
    });
    if (sortQuery) entries.sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)));
    url.search = "";
    for (const [key, value] of entries) url.searchParams.append(key, value);
  }

  if (url.pathname === "") url.pathname = "/";
  if (removeTrailingSlash && url.pathname.length > 1 && url.pathname.endsWith("/")) {
    url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  }

  return url.toString();
}

export function getDomain(url: string): string {
  return new URL(url).hostname.toLowerCase();
}

export function getOrigin(url: string): string {
  return new URL(url).origin;
}

export function isSameSite(candidate: string, base: string, allowSubdomains = false): boolean {
  let a: URL;
  let b: URL;
  try {
    a = new URL(candidate);
    b = new URL(base);
  } catch {
    return false;
  }
  if (a.hostname === b.hostname) return true;
  if (!allowSubdomains) return false;
  return a.hostname.endsWith(`.${b.hostname}`) || b.hostname.endsWith(`.${a.hostname}`);
}

/** Convert a glob (`*`, `**`, `?`) to a regular expression. */
export function globToRegExp(glob: string): RegExp {
  let result = "";
  let index = 0;
  while (index < glob.length) {
    const char = glob[index]!;
    if (char === "*") {
      if (glob[index + 1] === "*") {
        result += ".*";
        index += 2;
        continue;
      }
      result += "[^/]*";
      index += 1;
      continue;
    }
    if (char === "?") {
      result += "[^/]";
      index += 1;
      continue;
    }
    result += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    index += 1;
  }
  return new RegExp(`^${result}$`, "i");
}

function patternMatchesUrl(pattern: string, url: URL): boolean {
  const trimmed = pattern.trim();
  if (!trimmed) return false;
  const regex = globToRegExp(trimmed);
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return regex.test(url.toString()) || regex.test(`${url.origin}${url.pathname}`);
  }
  const path = url.pathname;
  const withSearch = `${url.pathname}${url.search}`;
  return regex.test(path) || regex.test(withSearch) || regex.test(url.toString());
}

export interface UrlFilterOptions {
  includePaths?: string[];
  excludePaths?: string[];
}

export function matchesUrlFilters(url: string, filters: UrlFilterOptions): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const include = filters.includePaths ?? [];
  const exclude = filters.excludePaths ?? [];
  if (exclude.some((pattern) => patternMatchesUrl(pattern, parsed))) return false;
  if (include.length === 0) return true;
  return include.some((pattern) => patternMatchesUrl(pattern, parsed));
}

export function resolveUrl(href: string, base: string): string | null {
  try {
    const url = new URL(href, base);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

const CATEGORY_RULES: Array<{ category: string; pattern: RegExp }> = [
  { category: "docs", pattern: /\/(docs?|documentation|guide|guides|manual|reference|api)\b/i },
  { category: "blog", pattern: /\/(blog|posts?|articles?|news|insights|stories)\b/i },
  { category: "product", pattern: /\/(products?|pricing|plans?|features?|solutions?)\b/i },
  { category: "company", pattern: /\/(about|company|team|careers?|jobs?|contact|legal|privacy|terms)\b/i },
  { category: "support", pattern: /\/(support|help|faq|community|status)\b/i },
  { category: "account", pattern: /\/(login|signin|signup|register|account|dashboard|settings)\b/i },
  { category: "assets", pattern: /\.(pdf|zip|png|jpe?g|gif|svg|webp|mp4|mp3|css|js|xml|json|txt)$/i },
];

export function categorizeUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "other";
  }
  if (parsed.pathname === "/" || parsed.pathname === "") return "homepage";
  for (const rule of CATEGORY_RULES) {
    if (rule.pattern.test(parsed.pathname)) return rule.category;
  }
  const depth = parsed.pathname.split("/").filter(Boolean).length;
  return depth > 2 ? "deep" : "page";
}

export function isAssetUrl(url: string): boolean {
  try {
    return /\.(pdf|zip|png|jpe?g|gif|svg|webp|avif|mp4|mp3|wav|css|js|xml|rss|ico|woff2?|ttf)$/i.test(
      new URL(url).pathname,
    );
  } catch {
    return false;
  }
}
