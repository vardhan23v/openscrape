import * as cheerio from "cheerio";

/**
 * YouTube Trending extraction adapter.
 *
 * Parses only data the public page itself serves: the embedded
 * `ytInitialData` JSON (primary) and the rendered DOM (fallback/merge).
 * Nothing is invented: fields absent from the source markup are omitted
 * and counted in `missingFields`. No video content is downloaded and no
 * login/CAPTCHA/consent wall is bypassed — callers surface those states
 * via the browser diagnostics instead.
 */

export interface YouTubeVideoInfo {
  videoId: string;
  title: string;
  url: string;
  channelName?: string;
  channelUrl?: string;
  thumbnailUrl?: string;
  description?: string;
  viewCountText?: string;
  publishedText?: string;
}

export interface YouTubeParseResult {
  videos: YouTubeVideoInfo[];
  source: "ytInitialData" | "dom" | "merged";
  missingFields: Record<string, number>;
}

const WATCH_BASE = "https://www.youtube.com/watch?v=";
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const BASE = "https://www.youtube.com/";

function absolute(raw: unknown, base = BASE): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  try {
    const url = new URL(raw.trim(), base);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** "{simpleText}" / "{"runs":[{text}]}" / plain string -> text */
function textOf(value: unknown): string | undefined {
  if (typeof value === "string") return value.trim() || undefined;
  const record = asRecord(value);
  if (!record) return undefined;
  if (typeof record["simpleText"] === "string") return record["simpleText"].trim() || undefined;
  if (typeof record["content"] === "string") return record["content"].trim() || undefined;
  const runs = record["runs"];
  if (Array.isArray(runs)) {
    const joined = runs
      .map((run) => asRecord(run)?.["text"])
      .filter((t): t is string => typeof t === "string")
      .join("")
      .trim();
    return joined || undefined;
  }
  return undefined;
}

function videoFromRendererNode(node: Record<string, unknown>): YouTubeVideoInfo | null {
  const videoId = stringField(node, "videoId");
  const title = textOf(node["title"]);
  if (!videoId || !VIDEO_ID_RE.test(videoId) || !title) return null;

  const byline =
    asRecord(node["longBylineText"]) ?? asRecord(node["shortBylineText"]) ?? asRecord(node["bylineText"]);
  const channelName =
    textOf(byline) ??
    stringField(asRecord(node["author"]) ?? {}, "name") ??
    stringField(node, "channelName");
  const firstRun = asRecord(Array.isArray(byline?.["runs"]) ? byline["runs"][0] : undefined);
  const browse =
    asRecord(asRecord(firstRun?.["navigationEndpoint"])?.["browseEndpoint"]) ??
    asRecord(asRecord(byline?.["navigationEndpoint"])?.["browseEndpoint"]) ??
    {};
  const channelUrl = absolute(browse["canonicalBaseUrl"]);

  const thumbnails = asRecord(node["thumbnail"])?.["thumbnails"];
  const thumbList = Array.isArray(thumbnails) ? thumbnails : [];
  const thumbnailUrl = absolute(asRecord(thumbList[thumbList.length - 1])?.["url"]);

  const description =
    textOf(node["descriptionSnippet"]) ??
    textOf(node["descriptionText"]) ??
    textOf(node["description"]);

  const viewCountText =
    textOf(node["shortViewCountText"]) ?? textOf(node["viewCountText"]);

  const publishedText = textOf(node["publishedTimeText"]);

  return {
    videoId,
    title,
    url: `${WATCH_BASE}${videoId}`,
    ...(channelName ? { channelName } : {}),
    ...(channelUrl ? { channelUrl } : {}),
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
    ...(description ? { description } : {}),
    ...(viewCountText ? { viewCountText } : {}),
    ...(publishedText ? { publishedText } : {}),
  };
}

function videoFromLockup(node: Record<string, unknown>): YouTubeVideoInfo | null {
  const videoId = stringField(node, "contentId");
  const metadata = asRecord(node["metadata"]);
  const title = textOf(metadata?.["title"]);
  if (!videoId || !VIDEO_ID_RE.test(videoId) || !title) return null;
  const image = asRecord(asRecord(node["contentImage"])?.["thumbnailViewModel"])?.["image"];
  const sources = asRecord(image)?.["sources"];
  const sourceList = Array.isArray(sources) ? sources : [];
  const thumbnailUrl = absolute(asRecord(sourceList[sourceList.length - 1])?.["url"]);
  return {
    videoId,
    title,
    url: `${WATCH_BASE}${videoId}`,
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
  };
}

function collectFromJson(value: unknown, out: Map<string, YouTubeVideoInfo>, depth = 0): void {
  // YouTube nests renderer content ~20 levels deep; cap well above that.
  if (depth > 40 || value === null || value === undefined) return;
  if (Array.isArray(value)) {
    for (const item of value) collectFromJson(item, out, depth + 1);
    return;
  }
  const record = asRecord(value);
  if (!record) return;

  const add = (video: YouTubeVideoInfo | null) => {
    if (video && !out.has(video.videoId)) out.set(video.videoId, video);
  };
  add(videoFromRendererNode(record));
  const nested = asRecord(record["videoRenderer"]) ?? asRecord(record["compactVideoRenderer"]);
  if (nested) add(videoFromRendererNode(nested));
  const lockup = asRecord(record["lockupViewModel"]) ?? asRecord(record["lockupMetadataViewModel"]);
  if (lockup) add(videoFromLockup(lockup));

  for (const child of Object.values(record)) collectFromJson(child, out, depth + 1);
}

function parseInitialData(html: string): unknown | null {
  const marker = html.indexOf("ytInitialData");
  if (marker < 0) return null;
  const start = html.indexOf("{", marker);
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < html.length; i += 1) {
    const ch = html[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inString) {
      if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(start, i + 1)) as unknown;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function cleanDomText(value: string | undefined): string | undefined {
  const cleaned = value?.replace(/\s+/g, " ").trim();
  return cleaned || undefined;
}

function collectFromDom(html: string, baseUrl: string): Map<string, YouTubeVideoInfo> {
  const out = new Map<string, YouTubeVideoInfo>();
  const $ = cheerio.load(html);
  $("ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer").each((_, el) => {
    const container = $(el);
    const anchor = container.find("a#video-title").first();
    const href = anchor.attr("href");
    if (!href) return;
    let videoId: string | null = null;
    try {
      videoId = new URL(href, baseUrl).searchParams.get("v");
    } catch {
      return;
    }
    if (!videoId || !VIDEO_ID_RE.test(videoId) || out.has(videoId)) return;
    const title = cleanDomText(anchor.attr("title")) ?? cleanDomText(anchor.text());
    if (!title) return;

    const channelAnchor = container.find("#channel-name a, ytd-channel-name a").first();
    const channelName = cleanDomText(channelAnchor.text());
    const channelUrl = absolute(channelAnchor.attr("href"), baseUrl);

    const img = container.find("img#thumbnail, img[src*='ytimg.com']").first();
    const thumbnailUrl = absolute(img.attr("src") ?? img.attr("data-src"), baseUrl);

    let viewCountText: string | undefined;
    let publishedText: string | undefined;
    container.find("#metadata-line span, .metadata-text, #metadata span").each((_, span) => {
      const text = cleanDomText($(span).text());
      if (!text) return;
      if (/views|watching/i.test(text)) viewCountText ??= text;
      else if (/(ago|streamed|premiere)/i.test(text)) publishedText ??= text;
    });

    out.set(videoId, {
      videoId,
      title,
      url: `${WATCH_BASE}${videoId}`,
      ...(channelName ? { channelName } : {}),
      ...(channelUrl ? { channelUrl } : {}),
      ...(thumbnailUrl ? { thumbnailUrl } : {}),
      ...(viewCountText ? { viewCountText } : {}),
      ...(publishedText ? { publishedText } : {}),
    });
  });
  return out;
}

const OPTIONAL_FIELDS = [
  "channelName",
  "channelUrl",
  "thumbnailUrl",
  "description",
  "viewCountText",
  "publishedText",
] as const;

export function parseYouTubeTrendingHtml(
  html: string,
  baseUrl = BASE,
): YouTubeParseResult {
  const jsonVideos = new Map<string, YouTubeVideoInfo>();
  const initial = parseInitialData(html);
  if (initial !== null) collectFromJson(initial, jsonVideos);

  const domVideos = collectFromDom(html, baseUrl);

  const merged = new Map<string, YouTubeVideoInfo>();
  for (const [id, video] of jsonVideos) {
    const dom = domVideos.get(id);
    merged.set(id, dom ? { ...dom, ...withoutEmpty(video) } : video);
  }
  for (const [id, video] of domVideos) {
    if (!merged.has(id)) merged.set(id, video);
  }

  const source: YouTubeParseResult["source"] =
    jsonVideos.size > 0 && domVideos.size > 0
      ? "merged"
      : jsonVideos.size > 0
        ? "ytInitialData"
        : "dom";

  const videos = [...merged.values()];
  const missingFields: Record<string, number> = {};
  for (const field of OPTIONAL_FIELDS) {
    missingFields[field] = videos.filter((v) => v[field] === undefined).length;
  }
  return { videos, source, missingFields };
}

function withoutEmpty(video: YouTubeVideoInfo): Partial<YouTubeVideoInfo> {
  const out: Partial<YouTubeVideoInfo> = {};
  for (const [key, value] of Object.entries(video)) {
    if (value !== undefined) (out as Record<string, unknown>)[key] = value;
  }
  return out;
}

export function trendingUrl(region?: string): string {
  return region
    ? `https://www.youtube.com/feed/trending?gl=${encodeURIComponent(region)}`
    : "https://www.youtube.com/feed/trending";
}
