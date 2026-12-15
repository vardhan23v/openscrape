#!/usr/bin/env node
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { runMcpServer } from "./server.js";

export { createMcpServer, runMcpServer, startHttpMcpServer } from "./server.js";
export type {
  HttpMcpServer,
  HttpMcpServerOptions,
  McpServerBundle,
  McpServerOptions,
  ScrapeSuccess,
} from "./server.js";

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (invokedDirectly) {
  runMcpServer().catch((error: unknown) => {
    process.stderr.write(
      `OpenScrape MCP server failed to start: ${
        error instanceof Error ? error.stack ?? error.message : String(error)
      }\n`,
    );
    process.exit(1);
  });
}
