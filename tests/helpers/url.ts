/**
 * Parse-based URL checks for test fixtures. Never substring-match raw URLs:
 * `url.includes("brave.com")` also matches `https://evil.com/?x=brave.com`.
 */

/** Hostname of an http(s) URL, or null for other schemes / malformed URLs. */
export function urlHostname(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.hostname;
  } catch {
    return null;
  }
}

/** True when `url` is http(s) and its host is `hostname` or a subdomain of it. */
export function urlHosts(url: string, hostname: string): boolean {
  const host = urlHostname(url);
  return host !== null && (host === hostname || host.endsWith(`.${hostname}`));
}
