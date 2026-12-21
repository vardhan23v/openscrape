import { createHash } from "node:crypto";
import type { OpenScrapeConfig } from "@openscrape/config";
import type {
  AnyProvider,
  ProviderDescriptor,
  ProviderFactory,
  ProviderKind,
  ProviderSelection,
} from "./provider.types.js";
import { validateProviderConfig } from "./provider.types.js";

/**
 * Instance-scoped provider registry.
 *
 * - Explicit registration only (no dynamic loading, no globals).
 * - Duplicate (kind,id) registration is an error, never a silent
 *   overwrite — two registrations claiming one slot is a wiring bug.
 * - Selection is deterministic: explicit id → configured default →
 *   first registered for the kind. Unknown ids/kinds throw clear errors.
 * - Optional providers are just objects: `registerFactory` invokes the
 *   factory at registration time (not deferred), so factories should
 *   stay cheap; callers needing true laziness can defer registration.
 */
export class ProviderRegistry {
  private readonly providers = new Map<string, AnyProvider>();
  private readonly defaults = new Map<ProviderKind, string>();

  register<T extends AnyProvider>(provider: T, options: { default?: boolean } = {}): T {
    const key = `${provider.kind}:${provider.id}`;
    if (this.providers.has(key)) {
      throw new Error(
        `Provider "${provider.id}" (${provider.kind}) is already registered; duplicate registration is not allowed`,
      );
    }
    const descriptor = provider.descriptor();
    if (descriptor.id !== provider.id || descriptor.kind !== provider.kind) {
      throw new Error(
        `Provider ${provider.kind}:${provider.id} descriptor does not match registration (${descriptor.kind}:${descriptor.id})`,
      );
    }
    this.providers.set(key, provider);
    if (options.default) this.defaults.set(provider.kind, provider.id);
    return provider;
  }

  async registerFactory<T extends AnyProvider>(
    kind: ProviderKind,
    id: string,
    factory: ProviderFactory<T>,
    config: OpenScrapeConfig,
    options: { default?: boolean } = {},
  ): Promise<T> {
    const provider = await factory(config);
    if (provider.kind !== kind || provider.id !== id) {
      throw new Error(
        `Provider factory for ${kind}:${id} returned ${provider.kind}:${provider.id}`,
      );
    }
    return this.register(provider, options);
  }

  get<T extends AnyProvider = AnyProvider>(kind: ProviderKind, id: string): T {
    const provider = this.providers.get(`${kind}:${id}`);
    if (!provider) {
      const available = this.ids(kind);
      throw new Error(
        `Unknown ${kind} provider "${id}". Available: ${available.length > 0 ? available.join(", ") : "(none)"}`,
      );
    }
    return provider as T;
  }

  has(kind: ProviderKind, id: string): boolean {
    return this.providers.has(`${kind}:${id}`);
  }

  ids(kind: ProviderKind): string[] {
    return [...this.providers.values()]
      .filter((p) => p.kind === kind)
      .map((p) => p.id);
  }

  setDefault(kind: ProviderKind, id: string): void {
    if (!this.has(kind, id)) {
      throw new Error(
        `Cannot set default ${kind} provider "${id}": not registered. Available: ${this.ids(kind).join(", ") || "(none)"}`,
      );
    }
    this.defaults.set(kind, id);
  }

  defaultId(kind: ProviderKind): string | undefined {
    return this.defaults.get(kind);
  }

  /** Deterministic selection: explicit id → configured default → first registered. */
  select<T extends AnyProvider = AnyProvider>(selection: ProviderSelection): T {
    if (selection.providerId) {
      return this.get(selection.kind, selection.providerId);
    }
    const def = this.defaults.get(selection.kind);
    const id = def ?? this.ids(selection.kind)[0];
    if (!id) {
      throw new Error(`No ${selection.kind} provider is registered`);
    }
    return this.get(selection.kind, id);
  }

  configure(kind: ProviderKind, id: string, config: Record<string, unknown>): void {
    const provider = this.get(kind, id);
    validateProviderConfig(provider, { ...config, id });
  }

  descriptors(): ProviderDescriptor[] {
    return [...this.providers.values()]
      .map((p) => p.descriptor())
      .sort((a, b) => `${a.kind}:${a.id}`.localeCompare(`${b.kind}:${b.id}`));
  }

  /** Content fingerprint for config/cache keys (ids + availability + requirements/detail, no secrets). */
  fingerprint(): string {
    const parts = this.descriptors().map(
      (d) => `${d.kind}:${d.id}:${d.available ? 1 : 0}:${(d.requires ?? []).join(",")}:${d.detail ?? ""}`,
    );
    return createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 16);
  }
}
