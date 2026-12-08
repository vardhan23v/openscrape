/**
 * Accessibility audit script using Playwright + axe-core (injected via CDN)
 * Covers WCAG 2.1 AA compliance checks across all pages
 */
import { chromium } from '/Users/vardhan/node_modules/playwright/index.mjs';

const BASE = 'http://127.0.0.1:4321';

const PAGES = [
  { path: '/', name: 'index' },
  { path: '/features.html', name: 'features' },
  { path: '/how-it-works.html', name: 'how-it-works' },
  { path: '/architecture.html', name: 'architecture' },
  { path: '/security.html', name: 'security' },
  { path: '/playground.html', name: 'playground' },
  { path: '/roadmap.html', name: 'roadmap' },
  { path: '/404.html', name: '404' },
  { path: '/docs/index.html', name: 'docs-index' },
  { path: '/docs/getting-started.html', name: 'docs-getting-started' },
  { path: '/docs/api.html', name: 'docs-api' },
  { path: '/docs/mcp.html', name: 'docs-mcp' },
  { path: '/docs/sdks.html', name: 'docs-sdks' },
  { path: '/docs/deployment.html', name: 'docs-deployment' },
  { path: '/docs/security.html', name: 'docs-security' },
  { path: '/docs/self-hosting.html', name: 'docs-self-hosting' },
];

const AXE_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/axe-core/4.9.1/axe.min.js';

async function runAudit() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });

  const results = {};

  for (const page of PAGES) {
    const p = await context.newPage();
    const url = BASE + page.path;
    console.log(`Auditing: ${url}`);

    try {
      await p.goto(url, { waitUntil: 'networkidle', timeout: 15000 });

      // Inject axe-core
      await p.addScriptTag({ url: AXE_CDN });
      await p.waitForFunction(() => typeof window.axe !== 'undefined', { timeout: 10000 });

      // Run axe with WCAG 2.1 AA ruleset
      const axeResult = await p.evaluate(async () => {
        return await window.axe.run(document, {
          runOnly: {
            type: 'tag',
            values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'],
          },
        });
      });

      // Manual checks
      const manualChecks = await p.evaluate(() => {
        const checks = {};

        // 1. Single H1
        const h1s = document.querySelectorAll('h1');
        checks.h1Count = h1s.length;
        checks.h1Text = Array.from(h1s).map(h => h.textContent?.trim().slice(0, 80));

        // 2. Heading hierarchy (no skipped levels)
        const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4,h5,h6'));
        const levels = headings.map(h => parseInt(h.tagName[1]));
        const skips = [];
        for (let i = 1; i < levels.length; i++) {
          if (levels[i] - levels[i - 1] > 1) {
            skips.push({ from: levels[i - 1], to: levels[i], text: headings[i].textContent?.trim().slice(0, 60) });
          }
        }
        checks.headingSkips = skips;

        // 3. Main landmark
        checks.hasMain = !!document.querySelector('main');
        checks.hasNav = !!document.querySelector('nav');
        checks.hasFooter = !!document.querySelector('footer');
        checks.hasHeader = !!document.querySelector('header');

        // 4. Skip link
        const firstLinks = Array.from(document.querySelectorAll('a')).slice(0, 5);
        checks.skipLink = firstLinks.some(a =>
          a.href?.includes('#') &&
          (a.textContent?.toLowerCase().includes('skip') || a.classList.contains('skip'))
        );

        // 5. Lang attribute
        checks.htmlLang = document.documentElement.lang || '';

        // 6. All images have alt
        const imgs = Array.from(document.querySelectorAll('img'));
        checks.imgsWithoutAlt = imgs.filter(img => !img.hasAttribute('alt')).map(img => img.src?.split('/').pop());

        // 7. Inline SVGs that are meaningful (not decorative) missing aria-label
        const svgs = Array.from(document.querySelectorAll('svg'));
        const meaninglessSvgs = svgs.filter(svg =>
          !svg.hasAttribute('aria-label') &&
          !svg.hasAttribute('aria-hidden') &&
          !svg.hasAttribute('role') &&
          !svg.querySelector('title')
        );
        checks.svgsWithoutAriaLabel = meaninglessSvgs.length;

        // 8. Form inputs with labels
        const inputs = Array.from(document.querySelectorAll('input, select, textarea'));
        const unlabeledInputs = inputs.filter(input => {
          if (input.type === 'hidden') return false;
          const id = input.id;
          const hasLabel = id && document.querySelector(`label[for="${id}"]`);
          const hasAriaLabel = input.hasAttribute('aria-label') || input.hasAttribute('aria-labelledby');
          const hasTitle = input.hasAttribute('title');
          return !hasLabel && !hasAriaLabel && !hasTitle;
        });
        checks.unlabeledInputs = unlabeledInputs.map(i => i.type || i.tagName.toLowerCase());

        // 9. Buttons without accessible names
        const buttons = Array.from(document.querySelectorAll('button'));
        checks.unnamedButtons = buttons
          .filter(btn => {
            const text = btn.textContent?.trim();
            const ariaLabel = btn.getAttribute('aria-label');
            const ariaLabelledBy = btn.getAttribute('aria-labelledby');
            return !text && !ariaLabel && !ariaLabelledBy;
          })
          .length;

        // 10. Links without accessible names
        const links = Array.from(document.querySelectorAll('a'));
        checks.unnamedLinks = links
          .filter(a => {
            const text = a.textContent?.trim();
            const ariaLabel = a.getAttribute('aria-label');
            const ariaLabelledBy = a.getAttribute('aria-labelledby');
            return !text && !ariaLabel && !ariaLabelledBy;
          })
          .map(a => a.href?.slice(0, 60));

        // 11. Meta viewport (prevents user zoom)
        const viewport = document.querySelector('meta[name="viewport"]');
        checks.viewportContent = viewport ? viewport.content : 'missing';
        checks.viewportBlocksZoom = viewport
          ? (viewport.content.includes('user-scalable=no') || viewport.content.includes('maximum-scale=1'))
          : false;

        return checks;
      });

      results[page.name] = {
        url,
        violations: axeResult.violations,
        incomplete: axeResult.incomplete,
        passes: axeResult.passes.length,
        manualChecks,
      };

      console.log(
        `  ✓ ${page.name}: ${axeResult.violations.length} violations, ${axeResult.incomplete.length} incomplete`
      );
    } catch (err) {
      results[page.name] = { url, error: err.message };
      console.error(`  ✗ ${page.name}: ${err.message}`);
    } finally {
      await p.close();
    }
  }

  await browser.close();
  return results;
}

const results = await runAudit();

// Pretty-print summary
console.log('\n\n========== ACCESSIBILITY AUDIT RESULTS ==========\n');

let totalViolations = 0;
let totalIncomplete = 0;

for (const [name, data] of Object.entries(results)) {
  if (data.error) {
    console.log(`\n## ${name}: ERROR - ${data.error}`);
    continue;
  }

  totalViolations += data.violations.length;
  totalIncomplete += data.incomplete.length;

  console.log(`\n## ${name} (${data.url})`);
  console.log(`   Passes: ${data.passes} | Violations: ${data.violations.length} | Incomplete: ${data.incomplete.length}`);

  const mc = data.manualChecks;
  console.log(`   H1 count: ${mc.h1Count} | Has main: ${mc.hasMain} | Has nav: ${mc.hasNav} | Skip link: ${mc.skipLink}`);
  console.log(`   HTML lang: "${mc.htmlLang}" | Viewport blocks zoom: ${mc.viewportBlocksZoom}`);
  if (mc.headingSkips.length) console.log(`   ⚠ Heading skips: ${JSON.stringify(mc.headingSkips)}`);
  if (mc.imgsWithoutAlt.length) console.log(`   ⚠ Images without alt: ${mc.imgsWithoutAlt.join(', ')}`);
  if (mc.svgsWithoutAriaLabel > 0) console.log(`   ⚠ SVGs without aria-label/aria-hidden: ${mc.svgsWithoutAriaLabel}`);
  if (mc.unlabeledInputs.length) console.log(`   ⚠ Unlabeled inputs: ${mc.unlabeledInputs.join(', ')}`);
  if (mc.unnamedButtons > 0) console.log(`   ⚠ Unnamed buttons: ${mc.unnamedButtons}`);
  if (mc.unnamedLinks.length) console.log(`   ⚠ Unnamed links: ${JSON.stringify(mc.unnamedLinks)}`);

  if (data.violations.length > 0) {
    console.log('   VIOLATIONS:');
    for (const v of data.violations) {
      console.log(`     [${v.impact?.toUpperCase()}] ${v.id}: ${v.description}`);
      console.log(`       Help: ${v.helpUrl}`);
      v.nodes.slice(0, 3).forEach(node => {
        console.log(`       Node: ${node.html?.slice(0, 120)}`);
        if (node.failureSummary) {
          console.log(`       Fix: ${node.failureSummary.split('\n')[0]}`);
        }
      });
    }
  }

  if (data.incomplete.length > 0) {
    const impactful = data.incomplete.filter(i => ['critical', 'serious'].includes(i.impact));
    if (impactful.length) {
      console.log('   INCOMPLETE (needs manual review):');
      for (const i of impactful) {
        console.log(`     [${i.impact?.toUpperCase()}] ${i.id}: ${i.description}`);
      }
    }
  }
}

console.log(`\n========== TOTALS: ${totalViolations} violations, ${totalIncomplete} incomplete ==========\n`);

// Output raw JSON for programmatic use
import { writeFileSync } from 'fs';
writeFileSync('/Users/vardhan/openscrape/a11y-audit-raw.json', JSON.stringify(results, null, 2));
console.log('Raw results saved to a11y-audit-raw.json');
