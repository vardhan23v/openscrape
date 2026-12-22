import { describe, expect, it } from "vitest";
import {
  createGuardedLookup,
  isHostnameAllowed,
  isObviouslyBlockedUrl,
  isPrivateAddress,
  parseLooseIPv4,
  validateUrlForFetch,
} from "@openscrape/shared";

function guardedLookup(
  options: Parameters<typeof createGuardedLookup>[0],
  hostname: string,
): Promise<{ error: NodeJS.ErrnoException | null; addresses: string[] }> {
  const lookup = createGuardedLookup(options);
  return new Promise((resolve) => {
    lookup(hostname, { all: true }, (error, result) => {
      resolve({
        error,
        addresses: Array.isArray(result) ? result.map((entry) => entry.address) : [String(result)],
      });
    });
  });
}

describe("URL security", () => {
  it("blocks localhost, private IPs and cloud metadata by default", async () => {
    await expect(validateUrlForFetch("http://localhost/")).rejects.toMatchObject({
      code: "BLOCKED_HOST",
    });
    await expect(validateUrlForFetch("http://localhost:3000/")).rejects.toMatchObject({
      code: "BLOCKED_PORT",
    });
    await expect(validateUrlForFetch("http://127.0.0.1/")).rejects.toMatchObject({
      code: "BLOCKED_HOST",
    });
    await expect(validateUrlForFetch("http://10.0.0.5/")).rejects.toMatchObject({
      code: "BLOCKED_HOST",
    });
    await expect(validateUrlForFetch("http://169.254.169.254/latest/meta-data")).rejects.toMatchObject(
      { code: "BLOCKED_HOST" },
    );
    await expect(validateUrlForFetch("http://[::1]/")).rejects.toMatchObject({
      code: "BLOCKED_HOST",
    });
  });

  it("blocks non-http protocols, credentials and admin ports", async () => {
    await expect(validateUrlForFetch("file:///etc/passwd")).rejects.toMatchObject({
      code: "BLOCKED_PROTOCOL",
    });
    await expect(validateUrlForFetch("http://user:pass@example.com/")).rejects.toMatchObject({
      code: "BLOCKED_URL",
    });
    await expect(validateUrlForFetch("http://example.com:22/")).rejects.toMatchObject({
      code: "BLOCKED_PORT",
    });
    await expect(validateUrlForFetch("http://example.com:6379/")).rejects.toMatchObject({
      code: "BLOCKED_PORT",
    });
  });

  it("blocks decimal, octal and hex encoded loopback addresses", async () => {
    expect(parseLooseIPv4("2130706433")).toBe("127.0.0.1");
    expect(parseLooseIPv4("0177.0.0.1")).toBe("127.0.0.1");
    expect(parseLooseIPv4("0x7f.0.0.1")).toBe("127.0.0.1");
    await expect(validateUrlForFetch("http://2130706433/")).rejects.toMatchObject({
      code: "BLOCKED_HOST",
    });
  });

  it("allows private network only when explicitly opted in", async () => {
    await expect(
      validateUrlForFetch("http://127.0.0.1:8080/", { allowPrivateNetwork: true }),
    ).rejects.toMatchObject({ code: "BLOCKED_PORT" });
    const result = await validateUrlForFetch("http://127.0.0.1:8080/", {
      allowPrivateNetwork: true,
      allowedPorts: [8080],
    });
    expect(result.url.hostname).toBe("127.0.0.1");
  });

  it("supports explicit host allowlists and wildcards", async () => {
    expect(isHostnameAllowed("api.internal.test", ["*.internal.test"])).toBe(true);
    expect(isHostnameAllowed("internal.test", ["*.internal.test"])).toBe(false);
    expect(isHostnameAllowed("example.com", ["example.com"])).toBe(true);
    await expect(
      validateUrlForFetch("http://127.0.0.1:8080/", { allowedHosts: ["127.0.0.1"] }),
    ).rejects.toMatchObject({ code: "BLOCKED_PORT" });
    const result = await validateUrlForFetch("http://127.0.0.1:8080/", {
      allowedHosts: ["127.0.0.1"],
      allowedPorts: [8080],
    });
    expect(result.url.port).toBe("8080");
  });

  it("pins DNS lookups and honours host allowlists", async () => {
    const blocked = await guardedLookup({}, "localhost");
    expect(blocked.error?.message).toMatch(/Blocked/);
    const allowed = await guardedLookup({ allowedHosts: ["localhost"] }, "localhost");
    expect(allowed.error).toBeNull();
    expect(allowed.addresses.length).toBeGreaterThan(0);
  });

  it("classifies private addresses correctly", () => {
    expect(isPrivateAddress("127.0.0.1")).toBe(true);
    expect(isPrivateAddress("192.168.1.10")).toBe(true);
    expect(isPrivateAddress("172.16.0.1")).toBe(true);
    expect(isPrivateAddress("169.254.169.254")).toBe(true);
    expect(isPrivateAddress("100.64.0.1")).toBe(true);
    expect(isPrivateAddress("8.8.8.8")).toBe(false);
    expect(isPrivateAddress("1.1.1.1")).toBe(false);
  });

  it("blocks IPv4 addresses embedded in IPv6 forms", async () => {
    const embedded = [
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "::127.0.0.1",
      "::7f00:1",
      "::ffff:0:127.0.0.1",
      "::ffff:0:7f00:1",
      "64:ff9b::127.0.0.1",
      "64:ff9b::7f00:1",
      "2002:7f00:1::",
    ];
    for (const address of embedded) {
      expect(isPrivateAddress(address), address).toBe(true);
    }
    for (const address of [
      "::ffff:7f00:1",
      "::7f00:1",
      "::ffff:0:7f00:1",
      "64:ff9b::7f00:1",
      "2002:7f00:1::",
    ]) {
      await expect(
        validateUrlForFetch(`http://[${address}]/`),
        address,
      ).rejects.toMatchObject({ code: "BLOCKED_HOST" });
    }
    // Unparseable IPv6 must fail closed.
    expect(isPrivateAddress("2001:zzzz::1")).toBe(true);
  });

  it("blocks ORCHID ranges and bracketed IPv6 / double-trailing-dot hosts in the sync check", () => {
    expect(isPrivateAddress("2001:10::1")).toBe(true);
    expect(isPrivateAddress("2001:20::1")).toBe(true);
    // Regression: URL.hostname keeps IPv6 brackets, double trailing dots
    // were only stripped once. Both slipped past isObviouslyBlockedUrl.
    expect(isObviouslyBlockedUrl("http://[::1]/")).toBe(true);
    expect(isObviouslyBlockedUrl("http://[::ffff:7f00:1]/")).toBe(true);
    expect(isObviouslyBlockedUrl("http://127.0.0.1../")).toBe(true);
    expect(isObviouslyBlockedUrl("http://localhost../")).toBe(true);
    expect(isObviouslyBlockedUrl("http://8.8.8.8/")).toBe(false);
  });
});
