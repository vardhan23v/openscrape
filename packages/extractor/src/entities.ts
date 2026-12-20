import * as cheerio from "cheerio";
import type { StructuredDataEntry } from "@openscrape/shared";

/**
 * Deterministic typed-entity extraction (Phase 1 core intelligence).
 *
 * Product / Article / JobPosting entities are built from, in priority
 * order: JSON-LD entries (raw `data` objects from the scraper), then
 * named-field microdata (itemprop) from the HTML. HTML heuristics may
 * *fill* a field only when neither source has it, and the fill is
 * recorded in `provenance` — no value is ever invented. This module is
 * pure (no fetching) so MCP, REST and SDK consumers share one behavior.
 */

export type EntityKind = "product" | "article" | "jobPosting";
export type FieldSource = "json-ld" | "microdata" | "heuristic";

export interface ExtractedEntity {
  kind: EntityKind;
  /** e.g. "Product", "NewsArticle", "JobPosting" — as declared in the source. */
  sourceType: string;
  fields: Record<string, unknown>;
  /** entity field -> where the value came from. */
  provenance: Record<string, FieldSource>;
}

export interface EntityExtractionInput {
  html: string;
  structuredData: StructuredDataEntry[];
  metadata?: Record<string, unknown>;
  title?: string;
  cleanText?: string;
  headings?: Array<{ level: number; text: string }>;
  canonicalUrl?: string;
  baseUrl: string;
}

const PRODUCT_TYPES = new Set(["product"]);
const ARTICLE_TYPES = new Set([
  "article",
  "newsarticle",
  "blogposting",
  "blog",
  "report",
  "techarticle",
  "scholarlyarticle",
  "socialmediaposting",
  "discussionforumposting",
]);
const JOB_TYPES = new Set(["jobposting"]);

const MAX_ENTRIES = 10;

function kindFor(type: string, want: EntityKind): boolean {
  const normalized = type.toLowerCase().replace(/[^a-z]/g, "");
  if (want === "product") return PRODUCT_TYPES.has(normalized);
  if (want === "article") return ARTICLE_TYPES.has(normalized);
  return JOB_TYPES.has(normalized);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function cleanText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value.replace(/\s+/g, " ").trim();
  return cleaned || undefined;
}

function nameOf(value: unknown): string | undefined {
  if (typeof value === "string") return cleanText(value);
  const record = asRecord(value);
  return record ? cleanText(record["name"]) : undefined;
}

function urlOf(value: unknown, base: string): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  try {
    const url = new URL(value.trim(), base);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function imageUrls(value: unknown, base: string): string[] {
  const out: string[] = [];
  const push = (item: unknown) => {
    const url = urlOf(item, base);
    if (url && !out.includes(url)) out.push(url);
  };
  if (typeof value === "string") push(value);
  else if (Array.isArray(value)) value.forEach(push);
  else {
    const record = asRecord(value);
    if (record) push(record["url"] ?? record["contentUrl"]);
  }
  return out.slice(0, 20);
}

function numberOf(value: unknown): number | undefined {
  // Negative numbers are never valid for prices/counts/ratings here.
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : undefined;
  if (typeof value === "string") {
    const cleaned = value.replace(/[^0-9.,-]/g, "").replace(/,/g, "");
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) && cleaned !== "" && parsed >= 0 ? parsed : undefined;
  }
  return undefined;
}

function stringList(value: unknown): string[] {
  const out: string[] = [];
  const push = (item: unknown) => {
    if (typeof item === "string" && item.trim() && !out.includes(item.trim())) {
      out.push(item.trim());
    }
  };
  if (Array.isArray(value)) value.forEach(push);
  else push(value);
  return out;
}

type Setter = (field: string, value: unknown, source: FieldSource) => void;

function makeSetter(
  fields: Record<string, unknown>,
  provenance: Record<string, FieldSource>,
): Setter {
  return (field, value, source) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value) && value.length === 0) return;
    if (typeof value === "string" && value.trim() === "") return;
    if (fields[field] !== undefined) return;
    fields[field] = value;
    provenance[field] = source;
  };
}

/** Depth-limited @graph/array walk collecting records of a wanted kind. */
function collectKind(
  value: unknown,
  want: EntityKind,
  out: Record<string, unknown>[],
  seen: Set<object>,
  depth = 0,
): void {
  if (depth > 8 || value === null || typeof value !== "object") return;
  if (seen.has(value as object)) return;
  seen.add(value as object);
  if (Array.isArray(value)) {
    for (const item of value) collectKind(item, want, out, seen, depth + 1);
    return;
  }
  const record = value as Record<string, unknown>;
  const rawType = record["@type"];
  const types = Array.isArray(rawType)
    ? rawType.filter((t): t is string => typeof t === "string")
    : typeof rawType === "string"
      ? [rawType]
      : [];
  if (types.some((t) => kindFor(t, want))) out.push(record);
  for (const [key, child] of Object.entries(record)) {
    if (key === "@type") continue;
    collectKind(child, want, out, seen, depth + 1);
  }
}

function resolveNode(
  value: unknown,
  byId: Map<string, Record<string, unknown>>,
): Record<string, unknown> | null {
  const record = asRecord(value);
  if (record) return record;
  if (typeof value === "string") return byId.get(value) ?? null;
  return null;
}

function buildIdIndex(entries: StructuredDataEntry[]): Map<string, Record<string, unknown>> {
  const byId = new Map<string, Record<string, unknown>>();
  for (const entry of entries) {
    const id = entry.data["@id"];
    if (typeof id === "string") byId.set(id, entry.data);
  }
  return byId;
}

/* ------------------------------------------------------------------ */
/* Product                                                             */
/* ------------------------------------------------------------------ */

const GTIN_KEYS = ["gtin", "gtin8", "gtin12", "gtin13", "gtin14", "isbn"];

function productFields(
  record: Record<string, unknown>,
  byId: Map<string, Record<string, unknown>>,
  base: string,
  set: Setter,
): void {
  set("name", nameOf(record["name"]), "json-ld");
  set("description", cleanText(record["description"]), "json-ld");
  set("brand", nameOf(resolveNode(record["brand"], byId) ?? record["brand"]), "json-ld");
  set("sku", cleanText(record["sku"]), "json-ld");
  set("mpn", cleanText(record["mpn"]), "json-ld");
  for (const key of GTIN_KEYS) {
    const gtin = cleanText(record[key]);
    if (gtin) {
      set("gtin", gtin, "json-ld");
      break;
    }
  }
  const images = imageUrls(record["image"], base);
  if (images.length > 0) set("images", images, "json-ld");

  const offersRaw = Array.isArray(record["offers"]) ? record["offers"][0] : record["offers"];
  const offer = resolveNode(offersRaw, byId);
  if (offer) {
    const price = numberOf(offer["price"]);
    if (price !== undefined) set("price", price, "json-ld");
    set("priceCurrency", cleanText(offer["priceCurrency"]), "json-ld");
    const availability = urlOf(offer["availability"], base);
    if (availability) set("availability", availability, "json-ld");
  }

  const rating = resolveNode(record["aggregateRating"], byId);
  if (rating) {
    const ratingValue = numberOf(rating["ratingValue"]);
    if (ratingValue !== undefined) set("ratingValue", ratingValue, "json-ld");
    const reviewCount = numberOf(rating["reviewCount"] ?? rating["ratingCount"]);
    if (reviewCount !== undefined) set("reviewCount", reviewCount, "json-ld");
  }

  // Variants only when reliably identifiable: an explicit member array
  // (hasVariant / itemListElement) or same-name sibling products are
  // handled by dedupe in the caller, never guessed.
  const variantsRaw = record["hasVariant"] ?? record["variant"];
  const variantSource = Array.isArray(variantsRaw) ? variantsRaw : variantsRaw ? [variantsRaw] : [];
  const variants: Array<Record<string, unknown>> = [];
  for (const item of variantSource) {
    const node = resolveNode(item, byId);
    if (!node) continue;
    const offerNode = resolveNode(node["offers"], byId);
    const price = offerNode ? numberOf(offerNode["price"]) : undefined;
    variants.push({
      ...(nameOf(node["name"]) ? { name: nameOf(node["name"]) } : {}),
      ...(cleanText(node["sku"]) ? { sku: cleanText(node["sku"]) } : {}),
      ...(price !== undefined ? { price } : {}),
      ...(offerNode && cleanText(offerNode["priceCurrency"])
        ? { priceCurrency: cleanText(offerNode["priceCurrency"]) }
        : {}),
    });
  }
  if (variants.length > 0) set("variants", variants, "json-ld");
}

/* ------------------------------------------------------------------ */
/* Article                                                             */
/* ------------------------------------------------------------------ */

function articleFields(
  record: Record<string, unknown>,
  byId: Map<string, Record<string, unknown>>,
  base: string,
  set: Setter,
): void {
  set("headline", cleanText(record["headline"] ?? record["name"]), "json-ld");

  const authorRaw = Array.isArray(record["author"]) ? record["author"][0] : record["author"];
  const author = resolveNode(authorRaw, byId);
  const authorName = author ? nameOf(author) : nameOf(authorRaw);
  if (authorName) set("author", authorName, "json-ld");

  const publisherRaw = Array.isArray(record["publisher"])
    ? record["publisher"][0]
    : record["publisher"];
  const publisher = resolveNode(publisherRaw, byId);
  const publisherName = publisher ? nameOf(publisher) : nameOf(publisherRaw);
  if (publisherName) set("publisher", publisherName, "json-ld");

  set("datePublished", cleanText(record["datePublished"]), "json-ld");
  set("dateModified", cleanText(record["dateModified"]), "json-ld");
  set("description", cleanText(record["description"]), "json-ld");

  const mainEntity = resolveNode(record["mainEntityOfPage"], byId);
  const canonical =
    urlOf(record["url"] ?? mainEntity?.["@id"] ?? mainEntity?.["url"], base) ??
    urlOf(record["@id"], base);
  if (canonical) set("canonicalUrl", canonical, "json-ld");

  const images = imageUrls(record["image"], base);
  if (images.length > 0) set("images", images, "json-ld");
}

/* ------------------------------------------------------------------ */
/* JobPosting                                                          */
/* ------------------------------------------------------------------ */

function jobLocationText(value: unknown, byId: Map<string, Record<string, unknown>>): string | undefined {
  const node = resolveNode(value, byId);
  if (!node) return typeof value === "string" ? cleanText(value) : undefined;
  const address = asRecord(node["address"]);
  if (address) {
    const locality = cleanText(address["addressLocality"]);
    const region = cleanText(address["addressRegion"]);
    const countryRaw = address["addressCountry"];
    const country =
      cleanText(countryRaw) ?? nameOf(asRecord(countryRaw) ?? countryRaw);
    const parts = [locality, region, country].filter(Boolean);
    if (parts.length > 0) return parts.join(", ");
    return cleanText(address["name"]);
  }
  return cleanText(node["name"]);
}

function salaryFields(
  record: Record<string, unknown>,
  byId: Map<string, Record<string, unknown>>,
  set: Setter,
): void {
  const salaryRaw = Array.isArray(record["baseSalary"])
    ? record["baseSalary"][0]
    : record["baseSalary"];
  const salary = resolveNode(salaryRaw, byId);
  if (!salary) return;
  const currency = cleanText(salary["currency"]);
  if (currency) set("salaryCurrency", currency, "json-ld");
  const valueNode = asRecord(salary["value"]) ?? salary;
  const min = numberOf(valueNode["minValue"]);
  const max = numberOf(valueNode["maxValue"]);
  const single = numberOf(valueNode["value"]);
  if (min !== undefined) set("salaryMin", min, "json-ld");
  if (max !== undefined) set("salaryMax", max, "json-ld");
  if (min === undefined && max === undefined && single !== undefined) {
    set("salaryMin", single, "json-ld");
    set("salaryMax", single, "json-ld");
  }
  const unit = cleanText(valueNode["unitText"]);
  if (unit) set("salaryUnit", unit, "json-ld");
  // estimatedSalary is a different field and is never conflated here.
}

function jobFields(
  record: Record<string, unknown>,
  byId: Map<string, Record<string, unknown>>,
  set: Setter,
): void {
  set("title", cleanText(record["title"] ?? record["name"]), "json-ld");
  const orgRaw = record["hiringOrganization"];
  const org = resolveNode(Array.isArray(orgRaw) ? orgRaw[0] : orgRaw, byId);
  set("hiringOrganization", org ? nameOf(org) : nameOf(orgRaw), "json-ld");

  const employment = stringList(record["employmentType"]);
  if (employment.length > 0) set("employmentType", employment, "json-ld");

  const locations: string[] = [];
  const locationValues = Array.isArray(record["jobLocation"])
    ? record["jobLocation"]
    : record["jobLocation"]
      ? [record["jobLocation"]]
      : [];
  for (const item of locationValues) {
    const text = jobLocationText(item, byId);
    if (text && !locations.includes(text)) locations.push(text);
  }
  if (locations.length > 0) set("jobLocation", locations, "json-ld");

  // Remote eligibility is reported ONLY when the source states it.
  // TELECOMMUTE location type or an explicit remote flag — no guessing.
  const locationType = cleanText(record["jobLocationType"]);
  const isRemote =
    record["isRemote"] === true ||
    (record["applicantLocationRequirements"] !== undefined &&
      record["applicantLocationRequirements"] !== null) ||
    /telecommute|remote/i.test(locationType ?? "");
  if (isRemote) set("remote", true, "json-ld");

  salaryFields(record, byId, set);
  set("datePosted", cleanText(record["datePosted"]), "json-ld");
  set("validThrough", cleanText(record["validThrough"]), "json-ld");
  set("description", cleanText(record["description"]), "json-ld");

  const skills = stringList(record["skills"]);
  if (skills.length > 0) set("skills", skills, "json-ld");

  const qualifications = resolveNode(record["qualifications"], byId);
  const qualificationText = qualifications
    ? cleanText(qualifications["text"]) ?? cleanText(qualifications["name"])
    : undefined;
  if (qualificationText) set("qualifications", qualificationText, "json-ld");

  const responsibilities = resolveNode(record["responsibilities"], byId);
  const responsibilityText = responsibilities
    ? cleanText(responsibilities["text"]) ?? cleanText(responsibilities["name"])
    : undefined;
  if (responsibilityText) set("responsibilities", responsibilityText, "json-ld");

  const experience = resolveNode(
    record["experienceRequirements"] ?? record["experienceInPlace"],
    byId,
  );
  const experienceText = experience
    ? cleanText(experience["text"]) ??
      cleanText(experience["name"]) ??
      (typeof experience["monthsOfExperience"] === "number"
        ? `${experience["monthsOfExperience"]} months`
        : undefined)
    : undefined;
  if (experienceText) set("experienceRequirements", experienceText, "json-ld");
}

/* ------------------------------------------------------------------ */
/* Microdata (named-field fallback, no invented values)                */
/* ------------------------------------------------------------------ */

function escapeAttr(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function microdataValue($: cheerio.CheerioAPI, prop: string): string | undefined {
  const el = $(`[itemprop="${escapeAttr(prop)}"]`).first();
  if (el.length === 0) return undefined;
  const direct =
    el.attr("content") ??
    el.attr("datetime") ??
    el.attr("value") ??
    (el.is("meta") ? el.attr("content") : undefined) ??
    el.text();
  return cleanText(direct);
}

function microdataFields($: cheerio.CheerioAPI, set: Setter, names: string[]): void {
  for (const name of names) {
    set(name, microdataValue($, name), "microdata");
  }
}

/* ------------------------------------------------------------------ */
/* Entry point                                                         */
/* ------------------------------------------------------------------ */

export function extractEntities(
  input: EntityExtractionInput,
  kind: EntityKind,
): { entities: ExtractedEntity[]; warnings: string[] } {
  const warnings: string[] = [];
  const entries = input.structuredData ?? [];
  const byId = buildIdIndex(entries);
  const records: Record<string, unknown>[] = [];
  for (const entry of entries) collectKind(entry.data, kind, records, new Set());

  const $ = cheerio.load(input.html ?? "");
  const entities: ExtractedEntity[] = [];

  for (const record of records.slice(0, MAX_ENTRIES)) {
    const fields: Record<string, unknown> = {};
    const provenance: Record<string, FieldSource> = {};
    const set = makeSetter(fields, provenance);
    const rawType = record["@type"];
    const sourceType = Array.isArray(rawType)
      ? rawType.filter((t): t is string => typeof t === "string").join(", ")
      : typeof rawType === "string"
        ? rawType
        : entryTypeFor(entries, record);

    if (kind === "product") productFields(record, byId, input.baseUrl, set);
    else if (kind === "article") articleFields(record, byId, input.baseUrl, set);
    else jobFields(record, byId, set);

    entities.push({ kind, sourceType, fields, provenance });
  }

  const hasJsonLd = entities.length > 0;
  // Microdata / heuristic fill when JSON-LD provided nothing (or gaps).
  if (!hasJsonLd) warnings.push(`No JSON-LD ${kind} found on this page.`);
  const target = entities[0] ?? newEntity(kind, kind === "product" ? "Product" : kind === "jobPosting" ? "JobPosting" : "Article");
  const set = targetSetter(target);
  const hasMicrodata = $("[itemscope]").length > 0 || $("[itemprop]").length > 0;

  if (kind === "product") {
    if (hasMicrodata) {
      microdataFields($, set, ["name", "description", "sku"]);
      microdataBrandFix($, target);
      const price = numberOf(microdataValue($, "price"));
      if (price !== undefined) set("price", price, "microdata");
      set("priceCurrency", microdataValue($, "priceCurrency"), "microdata");
    }
    if (target.fields["name"] === undefined) {
      set("name", cleanText(input.title), "heuristic");
    }
  } else if (kind === "article") {
    if (hasMicrodata) {
      microdataFields($, set, ["headline", "author", "datePublished", "description", "dateModified"]);
    }
    const md = input.metadata ?? {};
    set("headline", cleanText(md["title"] as string) ?? cleanText(input.title), "heuristic");
    set("description", cleanText(md["description"] as string), "heuristic");
    set("datePublished", cleanText(md["publishedAt"] as string), "heuristic");
    set("author", cleanText(md["author"] as string), "heuristic");
    const canonical = input.canonicalUrl ?? cleanText(md["canonicalUrl"] as string);
    if (canonical) set("canonicalUrl", canonical, "heuristic");
    if (input.cleanText?.trim()) {
      set("content", input.cleanText.slice(0, 20_000), "heuristic");
    }
  } else {
    if (hasMicrodata) {
      microdataFields($, set, ["title", "datePosted", "description"]);
    }
  }
  if (!hasJsonLd && Object.keys(target.fields).length > 0) entities.push(target);

  // Dedupe identical entities (same identifying fields).
  const deduped = dedupeEntities(entities);
  return { entities: deduped, warnings };
}

function entryTypeFor(entries: StructuredDataEntry[], record: Record<string, unknown>): string {
  for (const entry of entries) {
    if (entry.data === record) return entry.type;
  }
  return "Unknown";
}

function newEntity(kind: EntityKind, sourceType: string): ExtractedEntity {
  return { kind, sourceType, fields: {}, provenance: {} };
}

function targetSetter(target: ExtractedEntity): Setter {
  return (field, value, source) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value) && value.length === 0) return;
    if (typeof value === "string" && value.trim() === "") return;
    if (target.fields[field] !== undefined) return;
    target.fields[field] = value;
    target.provenance[field] = source;
  };
}



function microdataBrandFix($: cheerio.CheerioAPI, target: ExtractedEntity): void {
  const set = targetSetter(target);
  if (target.fields["brand"] !== undefined) return;
  const brandEl = $("[itemprop='brand']").first();
  if (brandEl.length === 0) return;
  const name =
    cleanText(brandEl.attr("content")) ??
    cleanText(brandEl.find("[itemprop='name']").first().text()) ??
    cleanText(brandEl.text());
  if (name) set("brand", name, "microdata");
}


function dedupeEntities(entities: ExtractedEntity[]): ExtractedEntity[] {
  const seen = new Set<string>();
  const out: ExtractedEntity[] = [];
  for (const entity of entities) {
    const f = entity.fields;
    const key = JSON.stringify([
      entity.kind,
      f["sku"] ?? f["gtin"] ?? f["videoId"] ?? null,
      f["name"] ?? f["headline"] ?? f["title"] ?? null,
      f["price"] ?? null,
    ]);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entity);
  }
  return out;
}
