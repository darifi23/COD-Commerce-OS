# COD Commerce OS — Pilot Onboarding

> **Status (2026-12-10, Phase 6 §6.7): preparation only. No pilot
> merchant has been recruited, no pilot has started, and no pilot
> feedback exists.** This document is the checklist and the procedure
> for onboarding the first 2–3 real Moroccan COD merchants. Nothing
> in it is a claim that any pilot is running.

**Explicit blocker:** pilot recruitment — 2–3 real Moroccan COD
merchants must be recruited by Waha (agents cannot invent merchants,
and cannot sign merchants up). The pilot cannot start until Waha
names them and they agree to try the product on staging.

---

## 1. Pilot checklist

| # | Step | Owner | Done when |
|---|---|---|---|
| 1 | Waha recruits 2–3 real Moroccan COD merchants (ideally different sizes: one small, one mid-volume) and gets their agreement to test on staging | Waha | Merchants named + contact (WhatsApp/email) recorded — **not yet done** |
| 2 | Staging deployed from `main` and health-checked (see `docs/DEPLOYMENT_RUNBOOK.md` §7) | DevOps / Waha | `GET /health` returns `db: "connected"` on the staging host; sign-in page loads |
| 3 | Staging seeded with a clean, resettable dataset (no production data, no real customer phones) | Backend | Staging can be reset without touching any other environment |
| 4 | Each pilot merchant gets an account + workspace (Owner role) and the staging URL | Waha / support | Merchant can sign in and sees only their own workspace |
| 5 | Merchant completes the onboarding walkthrough (§3) with support on call | Merchant + support | Merchant reaches the dashboard unaided |
| 6 | Merchant runs the test script (§4) end-to-end: import → confirm → ship → deliver → reconcile → profit report | Merchant | Full cycle done unaided, or every blocker recorded as feedback |
| 7 | Feedback collected (in-app form + a short call) and triaged weekly | Product | Feedback rows exist in `/api/v1/pilot-feedback` with statuses; bugs have owners |
| 8 | Bug-fix cycle: fixes land on staging, merchant re-tests | Engineering | Re-test confirms the fix; no fix ships to production without staging verification |
| 9 | Pilot exit review with Waha: go / no-go for a production pilot (see `docs/LAUNCH_READINESS.md`) | Waha | Waha's explicit decision recorded |

## 2. What a pilot merchant needs

- **A device + browser:** any modern phone or laptop browser. No app
  install (there is no mobile app/APK in this phase).
- **Their business data, ready to import:** a CSV of real orders
  (columns per `GET /api/v1/orders/import/template`) or a few orders
  entered by hand; a product list with SKUs, prices and stock; their
  carrier's name for payouts.
- **A WhatsApp Business number (optional):** only if they want to test
  WhatsApp messages — and only the **mock** adapter works until a real
  WhatsApp Business app + credentials exist (blocker, see §6). Do not
  promise live WhatsApp.
- **Time:** about 2–3 hours across the first week (onboarding +
  test script + one feedback call).
- **What they do NOT need:** a payment card, a paid plan, or any
  billing setup. The pilot runs on the free plan; plan changes are
  manual and no payment is collected.

## 3. Staging access steps (for the merchant)

1. Open the staging URL Waha sends you (it will look like a normal
   website address — no install needed).
2. Click **Create account**, enter your name, email and a password
   (min 8 characters, at least 1 letter + 1 digit), and your shop name.
   Your workspace is created together with your account.
3. You are the **Owner** of your workspace — only you (and people you
   invite) can see your data.
4. Create your first store (your website / Instagram / WhatsApp shop),
   then add a product with its variants (colour/size), price and stock.
5. Create your first order, or import orders from a CSV
   (Orders → Import; download the template first).
6. Work through the test script (§4). If anything is confusing or
   broken, use **Billing → Pilot feedback** in the app (any team
   member can submit it) or tell Waha directly — every report is
   stored and triaged, and a bug report is more useful than silence.

**Login problems?** Password reset works only once an email provider
is configured (not yet — see §6). Until then, if you are locked out,
ask Waha/support to help — do not create a second account for the same
shop, or your data will split across two workspaces.

## 4. What to test (the pilot test script)

The merchant should complete this full cycle unaided; every step that
needs help is itself a finding.

1. **Onboarding:** register → workspace → store → product → first order.
2. **Orders:** create, edit (before shipping), confirm, mark
   ready-to-ship, ship (mock carrier), mark delivered. Try one illegal
   transition (e.g. delivered → confirmed) — it must be rejected
   with a clear message.
3. **Import:** import a CSV of ~20 real orders, then import the same
   file again — the second import must create **0** new orders
   (duplicates are detected, not doubled).
4. **Customers:** open a customer — delivered/cancelled counts,
   return rate and delivered revenue must match the orders you know.
5. **Finance:** open Finance → profit report for the period. Check
   one delivered order's breakdown by hand: revenue − product −
   packaging − shipping = gross profit. Record an expense (e.g. ads)
   and check the net profit moves.
6. **Reconciliation:** record a carrier payout for the delivered
   orders (Finance → carrier payouts, Owner/Admin only). The orders
   must move to `settled` **only** through the payout — never
   automatically on delivery. Check the outstanding balance drops by
   exactly the payout amount.
7. **Returns:** return one delivered order (Returns → new return →
   approve → receive → refund). Stock must come back, delivered
   revenue must drop to 0 for that order, and the return shipping cost
   must appear exactly once.
8. **Automation (optional):** enable the "new-order confirmation"
   starter rule and create an order — a follow-up task/message must be
   created. (WhatsApp sends use the mock adapter until real
   credentials exist.)
9. **Billing:** open Billing — the free plan and your real usage
   (orders this month, seats, stores) must be shown. Try creating an
   order after the free limit only if you have a test workspace to
   spare; on your real workspace, just confirm the numbers look right.
10. **Feedback:** submit at least one feedback item from the Billing
    page (a bug, a confusing screen, or a missing feature).

## 5. Pilot feedback loop

- **In-app form:** Billing → Pilot feedback (category, optional 1–5
  rating, message, page). Any workspace member can submit; only
  Owner/Admin can list and triage (`GET /api/v1/pilot-feedback`,
  `PATCH /api/v1/pilot-feedback/:id` → `reviewed` / `resolved`).
  Feedback is stored per workspace in the `PilotFeedback` collection
  (`DATABASE_SCHEMA.md` §24) — it is real data, never seeded.
- **Weekly triage:** the product owner reviews `status: new` rows,
  marks them `reviewed`, assigns owners, and records the fix (or the
  reason for not fixing) before marking `resolved`.
- **Bug-fix cycle:** fixes land on staging first; the merchant who
  reported the bug re-tests on staging before anything is called
  fixed. No fix ships to production without staging verification
  (there is no production yet).
- **What feedback is NOT:** a support chat. Urgent blockers (cannot
  sign in, data looks wrong) go to Waha/support directly, not only
  through the form.

## 6. What is NOT ready for pilots yet (honest limits)

- **No staging deployment exists yet.** The runbook
  (`docs/DEPLOYMENT_RUNBOOK.md`) is written, but no host, Atlas
  database, or domain has been provisioned. Step 2 of the checklist
  cannot be ticked until Waha approves the first staging deploy.
- **WhatsApp is mock-only.** No WhatsApp Business app or credentials
  exist; messages are simulated (labelled mock, cost 50 centimes
  simulated). Do not promise merchants live WhatsApp confirmation
  messages.
- **Carrier is mock-only.** No carrier chosen; no account, no sandbox.
  Shipments get deterministic `MOCK-<orderNumber>` tracking numbers.
- **AI is deterministic/mock only.** No real LLM provider, no budget
  cap approved. AI suggestions are rule-based drafts, never facts.
- **No email provider.** Password-reset links and invite emails are
  not sent; the raw invite token is returned to the inviter, who
  shares the `/invite/:token` link.
- **No billing provider, no prices.** The pilot is free; plan changes
  are manual and no payment is collected.
- **No file uploads.** Receipt/label upload (`POST /files/upload`)
  does not exist.
- **Staging is resettable fake data.** Merchants must not put real
  customer phone numbers or real money records they cannot afford to
  lose on staging until the pilot exit review says otherwise.

## 7. Staging-ready build note

- **Build state (2026-12-10):** server test suite + client build +
  lint are the Phase 6 exit evidence (see `docs/LAUNCH_READINESS.md`
  for the exact counts once the parallel 6.1–6.4 workers report).
  The code in `~/workspace/cod-commerce-os/` is local-only and not
  yet pushed to GitHub — pushing awaits Waha's approval per phase.
- **To prepare a staging build:** follow `docs/DEPLOYMENT_RUNBOOK.md`
  §§3–7 (frontend on Vercel, backend as a long-lived Node service,
  Atlas database, env vars, health checks). Do not skip the
  pre-deploy check (§5) — especially the webhook secrets in
  production and the `JWT_*_SECRET` / `MONGODB_URI` / `CLIENT_URL`
  checks.
- **What "staging-ready" does NOT mean:** it does not mean the
  product is launch-ready. Staging-ready means "safe to let 2–3
  merchants click through on fake data". Launch readiness is a
  separate decision (see `docs/LAUNCH_READINESS.md`).
