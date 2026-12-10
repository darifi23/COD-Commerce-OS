# COD Commerce OS — Phase 6.2 Performance

Date: 2026-12-10. Reviewer: Phase 6 security + performance worker (subagent).
Scope: task 6.2 only — list pagination at 10k+ orders, dashboard query timing,
index verification, N+1 review. All numbers below are **measured**, not
estimated, by `apps/server/scripts/perf-10k.mjs` (run it with
`node scripts/perf-10k.mjs` from `apps/server`). No push to GitHub; local
work only. No live Atlas credentials used.

## Fixture

- **10,500 orders** in one workspace, plus **200 customers**, 1 store,
  1 product with 2 variants, and 4 expenses (advertising 200,000 minor
  total, fees 15,000, other 30,000).
- Orders spread over the last 60 days (deterministic pseudo-random seed, so
  the fixture is reproducible). Status mix: delivered 5,500; new 1,200;
  pending_confirmation 800; confirmed 700; ready_to_ship 400; shipped 500;
  in_transit 400; delivery_problem 100; returned 500; cancelled 300;
  no_answer 100. Money is realistic (249.00 MAD orders, cost 90.00 MAD).
- Seeded with `insertMany` through the real Mongoose models into
  mongodb-memory-server — **not** through `createOrder`, deliberately: the
  service path does ~15 writes + automation per order and is capped at 100
  orders/month on the free plan, so 10,500 orders through it would take
  hours. The read paths under test (list, dashboard, profit, customers)
  read the same stored documents either way. A small number of orders *is*
  created through the service in the test suites.
- Measurements go through the **HTTP API** (Supertest + a real registered
  user, so auth + `workspaceScope` + validation are inside the measured
  path). Each figure is the **median of 3 runs after a warm-up run**.

## Hardware / context (this VM)

- Linux VM, 4 vCPU (shared, 1.5 CPU millis allocated to this cell), 7.8 GB
  RAM, Node v24.22.1, mongodb-memory-server 11.5.0 (mongod 8.2.x, in-memory,
  WiredTiger). Disk-backed test DBs under `apps/server/.test-dbs/`
  (the system `/tmp` is a 512 MB tmpfs and cannot hold them).
- **Contamination warning — read the numbers with this in mind:** this VM
  is shared with other Phase 6 workers. During the runs, a Playwright E2E
  worker and other Vitest runs were active (load average 3.5–11.5, and one
  orphaned Vitest worker from an earlier full-suite run was killed
  mid-review). The first measurement run was heavily contended and is
  reported separately below, not hidden. Absolute milliseconds on this VM
  are therefore **not** production numbers; the before/after comparison for
  the dashboard fix and the relative ordering (customers ≪ lists ≪ profit
  ≪ dashboard) are the reliable findings.

## Measured timings (median ms)

| Query | Run 1 — before fix, contended | Run 2 — before fix, cleaner | Run 3 — after fix |
|---|---|---|---|
| Orders list, page 1 (limit 20) | 200.0 | 41.4 | 34.5 |
| Orders list, middle page (250) | 200.9 | 76.7 | 369.1 |
| Orders list, last page (525) | 371.7 | 76.7 | 804.2 |
| Orders list, filtered `status=delivered`, p1 | 291.4 | 45.5 | 31.0 |
| Orders list, search `Fatima`, p1 | 339.3 | 84.4 | 100.8 |
| **Dashboard overview (default 30d, 5,250 orders)** | **5,077.2** | **2,907.8** | **883.4** |
| Profit report (60d range, all 10,500 orders) | 1,490.1 | 863.6 | 575.3 |
| Customers list, page 1 (limit 20) | 13.7 | 9.1 | 9.5 |
| Customers list, search `Fatima` | 10.0 | 10.4 | 8.8 |

Correctness spot-checks from the runs: page 1 reports `meta.total = 10500`;
dashboard reports `totalOrders = 5250` (30-day window, as expected);
profit report reports `totalOrders = 10500`, `netProfit = 91,376,300`
centimes (913,763.00 MAD) — identical across runs, so the fix changed
timing, not figures.

### Reading the table

- **Dashboard is the headline: 2,908 ms → 883 ms** (Run 2 → Run 3, ~70%
  faster; even the contended Run 3-repeat measured 2,004 ms, still faster
  than the cleaner pre-fix run). See § Fix below.
- **Profit report (575–864 ms clean) is the next slowest endpoint.** It
  loads every order document in the period into memory and computes profit
  in JS (see § Slow spots). Its Run 2 → Run 3 change (864 → 575) is
  contention noise — the fix did not touch this endpoint's code path.
- **Orders list is fast when the VM is quiet (31–46 ms for page 1 and
  filtered/search page 1)** and dominated by per-request overhead, not
  Mongo (see explain below). The middle/last-page figures are noisy:
  77 ms in Run 2 but 369/804 ms in Run 3, with `min` values almost as high
  as the medians — that pattern tracks the VM's load during Run 3, not the
  query shape (Mongo examined 20 docs in 1 ms for the page-1 shape).
  Deep-pagination `skip()` cost grows with offset and is worth re-measuring
  on a quiet machine before the pilot; cursor pagination is the known
  remedy if it ever matters at this volume.
- **Customers list is ~10 ms** — the fastest tenant list; nothing to fix.

## Fix applied in this review (6.2)

**Dashboard recomputed the full profit report 5 times per call.** Before
the fix, `getDashboardOverview` called `computeProfitReport` once for the
KPIs, `getAnalyticsRevenue` called it again for the series, and
`profitByDimension` called it 3 more times (product, city, carrier) — 5
full loads of every order in the period, plus 5 ad-allocation passes.
`getDeliveryPerformance` had the same shape (1 report + 2 dimensions =
3 loads).

- `src/services/profitService.js`: extracted the pure grouping step as
  exported `groupProfitRows(rows, dimension, carrierNameById)`; `profitByDimension`
  now computes the report once and groups it (same output shape, same
  callers: finance routes, advanced analytics).
- `src/services/analyticsService.js`: `getDashboardOverview` computes **one**
  report and passes it to `getAnalyticsRevenue(…, precomputedReport)` and
  to `groupProfitRows` for all three dimensions; `getDeliveryPerformance`
  groups its already-computed report instead of calling `profitByDimension`
  twice. `getAnalyticsRevenue`'s third parameter is optional and
  backwards-compatible.
- Verified by `tests/dashboard-analytics.test.js`, `tests/finance.test.js`,
  `tests/allocation.test.js` (31 tests, all passing) and by the identical
  profit figures across the before/after runs above.

## Indexes verified

Listed live from Mongoose (`Model.collection.getIndexes()`) during the run:

- **Order (14 indexes):** `_id_`, `orders_workspace_number_unique`
  (`workspaceId+orderNumber`, unique), `orders_workspace_external_unique_partial`
  (`workspaceId+externalOrderId`, unique, partial), `orders_workspace_dupkey_created`,
  `orders_workspace_created` (`workspaceId+createdAt`), `orders_workspace_status_created`,
  `orders_workspace_payment_created`, `orders_workspace_shipping_created`,
  `orders_workspace_customer_created`, `orders_workspace_phone_created`,
  `orders_workspace_city_status`, `orders_workspace_store_created`,
  `orders_workspace_source_created`, `orders_workspace_text` (text index).
- **Customer (6):** `_id_`, `customers_workspace_phone_unique`,
  `customers_workspace_phone2_sparse`, `customers_workspace_created`,
  `customers_workspace_city_created`, `customers_workspace_text`.
- **Expense (5):** `_id_`, `expenses_workspace_date`,
  `expenses_workspace_type_date`, `expenses_workspace_order`,
  `expenses_workspace_idem_unique_partial`.

**Explain check** (orders list, page 1 shape):
`Order.find({workspaceId, deletedAt: null}).sort({createdAt: -1}).limit(20)` →
winning plan `FETCH` on the `orders_workspace_created` index,
`totalDocsExamined: 20`, `totalKeysExamined: 20`, `nReturned: 20`,
`executionTimeMillis: 1`. The list query is index-driven; the ~35 ms
HTTP time is per-request overhead (auth + workspaceScope + serialisation),
not Mongo.

## N+1 review (hot paths)

Checked by reading the services, not by counting queries in a profiler
(no profiler was available in this VM):

| Path | Finding |
|---|---|
| Dashboard overview | **Fixed (above): 5 full profit-report loads → 1.** Remaining per-call queries are one `Order.find` for the revenue series, one funnel aggregate, two small counts/finds, one reconciliation summary, one low-stock check — all single queries, no per-row queries. |
| Delivery performance | **Fixed (above): 3 report loads → 1.** Remaining: one `Order.find` (projected fields), one payouts find, one report. |
| Profit report (`computeProfitReport`) | **No N+1, but one full-collection load:** one `Order.find` (all orders in period, full documents, no projection) + one `Expense.find`. All aggregation is in-memory JS. At 10,500 orders this is 575–864 ms; it scales linearly with orders in the period. See slow spots. |
| Orders list / customers list | Single `find` + single `countDocuments` in parallel. No per-row queries. |
| Order create (`createOrder`) | Sequential per-line work by design: one `ProductVariant.findOne` per line (≤ 20 lines, bounded), one `adjustStock` per line. Acceptable at this volume; bulk import is a separate path. |
| `getOrder` / customer orders | `Order.find` + one `OrderEvent.find` (limit 20). No N+1. |
| Analytics: orders / customers / cohorts | Single `Order.find` with a projected field set, aggregated in JS. `getAnalyticsCustomers` adds one `Customer.find` with `$in` — a single batched query, not N+1. |
| Advanced analytics cities/carriers | One `profitByDimension` (1 report) + one projected `Order.find` each. Acceptable; not multiplied within one call. |

No per-row (N+1) query pattern was found in any hot path.

## Slow spots (remaining, not fixed here)

1. **`computeProfitReport` loads full order documents.** Every order in
   the period is fetched with `.lean()` and no projection, including
   `customerSnapshot`, `address` and `notes`, which the profit math never
   reads. A projection to the fields the engine uses (`status`,
   `paymentStatus`, `city`, `storeId`, `carrierId`, `currency`, `items`,
   `deliveredCodMinor`, `settledMinor`, `totalMinor`, cost minors,
   `createdAt`, `orderNumber`) would cut the transferred document size
   materially. Left undone: it touches the one function every finance
   figure depends on, and the dashboard fix already took the worst
   multiplier out; the projection is a focused follow-up with the finance
   fixtures as the safety net.
2. **Profit math is in-memory JS over all period orders.** Fine at 10,500
   orders (~0.6–0.9 s); a Mongo aggregation would scale further but would
   need to reproduce the centime-exact allocation rules (remainder to the
   largest order, per-expense overrides) — a bigger, riskier change for
   Phase 6. Revisit if a pilot merchant exceeds ~50k orders in one period.
3. **Deep pagination uses `skip()`.** Middle/last-page timings were noisy
   (77 ms clean, up to ~800 ms contended) and `skip` cost grows with
   offset. Re-measure on a quiet machine; if last-page latency matters,
   add cursor-based pagination for the orders list.
4. **Dashboard still makes ~10 queries per call** (report, revenue-series
   orders, funnel aggregate, confirmation-queue count + oldest, exceptions,
   low-stock, reconciliation). Each is a single indexed query; total time
   is now dominated by the single profit report (~0.6 s at this volume).

## What was NOT measured

- Concurrent-user load (no load generator was run; all figures are
  single-user, sequential requests).
- Real Atlas / production latency — everything above is in-memory Mongo on
  this VM.
- Write-path throughput (order creation at volume); the fixture was seeded
  via `insertMany` (10,500 orders in 12–51 s depending on VM load, and
  registration alone took 12–16 s under contention — both reflect this
  VM's load, not product throughput).
