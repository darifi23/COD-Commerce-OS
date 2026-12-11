// Regression spec for DIAG-01 / DIAG-02 (shared Modal).
// Asserts, for the Products "New product" and Customers "New customer"
// modals at 390 / 1280 / 1920px, that on open:
//   - the dialog is portalled to document.body (no transformed ancestor),
//   - the wrapper + backdrop cover the whole viewport (top/left 0,
//     width/height == viewport, so the sidebar is dimmed too),
//   - the panel top is >= 0 and the title, Close (X) and first field are
//     all inside the viewport,
// and after scrolling the modal body to the bottom:
//   - the header (title + X) is STILL visible (DIAG-02 sticky header),
//   - the submit button is reachable.
// Local throwaway DB + throwaway test accounts only (helpers.mjs).
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerViaUI, testUser } from './helpers.mjs';

const shotDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'screenshots', 'modal-regression');
fs.mkdirSync(shotDir, { recursive: true });

const VIEWPORTS = [
  { width: 390, height: 844, label: '390x844' },
  { width: 1280, height: 800, label: '1280x800' },
  { width: 1920, height: 1080, label: '1920x1080' },
];

const PAGES = [
  { route: '/products', button: 'New product', firstField: '#product-name', label: 'products' },
  { route: '/customers', button: 'New customer', firstField: '#customer-name', label: 'customers' },
];

async function measureModal(page, firstFieldSelector) {
  return page.evaluate((sel) => {
    const dialog = document.querySelector('[role="dialog"]');
    if (!dialog) return { open: false };
    const r = dialog.getBoundingClientRect();
    const backdrop = dialog.children[0];
    const br = backdrop.getBoundingClientRect();
    const panel = dialog.children[1];
    const pr = panel.getBoundingClientRect();
    const body = panel.children[1]; // [header, body, footer?]
    const h2 = dialog.querySelector('h2');
    const closeBtn = dialog.querySelector('button[aria-label="Close dialog"]');
    const firstField = dialog.querySelector(sel);
    const submit = Array.from(dialog.querySelectorAll('button[type="submit"]')).pop();
    const transformed = [];
    let el = dialog;
    while (el && el !== document.documentElement) {
      if (getComputedStyle(el).transform !== 'none') {
        transformed.push((el.className || '').toString().slice(0, 60));
      }
      el = el.parentElement;
    }
    const vis = (rect) =>
      rect
        ? {
            top: Math.round(rect.top),
            bottom: Math.round(rect.bottom),
            visible: rect.top >= 0 && rect.bottom <= window.innerHeight,
          }
        : null;
    return {
      open: true,
      portalled: dialog.parentElement === document.body,
      viewport: { w: window.innerWidth, h: window.innerHeight },
      wrapper: {
        top: Math.round(r.top),
        left: Math.round(r.left),
        width: Math.round(r.width),
        height: Math.round(r.height),
      },
      backdrop: {
        top: Math.round(br.top),
        left: Math.round(br.left),
        width: Math.round(br.width),
        height: Math.round(br.height),
      },
      panel: { top: Math.round(pr.top), bottom: Math.round(pr.bottom), height: Math.round(pr.height) },
      body: {
        scrollHeight: body.scrollHeight,
        clientHeight: body.clientHeight,
        scrollTop: body.scrollTop,
        canScroll: body.scrollHeight > body.clientHeight,
      },
      title: vis(h2 ? h2.getBoundingClientRect() : null),
      closeBtn: vis(closeBtn ? closeBtn.getBoundingClientRect() : null),
      firstField: vis(firstField ? firstField.getBoundingClientRect() : null),
      submit: vis(submit ? submit.getBoundingClientRect() : null),
      transformedAncestors: transformed,
    };
  }, firstFieldSelector);
}

async function scrollBodyTo(page, y) {
  return page.evaluate((targetY) => {
    const dialog = document.querySelector('[role="dialog"]');
    const panel = dialog.children[1];
    const body = panel.children[1];
    body.scrollTop = targetY;
    return body.scrollTop;
  }, y);
}

for (const { route, button, firstField, label } of PAGES) {
  test(`modal regression (${label}): title + X + first field visible at 390/1280/1920`, async ({ page }) => {
    const user = testUser(`modalreg-${label}`);
    await registerViaUI(page, user);
    const results = {};

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(route);
      // Scroll the page down first when it can scroll: the old defect
      // depended on page height/scroll, the portal must not.
      await page.evaluate(() => window.scrollTo(0, 200));
      await page.getByRole('button', { name: button }).click();
      await page.locator('[role="dialog"] h2').waitFor({ timeout: 10000 });
      await page.waitForTimeout(400); // let the pop animation finish

      const onOpen = await measureModal(page, firstField);
      await page.screenshot({ path: path.join(shotDir, `open-${label}-${vp.label}.png`) });
      results[vp.label] = { onOpen };
      // eslint-disable-next-line no-console
      console.log(`\n=== ${label} ${vp.label} onOpen ===\n${JSON.stringify(onOpen, null, 2)}`);

      expect(onOpen.open, 'dialog opens').toBe(true);
      expect(onOpen.portalled, 'dialog is portalled to document.body').toBe(true);
      expect(onOpen.transformedAncestors, 'no transformed ancestor hijacks fixed positioning').toEqual([]);
      expect(onOpen.wrapper.top, 'wrapper starts at viewport top').toBe(0);
      expect(onOpen.wrapper.left, 'wrapper starts at viewport left').toBe(0);
      expect(onOpen.wrapper.width, 'wrapper covers viewport width').toBe(vp.width);
      expect(onOpen.wrapper.height, 'wrapper covers viewport height').toBe(vp.height);
      expect(onOpen.backdrop.width, 'backdrop covers viewport width').toBe(vp.width);
      expect(onOpen.backdrop.height, 'backdrop covers viewport height').toBe(vp.height);
      expect(onOpen.panel.top, 'panel top is inside the viewport').toBeGreaterThanOrEqual(0);
      expect(onOpen.title?.visible, 'title visible on open').toBe(true);
      expect(onOpen.closeBtn?.visible, 'close button visible on open').toBe(true);
      expect(onOpen.firstField?.visible, 'first field visible on open').toBe(true);

      // Scroll the modal BODY to the bottom: header must stay put.
      await scrollBodyTo(page, 99999);
      await page.waitForTimeout(150);
      const atBottom = await measureModal(page, firstField);
      await page.screenshot({ path: path.join(shotDir, `bottom-${label}-${vp.label}.png`) });
      results[vp.label].atBottom = atBottom;
      expect(atBottom.title?.visible, 'title still visible after scrolling body (sticky header)').toBe(true);
      expect(atBottom.closeBtn?.visible, 'close button still visible after scrolling body').toBe(true);
      expect(atBottom.submit?.visible, 'submit reachable after scrolling body to bottom').toBe(true);

      await page.keyboard.press('Escape');
      await expect(page.locator('[role="dialog"]')).toHaveCount(0, { timeout: 5000 });
    }

    fs.writeFileSync(
      path.join(shotDir, `measurements-${label}.json`),
      JSON.stringify(results, null, 2),
    );
    test.setTimeout(180000);
  });
}
