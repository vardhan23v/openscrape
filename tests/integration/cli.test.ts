import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type ApiServer } from "@openscrape/api";
import { createLogger } from "@openscrape/config";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";
import { testConfig } from "../helpers/config.js";

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

function runCli(args: string[], env: Record<string, string> = {}): Promise<{
  code: number | null;
  stdout: string;
  stderr: string;
}> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "pnpm",
      ["exec", "tsx", "--tsconfig", "tsconfig.json", "apps/cli/src/index.ts", ...args],
      {
        cwd: process.cwd(),
        env: { ...process.env, ...env },
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

let fixture: FixtureServer;
let api: ApiServer;
let apiUrl: string;

beforeAll(async () => {
  fixture = await startFixtureServer();
  const port = await freePort();
  const config = testConfig(fixture.port, {
    server: {
      ...testConfig(fixture.port).server,
      host: "127.0.0.1",
      port,
    },
    auth: { apiKeys: [], required: false },
  });
  api = await startServer({ config, logger: createLogger(config) });
  apiUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await api?.close();
  await fixture?.close();
});

describe("CLI", () => {
  it("honors --api-url over the environment default", async () => {
    const result = await runCli(["--api-url", apiUrl, "--json", "health"], {
      // Point the env at a dead port; the flag must win.
      OPENSCRAPE_API_URL: "http://127.0.0.1:1",
    });
    expect(result.code, result.stderr).toBe(0);
    const parsed = JSON.parse(result.stdout) as { status: string; version: string };
    expect(parsed.status).toBe("ok");
    expect(parsed.version).toBeTruthy();
  });

  it("scrapes through the configured API URL", async () => {
    const result = await runCli(
      ["--api-url", apiUrl, "--json", "scrape", fixture.baseUrl, "--format", "markdown"],
      { OPENSCRAPE_API_URL: "http://127.0.0.1:1" },
    );
    expect(result.code, result.stderr).toBe(0);
    const parsed = JSON.parse(result.stdout) as { success: boolean; markdown: string };
    expect(parsed.success).toBe(true);
    expect(parsed.markdown).toContain("OpenScrape");
  });

  it("reports a clear error when the API is unreachable", async () => {
    const result = await runCli(["--api-url", "http://127.0.0.1:1", "--json", "health"], {
      OPENSCRAPE_API_URL: "http://127.0.0.1:1",
    });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("NETWORK_ERROR");
  });
});
