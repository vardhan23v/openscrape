import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { once } from "node:events";
import { gzipSync } from "node:zlib";

const LONG_TEXT =
  "OpenScrape is an open-source, agent-agnostic web scraping engine. It fetches pages over HTTP, falls back to a real browser when JavaScript is required, and returns clean Markdown for language models. This paragraph exists so the fixture page has enough main content for readability extraction to treat it as an article rather than a JavaScript shell. It also mentions crawling, sitemaps, structured extraction and screenshots so tests can assert on realistic text.";

export interface FixtureServer {
  baseUrl: string;
  port: number;
  close(): Promise<void>;
  requests: string[];
  receivedHeaders: Array<Record<string, string | string[] | undefined>>;
  webhookDeliveries: Array<{
    headers: Record<string, string | string[] | undefined>;
    body: string;
  }>;
}

/** Builds a minimal single-page PDF for document-extraction tests. */
export function makePdf(text: string): Buffer {
  const escape = (value: string): string => value.replace(/[()\\]/g, (match) => `\\${match}`);
  const stream = `BT /F1 12 Tf 72 720 Td (${escape(text)}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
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
  const receivedHeaders: Array<Record<string, string | string[] | undefined>> = [];
  const webhookDeliveries: FixtureServer["webhookDeliveries"] = [];
  let changingText = "Version: 1";

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);
    const base = `http://${req.headers.host ?? `127.0.0.1`}`;
    requests.push(url.pathname);
    receivedHeaders.push({ ...req.headers });

    if (req.method === "POST" && url.pathname === "/webhook") {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
      req.on("end", () => {
        webhookDeliveries.push({
          headers: { ...req.headers },
          body: Buffer.concat(chunks).toString("utf8"),
        });
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"ok":true}');
      });
      return;
    }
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
      case "/set-changing":
        changingText = url.searchParams.get("text") ?? changingText;
        html(200, changingText, "text/plain; charset=utf-8");
        return;
      case "/changing":
        html(
          200,
          page("Changing Fixture", `<p>${LONG_TEXT}</p><p>${changingText}</p>`),
        );
        return;
      case "/search":
        html(
          200,
          JSON.stringify({
            query: url.searchParams.get("q") ?? "",
            results: [
              {
                title: "OpenScrape Fixture Home",
                url: `${base}/`,
                content: "Fixture search result pointing at the home page.",
              },
              {
                title: "About OpenScrape",
                url: `${base}/about`,
                content: "Fixture search result pointing at the about page.",
              },
            ],
          }),
          "application/json",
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
      case "/jsonld-array":
        html(
          200,
          page(
            "Multi Author Article",
            `<p>${LONG_TEXT}</p>`,
            `<script type="application/ld+json">${JSON.stringify({
              "@context": "https://schema.org",
              "@type": "Article",
              headline: "Multi Author Article",
              authors: [
                { "@type": "Person", name: "Ada Lovelace" },
                { "@type": "Person", name: "Grace Hopper" },
              ],
              keywords: ["scraping", "crawling", "extraction"],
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
      case "/redirect-chain":
        res.writeHead(301, { location: "/redirect-chain/2" });
        res.end();
        return;
      case "/redirect-chain/2":
        res.writeHead(302, { location: "/redirect-chain/3" });
        res.end();
        return;
      case "/redirect-chain/3":
        res.writeHead(307, { location: "/about" });
        res.end();
        return;
      case "/redirect-cross-origin": {
        const origin = new URL(base);
        res.writeHead(302, {
          location: `http://localhost:${origin.port}/echo-headers`,
        });
        res.end();
        return;
      }
      case "/echo-headers":
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(req.headers));
        return;
      case "/charset-header": {
        // Latin-1 declared only in Content-Type, with a non-ASCII byte.
        const body = Buffer.from(
          `<!doctype html><html><head><title>Caf\xe9 Fixture</title></head><body><main><article><h1>Caf\xe9 Fixture</h1><p>${LONG_TEXT}</p><p>R\xe9sum\xe9 content.</p></article></main></body></html>`,
          "latin1",
        );
        res.writeHead(200, {
          "content-type": "text/html; charset=iso-8859-1",
          "content-length": body.length,
        });
        res.end(body);
        return;
      }
      case "/charset-meta": {
        // Windows-1252 declared only in a meta tag. 0x93/0x94 are curly quotes.
        const body = Buffer.from(
          `<!doctype html><html><head><meta charset="windows-1252"><title>\x93Meta\x94 Fixture</title></head><body><main><article><h1>\x93Meta\x94 Fixture</h1><p>${LONG_TEXT}</p></article></main></body></html>`,
          "latin1",
        );
        res.writeHead(200, {
          "content-type": "text/html",
          "content-length": body.length,
        });
        res.end(body);
        return;
      }
      case "/bom": {
        const body = Buffer.concat([
          Buffer.from([0xef, 0xbb, 0xbf]),
          Buffer.from(
            `<!doctype html><html><head><title>BOM Fixture</title></head><body><main><article><h1>BOM Fixture</h1><p>${LONG_TEXT}</p></article></main></body></html>`,
            "utf8",
          ),
        ]);
        res.writeHead(200, {
          "content-type": "text/html",
          "content-length": body.length,
        });
        res.end(body);
        return;
      }
      case "/sitemap.xml.gz": {
        const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${base}/gz-sitemap-page</loc></url>
</urlset>`;
        const body = gzipSync(Buffer.from(xml, "utf8"));
        res.writeHead(200, {
          "content-type": "application/gzip",
          "content-length": body.length,
        });
        res.end(body);
        return;
      }
      case "/pagination": {
        const current = Number(url.searchParams.get("page") ?? "1");
        const next = current < 3 ? `<a rel="next" href="/pagination?page=${current + 1}">Next page</a>` : "";
        const prev = current > 1 ? `<a rel="prev" href="/pagination?page=${current - 1}">Previous page</a>` : "";
        html(
          200,
          page(
            `Pagination Page ${current}`,
            `<p>${LONG_TEXT}</p><p>This is pagination page number ${current} of three with unique marker PAGE-${current}-MARKER.</p>
             <nav>${prev} ${next}</nav>`,
          ),
        );
        return;
      }
      case "/table":
        html(
          200,
          page(
            "Table Fixture",
            `<p>${LONG_TEXT}</p>
             <table>
               <thead><tr><th>Plan</th><th>Price</th><th>Requests</th></tr></thead>
               <tbody>
                 <tr><td>Free</td><td>$0</td><td>1,000</td></tr>
                 <tr><td>Pro</td><td>$49</td><td>100,000</td></tr>
                 <tr><td>Enterprise</td><td>Contact</td><td>Unlimited</td></tr>
               </tbody>
             </table>`,
          ),
        );
        return;
      case "/nav-heavy": {
        const links = Array.from({ length: 60 }, (_, index) => `<a href="/nav/${index}">Navigation item ${index}</a>`).join(" ");
        html(
          200,
          page(
            "Navigation Heavy",
            `<p>${LONG_TEXT}</p><p>Main article marker NAV-MAIN-CONTENT.</p>
             <aside><nav>${links}</nav></aside>`,
          ),
        );
        return;
      }
      case "/nested":
        html(
          200,
          page(
            "Nested Root",
            `<p>${LONG_TEXT}</p>
             <a href="/nested/level-1">Level 1</a>
             <a href="/nested/level-1#duplicate-fragment">Level 1 duplicate</a>
             <a href="/nested/level-1?utm_source=fixture">Level 1 duplicate query</a>`,
          ),
        );
        return;
      case "/nested/level-1":
        html(
          200,
          page(
            "Nested Level 1",
            `<p>${LONG_TEXT}</p><p>Nested level one marker.</p>
             <a href="/nested/level-1/level-2">Level 2</a>`,
          ),
        );
        return;
      case "/nested/level-1/level-2":
        html(
          200,
          page(
            "Nested Level 2",
            `<p>${LONG_TEXT}</p><p>Nested level two marker.</p>`,
          ),
        );
        return;
      case "/empty":
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end("");
        return;
      case "/malformed":
        html(
          200,
          `<!doctype html><html><head><title>Malformed Fixture</title>
           <body><main><article><h1>Malformed Fixture</h1><p>${LONG_TEXT}<p>Unclosed paragraph and <b>bold text
           <div><a href="/about">about</a><script>var broken = "<div>";
           </article></main></body>`,
        );
        return;
      case "/infinite-scroll":
        html(
          200,
          `<!doctype html><html><head><title>Infinite Scroll</title></head><body>
            <main><article><h1>Infinite Scroll</h1><p>${LONG_TEXT}</p>
            <div id="items"><p>Initial item 1</p></div>
            <div style="height:200vh"></div></article></main>
            <script>
              let count = 1;
              window.addEventListener('scroll', function () {
                if (count >= 3) return;
                if (window.innerHeight + window.scrollY < document.body.scrollHeight - 50) return;
                count += 1;
                const item = document.createElement('p');
                item.textContent = 'Loaded item ' + count;
                document.getElementById('items').appendChild(item);
              });
            </script>
          </body></html>`,
        );
        return;
      case "/error":
        html(500, page("Server Error", "<p>Intentional failure.</p>"));
        return;
      case "/json":
        html(200, JSON.stringify({ hello: "world", count: 3 }), "application/json");
        return;
      case "/pdf": {
        const pdf = makePdf("OpenScrape PDF fixture text with extractable content.");
        res.writeHead(200, {
          "content-type": "application/pdf",
          "content-length": pdf.length,
        });
        res.end(pdf);
        return;
      }
      case "/resource": {
        const target = url.searchParams.get("target") ?? "";
        html(
          200,
          `<!doctype html><html><head><title>Resource Fixture</title></head><body>
            <main><article><h1>Resource Fixture</h1><p>${LONG_TEXT}</p>
            <img src="${target}/image.png" alt="subresource">
            <p id="out">pending</p>
            <script>
              fetch(${JSON.stringify(`${target}/fetch`)}).then(r => r.text()).then(t => {
                document.getElementById('out').textContent = 'loaded ' + t.length;
              }).catch(() => { document.getElementById('out').textContent = 'blocked'; });
            </script>
            </article></main>
          </body></html>`,
        );
        return;
      }
      case "/slow":
        setTimeout(() => html(200, page("Slow Page", `<p>${LONG_TEXT}</p>`)), 100);
        return;
      case "/rich-article":
        html(
          200,
          `<!doctype html><html lang="en"><head>
            <title>Rich Fixture</title>
            <meta name="description" content="Rich fixture description">
            <meta property="og:title" content="Rich Fixture">
            <meta property="og:image" content="/rich.jpg">
            <script type="application/ld+json">${JSON.stringify({
              "@context": "https://schema.org",
              "@type": "Article",
              headline: "Rich Fixture",
              author: { "@type": "Person", name: "Ada Lovelace" },
              datePublished: "2026-01-02",
            })}</script>
          </head><body>
            <main><article>
              <h1>Rich Fixture</h1>
              <p>${LONG_TEXT}</p>
              <p><a href="/about?utm_source=fixture">About (tracked)</a> <a href="/about">About</a></p>
              <img srcset="/rich-srcset.jpg 1x" alt="Rich image">
              <table><tr><th>Plan</th><td>Pro</td></tr></table>
            </article></main>
          </body></html>`,
        );
        return;
      case "/links-page":
        html(
          200,
          page(
            "Links Page",
            `<p>${LONG_TEXT}</p>
             <p><a href="/about">About internal</a>
             <a href="/about?utm_source=fixture">About tracked duplicate</a>
             <a href="https://external.example.com/page">External page</a>
             <a href="//cdn.example.com/asset">Protocol relative</a>
             <a href="#fragment">Fragment only</a></p>`,
          ),
        );
        return;
      case "/outline-page":
        html(
          200,
          page(
            "Outline Page",
            `<p>${LONG_TEXT}</p>
             <h1 id="main-heading">Main Heading</h1>
             <h2>Section One</h2>
             <h3>Subsection</h3>
             <h2>Section Two</h2>
             <h4>Deep Detail</h4>
             <h2></h2>`,
          ),
        );
        return;
      case "/forms-page":
        html(
          200,
          page(
            "Forms Page",
            `<p>${LONG_TEXT}</p>
             <form name="signup" method="post" action="/submit-signup">
               <label for="email">Email address</label>
               <input id="email" name="email" type="email" required>
               <label>Password <input name="password" type="password" required></label>
               <input type="hidden" name="csrf_token" value="do-not-leak-me">
               <input name="query" type="text" placeholder="Search..." aria-label="Search query">
               <select name="plan"><option>Pro</option></select>
               <textarea name="notes"></textarea>
               <input type="submit" name="go" value="Sign up">
             </form>
             <form action="https://external.example.com/lead" method="get">
               <input name="lead_email" type="email">
             </form>`,
          ),
        );
        return;
      case "/media-page":
        html(
          200,
          page(
            "Media Page",
            `<p>${LONG_TEXT}</p>
             <img src="/media/photo.jpg" alt="A photo" width="640" height="480">
             <img srcset="/media/srcset.jpg 1x" alt="Srcset photo">
             <picture><source srcset="/media/picture.jpg"><img src="/media/fallback.jpg" alt="Fallback"></picture>
             <video poster="/media/poster.jpg" src="/media/clip.mp4"></video>
             <audio src="/media/sound.mp3"></audio>`,
          ),
        );
        return;
      case "/bot-wall":
        html(
          200,
          `<!doctype html><html><head><title>Before you continue</title></head><body>
            <p>Sign in to confirm you're not a robot. Our systems have detected unusual traffic from your computer network.</p>
            <div class="g-recaptcha"></div>
          </body></html>`,
        );
        return;
      case "/consent-wall":
        html(
          200,
          `<!doctype html><html><head><title>Before you continue to this site</title></head><body>
            <form action="https://consent.google.com/save" method="post">
              <p>Before you continue to this site, we use cookies to deliver our services.</p>
              <button type="submit">Accept all</button>
            </form>
          </body></html>`,
        );
        return;
      case "/product-page":
        html(
          200,
          `<!doctype html><html lang="en"><head><title>Widget Pro</title>
            <script type="application/ld+json">${JSON.stringify({
              "@context": "https://schema.org",
              "@type": "Product",
              name: "Widget Pro",
              description: "A sturdy test widget.",
              sku: "W-100",
              gtin13: "4006381333931",
              brand: { "@type": "Brand", name: "Acme" },
              image: ["/img/widget-front.jpg", "/img/widget-back.jpg"],
              offers: {
                "@type": "Offer",
                price: "49.99",
                priceCurrency: "USD",
                availability: "https://schema.org/InStock",
              },
              aggregateRating: { "@type": "AggregateRating", ratingValue: "4.8", reviewCount: "120" },
            })}</script></head>
            <body><main><article><h1>Widget Pro</h1><p>${LONG_TEXT}</p></article></main></body></html>`,
        );
        return;
      case "/product-microdata":
        html(
          200,
          `<!doctype html><html><head><title>Micro Widget</title></head><body>
            <main><article itemscope itemtype="https://schema.org/Product">
              <h1 itemprop="name">Micro Widget</h1>
              <p>${LONG_TEXT}</p>
              <span itemprop="brand" itemscope itemtype="https://schema.org/Brand"><span itemprop="name">MicroBrand</span></span>
              <span itemprop="sku">M-9</span>
              <div itemprop="offers" itemscope itemtype="https://schema.org/Offer">
                <meta itemprop="priceCurrency" content="EUR">
                <span itemprop="price">19.50</span>
                <link itemprop="availability" href="https://schema.org/OutOfStock">
              </div>
            </article></main></body></html>`,
        );
        return;
      case "/article-page":
        html(
          200,
          `<!doctype html><html lang="en"><head><title>Article Headline</title>
            <meta name="description" content="Article fixture description">
            <link rel="canonical" href="/article-page">
            <script type="application/ld+json">${JSON.stringify({
              "@context": "https://schema.org",
              "@type": "NewsArticle",
              headline: "Article Headline",
              author: { "@type": "Person", name: "Grace Hopper" },
              publisher: { "@type": "Organization", name: "Daily Fixture" },
              datePublished: "2026-01-02",
              dateModified: "2026-01-03",
              description: "Article fixture description",
              image: "/img/article.jpg",
            })}</script></head>
            <body><main><article><h1>Article Headline</h1><p>${LONG_TEXT}</p></article></main></body></html>`,
        );
        return;
      case "/job-page":
        html(
          200,
          `<!doctype html><html><head><title>Senior Engineer</title>
            <script type="application/ld+json">${JSON.stringify({
              "@context": "https://schema.org",
              "@type": "JobPosting",
              title: "Senior Engineer",
              hiringOrganization: { "@type": "Organization", name: "Acme Co" },
              employmentType: "FULL_TIME",
              jobLocationType: "TELECOMMUTE",
              jobLocation: {
                "@type": "Place",
                address: { "@type": "PostalAddress", addressLocality: "Berlin", addressCountry: "DE" },
              },
              baseSalary: {
                "@type": "MonetaryAmount",
                currency: "EUR",
                value: { "@type": "QuantitativeValue", minValue: 60000, maxValue: 80000, unitText: "YEAR" },
              },
              datePosted: "2026-01-05",
              validThrough: "2026-02-05",
              description: "Build scraping infrastructure.",
              skills: ["TypeScript", "Node.js"],
            })}</script></head>
            <body><main><article><h1>Senior Engineer</h1><p>${LONG_TEXT}</p></article></main></body></html>`,
        );
        return;
      case "/tables-page":
        html(
          200,
          page(
            "Tables Page",
            `<p>${LONG_TEXT}</p>
             <table><thead><tr><th colspan="2">Group</th><th rowspan="2">Solo</th></tr><tr><th>A</th><th>B</th></tr></thead>
             <tbody><tr><td>1</td><td></td><td rowspan="2">span</td></tr><tr><td>2</td><td>x</td></tr></tbody></table>
             <pre><code class="language-python">def f( x ):
    return  x + 1</code></pre>
             <p>Run <code>npm install</code> now.</p>`,
          ),
        );
        return;
      case "/slow-render":
        // 2.5s response delay: holds a browser concurrency slot long enough
        // to queue behind (reliability tests).
        setTimeout(() => html(200, page("Slow Render", `<p>${LONG_TEXT}</p>`)), 2500);
        return;
      case "/shell-slow-nav": {
        // HTTP scrapes send x-http-scrape and get the shell instantly;
        // browser navigations (no custom headers) are delayed 2.5s, giving
        // cancellation tests a deterministic in-flight render window.
        const shell = `<!doctype html><html><head><title>Shell Fixture</title></head><body>
          <div id="app">Loading...</div>
          <script>setTimeout(function(){document.getElementById('app').innerHTML='<article><h1>Rendered Shell</h1><p>${LONG_TEXT}</p></article>';},150);</script>
          </body></html>`;
        if (req.headers["x-http-scrape"]) html(200, shell);
        else setTimeout(() => html(200, shell), 2500);
        return;
      }
      case "/huge-dom":
        html(200, page("Huge DOM", `<p>${"x".repeat(300_000)}</p>`));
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
    receivedHeaders,
    webhookDeliveries,
    async close(): Promise<void> {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
