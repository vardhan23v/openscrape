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

function typeTokens(type: string): string[] {
  const decoded = type.trim().toLowerCase();
  const tail = decoded.split("/").filter(Boolean).pop() ?? decoded;
  return [tail.replace(/[^a-z]/g, ""), decoded.replace(/[^a-z]/g, "")].filter(Boolean);
}

function kindFor(type: string, want: EntityKind): boolean {
  const tokens = typeTokens(type);
  if (want === "product") return tokens.some((token) => PRODUCT_TYPES.has(token));
  if (want === "article") return tokens.some((token) => ARTICLE_TYPES.has(token));
  return tokens.some((token) => JOB_TYPES.has(token));
}

function qualifiedNameOf(value: unknown, byId: Map<string, Record<string, unknown>>): string | undefined {
  const node = resolveNode(value, byId);
  if (node) return nameOf(node);
  if (typeof value !== "string") return undefined;
  const text = cleanText(value);
  if (!text) return undefined;
  // An unresolved @id/reference is not a human-readable name.
  if (text.startsWith("#") || text.startsWith("@") || /^https?:\/\/\S+$/.test(text)) return undefined;
  return text;
}

function qualifiedUrlOf(value: unknown, base: string, allowRelative = true): string | undefined {
  const resolved = urlOf(value, base);
  if (!resolved) return undefined;
  const original = typeof value === "string" ? value.trim() : "";
  if (!allowRelative && !/^https?:\/\//i.test(original)) return undefined;
  try {
    const url = new URL(resolved);
    url.hash = "";
    return url.toString();
  } catch {
    return undefined;
  }
}

function availabilityOf(value: unknown, base: string): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = cleanText(value);
  if (!text) return undefined;
  if (/^(https?:)?\/\//i.test(text) || text.startsWith("/")) return qualifiedUrlOf(text, base);
  const token = text.toLowerCase().split("/").pop()?.replace(/[^a-z]/g, "");
  if (!token) return undefined;
  return `https://schema.org/${token[0]!.toUpperCase()}${token.slice(1)}`;
}

const MAX_TEXT_CHARS = 5_000;
const MAX_LIST_ITEMS = 100;

function boundedText(value: unknown): string | undefined {
  const text = cleanText(value);
  return text ? text.slice(0, MAX_TEXT_CHARS) : undefined;
}

function identifierOf(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return cleanText(value);
}

function gtinOf(value: unknown): string | undefined {
  const text = identifierOf(value);
  return text && /^\d{8}$|^\d{12}$|^\d{13}$|^\d{14}$/.test(text) ? text : undefined;
}

function boundedNumber(value: unknown, max: number): number | undefined {
  const parsed = numberOf(value);
  return parsed !== undefined && parsed <= max ? parsed : undefined;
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
  if (Array.isArray(value)) {
    for (const item of value.slice(0, MAX_LIST_ITEMS)) push(item);
  } else push(value);
  return out;
}

function nameList(value: unknown, byId: Map<string, Record<string, unknown>>): string[] {
  const items = Array.isArray(value) ? value.slice(0, MAX_LIST_ITEMS) : [value];
  const out: string[] = [];
  for (const item of items) {
    const name = qualifiedNameOf(item, byId);
    if (name && !out.includes(name)) out.push(name);
  }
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
  excluded = new Set<object>(),
): void {
  if (depth > 8 || value === null || typeof value !== "object") return;
  if (seen.has(value as object)) return;
  seen.add(value as object);
  if (Array.isArray(value)) {
    for (const item of value) {
      if (item && typeof item === "object" && excluded.has(item as object)) continue;
      collectKind(item, want, out, seen, depth + 1, excluded);
    }
    return;
  }
  const record = value as Record<string, unknown>;
  const rawType = record["@type"];
  const types = Array.isArray(rawType)
    ? rawType.filter((t): t is string => typeof t === "string")
    : typeof rawType === "string"
      ? [rawType]
      : [];
  if (!excluded.has(record) && types.some((t) => kindFor(t, want))) out.push(record);
  for (const [key, child] of Object.entries(record)) {
    if (key === "@type") continue;
    if (key === "hasVariant" || key === "variant") {
      const items = Array.isArray(child) ? child : [child];
      for (const item of items) {
        const node = asRecord(item);
        if (node) excluded.add(node);
      }
    }
    collectKind(child, want, out, seen, depth + 1, excluded);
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
  const seen = new Set<object>();
  const visit = (value: unknown, depth: number): void => {
    if (depth > 8 || !value || typeof value !== "object" || seen.has(value as object)) return;
    seen.add(value as object);
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    const record = value as Record<string, unknown>;
    const id = record["@id"];
    if (typeof id === "string" && !byId.has(id)) byId.set(id, record);
    for (const child of Object.values(record)) visit(child, depth + 1);
  };
  for (const entry of entries) visit(entry.data, 0);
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
  set("name", boundedText(record["name"]), "json-ld");
  set("description", boundedText(record["description"]), "json-ld");
  set("brand", qualifiedNameOf(record["brand"], byId), "json-ld");
  set("sku", identifierOf(record["sku"]), "json-ld");
  set("mpn", identifierOf(record["mpn"]), "json-ld");
  for (const key of GTIN_KEYS) {
    const gtin = gtinOf(record[key]);
    if (gtin) {
      set("gtin", gtin, "json-ld");
      break;
    }
  }
  const images = imageUrls(record["image"], base);
  if (images.length > 0) set("images", images, "json-ld");

  const offersRaw = Array.isArray(record["offers"]) ? record["offers"] : [record["offers"]];
  let pricedOffer: Record<string, unknown> | null = null;
  for (const item of offersRaw.slice(0, MAX_LIST_ITEMS)) {
    const candidate = resolveNode(item, byId);
    if (!candidate) continue;
    if (pricedOffer === null && numberOf(candidate["price"]) !== undefined) pricedOffer = candidate;
    if (pricedOffer) break;
  }
  if (pricedOffer) {
    const price = numberOf(pricedOffer["price"]);
    if (price !== undefined) set("price", price, "json-ld");
    set("priceCurrency", cleanText(pricedOffer["priceCurrency"]), "json-ld");
    const availability = availabilityOf(pricedOffer["availability"], base);
    if (availability) set("availability", availability, "json-ld");
  }

  const rating = resolveNode(record["aggregateRating"], byId);
  if (rating) {
    const ratingValue = boundedNumber(rating["ratingValue"], 10);
    if (ratingValue !== undefined) set("ratingValue", ratingValue, "json-ld");
    const reviewCount = boundedNumber(rating["reviewCount"] ?? rating["ratingCount"], Number.MAX_SAFE_INTEGER);
    if (reviewCount !== undefined) set("reviewCount", Math.trunc(reviewCount), "json-ld");
  }

  // Variants only when reliably identifiable: an explicit member array
  // (hasVariant / itemListElement) or same-name sibling products are
  // handled by dedupe in the caller, never guessed.
  const variantsRaw = record["hasVariant"] ?? record["variant"];
  const variantSource = Array.isArray(variantsRaw) ? variantsRaw : variantsRaw ? [variantsRaw] : [];
  const variants: Array<Record<string, unknown>> = [];
  for (const item of variantSource.slice(0, MAX_LIST_ITEMS)) {
    const node = resolveNode(item, byId);
    if (!node) continue;
    const offerNodes = (Array.isArray(node["offers"]) ? node["offers"] : [node["offers"]])
      .map((item) => resolveNode(item, byId))
      .filter(Boolean) as Record<string, unknown>[];
    const offerNode = offerNodes.find((candidate) => numberOf(candidate["price"]) !== undefined) ?? offerNodes[0];
    const price = offerNode ? numberOf(offerNode["price"]) : undefined;
    variants.push({
      ...(boundedText(node["name"]) ? { name: boundedText(node["name"]) } : {}),
      ...(identifierOf(node["sku"]) ? { sku: identifierOf(node["sku"]) } : {}),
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
  set("headline", boundedText(record["headline"] ?? record["name"]), "json-ld");

  const authors = nameList(record["author"], byId);
  if (authors.length > 0) set("authors", authors, "json-ld");
  if (authors[0]) set("author", authors[0], "json-ld");

  const publishers = nameList(record["publisher"], byId);
  if (publishers.length > 0) set("publishers", publishers, "json-ld");
  if (publishers[0]) set("publisher", publishers[0], "json-ld");

  set("datePublished", boundedText(record["datePublished"]), "json-ld");
  set("dateModified", boundedText(record["dateModified"]), "json-ld");
  set("description", boundedText(record["description"]), "json-ld");

  const mainEntity = resolveNode(record["mainEntityOfPage"], byId);
  const canonicalCandidates = [record["url"], mainEntity?.["url"], record["@id"], mainEntity?.["@id"]];
  let canonical: string | undefined;
  for (const candidate of canonicalCandidates) {
    canonical = qualifiedUrlOf(candidate, base, false);
    if (canonical) break;
  }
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
  if (min !== undefined && max !== undefined && min > max) {
    // Inverted source bounds are contradictory; omit both rather than
    // presenting an impossible range as fact.
  } else {
    if (min !== undefined) set("salaryMin", min, "json-ld");
    if (max !== undefined) set("salaryMax", max, "json-ld");
    if (min === undefined && max === undefined && single !== undefined) {
      set("salaryMin", single, "json-ld");
      set("salaryMax", single, "json-ld");
    }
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
  set("title", boundedText(record["title"] ?? record["name"]), "json-ld");
  set("hiringOrganization", qualifiedNameOf(record["hiringOrganization"], byId), "json-ld");

  const employment = stringList(record["employmentType"]);
  if (employment.length > 0) set("employmentType", employment, "json-ld");

  const locations: string[] = [];
  const locationValues = Array.isArray(record["jobLocation"])
    ? record["jobLocation"].slice(0, MAX_LIST_ITEMS)
    : record["jobLocation"]
      ? [record["jobLocation"]]
      : [];
  for (const item of locationValues.slice(0, MAX_LIST_ITEMS)) {
    const text = jobLocationText(item, byId);
    if (text && !locations.includes(text)) locations.push(text);
  }
  if (locations.length > 0) set("jobLocation", locations, "json-ld");

  // Remote eligibility is reported ONLY when the source states it
  // explicitly: isRemote===true, or jobLocationType is exactly
  // TELECOMMUTE. applicantLocationRequirements alone (often just an
  // on-site country restriction), empty/false placeholders, and
  // NOT_REMOTE labels never count as remote.
  const locationType = cleanText(record["jobLocationType"]);
  const isRemote =
    record["isRemote"] === true ||
    (locationType !== undefined && locationType.toUpperCase() === "TELECOMMUTE");
  if (isRemote) {
    set("remote", true, "json-ld");
  }

  salaryFields(record, byId, set);
  set("datePosted", boundedText(record["datePosted"]), "json-ld");
  set("validThrough", boundedText(record["validThrough"]), "json-ld");
  set("description", boundedText(record["description"]), "json-ld");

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
      (typeof experience["monthsOfExperience"] === "number" &&
      Number.isFinite(experience["monthsOfExperience"]) &&
      experience["monthsOfExperience"] >= 0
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

type MicrodataScope = ReturnType<ReturnType<cheerio.CheerioAPI>["first"]>;

function findMicrodataScope($: cheerio.CheerioAPI, kind: EntityKind): MicrodataScope | undefined {
  const scopes = $("[itemscope][itemtype]");
  for (let i = 0; i < scopes.length; i += 1) {
    const scope = scopes.eq(i);
    const types = (scope.attr("itemtype") ?? "").split(/\s+/).filter(Boolean);
    const matches =
      kind === "product"
        ? types.some((t) => kindFor(t, "product"))
        : kind === "article"
          ? types.some((t) => kindFor(t, "article"))
          : types.some((t) => kindFor(t, "jobPosting"));
    if (matches) return scope;
  }
  return undefined;
}

function microdataValueInScope(scope: MicrodataScope, prop: string): string | undefined {
  const el = scope.find(`[itemprop="${escapeAttr(prop)}"]`).first();
  if (el.length === 0) return undefined;
  const direct =
    el.attr("content") ??
    el.attr("datetime") ??
    el.attr("value") ??
    (el.is("meta") ? el.attr("content") : undefined) ??
    el.text();
  return cleanText(direct);
}

function microdataFieldsInScope(scope: MicrodataScope, set: Setter, names: string[]): void {
  for (const name of names) {
    set(name, microdataValueInScope(scope, name), "microdata");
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
  const scope = findMicrodataScope($, kind);
  const target = entities[0] ?? (scope ? newEntity(kind, scope.attr("itemtype")?.trim() || kind) : undefined);

  if (target) {
    const set = targetSetter(target);
    if (scope) {
      if (kind === "product") {
        microdataFieldsInScope(scope, set, ["name", "description", "sku"]);
        microdataBrandFix(scope, target);
        const price = numberOf(microdataValueInScope(scope, "price"));
        if (price !== undefined) set("price", price, "microdata");
        set("priceCurrency", microdataValueInScope(scope, "priceCurrency"), "microdata");
      } else if (kind === "article") {
        microdataFieldsInScope(scope, set, ["headline", "author", "datePublished", "description", "dateModified"]);
      } else {
        microdataFieldsInScope(scope, set, ["title", "datePosted", "description"]);
      }
    }

    if (kind === "article") {
      // Metadata heuristics enrich a JSON-LD/microdata article; they do
      // not create an article entity from a bare page title alone.
      const md = input.metadata ?? {};
      set("headline", cleanText(md["title"] as string) ?? cleanText(input.title), "heuristic");
      set("description", cleanText(md["description"] as string), "heuristic");
      set("datePublished", cleanText(md["publishedAt"] as string), "heuristic");
      set("author", cleanText(md["author"] as string), "heuristic");
      const canonical = qualifiedUrlOf(input.canonicalUrl ?? cleanText(md["canonicalUrl"] as string), input.baseUrl, false);
      if (canonical) set("canonicalUrl", canonical, "heuristic");
      if (input.cleanText?.trim()) {
        set("content", input.cleanText.slice(0, 20_000), "heuristic");
      }
    }
    if (!hasJsonLd && Object.keys(target.fields).length > 0) entities.push(target);
  }

  // Dedupe identical entities before applying the output cap so duplicate
  // blocks do not crowd out unique entities.
  const deduped = dedupeEntities(entities).slice(0, MAX_ENTRIES);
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



function microdataBrandFix(scope: MicrodataScope, target: ExtractedEntity): void {
  const set = targetSetter(target);
  if (target.fields["brand"] !== undefined) return;
  const brandEl = scope.find("[itemprop='brand']").first();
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
    const identity =
      f["sku"] ?? f["gtin"] ?? f["canonicalUrl"] ?? f["name"] ?? f["headline"] ?? f["title"] ?? null;
    const key = JSON.stringify([
      entity.kind,
      entity.sourceType,
      identity,
      f["price"] ?? f["salaryMin"] ?? null,
    ]);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entity);
  }
  return out;
}
