# OpenScrape Website — Redesign Delivery Report

**Delivery date:** 2026-12-08
**Site root:** `apps/web/public` (static HTML/CSS/vanilla JS, no build step)
**Production URL:** https://openscrape-two.vercel.app (Vercel project `openscrape`, alias `openscrape-two`)
**Local QA server:** http://127.0.0.1:4321 (`pnpm dev:web`)

## Phase status

| Phase | Status |
| --- | --- |
| 1. Audit | ✅ Complete (source + executed test suite; see `AUDIT_REPORT.md`) |
| 2. Art direction | ✅ Complete ("Signal" — warm graphite, bone ink, ember `#ff6a3d`, Instrument Serif display, Geist UI/code) |
| 3. Core implementation | ✅ Complete |
| 4. Complete experience | ✅ Complete (nav, hero, demo, architecture, features, docs, repo, footer) |
| 5. QA | ✅ Complete this session (post-deploy polish pass) |
| 6. Delivery | ✅ Deployed (this session) |

## What shipped

- Design system: `apps/web/public/design-tokens.css` — full "Signal" token set,
  typography, components, responsive breakpoints, reduced-motion, `@font-face` for
  self-hosted Geist / Geist Mono / Instrument Serif (latin woff2 in `apps/web/public/fonts/`).
- Interactions: `apps/web/public/site.js` (mobile nav, tabs w/ arrow-key support,
  copy buttons, reveal-on-scroll, current year, static playground request builder).
- Pages rebuilt: `index.html`, `features.html`, `how-it-works.html`, `architecture.html`,
  `security.html`, `roadmap.html`, `playground.html`, `404.html`,
  `docs/{index,getting-started,api,mcp,sdks,deployment,self-hosting,security}.html`.
- Assets: `favicon.svg` (ember/graphite mark), `og-image.svg`, `robots.txt`,
  `sitemap.xml` (new).
- Docs content source-of-truth files under `/docs` and `README.md` were used without
  rewriting product claims.

## Changes made this session (post-checkpoint polish)

1. **Contrast/typography bumps (small-text legibility):**
   - `--faint` token raised (`#7c776d` → `#8a857a`) for secondary meta text.
   - `.badge` font-size `0.60rem → 0.62rem`.
   - `.cap .tag`, `.pipeline-step .step-meta`, `.feature-row .meta-line`, `.stat span`,
     `.arch-layer .layer-label span`, `.arch-note` bumped to ≥ `0.62rem`.
   - Code text raised for readability: `.code-block pre`, `.prose pre`, `.builder-output pre`
     (`0.74–0.76rem → 0.78–0.8rem`).
   - Docs table header `.prose table th` `0.58rem → 0.64rem`.
2. **Bug fixes:**
   - Docs quick-nav grid used fractional tracks (`1.1fr/0.9fr`) causing 24px overflow at 390px →
     switched to `minmax(0, …)` tracks (also in the ≤900px media query).
   - `prefers-reduced-motion` reveal override now gated behind `html.js` (with `.reveal`
     fallback) — content is visible with JS disabled and under reduced motion.
   - Playground summary text shortened (`"Operation: … · Demo preview · No request is sent"` →
     `key · demo preview`).
   - Mobile menu "Get started" button got explicit accent text color.
3. **Consistency fixes:**
   - `/docs/deployment.html` footer was missing the "Contributing" link present on all
     other pages → added.
4. **SEO/asset corrections (found during final deploy verification):**
   - `robots.txt` sitemap URL and all canonical / Open Graph / Twitter / JSON-LD /
     sitemap `loc`s pointed at `https://openscrape.dev/*`, a host that does not resolve.
     All corrected to the real production URL `https://openscrape-two.vercel.app`.
   - `sitemap.xml` rewritten: valid `loc` paths (`.html`), `lastmod` refreshed to 2026-12-08.
   - `og-image.svg` bottom-bar brand text corrected to `OpenScrape`.

## QA performed (this session)

- **Overflow/console sweep** across all 16 pages × {1440, 1280, 768, 390}px:
  0 horizontal overflow, 0 console errors, 0 failed requests. Re-run after final edits: **ALL CLEAN**.
- **Full-page screenshots** regenerated at all four breakpoints after the final CSS pass
  (`/var/folders/zc/d0g72byj16b3wwh00gmlmg7r0000gn/T/shots/`).
- **Interaction states:** mobile menu open, code tabs (curl/TypeScript/Python/MCP),
  capability accordion, playground output — verified via Playwright; tab `aria-selected`
  updates correctly; playground stays labeled demo/static.
- **Accessibility checks:** skip-link/focus-visible, mobile menu, tabs, copy buttons,
  landmarks/h1 counts, anchor targets — run via Playwright (see `scripts/a11y-audit.mjs`,
  outputs in `a11y-audit-raw.json`).
- **No-JS fallback:** reveal content visible with JS disabled — ✅.
- **Reduced motion:** `prefers-reduced-motion: reduce` → content visible — ✅.
- **Link integrity:** 16 local pages checked for placeholder `#` links, broken anchors,
  duplicate IDs, missing `img alt`, h1 counts; internal targets re-checked for 200s — ✅ clean.
- **External links:** GitHub repo + SECURITY/CONTRIBUTING/LICENSE/issues all return 200.

## Deployments (this session)

1. `vercel deploy --prod` → deployment `dpl_5Td68vpEHRcaZ4Yywu4XP9YY3NGw`,
   status **READY**, production `https://openscrape-two.vercel.app` — first deploy of redesign.
2. Post-fix redeploy → deployment `dpl_5wft2p67h-vardhan23vs-projects.vercel.app`,
   status **Ready**, production alias updated — includes robots/sitemap/OG domain fixes.

Both verified live: `/`, `/features.html`, `/docs/api.html`, `/design-tokens.css`, `/site.js`,
`/robots.txt`, `/sitemap.xml`, `/og-image.svg`, `/favicon.svg`, `/fonts/*.woff2` all → **200**.

## Final round (this session): motion + deploy fixes

- **Motion additions:** `@keyframes view-in` + `.code-panel.anim-in` tab panel
  animation (verified running via Playwright: `view-in` active, opacity 0→1);
  `:active` press feedback (`scale(0.985)`) on `.btn`.
- **Scroll-aware header:** `site.js` toggles `.scrolled` on `.site-header` after
  8px scroll (stronger bg/border via `.site-header.scrolled`).
- **Smoothness:** `scroll-behavior: smooth` (with reduced-motion override), section
  `scroll-margin-top` already in place; hero `rise` entrance and scroll reveals retained.
- **Final QA:** overflow/console sweep re-run after motion changes → **ALL CLEAN**.
- **Final deploy:** `dpl_…` animation build → **READY** at https://openscrape-two.vercel.app.
- **Commit:** `bae97fb` (redesign) → `5dab94a` (motion polish), branch `website/design-build`.

## Outstanding / next steps

- Parallel audits launched this session (docs factual accuracy, visual QA at 4 breakpoints,
  SEO/metadata audit) were **stopped by provider free-usage limits**; their reports were not
  produced. Recommended re-run before the final commit.
- Working tree intentionally left **uncommitted** (redesign changes staged/unstaged mix;
  no redesign commit made yet).
- No production settings changed beyond the already-approved Vercel project config;
  deploy was run with `--prod` only after explicit user request.

## Outstanding issues (known / open)

- None blocking launch. Known polish items carried forward from QA pass 1: very large
  intentional whitespace between some sections; body text rendered slightly cool vs warm tokens
  in screenshots (resolved by raising `--faint`/meta contrast); hero/meta label sizes tuned this session.
