import * as cheerio from "cheerio";
import { JSDOM, VirtualConsole } from "jsdom";
import { Readability } from "@mozilla/readability";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";
import {
  isSameSite,
  normalizeUrl,
  resolveUrl,
  sanitizeText,
  type HeadingInfo,
  type ImageInfo,
  type LinkInfo,
  type PageMetadata,
  type StructuredDataEntry,
} from "@openscrape/shared";

const MAX_LINKS = 5000;
const MAX_IMAGES = 1000;
const MAX_HEADINGS = 1000;
const MAX_STRUCTURED_ENTRIES = 50;
// @graph wrappers nest a level or two on real pages; anything far deeper is
// adversarial and must not recurse unboundedly.
const MAX_STRUCTURED_DEPTH = 10;

const REMOVE_SELECTOR =
  "script,style,noscript,template,iframe,object,embed,form,button,input,select,textarea,svg,canvas,link,meta,base";

const BOILERPLATE_SELECTOR = [
  "nav",
  "header",
  "footer",
  "aside",
  ".nav",
  ".navbar",
  ".navigation",
  ".menu",
  ".sidebar",
  ".side-bar",
  ".footer",
  ".header",
  ".ad",
  ".ads",
  ".advert",
  ".advertisement",
  ".banner",
  ".cookie",
  ".cookies",
  ".consent",
  ".social",
  ".share",
  ".comments",
  ".related",
  "[role=navigation]",
  "[role=banner]",
  "[role=contentinfo]",
  "[aria-hidden=true]",
].join(",");

function absoluteUrl(href: string | undefined, baseUrl: string): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (
    !trimmed ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("javascript:") ||
    trimmed.startsWith("mailto:") ||
    trimmed.startsWith("tel:") ||
    trimmed.startsWith("data:")
  ) {
    return null;
  }
  return resolveUrl(trimmed, baseUrl);
}

function metaContent(
  $: cheerio.CheerioAPI,
  names: string[],
): string | undefined {
  for (const name of names) {
    const value =
      $(`meta[name="${name}"]`).attr("content") ??
      $(`meta[property="${name}"]`).attr("content") ??
      $(`meta[itemprop="${name}"]`).attr("content");
    if (value?.trim()) return value.trim();
  }
  return undefined;
}

function firstJsonLdValue(
  entries: StructuredDataEntry[],
  keys: string[],
): string | undefined {
  for (const entry of entries) {
    for (const key of keys) {
      const value = entry.data[key];
      if (typeof value === "string" && value.trim()) return value.trim();
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const name = (value as Record<string, unknown>).name;
        if (typeof name === "string" && name.trim()) return name.trim();
      }
      if (Array.isArray(value)) {
        for (const item of value) {
          if (typeof item === "string" && item.trim()) return item.trim();
          if (item && typeof item === "object") {
            const name = (item as Record<string, unknown>).name;
            if (typeof name === "string" && name.trim()) return name.trim();
          }
        }
      }
    }
  }
  return undefined;
}

function firstSrcsetUrl(srcset: string | undefined): string | undefined {
  if (!srcset) return undefined;
  const firstCandidate = srcset.split(",")[0]?.trim();
  return firstCandidate ? firstCandidate.split(/\s+/)[0] : undefined;
}

function parseJsonLd($: cheerio.CheerioAPI): StructuredDataEntry[] {
  const entries: StructuredDataEntry[] = [];
  const seen = new Set<string>();
  $('script[type="application/ld+json"]').each((_, element) => {
    if (entries.length >= MAX_STRUCTURED_ENTRIES) return;
    // Some generators wrap JSON-LD in an HTML comment (<!-- ... -->);
    // strip the wrapper on a best-effort basis before parsing.
    const raw = $(element)
      .contents()
      .text()
      .trim()
      .replace(/^<!--/, "")
      .replace(/-->$/, "")
      .trim();
    if (!raw) return;
    try {
      const parsed: unknown = JSON.parse(raw);
      const push = (item: unknown, depth = 0) => {
        // Enforce the cap inside @graph/array expansion too, not just
        // between script blocks: one block must not expand past it.
        if (entries.length >= MAX_STRUCTURED_ENTRIES) return;
        if (depth > MAX_STRUCTURED_DEPTH) return;
        if (!item || typeof item !== "object" || Array.isArray(item)) return;
        const record = item as Record<string, unknown>;
        if (Array.isArray(record["@graph"])) {
          for (const graphItem of record["@graph"]) {
            if (entries.length >= MAX_STRUCTURED_ENTRIES) break;
            push(graphItem, depth + 1);
          }
          return;
        }
        const rawType = record["@type"];
        const type = Array.isArray(rawType)
          ? rawType.join(", ")
          : typeof rawType === "string"
            ? rawType
            : "Unknown";
        // Identical blocks (templating mistakes, duplicated embeds) must
        // not surface as duplicate records downstream.
        const fingerprint = JSON.stringify(record);
        if (seen.has(fingerprint)) return;
        seen.add(fingerprint);
        entries.push({ type, data: record });
      };
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (entries.length >= MAX_STRUCTURED_ENTRIES) break;
          push(item);
        }
      } else {
        push(parsed);
      }
    } catch {
      // Ignore malformed JSON-LD.
    }
  });
  return entries;
}

function extractHeadings($: cheerio.CheerioAPI): HeadingInfo[] {
  const headings: HeadingInfo[] = [];
  $("h1,h2,h3,h4,h5,h6").each((_, element) => {
    if (headings.length >= MAX_HEADINGS) return;
    const tag = element.tagName.toLowerCase();
    const text = $(element).text().replace(/\s+/g, " ").trim();
    if (!text) return;
    headings.push({
      level: Number(tag.slice(1)),
      text: text.slice(0, 500),
      ...($(element).attr("id") ? { id: $(element).attr("id") } : {}),
    });
  });
  return headings;
}

function extractLinks($: cheerio.CheerioAPI, baseUrl: string): LinkInfo[] {
  const links: LinkInfo[] = [];
  const seen = new Set<string>();
  $("a[href]").each((_, element) => {
    if (links.length >= MAX_LINKS) return;
    const href = $(element).attr("href");
    const absolute = absoluteUrl(href, baseUrl);
    if (!absolute) return;
    let normalized: string;
    try {
      normalized = normalizeUrl(absolute, undefined, { removeTracking: true });
    } catch {
      return;
    }
    if (seen.has(normalized)) return;
    seen.add(normalized);
    const text = $(element).text().replace(/\s+/g, " ").trim().slice(0, 300);
    const rel = $(element).attr("rel");
    links.push({
      // Emit the same normalized URL used for dedupe: emitting the raw
      // absolute URL kept tracking parameters the dedupe had discarded.
      url: normalized,
      text,
      ...(rel ? { rel } : {}),
      internal: isSameSite(absolute, baseUrl),
    });
  });
  return links;
}

function extractImages($: cheerio.CheerioAPI, baseUrl: string): ImageInfo[] {
  const images: ImageInfo[] = [];
  const seen = new Set<string>();
  const pushImage = (rawSrc: string | undefined, alt: string | undefined, width?: number, height?: number) => {
    if (images.length >= MAX_IMAGES) return;
    const absolute = absoluteUrl(rawSrc, baseUrl);
    if (!absolute || seen.has(absolute)) return;
    seen.add(absolute);
    images.push({
      url: absolute,
      ...(alt?.trim() ? { alt: alt.trim() } : {}),
      ...(width !== undefined && Number.isFinite(width) ? { width } : {}),
      ...(height !== undefined && Number.isFinite(height) ? { height } : {}),
    });
  };
  $("img").each((_, element) => {
    if (images.length >= MAX_IMAGES) return;
    const src =
      $(element).attr("src") ??
      $(element).attr("data-src") ??
      $(element).attr("data-lazy-src") ??
      // Lazy/responsive markup often carries only srcset.
      firstSrcsetUrl($(element).attr("srcset"));
    pushImage(
      src,
      $(element).attr("alt"),
      Number.parseInt($(element).attr("width") ?? "", 10),
      Number.parseInt($(element).attr("height") ?? "", 10),
    );
  });
  // <picture><source srcset> carries the real asset on responsive pages.
  $("source[srcset]").each((_, element) => {
    pushImage(firstSrcsetUrl($(element).attr("srcset")), undefined);
  });
  return images;
}

function makeAbsoluteAndSafe(
  $: cheerio.CheerioAPI,
  baseUrl: string,
  includeImages: boolean,
): void {
  $("a[href]").each((_, element) => {
    const href = $(element).attr("href");
    const absolute = absoluteUrl(href, baseUrl);
    if (absolute) $(element).attr("href", absolute);
    else $(element).removeAttr("href");
  });
  $("img").each((_, element) => {
    if (!includeImages) {
      $(element).remove();
      return;
    }
    const src =
      $(element).attr("src") ??
      $(element).attr("data-src") ??
      $(element).attr("data-lazy-src") ??
      firstSrcsetUrl($(element).attr("srcset"));
    const absolute = absoluteUrl(src, baseUrl);
    if (absolute) $(element).attr("src", absolute);
    else $(element).remove();
    $(element).removeAttr("srcset").removeAttr("data-src").removeAttr("data-lazy-src");
  });
  $("*").each((_, element) => {
    const attribs = (element as unknown as { attribs?: Record<string, string> }).attribs;
    if (!attribs) return;
    for (const attribute of Object.keys(attribs)) {
      if (/^on/i.test(attribute)) {
        $(element).removeAttr(attribute);
        continue;
      }
      if (attribute === "style" && /expression|javascript:/i.test(attribs[attribute] ?? "")) {
        $(element).removeAttr(attribute);
      }
      if (["href", "src", "action", "formaction", "xlink:href"].includes(attribute)) {
        const value = (attribs[attribute] ?? "").trim().toLowerCase();
        if (value.startsWith("javascript:") || value.startsWith("vbscript:")) {
          $(element).removeAttr(attribute);
        }
      }
    }
  });
}

function sanitizeContentHtml(
  html: string,
  baseUrl: string,
  options: { includeImages: boolean; removeBoilerplate: boolean },
): string {
  const $ = cheerio.load(html, null, false);
  $(REMOVE_SELECTOR).remove();
  if (options.removeBoilerplate) $(BOILERPLATE_SELECTOR).remove();
  makeAbsoluteAndSafe($, baseUrl, options.includeImages);
  return $.html();
}

function htmlToPlainText(html: string): string {
  const $ = cheerio.load(html, null, false);
  $(REMOVE_SELECTOR).remove();
  $("br").replaceWith("\n");
  $(
    "p,div,section,article,main,header,footer,aside,nav,li,tr,h1,h2,h3,h4,h5,h6,blockquote,pre,table,ul,ol",
  ).each((_, element) => {
    $(element).append("\n");
  });
  // Separate table cells with a space so "Free"/"0" does not fuse into
  // "Free0" in plain-text output (Markdown tables are unaffected).
  $("td,th").each((_, element) => {
    $(element).append(" ");
  });
  const text = $.root().text();
  return sanitizeText(text)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function createTurndown(includeImages: boolean): TurndownService {
  const turndown = new TurndownService({
    headingStyle: "atx",
    hr: "---",
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
    fence: "```",
    emDelimiter: "_",
    strongDelimiter: "**",
    linkStyle: "inlined",
  });
  turndown.use(gfm);
  turndown.remove(["script", "style", "noscript"]);
  turndown.addRule("image", {
    filter: "img",
    replacement: (_content, node) => {
      if (!includeImages) return "";
      const element = node as unknown as { getAttribute(name: string): string | null };
      const src = element.getAttribute("src");
      if (!src) return "";
      const alt = (element.getAttribute("alt") ?? "").replace(/[[\]]/g, "");
      return `![${alt}](${src})`;
    },
  });
  return turndown;
}

export interface HtmlExtraction {
  title?: string;
  description?: string;
  language?: string;
  author?: string;
  publishedAt?: string;
  canonicalUrl?: string;
  favicon?: string;
  metadata: PageMetadata;
  headings: HeadingInfo[];
  links: LinkInfo[];
  images: ImageInfo[];
  structuredData: StructuredDataEntry[];
  fullHtml: string;
  cleanHtml: string;
  fullText: string;
  cleanText: string;
  fullMarkdown: string;
  cleanMarkdown: string;
  readabilitySucceeded: boolean;
  warnings: string[];
  scriptCount: number;
  emptyAppShell: boolean;
}

export function extractHtml(
  html: string,
  baseUrl: string,
  options: { includeImages?: boolean; computeFull?: boolean } = {},
): HtmlExtraction {
  const includeImages = options.includeImages ?? false;
  const computeFull = options.computeFull ?? true;
  const warnings: string[] = [];
  const $ = cheerio.load(html);
  const structuredData = parseJsonLd($);
  const headings = extractHeadings($);
  const links = extractLinks($, baseUrl);
  const images = extractImages($, baseUrl);

  const titleTag = $("title").first().text().trim() || undefined;
  const ogTitle = metaContent($, ["og:title", "twitter:title"]);
  const description =
    metaContent($, ["description", "og:description", "twitter:description"]) ?? undefined;
  const language = $("html").attr("lang")?.trim() || undefined;
  const author =
    metaContent($, ["author", "article:author", "twitter:creator"]) ??
    firstJsonLdValue(structuredData, ["author", "creator"]);
  const publishedAt =
    metaContent($, [
      "article:published_time",
      "datePublished",
      "date",
      "og:published_time",
      "publish-date",
    ]) ?? firstJsonLdValue(structuredData, ["datePublished", "dateCreated", "uploadDate"]);
  const siteName = metaContent($, ["og:site_name"]);
  const ogImage = metaContent($, ["og:image", "twitter:image"]);
  const keywordsRaw = metaContent($, ["keywords"]);
  const robots = metaContent($, ["robots"]);
  const canonicalRaw = $('link[rel="canonical"]').attr("href");
  const faviconRaw =
    $('link[rel="icon"]').attr("href") ??
    $('link[rel="shortcut icon"]').attr("href") ??
    $('link[rel="apple-touch-icon"]').attr("href");

  const canonicalUrl = absoluteUrl(canonicalRaw, baseUrl) ?? undefined;
  const favicon = absoluteUrl(faviconRaw, baseUrl) ?? absoluteUrl("/favicon.ico", baseUrl) ?? undefined;

  const metadata: PageMetadata = {
    title: ogTitle ?? titleTag ?? undefined,
    description,
    canonicalUrl,
    language,
    author,
    publishedAt,
    siteName,
    favicon,
    ogImage: absoluteUrl(ogImage, baseUrl) ?? undefined,
    keywords: keywordsRaw
      ? keywordsRaw
          .split(",")
          .map((keyword) => keyword.trim())
          .filter(Boolean)
      : undefined,
    robots,
  };

  // Full page: keep layout/navigation but strip active content.
  const bodyHtml = $("body").length > 0 ? $("body").html() ?? "" : html;
  const fullHtml = sanitizeContentHtml(bodyHtml, baseUrl, {
    includeImages,
    removeBoilerplate: false,
  });

  let cleanHtml = "";
  let cleanText = "";
  let readabilitySucceeded = false;
  let readabilityTitle: string | undefined;
  let readabilityExcerpt: string | undefined;

  try {
    if (html.length > 5_000_000) {
      throw new Error("document exceeds the 5 MB Readability limit");
    }
    const virtualConsole = new VirtualConsole();
    const dom = new JSDOM(html, { url: baseUrl, virtualConsole });
    const reader = new Readability(dom.window.document, { charThreshold: 120 });
    const article = reader.parse();
    dom.window.close();
    if (article?.content && (article.textContent ?? "").trim().length > 0) {
      readabilitySucceeded = true;
      readabilityTitle = article.title || undefined;
      readabilityExcerpt = article.excerpt || undefined;
      cleanHtml = sanitizeContentHtml(article.content, baseUrl, {
        includeImages,
        removeBoilerplate: true,
      });
      cleanText = sanitizeText(article.textContent ?? "")
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    }
  } catch {
    warnings.push("Readability main-content extraction failed; used a DOM fallback.");
  }

  if (!cleanHtml) {
    const fallback = cheerio.load(html);
    const candidate =
      fallback("main").first().length > 0
        ? fallback("main").first()
        : fallback("article").first().length > 0
          ? fallback("article").first()
          : fallback('[role="main"]').first().length > 0
            ? fallback('[role="main"]').first()
            : fallback("body").first();
    cleanHtml = sanitizeContentHtml(candidate.html() ?? bodyHtml, baseUrl, {
      includeImages,
      removeBoilerplate: true,
    });
    cleanText = htmlToPlainText(cleanHtml);
    warnings.push("Main-content heuristics used instead of Readability.");
  }

  const fullText = computeFull ? htmlToPlainText(fullHtml) : "";
  const turndown = createTurndown(includeImages);
  let fullMarkdown = "";
  let cleanMarkdown = "";
  if (computeFull) {
    try {
      fullMarkdown = turndown.turndown(fullHtml).trim();
    } catch {
      fullMarkdown = fullText;
    }
  }
  try {
    cleanMarkdown = turndown.turndown(cleanHtml).trim();
  } catch {
    cleanMarkdown = cleanText;
  }

  const scriptCount = $("script").length;
  const appRootSelectors = ["#root", "#app", "#__next", "#__nuxt", "[data-reactroot]", "app-root", "#application"];
  const emptyAppShell = appRootSelectors.some((selector) => {
    const element = $(selector).first();
    return element.length > 0 && element.text().trim().length < 20 && element.children().length <= 3;
  });

  if (ogTitle && titleTag && ogTitle !== titleTag) {
    metadata.ogTitle = ogTitle;
  }
  if (readabilityExcerpt) metadata.excerpt = readabilityExcerpt;

  return {
    title: readabilityTitle ?? metadata.title ?? titleTag ?? undefined,
    description,
    language,
    author,
    publishedAt,
    canonicalUrl,
    favicon,
    metadata,
    headings,
    links,
    images,
    structuredData,
    fullHtml,
    cleanHtml,
    fullText,
    cleanText,
    fullMarkdown,
    cleanMarkdown,
    readabilitySucceeded,
    warnings,
    scriptCount,
    emptyAppShell,
  };
}

/**
 * Decide whether an HTTP response is an empty JavaScript shell that needs a
 * real browser. Deliberately conservative to avoid launching Chromium for
 * simple static pages.
 */
export function needsBrowserRendering(
  extraction: HtmlExtraction,
  rawHtml: string,
  minContentChars = 250,
): boolean {
  const cleanLength = extraction.cleanText.trim().length;
  const fullLength = extraction.fullText.trim().length;
  const bestLength = Math.max(cleanLength, fullLength);
  if (bestLength >= Math.max(minContentChars, 400)) return false;

  const lower = rawHtml.slice(0, 500_000).toLowerCase();
  const explicitJsWarning =
    lower.includes("enable javascript") ||
    lower.includes("requires javascript") ||
    lower.includes("javascript is required") ||
    lower.includes("javascript is disabled");
  if (explicitJsWarning) return true;

  const frameworkMarkers =
    lower.includes("__next_data__") ||
    lower.includes("__nuxt__") ||
    lower.includes("ng-version") ||
    lower.includes("data-reactroot") ||
    lower.includes('id="root"') ||
    lower.includes("id='root'") ||
    lower.includes('id="app"') ||
    lower.includes("window.__initial_state__");

  if (extraction.emptyAppShell) return true;
  if (frameworkMarkers && bestLength < 200 && extraction.scriptCount >= 2) return true;
  if (bestLength < 40 && extraction.scriptCount >= 3) return true;
  return false;
}

/**
 * Readability removes the page's H1 when it duplicates the document title.
 * Agents benefit from seeing the title in the Markdown body, so restore it when
 * it is missing from the start of the extracted content.
 */
export function ensureTitleInMarkdown(markdown: string, title?: string): string {
  const trimmed = markdown.trim();
  if (!title) return trimmed;
  const heading = `# ${title}`;
  const head = trimmed.slice(0, 400).toLowerCase();
  if (head.includes(heading.toLowerCase()) || head.includes(title.toLowerCase())) {
    return trimmed;
  }
  return trimmed ? `${heading}\n\n${trimmed}` : heading;
}

export function compactMarkdown(markdown: string): string {
  // Preserve fenced code blocks byte-for-byte while collapsing excess whitespace.
  const parts = markdown.split(/(```[\s\S]*?```)/g);
  return parts
    .map((part, index) => {
      if (index % 2 === 1) return part;
      const lines = part.split("\n").map((line) => line.replace(/[ \t]+$/g, ""));
      const output: string[] = [];
      let blankRun = 0;
      for (const line of lines) {
        const isBlank = line.trim().length === 0;
        if (isBlank) {
          blankRun += 1;
          if (blankRun > 2) continue;
          output.push("");
          continue;
        }
        blankRun = 0;
        if (/^\[[^\]]*\]\([^)]*\)$/.test(line.trim())) continue; // link-only nav rows
        output.push(line.replace(/\s+/g, " ").replace(/\s+([,.;:!?])/g, "$1"));
      }
      return output.join("\n").trim();
    })
    .join("\n")
    .trim();
}
