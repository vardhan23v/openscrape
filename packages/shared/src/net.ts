import { lookup as dnsLookup, promises as dnsPromises } from "node:dns";
import { isIP } from "node:net";
import type { LookupAddress } from "node:dns";
import { OpenScrapeError } from "./errors.js";
import { parseHttpUrl } from "./url.js";

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
  "instance-data.ec2.internal",
  "kubernetes",
  "kubernetes.default",
  "kubernetes.default.svc",
  "host.docker.internal",
  "gateway.docker.internal",
  "docker.for.mac.host.internal",
  "docker.for.win.localhost",
  "0.0.0.0",
  "broadcasthost",
]);

const BLOCKED_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".localdomain",
  ".internal",
  ".intranet",
  ".lan",
  ".home",
  ".corp",
  ".priv",
];

const BLOCKED_PORTS = new Set([0]);

export interface UrlSecurityOptions {
  /** Explicit opt-in for local development and private-network self-hosting. */
  allowPrivateNetwork?: boolean;
  /** Ports permitted for outbound requests. Defaults to 80 and 443. */
  allowedPorts?: number[];
  /** Hostnames always allowed (exact match or `*.example.com`). */
  allowedHosts?: string[];
}

export interface ValidatedUrl {
  url: URL;
  addresses: string[];
}

export function isBlockedHostname(hostname: string): boolean {
  // Trailing dots stripped in a loop: the equivalent /\.+$/ replace was
  // flagged as a potentially polynomial regex on untrusted hostnames.
  let host = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[/, "")
    .replace(/\]$/, "");
  while (host.endsWith(".")) host = host.slice(0, -1);
  if (!host) return true;
  if (BLOCKED_HOSTNAMES.has(host)) return true;
  if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  return false;
}

function ipv4Octets(ip: string): number[] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => {
    if (!/^\d{1,3}$/.test(part)) return -1;
    const value = Number(part);
    return value >= 0 && value <= 255 ? value : -1;
  });
  return octets.some((value) => value < 0) ? null : octets;
}

export function parseLooseIPv4(hostname: string): string | null {
  const host = hostname.trim().toLowerCase();
  if (/^\d+$/.test(host)) {
    const value = Number(host);
    if (Number.isSafeInteger(value) && value >= 0 && value <= 0xffffffff) {
      return [24, 16, 8, 0].map((shift) => (value >>> shift) & 255).join(".");
    }
    return null;
  }
  if (/^0x[0-9a-f]+$/.test(host)) {
    const value = Number.parseInt(host, 16);
    if (Number.isSafeInteger(value) && value >= 0 && value <= 0xffffffff) {
      return [24, 16, 8, 0].map((shift) => (value >>> shift) & 255).join(".");
    }
    return null;
  }
  if (!/^[0-9a-fx.]+$/i.test(host)) return null;

  const parts = host.split(".");
  if (parts.length < 2 || parts.length > 4) return null;
  const numbers: number[] = [];
  for (const part of parts) {
    let value: number;
    if (/^0x[0-9a-f]+$/i.test(part)) value = Number.parseInt(part, 16);
    else if (/^0[0-7]+$/.test(part)) value = Number.parseInt(part, 8);
    else if (/^\d+$/.test(part)) value = Number(part);
    else return null;
    if (!Number.isSafeInteger(value) || value < 0) return null;
    numbers.push(value);
  }
  const last = numbers.pop()!;
  if (numbers.some((value) => value > 255)) return null;
  const maxLast = 2 ** (8 * (4 - numbers.length));
  if (last >= maxLast) return null;

  const combined =
    numbers.reduce((acc, value) => (acc << 8) + value, 0) * maxLast + last;
  return [24, 16, 8, 0].map((shift) => (combined >>> shift) & 255).join(".");
}

function inIpv4Range(octets: number[], base: string, prefix: number): boolean {
  const baseOctets = base.split(".").map(Number);
  let remaining = prefix;
  for (let i = 0; i < 4; i += 1) {
    const bits = Math.min(8, remaining);
    if (bits <= 0) return true;
    const mask = (255 << (8 - bits)) & 255;
    if ((octets[i]! & mask) !== (baseOctets[i]! & mask)) return false;
    remaining -= bits;
  }
  return true;
}

const PRIVATE_IPV4_RANGES: Array<[string, number]> = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

export function isPrivateIPv4(ip: string): boolean {
  const octets = ipv4Octets(ip);
  if (!octets) return false;
  return PRIVATE_IPV4_RANGES.some(([base, prefix]) => inIpv4Range(octets, base, prefix));
}

function expandIPv6(ip: string): string[] | null {
  const noZone = ip.split("%")[0]!.toLowerCase();
  const halves = noZone.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if (halves.length === 1 && head.length !== 8) return null;
  const missing = 8 - head.length - tail.length;
  if (missing < 0) return null;
  return [...head, ...Array.from({ length: missing }, () => "0"), ...tail].map((part) =>
    part.padStart(4, "0"),
  );
}

export function isPrivateIPv6(ip: string): boolean {
  const clean = ip.split("%")[0]!.toLowerCase();
  if (!clean.includes(":")) return false;

  const mapped = clean.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) return isPrivateIPv4(mapped[1]!);

  // IPv4-compatible (deprecated) and IPv4-translated literals in dotted form.
  const compatible = clean.match(/^::(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (compatible) return isPrivateIPv4(compatible[1]!);
  const translated = clean.match(/^::ffff:0:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (translated) return isPrivateIPv4(translated[1]!);

  const expanded = expandIPv6(clean);
  if (!expanded) return true;

  const first = Number.parseInt(expanded[0]!, 16);

  // :: and ::1
  if (expanded.every((part) => part === "0000")) return true;
  if (expanded.slice(0, 7).every((part) => part === "0000") && expanded[7] === "0001") {
    return true;
  }

  // IPv4-compatible ::/96 (deprecated, e.g. ::7f00:1 == ::127.0.0.1).
  if (expanded.slice(0, 6).every((part) => part === "0000")) return true;
  // IPv4-translated ::ffff:0:0:0/96 (e.g. ::ffff:0:7f00:1 == ::ffff:0:127.0.0.1).
  if (
    expanded.slice(0, 4).every((part) => part === "0000") &&
    expanded[4] === "ffff" &&
    expanded[5] === "0000"
  ) {
    return true;
  }

  // IPv4-mapped ::ffff:0:0/96
  if (
    expanded.slice(0, 5).every((part) => part === "0000") &&
    expanded[5] === "ffff"
  ) {
    const hex = `${expanded[6]}${expanded[7]}`;
    const octets = [0, 8, 16, 24].map((shift) =>
      (Number.parseInt(hex, 16) >>> (24 - shift)) & 255,
    );
    return isPrivateIPv4(octets.join("."));
  }

  // Link-local fe80::/10
  if ((first & 0xffc0) === 0xfe80) return true;
  // Unique local fc00::/7
  if ((first & 0xfe00) === 0xfc00) return true;
  // Multicast ff00::/8
  if ((first & 0xff00) === 0xff00) return true;
  // Discard-only 100::/64
  if (first === 0x0100 && expanded[1] === "0000") return true;
  // Teredo 2001::/32
  if (first === 0x2001 && expanded[1] === "0000") return true;
  // ORCHID 2001:10::/28 and 2001:20::/28 (non-routed identifier ranges)
  if (first === 0x2001 && (Number.parseInt(expanded[1]!, 16) & 0xfff0) === 0x0010) return true;
  if (first === 0x2001 && (Number.parseInt(expanded[1]!, 16) & 0xfff0) === 0x0020) return true;
  // Documentation 2001:db8::/32 and 3fff::/20
  if (first === 0x2001 && expanded[1] === "0db8") return true;
  if ((first & 0xfff0) === 0x3ff0) return true;
  // Benchmarking 2001:2::/48
  if (first === 0x2001 && expanded[1] === "0002" && expanded[2] === "0000") return true;
  // NAT64 64:ff9b::/96 (could embed private IPv4)
  if (first === 0x0064 && expanded[1] === "ff9b") return true;
  // 6to4 2002::/16 (could embed private IPv4)
  if (first === 0x2002) return true;

  return false;
}

export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return isPrivateIPv4(address);
  if (family === 6) return isPrivateIPv6(address);
  const loose = parseLooseIPv4(address);
  if (loose) return isPrivateIPv4(loose);
  return true;
}

export function isHostnameAllowed(hostname: string, allowedHosts: string[]): boolean {
  const host = hostname.toLowerCase();
  return allowedHosts.some((allowed) => {
    const candidate = allowed.toLowerCase().trim();
    if (candidate.startsWith("*.")) {
      return host.endsWith(candidate.slice(1));
    }
    return host === candidate;
  });
}

export async function validateUrlForFetch(
  raw: string,
  options: UrlSecurityOptions = {},
): Promise<ValidatedUrl> {
  const url = parseHttpUrl(raw);
  if (url.username || url.password) {
    throw new OpenScrapeError("BLOCKED_URL", "URLs with embedded credentials are not allowed");
  }

  const bypass =
    options.allowPrivateNetwork === true ||
    isHostnameAllowed(url.hostname, options.allowedHosts ?? []);
  const allowedPorts = options.allowedPorts ?? [80, 443];
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;

  if (BLOCKED_PORTS.has(port)) {
    throw new OpenScrapeError("BLOCKED_PORT", `Port ${port} is not allowed`);
  }
  // Port restrictions apply even when private networking or a host allowlist
  // is enabled. Otherwise a self-hosted deployment could be pointed at any
  // service on an allowlisted host.
  if (!allowedPorts.includes(port)) {
    throw new OpenScrapeError(
      "BLOCKED_PORT",
      `Port ${port} is not allowed. Allowed ports: ${allowedPorts.join(", ")}`,
      { details: { allowedPorts } },
    );
  }

  if (bypass) return { url, addresses: [] };

  if (isBlockedHostname(url.hostname)) {
    throw new OpenScrapeError(
      "BLOCKED_HOST",
      `Requests to localhost, private and metadata hosts are blocked: ${url.hostname}`,
    );
  }

  const bareHostname = url.hostname.replace(/^\[/, "").replace(/\]$/, "");
  const direct = isIP(bareHostname) ? bareHostname : parseLooseIPv4(bareHostname);
  if (direct) {
    if (isPrivateAddress(direct)) {
      throw new OpenScrapeError(
        "BLOCKED_HOST",
        `Requests to private or reserved IP addresses are blocked: ${direct}`,
      );
    }
    return { url, addresses: [direct] };
  }

  let addresses: LookupAddress[];
  try {
    // Bounded resolver: validation runs before the HTTP deadline in
    // callers, so an unresponsive resolver must not hold slots forever.
    const lookupPromise = dnsPromises.lookup(url.hostname, { all: true, verbatim: true });
    lookupPromise.catch(() => undefined);
    addresses = await Promise.race([
      lookupPromise,
      new Promise<never>((_resolve, reject) => {
        const timer = setTimeout(() => {
          reject(
            new OpenScrapeError("DNS_ERROR", `DNS lookup timed out for hostname: ${url.hostname}`, {
              retryable: true,
            }),
          );
        }, 10_000);
        timer.unref?.();
      }),
    ]);
  } catch (error) {
    throw new OpenScrapeError("DNS_ERROR", `Could not resolve hostname: ${url.hostname}`, {
      cause: error,
      retryable: true,
    });
  }

  if (addresses.length === 0) {
    throw new OpenScrapeError("DNS_ERROR", `Hostname resolved to no addresses: ${url.hostname}`);
  }

  const blocked = addresses.find((entry) => isPrivateAddress(entry.address));
  if (blocked) {
    throw new OpenScrapeError(
      "BLOCKED_HOST",
      `Hostname ${url.hostname} resolves to a private or reserved address (${blocked.address})`,
    );
  }

  return { url, addresses: addresses.map((entry) => entry.address) };
}

type GuardedLookupOptions = { family?: number; all?: boolean; hints?: number };
type GuardedLookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

/**
 * A DNS lookup function for undici that re-validates every resolved address.
 * This pins the connection to validated IPs and mitigates DNS rebinding.
 */
export function createGuardedLookup(options: UrlSecurityOptions = {}) {
  return function guardedLookup(
    hostname: string,
    lookupOptions: GuardedLookupOptions | number,
    callback: GuardedLookupCallback,
  ): void {
    const opts: GuardedLookupOptions =
      typeof lookupOptions === "number" ? { family: lookupOptions } : lookupOptions ?? {};
    const bypass =
      options.allowPrivateNetwork === true ||
      isHostnameAllowed(hostname, options.allowedHosts ?? []);
    const family = opts.family === 4 || opts.family === 6 ? opts.family : 0;
    dnsLookup(
      hostname,
      { family, all: true, verbatim: true },
      (error, addresses) => {
        if (error) {
          callback(error, "", 0);
          return;
        }
        const list = (addresses as LookupAddress[]) ?? [];
        if (list.length === 0) {
          const notFound = Object.assign(new Error(`No addresses for ${hostname}`), {
            code: "ENOTFOUND",
          }) as NodeJS.ErrnoException;
          callback(notFound, "", 0);
          return;
        }
        if (!bypass) {
          if (isBlockedHostname(hostname)) {
            const blocked = Object.assign(
              new Error(`Blocked hostname: ${hostname}`),
              { code: "EBLOCKED" },
            ) as NodeJS.ErrnoException;
            callback(blocked, "", 0);
            return;
          }
          const privateEntry = list.find((entry) => isPrivateAddress(entry.address));
          if (privateEntry) {
            const blocked = Object.assign(
              new Error(
                `Blocked private address for ${hostname}: ${privateEntry.address}`,
              ),
              { code: "EBLOCKED" },
            ) as NodeJS.ErrnoException;
            callback(blocked, "", 0);
            return;
          }
        }
        if (opts.all) {
          callback(null, list);
        } else {
          const first = list[0]!;
          callback(null, first.address, first.family);
        }
      },
    );
  };
}

/** Synchronous best-effort check used by browser route interception. */
export function isObviouslyBlockedUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return true;
    if (url.username || url.password) return true;
    // URL.hostname keeps IPv6 brackets ("[::1]") and may keep trailing dots;
    // normalize both or the private-address check is silently skipped.
    let host = url.hostname.toLowerCase().replace(/^\[/, "").replace(/\]$/, "");
    while (host.endsWith(".")) host = host.slice(0, -1);
    if (isBlockedHostname(host)) return true;
    if (isIP(host) && isPrivateAddress(host)) return true;
    const loose = parseLooseIPv4(host);
    if (loose && isPrivateAddress(loose)) return true;
    return false;
  } catch {
    return true;
  }
}
