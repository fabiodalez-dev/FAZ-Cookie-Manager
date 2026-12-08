import fs from 'node:fs';
import path from 'node:path';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { expect, test } from '../fixtures/wp-fixture';
import { resetDefaultBannerState } from '../utils/seed-defaults';
import { acquireSharedWordPressLock } from '../utils/shared-wordpress-lock';
import { restoreInTest, restoreSite, runTeardown } from '../utils/teardown';
import { wpEval } from '../utils/wp-env';

/**
 * 1.36.0 — built-in Google tag (#366, #371 review): what google-tag.spec.ts
 * does not reach.
 *
 *  1. GT- IDs load with GA4 and DC- (Floodlight) IDs with Google Ads: each
 *     group has one loader and configures all of its IDs, and each waits for
 *     its own category (674bc1a0).
 *  2. A dataLayer name filtered to one starting with a digit is used by the
 *     tags too, so the Consent Mode default and the tags share one array
 *     (007f9493). Before, the tags fell back to window.dataLayer and ran
 *     without the default.
 *  3. The plugin's own Ads loader, once released by consent, is not parked
 *     again by the mutation observer, on the page where Accept All is clicked
 *     and on the next page view, where the start-up restore inserts a clone
 *     without data-faz-category; and under Advanced Consent Mode a live
 *     own loader inserted after start (a pjax re-insert) is left running
 *     (9f5ee3e2). Before, "no category" read as "blocked".
 *
 * googletagmanager.com is answered by a stub, so nothing leaves the machine.
 */

const MU_PLUGIN = 'faz-e2e-gtag-datalayer-name.php';

function snapshotGcm(): string {
  return wpEval(`echo "\\n".base64_encode(maybe_serialize(get_option('faz_gcm_settings')));`).trim().split('\n').pop() as string;
}

function restoreGcm(snap: string): void {
  restoreSite(
    `$restore_option('faz_gcm_settings',base64_decode('${snap}'));` +
      `\\FazCookie\\Admin\\Modules\\Gcm\\Includes\\Gcm_Settings::flush_runtime_cache();$drop_option('faz_banner_template');`,
  );
}

function setGcm(patch: Record<string, unknown>): void {
  const json = Buffer.from(JSON.stringify(patch), 'utf8').toString('base64');
  wpEval(
    `$g=new \\FazCookie\\Admin\\Modules\\Gcm\\Includes\\Gcm_Settings();$d=$g->get();` +
      `$patch=json_decode(base64_decode('${json}'),true);foreach($patch as $k=>$v){$d[$k]=$v;}` +
      `$g->update($d);\\FazCookie\\Admin\\Modules\\Gcm\\Includes\\Gcm_Settings::flush_runtime_cache();` +
      // update() does not say whether the write went through. Switches only: the text fields are normalised.
      `$saved=(array)get_option('faz_gcm_settings');` +
      `foreach($patch as $k=>$v){if(is_bool($v)&&$v!==!empty($saved[$k])){WP_CLI::error('faz_gcm_settings not saved: '.$k);}}`,
  );
}

async function visitor(browser: Browser): Promise<{ context: BrowserContext; page: Page; requests: string[] }> {
  const context = await browser.newContext();
  const requests: string[] = [];
  await context.route(/googletagmanager\.com/, (route) => {
    requests.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* stub */' });
  });
  const page = await context.newPage();
  return { context, page, requests };
}

async function openHome(page: Page): Promise<void> {
  await page.goto(`/?faz_gtag_e2e=${Date.now()}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-faz-tag="notice"], .faz-consent-container', { state: 'attached', timeout: 20_000 });
  await page.waitForTimeout(800);
}

async function clickFirstVisible(page: Page, selectors: string[]): Promise<void> {
  for (const sel of selectors) {
    const loc = page.locator(sel).first();
    if (await loc.isVisible().catch(() => false)) {
      await loc.click();
      return;
    }
  }
  throw new Error(`none visible: ${selectors.join(', ')}`);
}

async function setCategoryToggle(page: Page, slug: string, checked: boolean): Promise<void> {
  const sw = page.locator(`#fazSwitch${slug}`);
  const direct = page.locator(`#fazCategoryDirect${slug}`);
  const toggle = (await sw.count()) > 0 ? sw : direct;
  if ((await toggle.count()) === 0) return;
  await toggle.evaluate((el, v) => {
    const input = el as HTMLInputElement;
    input.checked = v;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, checked);
}

async function saveOnly(page: Page, granted: string[]): Promise<void> {
  await clickFirstVisible(page, ['[data-faz-tag="settings-button"]', '.faz-btn-customize']);
  await page.waitForTimeout(400);
  for (const slug of ['analytics', 'marketing', 'functional', 'performance']) {
    await setCategoryToggle(page, slug, granted.includes(slug));
  }
  await clickFirstVisible(page, ['[data-faz-tag="detail-save-button"]', '.faz-btn-preferences']);
}

/** IDs of every gtag('config', …) call in the named dataLayer array. */
async function configIds(page: Page, name = 'dataLayer'): Promise<string[]> {
  return page.evaluate((n) => {
    const dl = ((window as unknown as Record<string, unknown>)[n] as unknown[]) || [];
    return dl
      .filter((e) => e && typeof e === 'object' && 'length' in (e as object))
      .map((e) => Array.from(e as ArrayLike<unknown>))
      .filter((a) => a[0] === 'config')
      .map((a) => String(a[1]));
  }, name);
}

/** A loader of the plugin's own tag is live: connected and not parked. */
async function liveOwnLoaders(page: Page, id: string): Promise<number> {
  return page.evaluate((needle) => {
    return [...document.querySelectorAll('script[src]')].filter((s) => {
      const el = s as HTMLScriptElement;
      const t = (el.getAttribute('type') || '').toLowerCase();
      return el.isConnected && el.src.includes(`gtag/js?id=${needle}`) && t !== 'text/plain' && t !== 'javascript/blocked';
    }).length;
  }, id);
}

test.describe.serial('1.36.0 — built-in Google tag: ID groups, dataLayer name, no re-park (#366, #371 review)', () => {
  // null = not snapshotted. An empty string is a real snapshot: the option was
  // absent and is restored as absent.
  let gcm: string | null = null;

  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    resetDefaultBannerState();
    gcm = snapshotGcm();
  });

  test.afterAll(async () => {
    const wpPath = process.env.WP_PATH;
    await runTeardown([
      ['dataLayer-name mu-plugin', () => {
        if (wpPath) fs.rmSync(path.join(wpPath, 'wp-content', 'mu-plugins', MU_PLUGIN), { force: true });
      }],
      ['faz_gcm_settings', () => { if (gcm !== null) restoreGcm(gcm); }],
    ]);
  });

  test('GT- loads with GA4 under Analytics, DC- with Google Ads under Marketing', async ({ browser }) => {
    setGcm({ status: true, advanced_mode: false, google_tag_ids: 'G-TEST1234,GT-TEST5678,AW-12345678,DC-87654321' });
    const stored = wpEval(`echo "\\n".(new \\FazCookie\\Admin\\Modules\\Gcm\\Includes\\Gcm_Settings())->get('google_tag_ids');`).trim().split('\n').pop();
    expect(stored).toBe('G-TEST1234,GT-TEST5678,AW-12345678,DC-87654321');

    // Analytics only.
    {
      const { context, page, requests } = await visitor(browser);
      try {
        await openHome(page);
        expect(requests, 'nothing before a choice').toEqual([]);
        await saveOnly(page, ['analytics']);
        await expect.poll(() => requests.some((u) => u.includes('/gtag/js?id=G-TEST1234')), { timeout: 10_000 }).toBe(true);
        await page.waitForTimeout(500);
        expect(requests.some((u) => /\/gtag\/js\?id=(AW|DC)-/.test(u)), 'the Ads/Floodlight loader waits for Marketing').toBe(false);
        expect((await configIds(page)).sort()).toEqual(['G-TEST1234', 'GT-TEST5678']);
      } finally {
        await context.close();
      }
    }

    // Marketing only.
    {
      const { context, page, requests } = await visitor(browser);
      try {
        await openHome(page);
        await saveOnly(page, ['marketing']);
        await expect.poll(() => requests.some((u) => u.includes('/gtag/js?id=AW-12345678')), { timeout: 10_000 }).toBe(true);
        await page.waitForTimeout(500);
        expect(requests.some((u) => /\/gtag\/js\?id=(G|GT)-/.test(u)), 'GA4 waits for Analytics').toBe(false);
        expect((await configIds(page)).sort()).toEqual(['AW-12345678', 'DC-87654321']);
      } finally {
        await context.close();
      }
    }
  });

  test('a dataLayer name starting with a digit is shared by the Consent Mode default and the tags', async ({ browser }) => {
    const wpPath = process.env.WP_PATH;
    test.skip(!wpPath, 'WP_PATH is required to install the dataLayer-name mu-plugin');
    const file = path.join(wpPath as string, 'wp-content', 'mu-plugins', MU_PLUGIN);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "<?php\nadd_filter('faz_gcm_datalayer_name', function () { return '1abc'; });\n");
    setGcm({ status: true, advanced_mode: true, google_tag_ids: 'G-TEST1234' });
    const { context, page, requests } = await visitor(browser);
    try {
      await openHome(page);
      // Advanced: gtag.js runs before consent, behind the denied default.
      await expect.poll(() => requests.some((u) => u.includes('/gtag/js?id=G-TEST1234')), { timeout: 10_000 }).toBe(true);
      const loaderUrl = requests.find((u) => u.includes('/gtag/js?id=G-TEST1234')) as string;
      expect(new URL(loaderUrl).searchParams.get('l'), 'the loader is told which array to read').toBe('1abc');

      const first = await page.evaluate(() => {
        const dl = ((window as unknown as Record<string, unknown>)['1abc'] as unknown[]) || [];
        const e = dl[0] as ArrayLike<unknown> | undefined;
        return e ? Array.from(e).slice(0, 2).map(String) : [];
      });
      expect(first, 'the denied default is the first entry of the named array').toEqual(['consent', 'default']);
      expect(await configIds(page, '1abc'), 'the tag configures into the same array').toEqual(['G-TEST1234']);
      expect(await configIds(page, 'dataLayer'), 'nothing is configured into a second array without a default').toEqual([]);
    } finally {
      await restoreInTest('faz_gcm_settings', () => {
        fs.rmSync(file, { force: true });
        setGcm({ advanced_mode: false });
      });
      await context.close();
    }
  });

  test('Basic: the Ads loader released by Accept All stays live after the observer runs', async ({ browser }) => {
    setGcm({ status: true, advanced_mode: false, google_tag_ids: 'G-TEST1234,AW-12345678' });
    const { context, page, requests } = await visitor(browser);
    try {
      await openHome(page);
      expect(await liveOwnLoaders(page, 'AW-12345678'), 'parked before a choice').toBe(0);
      await clickFirstVisible(page, ['[data-faz-tag="accept-button"]', '.faz-btn-accept']);
      await expect.poll(() => requests.some((u) => u.includes('/gtag/js?id=AW-12345678')), { timeout: 10_000 }).toBe(true);
      // Give the mutation observer time to see the restored clone.
      await page.waitForTimeout(1_500);
      expect(await liveOwnLoaders(page, 'AW-12345678'), 'the released loader is not parked again').toBeGreaterThan(0);
      expect(await liveOwnLoaders(page, 'G-TEST1234')).toBeGreaterThan(0);

      // The next page view: the consent cookie is there, so the restore runs
      // at start-up, and its clone (no data-faz-category) is what the
      // observer judges. Before 9f5ee3e2 "no category" read as "blocked" and
      // the Ads loader went straight back into the backup list.
      requests.length = 0;
      await page.goto(`/?faz_gtag_e2e_again=${Date.now()}`, { waitUntil: 'domcontentloaded' });
      await expect.poll(() => requests.some((u) => u.includes('/gtag/js?id=AW-12345678')), { timeout: 10_000 }).toBe(true);
      await page.waitForTimeout(1_500);
      expect(await liveOwnLoaders(page, 'AW-12345678'), 'on the next page the restored loader stays live').toBeGreaterThan(0);
      expect(await liveOwnLoaders(page, 'G-TEST1234')).toBeGreaterThan(0);
    } finally {
      await context.close();
    }
  });

  test('Advanced: a live own Ads loader inserted after start is left running', async ({ browser }) => {
    setGcm({ status: true, advanced_mode: true, google_tag_ids: 'G-TEST1234,AW-12345678' });
    const { context, page } = await visitor(browser);
    try {
      await openHome(page);
      // What render() prints under the Advanced exemption, re-inserted the way
      // a pjax navigation or an optimiser would: no category, no service.
      await page.evaluate(() => {
        document.head.insertAdjacentHTML(
          'beforeend',
          '<script id="faz-e2e-live-ads" async src="https://www.googletagmanager.com/gtag/js?id=AW-12345678" data-faz-google-tag="google-ads"></script>',
        );
      });
      await page.waitForTimeout(1_000);
      const state = await page.evaluate(() => {
        const el = document.getElementById('faz-e2e-live-ads');
        return { present: !!el && el.isConnected, type: el ? (el.getAttribute('type') || '') : '' };
      });
      expect(state.present, 'the inserted loader is still in the document').toBe(true);
      expect(state.type).not.toBe('text/plain');
      expect(state.type).not.toBe('javascript/blocked');
    } finally {
      await restoreInTest('faz_gcm_settings', () => setGcm({ advanced_mode: false }));
      await context.close();
    }
  });
});
