import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";


const ROOT = join(process.cwd(), "apps", "web", "public");
const PORT = Number(process.env.PORT ?? 4321);

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".xml": "application/xml",
  ".txt": "text/plain; charset=utf-8",
};

const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  const rawPathname = url.pathname === "/" ? "/index.html" : url.pathname;
  const pathname = rawPathname.endsWith("/") ? `${rawPathname.slice(0, -1)}/index.html` : rawPathname;
  const filePath = join(ROOT, pathname);
  if (!filePath.startsWith(ROOT) || !existsSync(filePath) || !statSync(filePath).isFile()) {
    response.writeHead(404, { "content-type": "text/plain" });
    response.end("Not Found");
    return;
  }
  response.writeHead(200, { "content-type": TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream" });
  createReadStream(filePath).pipe(response);
});

server.listen(PORT, "127.0.0.1", () => {
  process.stdout.write(`OpenScrape website listening on http://127.0.0.1:${PORT}\n`);
});

const shutdown = (): void => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref?.();
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
