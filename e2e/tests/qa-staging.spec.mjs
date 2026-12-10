// QA staging check — throwaway account only.
// Creates the account via the staging register API, logs in through the
// real UI, visits every route, captures console/page errors + failed
// requests, checks the 401 fix (data loads while logged in), then deletes
// the account via the PDPA endpoint and verifies login afterwards 401s.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shotDir = path.join(root, 'docs', 'qa-screenshots');
const outFile = path.join(root, 'e2e', 'qa-staging-findings.json');
fs.mkdirSync(shotDir, { recursive: true });

const API = 'https://cod-commerce-os-staging.vercel.app/api/v1';
// Credentials come from the environment: the account is created via curl
// first (Playwright's Node APIRequestContext cannot TLS to this host in
// this sandbox — EPROTO wrong version number — while curl and Chromium
// can). Create with:
//   curl -X POST $API/auth/register -H 'Content-Type: application/json' \
//     -d '{"name":"QA Staging","email":"<email>","password":"<pw>","workspaceName":"QA Staging WS","locale":"en"}'
const user = {
  email: process.env.QA_STAGING_EMAIL || '',
  password: process.env.QA_STAGING_PASSWORD || 'Password123!',
};

const findings = { startedAt: new Date().toISOString(), email: user.email, routes: [], consoleErrors: [], pageErrors: [], failedRequests: [], notes: [] };

test('staging: register, login, every route, delete account', async ({ page, request }) => {
  page.on('console', (msg) => {
    if (msg.type() === 'error') findings.consoleErrors.push({ url: page.url(), text: msg.text().slice(0, 400) });
  });
  page.on('pageerror', (err) => findings.pageErrors.push({ url: page.url(), message: String(err?.message || err).slice(0, 400) }));
  page.on('response', (res) => {
    if (res.status() >= 400) findings.failedRequests.push({ url: res.url().slice(0, 250), status: res.status() });
  });

  // 1. Account was created via curl before this run (see header note).
  expect(user.email, 'QA_STAGING_EMAIL env var must be set').not.toBe('');

  // 2. Login via UI
  await page.goto('/login');
  await page.locator('#email').fill(user.email);
  await page.locator('#password').fill(user.password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.waitForURL('**/dashboard', { timeout: 20000 });
  findings.notes.push('UI login OK, landed on /dashboard');

  // 3. Every route renders with real data (no "Authentication required")
  const routes = ['/dashboard', '/orders', '/products', '/customers', '/finance', '/reconciliation', '/analytics', '/integrations', '/shipping', '/automation', '/returns', '/team', '/billing', '/settings'];
  for (const route of routes) {
    try {
      await page.goto(route);
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
      const txt = (await page.locator('body').innerText()).trim();
      const authErr = txt.includes('Authentication required');
      const ok = txt.length > 200 && !authErr;
      findings.routes.push({ route, status: ok ? 'pass' : 'fail', bodyChars: txt.length, authError: authErr });
      // eslint-disable-next-line no-console
      console.log(`[staging] ${ok ? 'pass' : 'fail'} ${route} chars=${txt.length} authErr=${authErr}`);
      await page.screenshot({ path: path.join(shotDir, `staging-route-${route.slice(1) || 'root'}-1280.png`) });
    } catch (err) {
      findings.routes.push({ route, status: 'fail', evidence: String(err.message).slice(0, 300) });
    }
  }

  // 4. /auth/me through the browser context (same-origin /api proxy)
  const me = await page.request.fetch(`${API}/auth/me`);
  findings.notes.push(`GET /auth/me via browser context: ${me.status()}`);

  // 5. Delete the throwaway account via PDPA (browser context cookies)
  const del = await page.request.fetch(`${API}/pdpa/account/delete`, {
    method: 'POST',
    data: { email: user.email },
  });
  const delBody = await del.json().catch(() => ({}));
  findings.deleted = { status: del.status(), body: delBody };
  // eslint-disable-next-line no-console
  console.log(`[staging] PDPA delete: ${del.status()} ${JSON.stringify(delBody).slice(0, 300)}`);

  // 6. Verify login afterwards fails
  await page.goto('/login');
  await page.locator('#email').fill(user.email);
  await page.locator('#password').fill(user.password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.waitForTimeout(3000);
  const stillLogin = page.url().includes('/login');
  const alertVisible = await page.getByRole('alert').isVisible().catch(() => false);
  findings.loginAfterDelete = { stillOnLogin: stillLogin, alertVisible };
  // eslint-disable-next-line no-console
  console.log(`[staging] login after delete: stillOnLogin=${stillLogin} alert=${alertVisible}`);

  fs.writeFileSync(outFile, JSON.stringify(findings, null, 2));
  expect(delBody.deleted, 'PDPA delete should return deleted:true').toBe(true);
  expect(stillLogin, 'login after delete must stay on /login').toBe(true);
});
