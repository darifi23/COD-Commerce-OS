# COD Commerce OS — Testing Strategy

> Rule from the master prompt: **a feature is not complete merely because its page renders.**
> It is complete when its backend logic, validation, error states, permissions and tests work.
> Tests are never disabled, skipped, or weakened to make a build pass. A failing test is
> a failing feature — fix the code, not the test.

## Stack

| Layer | Tool | Runs where |
|---|---|---|
| Unit (services, money, validation, state machine) | Vitest | `apps/server`, `apps/client` |
| API / integration (routes, auth, tenancy, DB) | Vitest + Supertest | `apps/server/tests/` |
| End-to-end (critical user journeys) | Playwright | `apps/client` (Phase 6; smoke journeys from Phase 1) |
| Manual / exploratory | Pilot merchants, Phase 6 | Staging only, never production data |

Node ≥ 20. Test commands: `npm --prefix apps/server test` (Vitest), Playwright commands
land with the E2E suite in Phase 6. Root `npm test` currently fails honestly — no suites
exist yet (Phase 0).

## Test data strategy

- **Database:** `mongodb-memory-server` for all server integration tests. Every test file
  gets a fresh in-memory database; no test ever touches Atlas, a shared database, or
  another test's data. Seed helpers live in `apps/server/tests/helpers/` (Phase 1) and
  create workspaces, users with each role, products, and orders deterministically.
- **Determinism:** no random data in assertions, no reliance on wall-clock time
  (freeze time where dates matter), no network calls in unit/integration tests —
  external providers are mocked at the adapter boundary.
- **Fixtures:** hand-computed finance fixtures (see § Money) are checked in as data,
  not generated, so a regression changes a number a human already verified.
- **Realistic volume:** import/performance tests use generated CSVs (1,000 rows for
  import; 10,000+ orders for Phase 6 performance) built by a seed script, never by
  hand-editing production data.
- **PII:** test customers use obviously fake Moroccan data (`0612345678`,
  `Test Customer`, `Casablanca`). Never use real customer data in tests.

## Priority matrix

Priority is about **what gets tested first and most thoroughly**, not what gets built first.
P0 = must have tests before the feature ships; P1 = tested in the same phase; P2 = tested
when the feature stabilises.

| Area | Priority | What must be proven |
|---|---|---|
| Authentication (login, sessions, reset, revocation) | P0 | Wrong password fails; expired/revoked token fails; reset token single-use + expiry; no stack traces |
| Tenant isolation | P0 | User in workspace A cannot read/update/delete any workspace B record — for **every** resource type, via API (not UI) |
| Permission enforcement | P0 | Each role × each endpoint: allowed roles succeed, others get 403; Viewer cannot mutate anything |
| Order creation | P0 | Validation rejects bad items/prices/phones; totals computed server-side, never trusted from the client |
| Duplicate detection | P0 | Re-import / double-submit creates one order; duplicates reported, not silently dropped or doubled |
| CSV import | P0 | 1,000-row import: valid rows import, invalid rows reported per-row with reason, no partial silent failure |
| Status transitions | P0 | Legal transitions succeed + append OrderEvent; illegal ones rejected; Delivered only via carrier confirmation or permission-controlled manual action with audit trail |
| Webhook idempotency | P0 | Same webhook delivered twice → exactly one status change, one event |
| Financial calculations | P0 | Centime-exact fixtures (see § Money); no float errors; returns never double-counted |
| Carrier reconciliation | P0 | Expected vs delivered vs settled vs outstanding always reconcile; settlement only via explicit payout record |
| Subscription limits | P1 | Limits enforced in backend — exceeding them via direct API call fails (Phase 6) |
| Integration failures | P1 | Provider down / bad credentials / timeout → logged, retried per policy, order data intact, no crash |
| Data export | P1 | Export contains the workspace's data and only that workspace's data; deletion removes it (Phase 6) |
| UI / rendering | P2 | Pages render, empty states show, forms validate client-side — never a substitute for backend tests |

## Money / finance test cases (centime-exact)

**Representation:** all money is stored and computed as **integer centimes**
(1 MAD = 100 centimes). Never use floating point for money. Display formatting
(`249.00 MAD`) happens only at the presentation layer.

**Rounding policy (to be confirmed by the user in Phase 3; this is the proposed default):**
round half-up to the nearest centime, applied **per line item first, then summed**.
Example: a 10% discount on a 33.33 MAD item = 333.3 centimes → 333 centimes per line;
the order total is the sum of rounded lines, never a re-rounding of an unrounded total.
The policy is documented in code and in `docs/DATABASE_SCHEMA.md` once Phase 3 lands;
if the user chooses a different policy, the fixtures below are recomputed, not fudged.

**Worked example fixture (all values in centimes; 1 MAD = 100):**

| Order | Status | Selling price | Product cost | Shipping | Packaging | COD collected |
|---|---|---|---|---|---|---|
| #1001 | Delivered | 24,900 (249.00 MAD) | 9,000 | 2,500 | 500 | 24,900 |
| #1002 | Delivered | 24,900 | 9,000 | 2,500 | 500 | 24,900 |
| #1003 | Returned | 24,900 | 9,000 | 2,500 out + 2,500 return | 500 | 0 |
| #1004 | Cancelled | 24,900 | 0 (never shipped) | 0 | 0 | 0 |
| Ads spend (manual allocation) | — | — | — | — | — | 5,000 |

Expected results the tests must assert exactly:
- Collected revenue = 49,800 (only #1001 + #1002; #1003 returned = 0, #1004 cancelled = 0).
- Product cost = 27,000 (#1001 + #1002 + #1003 — the returned product was bought and shipped).
- Shipping cost = 10,000 (2,500 × 2 delivered + 2,500 out + 2,500 return for #1003).
- Packaging = 1,500 (3 shipped orders).
- Ads = 5,000. Total costs = 43,500.
- **Net profit = 49,800 − 43,500 = 6,300 centimes (63.00 MAD).**
- Outstanding carrier balance = 49,800 before payout; 0 after a payout record of 49,800.

**Additional money cases that must exist as tests (Phase 3):**
1. Discount + rounding: 33.33 MAD item, 10% discount → 333 centimes discount, 3,000 net.
2. Partial payout: carrier settles 24,900 of 49,800 → outstanding = 24,900, not 0.
3. Return after settlement: order settled, then returned → settlement reversed via an
   explicit ledger entry; collected revenue decreases; history preserved (no edits to
   the original payout record).
4. Ad allocation per-delivered-order: 5,000 ads / 2 delivered = 2,500 per order;
   a returned order absorbs 0 ad cost under this rule, and the breakdown says so.
5. Zero/negative guards: negative quantities, negative prices, and discount > subtotal
   are rejected by validation — never stored.
6. Multi-currency readiness: amounts carry a `currency: 'MAD'` field; a non-MAD amount
   without a conversion rate is rejected, not silently treated as MAD.

## Tenant isolation test pattern (Phase 1, mandatory)

For every tenant-scoped resource, tests must cover:
1. Owner of workspace A reads/updates/deletes their own record → success.
2. Member of workspace B attempts the same on workspace A's record (by ID) → 403/404
   **and the record is unchanged afterwards**.
3. Unauthenticated request → 401.
4. Authenticated user with no workspace membership → 403.
5. List endpoints return only the caller's workspace records (seed two workspaces,
   assert the count and the IDs).

## Webhook / idempotency tests (Phase 4)

- Same payload + same idempotency key delivered twice → one event, one status change.
- Same payload with a different key → treated as a new event (keys are the dedup unit).
- Forged signature → 401, nothing processed, attempt logged.
- Provider timeout on outbound call → job retries per policy, then dead-letters with
  a visible error; the order is never left in an unknown state.

## What "green" means

- `vitest run` exits 0 with **no skipped tests** in the suite (a skip needs a linked
  reason and a date, not a habit).
- Coverage is a signal, not a target: the P0 areas above must have branch coverage of
  their decision logic (transitions, permissions, money) — an uncovered `if` in the
  profit engine is a defect, even at 90% overall coverage.
- Tests run in CI on every push (see DEPLOYMENT.md). A PR with failing tests does not merge.

## What this strategy forbids

- Disabling, commenting out, or weakening a test to make a build pass.
- Testing only the happy path for P0 areas.
- Using production data, real credentials, or live provider calls in tests.
- Asserting on implementation details (internal function names) instead of behaviour
  (API responses, database state, ledger entries).
