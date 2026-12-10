# COD Commerce OS — client

React 18 + Vite 5 + Tailwind 3 SPA. Phase 1: auth pages, onboarding,
app shell, shared UI system, i18n (EN/FR/AR with RTL), TanStack Query.

## Run

```bash
npm install
npm run dev      # http://localhost:5173 — /api is proxied to http://localhost:5000
npm run build    # production build into dist/
npm run lint     # ESLint
```

## Configuration

Copy `.env.example` to `.env` and set `VITE_API_URL` to the full API base
URL including `/api/v1` (for example `http://localhost:5000/api/v1`).
Omit it in local dev to use the Vite `/api` proxy instead.

## Notes

- Auth is an HTTP-only cookie (`cco_token`); no token is stored in
  `localStorage`. The only client-persisted identifiers are the UI locale
  (`cco.locale`) and the active workspace id (`cco.workspaceId`) — the
  server re-verifies membership on every request.
- Every tenant-scoped request sends the `x-workspace-id` header, set by
  `WorkspaceContext` via `services/api.js`.
- All UI strings live in `src/i18n/{en,fr,ar}.js` and go through `t()`.
  Arabic sets `dir="rtl"` on `<html>`.
- The dashboard shows real data only (current user, workspace, member and
  store counts from the API). Orders / Products / Finance pages do not
  exist yet — they arrive in Phases 2–3 and are not linked anywhere.
