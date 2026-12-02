import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { once } from "node:events";

const LONG_TEXT =
  "OpenScrape is an open-source, agent-agnostic web scraping engine. It fetches pages over HTTP, falls back to a real browser when JavaScript is required, and returns clean Markdown for language models. This paragraph exists so the fixture page has enough main content for readability extraction to treat it as an article rather than a JavaScript shell. It also mentions crawling, sitemaps, structured extraction and screenshots so tests can assert on realistic text.";

export interface FixtureServer {
  baseUrl: string;
  port: number;
  close(): Promise<void>;
  requests: string[];
}

function page(title: string, body: string, head = ""): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${title}</title>
  <meta name="description" content="Fixture page: ${title}">
  <meta property="og:title" content="${title}">
  ${head}
</head>
<body>
  <header><nav><a href="/">Home</a> <a href="/about">About</a></nav></header>
  <main><article>
    <h1>${title}</h1>
    ${body}
  </article></main>
  <footer><p>Fixture footer for OpenScrape tests.</p>
    <a href="https://example.com/external">External</a>
    <a href="/private/secret">Private</a>
    <a href="/blog/post-1">Post</a>
  </footer>
</body>
</html>`;
}

export async function startFixtureServer(): Promise<FixtureServer> {
  const requests: string[] = [];

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);
    const base = `http://${req.headers.host ?? `127.0.0.1`}`;
    requests.push(url.pathname);
    const html = (status: number, body: string, type = "text/html; charset=utf-8"): void => {
      res.writeHead(status, { "content-type": type });
      res.end(body);
    };

    switch (url.pathname) {
      case "/":
        html(
          200,
          page(
            "OpenScrape Fixture Home",
            `<p>${LONG_TEXT}</p>
             <p>Second paragraph with <strong>useful content</strong> and a <a href="/page-2">second page link</a>.</p>
             <ul><li>HTTP-first scraping</li><li>Browser fallback</li><li>SSRF protection</li></ul>`,
          ),
        );
        return;
      case "/about":
        html(
          200,
          page(
            "About OpenScrape",
            `<p>${LONG_TEXT}</p><p>About page content. Contact us for more information about the project.</p>`,
          ),
        );
        return;
      case "/page-2":
        html(
          200,
          page(
            "Second Page",
            `<p>${LONG_TEXT}</p><p>This page links back to <a href="/about">about</a>.</p>`,
          ),
        );
        return;
      case "/blog/post-1":
        html(
          200,
          page(
            "Blog Post One",
            `<p>${LONG_TEXT}</p><p>Published in the fixture blog.</p>`,
          ),
        );
        return;
      case "/private/secret":
        html(200, page("Private Page", `<p>${LONG_TEXT}</p><p>Robots disallowed content.</p>`));
        return;
      case "/robots.txt":
        html(
          200,
          `User-agent: *\nDisallow: /private\nAllow: /\nSitemap: ${base}/sitemap.xml\n`,
          "text/plain; charset=utf-8",
        );
        return;
      case "/sitemap.xml":
        html(
          200,
          `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${base}/</loc><lastmod>2026-01-01</lastmod></url>
  <url><loc>${base}/about</loc></url>
  <url><loc>${base}/blog/post-1</loc></url>
  <url><loc>${base}/sitemap-only-page</loc></url>
  <url><loc>https://external.example/offsite</loc></url>
</urlset>`,
          "application/xml; charset=utf-8",
        );
        return;
      case "/sitemap-only-page":
        html(200, page("Sitemap Only", `<p>${LONG_TEXT}</p><p>Reachable from the sitemap.</p>`));
        return;
      case "/jsonld":
        html(
          200,
          page(
            "Acme Widget Pro",
            `<p>${LONG_TEXT}</p>
             <p>Price: <strong>$49.99</strong></p>
             <table><tr><th>Brand</th><td>Acme</td></tr><tr><th>SKU</th><td>WIDGET-1</td></tr></table>`,
            `<script type="application/ld+json">${JSON.stringify({
              "@context": "https://schema.org",
              "@type": "Product",
              name: "Acme Widget Pro",
              description: "A sturdy fixture widget.",
              brand: { "@type": "Brand", name: "Acme" },
              sku: "WIDGET-1",
              offers: { "@type": "Offer", price: "49.99", priceCurrency: "USD" },
            })}</script>`,
          ),
        );
        return;
      case "/spa":
        html(
          200,
          `<!doctype html><html><head><title>SPA Fixture</title></head><body>
            <div id="app">Loading...</div>
            <script>
              setTimeout(function () {
                document.getElementById('app').innerHTML =
                  '<article><h1>Rendered SPA</h1><p>${LONG_TEXT}</p></article>';
              }, 200);
            </script>
          </body></html>`,
        );
        return;
      case "/interactive":
        html(
          200,
          `<!doctype html><html><head><title>Interactive Fixture</title></head><body>
            <main><article><h1>Interactive Fixture</h1>
              <p>${LONG_TEXT}</p>
              <label for="name">Name</label>
              <input id="name" name="name" value="">
              <button id="go" onclick="document.getElementById('out').textContent = 'Hello ' + document.getElementById('name').value">Greet</button>
              <p id="out">Waiting</p>
            </article></main>
          </body></html>`,
        );
        return;
      case "/redirect":
        res.writeHead(302, { location: "/about" });
        res.end();
        return;
      case "/error":
        html(500, page("Server Error", "<p>Intentional failure.</p>"));
        return;
      case "/json":
        html(200, JSON.stringify({ hello: "world", count: 3 }), "application/json");
        return;
      case "/slow":
        setTimeout(() => html(200, page("Slow Page", `<p>${LONG_TEXT}</p>`)), 100);
        return;
      default:
        html(404, page("Not Found", "<p>Nothing here.</p>"));
    }
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Fixture server did not bind");
  const port = address.port;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    port,
    requests,
    async close(): Promise<void> {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
