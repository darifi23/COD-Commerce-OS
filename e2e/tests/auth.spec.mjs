// Auth flows — Phase 6 task 6.3: login/logout round-trip and rejection
// of a wrong password, through the real UI.
import { test, expect } from '@playwright/test';
import { registerViaUI, testUser } from './helpers.mjs';

test('login/logout round-trip; wrong password is rejected', async ({ page }) => {
  const user = testUser('auth');
  await registerViaUI(page, user);

  // Log out from the user menu.
  await page.getByLabel('Account').click();
  await page.getByRole('menuitem', { name: 'Log out' }).click();
  await page.waitForURL('**/login', { timeout: 15000 });

  // Wrong password → visible error, still on /login.
  await page.locator('#email').fill(user.email);
  await page.locator('#password').fill('WrongPass123');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page).toHaveURL(/\/login/);

  // Correct password → dashboard.
  await page.locator('#password').fill(user.password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.waitForURL('**/dashboard', { timeout: 15000 });
  // The workspace name appears twice on the dashboard (workspace card
  // and header), so assert on the first match.
  await expect(page.getByText(user.workspaceName).first()).toBeVisible();
});

test('logged-out user is redirected to /login', async ({ page }) => {
  await page.goto('/orders');
  await page.waitForURL('**/login', { timeout: 15000 });
});
