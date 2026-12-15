/**
 * Bounded in-memory TTL + LRU cache for scrape outcomes.
 *
 * Disabled unless configured (ttlMs > 0). Holds at most `maxEntries`
 * entries, expires each after `ttlMs`, and evicts least-recently-used
 * first. Nothing touches disk — process exit drops everything.
 */
export interface TtlLruCacheOptions {
  maxEntries: number;
  ttlMs: number;
}

interface Entry<V> {
  value: V;
  expiresAt: number;
}

export class TtlLruCache<V> {
  private readonly map = new Map<string, Entry<V>>();

  constructor(private readonly options: TtlLruCacheOptions) {}

  get(key: string): V | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.map.delete(key);
      return undefined;
    }
    // Promote to most-recently-used.
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.options.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    this.map.set(key, { value, expiresAt: Date.now() + this.options.ttlMs });
  }

  get size(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }
}
