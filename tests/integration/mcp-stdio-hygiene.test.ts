import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";

/**
 * Regression: on the stdio transport, stdout is the JSON-RPC channel. Any log
 * line written to stdout corrupts framing and breaks MCP clients. Logs must go
 * to stderr instead.
 */
describe("MCP stdio stream hygiene", () => {
  it("keeps logs off stdout and answers JSON-RPC on stdout", async () => {
    const child = spawn(
      "pnpm",
      ["exec", "tsx", "--tsconfig", "tsconfig.json", "apps/mcp-server/src/index.ts"],
      {
        cwd: process.cwd(),
        env: {
          ...(process.env as Record<string, string>),
          OPENSCRAPE_SKIP_DOTENV: "true",
          OPENSCRAPE_ENV: "test",
          OPENSCRAPE_LOG_LEVEL: "debug",
          OPENSCRAPE_STORAGE: "memory",
          OPENSCRAPE_BROWSER_ENABLED: "false",
          OPENSCRAPE_RATE_LIMIT_ENABLED: "false",
          OPENSCRAPE_MCP_TRANSPORT: "stdio",
        },
        stdio: ["pipe", "pipe", "pipe"],
      },
    );

    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });

    const ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`MCP server did not start.\nstderr:\n${stderr}`));
      }, 30_000);
      const check = (): void => {
        if (stderr.includes("connected over stdio")) {
          clearTimeout(timer);
          resolve();
        }
      };
      child.stderr.on("data", check);
      child.on("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`MCP server exited early with ${code}.\nstderr:\n${stderr}`));
      });
    });

    try {
      await ready;
      // Give the logger a moment to flush any accidental stdout writes.
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(stdout).toBe("");

      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "stdio-hygiene-test", version: "1.0.0" },
          },
        })}\n`,
      );

      const response = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("No JSON-RPC reply on stdout")), 15_000);
        const onData = (chunk: string): void => {
          stdout += chunk;
          if (stdout.includes('"result"')) {
            clearTimeout(timer);
            child.stdout.off("data", onData);
            resolve(stdout);
          }
        };
        child.stdout.on("data", onData);
      });

      const lines = response.split("\n").filter((line) => line.trim().length > 0);
      expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) {
        expect(() => JSON.parse(line)).not.toThrow();
      }
      expect(response).not.toContain("connected over stdio");
    } finally {
      child.kill("SIGTERM");
    }
  }, 60_000);
});
