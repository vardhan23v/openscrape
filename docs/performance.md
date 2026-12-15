# Performance & reliability

Measured baselines, methodology, and known bottlenecks. Every number here
comes from the local-fixture benchmark in `scripts/benchmark.mjs` — nothing
is extrapolated to real websites or competitor products.

## Methodology

- **Synthetic fixtures only.** The benchmark serves pages from an in-process
  HTTP server on `127.0.0.1` (small article pages, a ~1.2 MB page, a
  JS-rendered SPA shell, a 40-page linked site). No external network, so
  results isolate engine overhead from network variance. They are a floor
  and a regression signal, **not** a capacity guarantee.
- **In-process engine.** Benchmarks call `packages/core` directly (no MCP or
  REST transport, no serialization), the same code paths the transports use.
- **Latency stats** are per completed operation: mean, P50, P95 over
  successful ops; failures are counted separately (`succeeded`/`failed` +
  per-code breakdown in JSON output).
- **Memory:** per-scenario `heapDeltaMb` is a `heapUsed` sample delta — noisy
  because it depends on GC timing. The trustworthy retention signal is
  `heapAfterGcMb` (run with `--expose-gc`): heap still live after a forced
  GC at the end of the run. RSS is a V8 high-water mark and does not shrink
  when memory is freed; a large RSS after a run is not by itself a leak.

### Environment (baseline run, 2026-12-15)

| | |
| --- | --- |
| Machine | Apple M4, 10-core, 16 GB RAM |
| OS / arch | macOS (darwin), arm64 |
| Node | v26.13.0 (repo supports ≥22.5; CI runs 22) |
| Harness | `node --expose-gc scripts/benchmark.mjs --json` |

### Reproduce

```bash
pnpm build
pnpm benchmark          # human-readable table
pnpm benchmark:json     # machine-readable JSON (env, per-scenario stats, heapAfterGcMb)
```

Reliability regression tests (queue abort/timeout, cancellation, size cap,
batch partial failure — all fixture-local):

```bash
pnpm exec vitest run tests/unit/semaphore.test.ts tests/integration/reliability.test.ts
```

### Comparing future releases

Run `pnpm benchmark:json` on the same machine, 2–3 times, and compare
medians of P50/P95 and `opsPerSecond` per scenario plus `heapAfterGcMb`.
Single-run variance on this machine is a few percent for HTTP scenarios and
~10% for browser scenarios. Scenarios bottlenecked by the single-threaded
fixture server (HTTP concurrency) mostly measure the fixture, so treat
small deltas there as noise.

## Baseline results (2026-12-15, fixture-local)

| Scenario | n | mean | P50 | P95 | ops/s |
| --- | --- | --- | --- | --- | --- |
| HTTP scrape, small HTML, sequential | 50 | 10 ms | 8 ms | 14 ms | 102 |
| HTTP scrape, small HTML, concurrency 20 | 100 | 8 ms | 7 ms | 10 ms | 127 |
| HTTP scrape, large ~1.2 MB page | 5 | 552 ms | 551 ms | 571 ms | 1.8 |
| HTTP scrape, cache hit (core cache on) | 50 | ~0 ms | 0 ms | 0 ms | ~47,000 |
| Batch scrape, 11 URLs (10 ok + 1 blocked port), concurrency 5 | 3 batches | 84 ms/batch | 85 ms | 89 ms | 11.8 batches/s |
| Browser scrape, JS page (incl. Chromium launch) | 1 | 820 ms | — | — | 1.2 |
| Browser scrape, JS page, repeated ×10 | 10 | 571 ms | 572 ms | 577 ms | 1.8 |
| Browser scrape, JS page, concurrency 2 | 6 | 575 ms | 575 ms | 598 ms | 3.5 |
| Crawl 20 fixture pages | 1 | 53 ms | — | — | 18.8 pages/s |

All operations succeeded in this run. End-of-run: RSS 102 MB → 258 MB
(high-water), **heap after GC 68.6 MB** — no retained growth attributable
to the benchmark scenarios.

### Reliability measurements behind the 2026-12-15 fixes

Probed against local fixtures before/after (details in
`tests/integration/reliability.test.ts`):

| Behavior | Before | After |
| --- | --- | --- |
| Abort a queued browser render (slot busy 2.5 s, abort at 400 ms) | rejected after 3308 ms, raw `AbortError` | rejected after 403 ms, `CANCELLED` |
| Queued render with `timeoutMs=800` | rejected after 3702 ms | rejected after 802 ms, `TIMEOUT` |
| Abort during auto HTTP→browser fallback | resolved as success (HTTP result, "cancelled" warning) | throws `CANCELLED` at ~300 ms |
| Heap after 10× ~1.2 MB scrapes + GC | 65 MB live (from 72 MB start) — no retention | same (unchanged; RSS stays high-water ~490 MB) |
| Heap after 10× browser renders + GC | 58 MB live — contexts/pages cleaned up | same |

## Known bottlenecks

- **Large-HTML extraction dominates HTTP cost.** ~1.2 MB page: ~550 ms/op
  end-to-end on this machine, almost all of it parsing/extraction CPU, not
  I/O. Response size is streaming-capped (`maxBytes`, default 10 MB), so
  this is bounded CPU, but expect roughly linear cost in page size.
- **Browser per-render lifecycle.** A trivial JS page costs ~570 ms steady
  state (context create, guards, navigation, settle waits, `page.content()`,
  context close); first render adds Chromium launch (~250 ms here:
  820 ms vs 571 ms). Ordinary HTTP scraping never pays this.
- **Network-idle settling.** Renders wait up to `min(3000, timeout)` ms for
  `networkidle` twice in the worst case (requested-wait + final settle).
  Pages with never-idle connections (polling/WebSockets) pay that grace
  before content is read. This is deliberate settling behavior, not a hang:
  total render time stays bounded by the caller's timeout budget per stage.
- **Fixture-bound HTTP concurrency.** Loopback throughput barely improves
  beyond concurrency ~20 in the benchmark because the single-process
  fixture server saturates. This says nothing about real-site concurrency;
  use the engine's defaults (`OPENSCRAPE_CONCURRENCY`/batch concurrency)
  and per-domain limits for politeness on real targets.

## Concurrency guidance (measurement-supported only)

- Browser renders parallelize cleanly at concurrency 2 in the fixture
  (same per-op latency, ~2× throughput). The config default
  `OPENSCRAPE_BROWSER_CONCURRENCY=2` is consistent with this; raising it
  trades Chromium memory/CPU linearly — profile before exceeding it.
- HTTP scraping at concurrency 20 showed no latency degradation on
  loopback fixtures, but that is fixture-bound (above). No recommendation
  is made for real-target concurrency beyond the existing per-domain
  limiter defaults.
- Batch scrape (11 URLs at concurrency 5) completed in ~84 ms/batch on
  fixtures with per-item failures isolated.

## Limitations

- Synthetic fixtures only; no real-world websites, TLS, redirects to slow
  origins, or payload diversity beyond the large-page case.
- Screenshots, scrolling, PDF extraction, and the REST/MCP transports are
  not benchmarked here (transports add their own overhead on top).
- Single machine, single run per baseline (see comparison advice above);
  numbers will differ on CI-class hardware and Node 22.
- Per-scenario `heapDeltaMb` is GC-timing noise; use `heapAfterGcMb`.
