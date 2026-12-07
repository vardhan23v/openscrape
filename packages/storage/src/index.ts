import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createRequire } from "node:module";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite");
import pg from "pg";
import type {
  CrawlJob,
  CrawlJobSummary,
  CrawlProgress,
} from "@openscrape/shared";

export interface StorageAdapter {
  readonly name: string;
  init(): Promise<void>;
  createCrawlJob(job: CrawlJob): Promise<void>;
  updateCrawlJob(job: CrawlJob): Promise<void>;
  /** Atomically transitions a queued job to running. Returns null if another worker won. */
  claimCrawlJob(id: string): Promise<CrawlJob | null>;
  getCrawlJob(id: string): Promise<CrawlJob | null>;
  listCrawlJobs(limit: number): Promise<CrawlJobSummary[]>;
  deleteCrawlJob(id: string): Promise<boolean>;
  cacheGet(key: string): Promise<string | null>;
  cacheSet(key: string, value: string, ttlSeconds: number): Promise<void>;
  cacheDelete(key: string): Promise<void>;
  close(): Promise<void>;
}

export interface StorageOptions {
  type: "memory" | "sqlite" | "postgres";
  sqlitePath?: string;
  databaseUrl?: string;
  /** Maximum number of cached responses retained (LRU-ish eviction). */
  cacheMaxEntries?: number;
  /** Maximum number of crawl job records retained (oldest terminal jobs are pruned). */
  maxCrawlJobs?: number;
}

function emptyProgress(): CrawlProgress {
  return { discovered: 0, completed: 0, failed: 0, skipped: 0, queued: 0, total: 0 };
}

function toSummary(job: CrawlJob): CrawlJobSummary {
  return {
    id: job.id,
    status: job.status,
    startUrl: job.startUrl,
    startUrls: job.startUrls,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    ...(job.startedAt ? { startedAt: job.startedAt } : {}),
    ...(job.completedAt ? { completedAt: job.completedAt } : {}),
    progress: job.progress ?? emptyProgress(),
    cancelRequested: job.cancelRequested,
    ...(job.error ? { error: job.error } : {}),
  };
}

export class MemoryStorage implements StorageAdapter {
  readonly name = "memory";
  private readonly jobs = new Map<string, CrawlJob>();
  private readonly cache = new Map<string, { value: string; expiresAt: number }>();
  private readonly cacheMaxEntries: number;
  private readonly maxCrawlJobs: number;

  constructor(options: { cacheMaxEntries?: number; maxCrawlJobs?: number } = {}) {
    this.cacheMaxEntries = Math.max(1, options.cacheMaxEntries ?? 500);
    this.maxCrawlJobs = Math.max(1, options.maxCrawlJobs ?? 1000);
  }

  async init(): Promise<void> {
    // no-op
  }

  async createCrawlJob(job: CrawlJob): Promise<void> {
    this.jobs.set(job.id, structuredClone(job));
    if (this.jobs.size > this.maxCrawlJobs) {
      const terminal = [...this.jobs.values()]
        .filter((entry) => ["completed", "failed", "cancelled"].includes(entry.status))
        .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
      let excess = this.jobs.size - this.maxCrawlJobs;
      for (const entry of terminal) {
        if (excess <= 0) break;
        this.jobs.delete(entry.id);
        excess -= 1;
      }
    }
  }

  async updateCrawlJob(job: CrawlJob): Promise<void> {
    const existing = this.jobs.get(job.id);
    const next = structuredClone(job);
    // Cancellation is sticky: a stale writer must never clear a flag another
    // process (or request) already set.
    if (existing?.cancelRequested) next.cancelRequested = true;
    this.jobs.set(job.id, next);
  }

  async claimCrawlJob(id: string): Promise<CrawlJob | null> {
    const stored = this.jobs.get(id);
    if (!stored || stored.status !== "queued" || stored.cancelRequested) return null;
    const claimed = structuredClone(stored);
    claimed.status = "running";
    claimed.startedAt = new Date().toISOString();
    claimed.updatedAt = claimed.startedAt;
    this.jobs.set(id, claimed);
    return structuredClone(claimed);
  }

  async getCrawlJob(id: string): Promise<CrawlJob | null> {
    const job = this.jobs.get(id);
    return job ? structuredClone(job) : null;
  }

  async listCrawlJobs(limit: number): Promise<CrawlJobSummary[]> {
    return [...this.jobs.values()]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, limit)
      .map((job) => structuredClone(toSummary(job)));
  }

  async deleteCrawlJob(id: string): Promise<boolean> {
    return this.jobs.delete(id);
  }

  async cacheGet(key: string): Promise<string | null> {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.cache.delete(key);
      return null;
    }
    // Refresh insertion order so eviction approximates LRU.
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.value;
  }

  async cacheSet(key: string, value: string, ttlSeconds: number): Promise<void> {
    if (ttlSeconds <= 0) return;
    this.cache.delete(key);
    this.cache.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
    if (this.cache.size <= this.cacheMaxEntries) return;
    const now = Date.now();
    for (const [candidate, entry] of this.cache) {
      if (this.cache.size <= this.cacheMaxEntries) break;
      if (entry.expiresAt <= now) this.cache.delete(candidate);
    }
    while (this.cache.size > this.cacheMaxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  async cacheDelete(key: string): Promise<void> {
    this.cache.delete(key);
  }

  async close(): Promise<void> {
    this.jobs.clear();
    this.cache.clear();
  }
}

const SQLITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS crawl_jobs (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  start_url TEXT NOT NULL,
  data TEXT NOT NULL,
  summary TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_crawl_jobs_updated ON crawl_jobs(updated_at DESC);
CREATE TABLE IF NOT EXISTS cache_entries (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cache_expires ON cache_entries(expires_at);
`;

export class SqliteStorage implements StorageAdapter {
  readonly name = "sqlite";
  private db: DatabaseSyncType | null = null;
  private readonly cacheMaxEntries: number;
  private readonly maxCrawlJobs: number;

  constructor(
    private readonly path: string,
    options: { cacheMaxEntries?: number; maxCrawlJobs?: number } = {},
  ) {
    this.cacheMaxEntries = Math.max(1, options.cacheMaxEntries ?? 500);
    this.maxCrawlJobs = Math.max(1, options.maxCrawlJobs ?? 1000);
  }

  async init(): Promise<void> {
    mkdirSync(dirname(this.path), { recursive: true });
    const db = new DatabaseSync(this.path);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA busy_timeout = 5000;");
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec(SQLITE_SCHEMA);
    try {
      db.exec("ALTER TABLE crawl_jobs ADD COLUMN summary TEXT");
    } catch {
      // Already migrated.
    }
    this.db = db;
  }

  private get database(): DatabaseSyncType {
    if (!this.db) throw new Error("SQLite storage has not been initialized");
    return this.db;
  }

  async createCrawlJob(job: CrawlJob): Promise<void> {
    this.database
      .prepare(
        "INSERT OR REPLACE INTO crawl_jobs (id, status, start_url, data, summary, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        job.id,
        job.status,
        job.startUrl,
        JSON.stringify(job),
        JSON.stringify(toSummary(job)),
        job.createdAt,
        job.updatedAt,
      );
    this.pruneJobs();
  }

  private pruneJobs(): void {
    const row = this.database.prepare("SELECT COUNT(*) AS count FROM crawl_jobs").get() as
      | { count: number }
      | undefined;
    const excess = Number(row?.count ?? 0) - this.maxCrawlJobs;
    if (excess <= 0) return;
    this.database
      .prepare(
        `DELETE FROM crawl_jobs WHERE id IN (
           SELECT id FROM crawl_jobs
           WHERE status IN ('completed', 'failed', 'cancelled')
           ORDER BY updated_at ASC LIMIT ?
         )`,
      )
      .run(excess);
  }

  async updateCrawlJob(job: CrawlJob): Promise<void> {
    // Preserve a cancellation flag set by another writer.
    const existing = this.database
      .prepare("SELECT data FROM crawl_jobs WHERE id = ?")
      .get(job.id) as { data: string } | undefined;
    const merged: CrawlJob = { ...job };
    if (existing) {
      const current = JSON.parse(existing.data) as CrawlJob;
      if (current.cancelRequested) merged.cancelRequested = true;
    }
    this.database
      .prepare(
        "INSERT INTO crawl_jobs (id, status, start_url, data, summary, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status=excluded.status, data=excluded.data, summary=excluded.summary, updated_at=excluded.updated_at",
      )
      .run(
        merged.id,
        merged.status,
        merged.startUrl,
        JSON.stringify(merged),
        JSON.stringify(toSummary(merged)),
        merged.createdAt,
        merged.updatedAt,
      );
  }

  async getCrawlJob(id: string): Promise<CrawlJob | null> {
    const row = this.database.prepare("SELECT data FROM crawl_jobs WHERE id = ?").get(id) as
      | { data: string }
      | undefined;
    if (!row) return null;
    return JSON.parse(row.data) as CrawlJob;
  }

  async claimCrawlJob(id: string): Promise<CrawlJob | null> {
    const row = this.database.prepare("SELECT data FROM crawl_jobs WHERE id = ?").get(id) as
      | { data: string }
      | undefined;
    if (!row) return null;
    const job = JSON.parse(row.data) as CrawlJob;
    if (job.status !== "queued" || job.cancelRequested) return null;
    job.status = "running";
    job.startedAt = new Date().toISOString();
    job.updatedAt = job.startedAt;
    // The status predicate makes the claim atomic across processes: only one
    // updater can transition queued -> running.
    const result = this.database
      .prepare(
        "UPDATE crawl_jobs SET status = 'running', data = ?, summary = ?, updated_at = ? WHERE id = ? AND status = 'queued'",
      )
      .run(JSON.stringify(job), JSON.stringify(toSummary(job)), job.updatedAt, id);
    return Number(result.changes) === 1 ? job : null;
  }

  async listCrawlJobs(limit: number): Promise<CrawlJobSummary[]> {
    const bounded = Math.max(1, Math.min(Math.floor(limit), 1000));
    const rows = this.database
      .prepare(
        "SELECT COALESCE(summary, data) AS summary FROM crawl_jobs ORDER BY updated_at DESC LIMIT ?",
      )
      .all(bounded) as Array<{ summary: string }>;
    return rows.map((row) => toSummary(JSON.parse(row.summary) as CrawlJob));
  }

  async deleteCrawlJob(id: string): Promise<boolean> {
    const result = this.database.prepare("DELETE FROM crawl_jobs WHERE id = ?").run(id);
    return Number(result.changes) > 0;
  }

  async cacheGet(key: string): Promise<string | null> {
    const row = this.database
      .prepare("SELECT value, expires_at FROM cache_entries WHERE key = ?")
      .get(key) as { value: string; expires_at: number } | undefined;
    if (!row) return null;
    if (Number(row.expires_at) <= Date.now()) {
      this.database.prepare("DELETE FROM cache_entries WHERE key = ?").run(key);
      return null;
    }
    return row.value;
  }

  async cacheSet(key: string, value: string, ttlSeconds: number): Promise<void> {
    if (ttlSeconds <= 0) return;
    const db = this.database;
    db.prepare(
      "INSERT INTO cache_entries (key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, expires_at=excluded.expires_at",
    ).run(key, value, Date.now() + ttlSeconds * 1000);
    db.prepare("DELETE FROM cache_entries WHERE expires_at <= ?").run(Date.now());
    const row = db.prepare("SELECT COUNT(*) AS count FROM cache_entries").get() as
      | { count: number }
      | undefined;
    const excess = Number(row?.count ?? 0) - this.cacheMaxEntries;
    if (excess > 0) {
      db.prepare(
        "DELETE FROM cache_entries WHERE key IN (SELECT key FROM cache_entries ORDER BY expires_at ASC LIMIT ?)",
      ).run(excess);
    }
  }

  async cacheDelete(key: string): Promise<void> {
    this.database.prepare("DELETE FROM cache_entries WHERE key = ?").run(key);
  }

  async close(): Promise<void> {
    this.db?.close();
    this.db = null;
  }
}

const POSTGRES_SCHEMA = `
CREATE TABLE IF NOT EXISTS crawl_jobs (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  start_url TEXT NOT NULL,
  data TEXT NOT NULL,
  summary TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_crawl_jobs_updated ON crawl_jobs(updated_at DESC);
CREATE TABLE IF NOT EXISTS cache_entries (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  expires_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cache_expires ON cache_entries(expires_at);
`;

export class PostgresStorage implements StorageAdapter {
  readonly name = "postgres";
  private pool: pg.Pool | null = null;
  private readonly cacheMaxEntries: number;
  private readonly maxCrawlJobs: number;

  constructor(
    private readonly connectionString: string,
    options: { cacheMaxEntries?: number; maxCrawlJobs?: number } = {},
  ) {
    this.cacheMaxEntries = Math.max(1, options.cacheMaxEntries ?? 500);
    this.maxCrawlJobs = Math.max(1, options.maxCrawlJobs ?? 1000);
  }

  async init(): Promise<void> {
    const pool = new pg.Pool({
      connectionString: this.connectionString,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
    try {
      await pool.query(POSTGRES_SCHEMA);
      await pool.query("ALTER TABLE crawl_jobs ADD COLUMN IF NOT EXISTS summary TEXT");
      this.pool = pool;
    } catch (error) {
      await pool.end().catch(() => undefined);
      throw error;
    }
  }

  private get database(): pg.Pool {
    if (!this.pool) throw new Error("Postgres storage has not been initialized");
    return this.pool;
  }

  async createCrawlJob(job: CrawlJob): Promise<void> {
    await this.database.query(
      `INSERT INTO crawl_jobs (id, status, start_url, data, summary, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO UPDATE SET status=$2, data=$4, summary=$5, updated_at=$7`,
      [
        job.id,
        job.status,
        job.startUrl,
        JSON.stringify(job),
        JSON.stringify(toSummary(job)),
        job.createdAt,
        job.updatedAt,
      ],
    );
    await this.pruneJobs();
  }

  private async pruneJobs(): Promise<void> {
    const count = await this.database.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM crawl_jobs",
    );
    const excess = Number(count.rows[0]?.count ?? 0) - this.maxCrawlJobs;
    if (excess <= 0) return;
    await this.database.query(
      `DELETE FROM crawl_jobs WHERE id IN (
         SELECT id FROM crawl_jobs
         WHERE status IN ('completed', 'failed', 'cancelled')
         ORDER BY updated_at ASC LIMIT $1
       )`,
      [excess],
    );
  }

  async updateCrawlJob(job: CrawlJob): Promise<void> {
    const existing = await this.database.query<{ data: string }>(
      "SELECT data FROM crawl_jobs WHERE id = $1",
      [job.id],
    );
    const merged: CrawlJob = { ...job };
    if (existing.rowCount && existing.rows[0]) {
      const current = JSON.parse(existing.rows[0].data) as CrawlJob;
      if (current.cancelRequested) merged.cancelRequested = true;
    }
    await this.database.query(
      `INSERT INTO crawl_jobs (id, status, start_url, data, summary, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO UPDATE SET status=$2, data=$4, summary=$5, updated_at=$7`,
      [
        merged.id,
        merged.status,
        merged.startUrl,
        JSON.stringify(merged),
        JSON.stringify(toSummary(merged)),
        merged.createdAt,
        merged.updatedAt,
      ],
    );
  }

  async getCrawlJob(id: string): Promise<CrawlJob | null> {
    const result = await this.database.query<{ data: string }>(
      "SELECT data FROM crawl_jobs WHERE id = $1",
      [id],
    );
    if (result.rowCount === 0) return null;
    return JSON.parse(result.rows[0]!.data) as CrawlJob;
  }

  async claimCrawlJob(id: string): Promise<CrawlJob | null> {
    const result = await this.database.query<{ data: string }>(
      "SELECT data FROM crawl_jobs WHERE id = $1",
      [id],
    );
    if (result.rowCount === 0) return null;
    const job = JSON.parse(result.rows[0]!.data) as CrawlJob;
    if (job.status !== "queued" || job.cancelRequested) return null;
    job.status = "running";
    job.startedAt = new Date().toISOString();
    job.updatedAt = job.startedAt;
    const updated = await this.database.query(
      `UPDATE crawl_jobs SET status = 'running', data = $2, summary = $3, updated_at = $4
       WHERE id = $1 AND status = 'queued'`,
      [id, JSON.stringify(job), JSON.stringify(toSummary(job)), job.updatedAt],
    );
    return (updated.rowCount ?? 0) === 1 ? job : null;
  }

  async listCrawlJobs(limit: number): Promise<CrawlJobSummary[]> {
    const bounded = Math.max(1, Math.min(Math.floor(limit), 1000));
    const result = await this.database.query<{ summary: string }>(
      "SELECT COALESCE(summary, data) AS summary FROM crawl_jobs ORDER BY updated_at DESC LIMIT $1",
      [bounded],
    );
    return result.rows.map((row) => toSummary(JSON.parse(row.summary) as CrawlJob));
  }

  async deleteCrawlJob(id: string): Promise<boolean> {
    const result = await this.database.query("DELETE FROM crawl_jobs WHERE id = $1", [id]);
    return (result.rowCount ?? 0) > 0;
  }

  async cacheGet(key: string): Promise<string | null> {
    const result = await this.database.query<{ value: string; expires_at: string }>(
      "SELECT value, expires_at FROM cache_entries WHERE key = $1",
      [key],
    );
    if (result.rowCount === 0) return null;
    const row = result.rows[0]!;
    if (Number(row.expires_at) <= Date.now()) {
      await this.cacheDelete(key);
      return null;
    }
    return row.value;
  }

  async cacheSet(key: string, value: string, ttlSeconds: number): Promise<void> {
    if (ttlSeconds <= 0) return;
    await this.database.query(
      `INSERT INTO cache_entries (key, value, expires_at) VALUES ($1, $2, $3)
       ON CONFLICT (key) DO UPDATE SET value=excluded.value, expires_at=excluded.expires_at`,
      [key, value, Date.now() + ttlSeconds * 1000],
    );
    await this.database.query("DELETE FROM cache_entries WHERE expires_at <= $1", [Date.now()]);
    const count = await this.database.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM cache_entries",
    );
    const excess = Number(count.rows[0]?.count ?? 0) - this.cacheMaxEntries;
    if (excess > 0) {
      await this.database.query(
        `DELETE FROM cache_entries WHERE key IN (
           SELECT key FROM cache_entries ORDER BY expires_at ASC LIMIT $1
         )`,
        [excess],
      );
    }
  }

  async cacheDelete(key: string): Promise<void> {
    await this.database.query("DELETE FROM cache_entries WHERE key = $1", [key]);
  }

  async close(): Promise<void> {
    await this.pool?.end();
    this.pool = null;
  }
}

export async function createStorage(options: StorageOptions): Promise<StorageAdapter> {
  let storage: StorageAdapter;
  switch (options.type) {
    case "memory":
      storage = new MemoryStorage({
        cacheMaxEntries: options.cacheMaxEntries,
        maxCrawlJobs: options.maxCrawlJobs,
      });
      break;
    case "sqlite":
      storage = new SqliteStorage(options.sqlitePath ?? ".openscrape/openscrape.db", {
        cacheMaxEntries: options.cacheMaxEntries,
        maxCrawlJobs: options.maxCrawlJobs,
      });
      break;
    case "postgres":
      if (!options.databaseUrl) {
        throw new Error("Postgres storage requires a database URL");
      }
      storage = new PostgresStorage(options.databaseUrl, {
        cacheMaxEntries: options.cacheMaxEntries,
        maxCrawlJobs: options.maxCrawlJobs,
      });
      break;
    default:
      throw new Error(`Unknown storage type: ${String(options.type)}`);
  }
  await storage.init();
  return storage;
}

export { toSummary, emptyProgress };
