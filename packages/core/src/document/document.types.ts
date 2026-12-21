import type {
  HeadingInfo,
  ImageInfo,
  LinkInfo,
  ExtractedEntity,
  PageMetadata,
  RenderEngine,
  StructuredDataEntry,
} from "@openscrape/shared";

/**
 * Normalized Document projection (Phase 2).
 *
 * One serializable representation that REST, MCP, CLI and SDK consumers
 * can share regardless of which provider produced the content. Fields
 * are optional exactly when the source may not provide them — absent
 * means "not collected or not available", never an invented empty
 * value. Existing response formats are preserved via adapters in
 * `document.normalizer.ts`; this type is additive.
 */

export interface DocumentTable {
  headers: string[];
  rows: string[][];
}

export interface DocumentCodeBlock {
  language?: string;
  code: string;
}

export interface DocumentProvenance {
  providerId?: string;
  providerKind?: string;
  engine?: RenderEngine | "http";
  retrievedAt: string;
}

export interface Document {
  url: string;
  canonicalUrl?: string;
  title?: string;
  description?: string;
  language?: string;
  /** Cleaned main text (may be empty string only when the page had none). */
  text?: string;
  /** GFM Markdown (without HTML duplication unless requested). */
  markdown?: string;
  /** Only populated when explicitly requested by the caller. */
  html?: string;
  metadata: PageMetadata;
  links: LinkInfo[];
  images: ImageInfo[];
  headings: HeadingInfo[];
  structuredData: StructuredDataEntry[];
  /** Typed entities (product/article/jobPosting) when extracted. */
  entities?: ExtractedEntity[];
  tables?: DocumentTable[];
  codeBlocks?: DocumentCodeBlock[];
  status?: number;
  contentType?: string;
  fetchedAt: string;
  source: DocumentProvenance;
  warnings: string[];
  error?: string;
  truncated: boolean;
  truncatedAt?: number;
  originalContentLength?: number;
  untrusted: true;
}
