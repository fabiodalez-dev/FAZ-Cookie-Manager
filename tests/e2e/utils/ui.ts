import { expect, type Page } from '@playwright/test';

export async function clickFirstVisible(page: Page, selectors: string[], timeoutMs = 2_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  do {
    for (const selector of selectors) {
      const loc = page.locator(selector);
      const count = await loc.count();
      for (let i = 0; i < count; i++) {
        const el = loc.nth(i);
        if (await el.isVisible().catch(() => false)) {
          // Between `isVisible()` and `click()` the element can detach;
          // without an explicit timeout Playwright falls back to the
          // 30 s default action timeout, silently busting the caller's
          // overall budget. Cap it to whatever is left on the deadline
          // (with a floor so a one-shot click that arrives right at the
          // deadline still has a chance to land).
          const remaining = Math.max(50, deadline - Date.now());
          await el.click({ timeout: remaining });
          return true;
        }
      }
    }
    await page.waitForTimeout(50);
  } while (Date.now() < deadline);

  return false;
}

/**
 * Waits until the banner editor has loaded the banner into its form.
 *
 * loadBanner() fills the form asynchronously (the banner GET is served by
 * apiFetch's preloading middleware, so no request reaches the network): a field
 * filled before it runs is overwritten, and a save sent before it is a no-op
 * that never issues the PUT. Its last step binds the rename field and marks it
 * with data-faz-name-bound, after every setting, text and targeting field has
 * been filled and only once the banner has arrived. The name itself is no
 * signal: a banner may have none.
 */
export async function waitForBannerEditor(page: Page): Promise<void> {
  await expect(page.locator('#faz-b-name'), 'the banner editor loaded its banner')
    .toHaveAttribute('data-faz-name-bound', '1', { timeout: 30_000 });
}
