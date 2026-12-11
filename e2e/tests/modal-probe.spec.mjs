// TEMPORARY probe: prove the containing-block diagnosis for the modal bug.
// Opens the product modal at 390px and reports the geometry of the fixed
// wrapper, its .page-enter ancestor, and every ancestor with a computed
// transform/filter/perspective that would hijack `position: fixed`.
import { test } from '@playwright/test';
import { registerViaUI, testUser } from './helpers.mjs';

test('probe: which ancestor hijacks the modal fixed positioning', async ({ page }) => {
  const user = testUser('modalprobe');
  await registerViaUI(page, user);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/products');
  await page.getByRole('button', { name: 'New product' }).click();
  await page.locator('[role="dialog"] h2').waitFor({ timeout: 10000 });
  await page.waitForTimeout(500);

  const probe = await page.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]');
    const wr = dialog.getBoundingClientRect();
    const chain = [];
    let el = dialog;
    while (el && el !== document.documentElement) {
      const cs = getComputedStyle(el);
      chain.push({
        tag: el.tagName,
        cls: (el.className || '').toString().slice(0, 80),
        transform: cs.transform,
        filter: cs.filter,
        perspective: cs.perspective,
        willChange: cs.willChange,
        contain: cs.contain,
        rect: (() => { const r = el.getBoundingClientRect(); return { top: Math.round(r.top), height: Math.round(r.height) }; })(),
      });
      el = el.parentElement;
    }
    const pageEnter = document.querySelector('.page-enter');
    const per = pageEnter ? pageEnter.getBoundingClientRect() : null;
    return {
      viewport: { w: window.innerWidth, h: window.innerHeight },
      scrollY: window.scrollY,
      wrapperRect: { top: Math.round(wr.top), height: Math.round(wr.height) },
      pageEnterRect: per ? { top: Math.round(per.top), height: Math.round(per.height) } : null,
      pageEnterTransform: pageEnter ? getComputedStyle(pageEnter).transform : null,
      chain,
    };
  });
  // eslint-disable-next-line no-console
  console.log(JSON.stringify(probe, null, 2));
});
