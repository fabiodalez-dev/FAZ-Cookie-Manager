/**
 * 1.38.0 — the Tag Manager opt-in does not exempt a snippet bundled with
 * another tracker (#385 review, 9d9707b5).
 *
 * With Advanced Consent Mode and "load the Tag Manager container before
 * consent" on, the output buffer lets the GTM snippet run before a choice.
 * The exemption covers the whole <script>, and header-script boxes often hold
 * the GTM snippet next to a Meta Pixel one in the same tag: the Pixel ran
 * before consent with it. Such a bundle now waits for consent like any other
 * tag, while a GTM snippet on its own keeps the exemption
 * (gcm-advanced-gtm-container.spec.ts covers the plain opt-in).
 *
 * A must-use plugin prints both, the way a theme's header box does. Requests
 * to googletagmanager.com and connect.facebook.net are answered by stubs, so
 * nothing leaves the machine; what is asserted is what the browser asked for
 * and ran, before and after Accept.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { expect, test } from '../fixtures/wp-fixture';
import { resetDefaultBannerState } from '../utils/seed-defaults';
import { acquireSharedWordPressLock, releaseSharedWordPressLock } from '../utils/shared-wordpress-lock';
import { runTeardown } from '../utils/teardown';
import { wpEval } from '../utils/wp-env';

const WP_PATH = process.env.WP_PATH || '';
const MU_PLUGIN = path.join(WP_PATH, 'wp-content', 'mu-plugins', 'faz-e2e-gtm-bundled.php');
const ALONE_ID = 'GTM-ALONE12';
const BUNDLE_ID = 'GTM-BUNDLE1';

const GTM = (id: string) =>
  `(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${id}');`;
const PIXEL =
  "!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','000000000000000');fbq('track','PageView');";

function snapshotOption(name: string): string {
  return wpEval(`echo "\\n".base64_encode(maybe_serialize(get_option('${name}')));`).trim().split('\n').pop() as string;
}

function restoreOption(name: string, snap: string): void {
  wpEval(
    `$v=maybe_unserialize(base64_decode('${snap}'));if(false===$v||''===$v){delete_option('${name}');}else{update_option('${name}',$v);}` +
      `\\FazCookie\\Admin\\Modules\\Gcm\\Includes\\Gcm_Settings::flush_runtime_cache();delete_option('faz_banner_template');`,
  );
}

function setGcm(patch: Record<string, unknown>): void {
  const json = Buffer.from(JSON.stringify(patch), 'utf8').toString('base64');
  wpEval(
    `$g=new \\FazCookie\\Admin\\Modules\\Gcm\\Includes\\Gcm_Settings();$d=$g->get();` +
      `foreach(json_decode(base64_decode('${json}'),true) as $k=>$v){$d[$k]=$v;}` +
      `$g->update($d);\\FazCookie\\Admin\\Modules\\Gcm\\Includes\\Gcm_Settings::flush_runtime_cache();delete_option('faz_banner_template');`,
  );
}

async function visitor(browser: Browser): Promise<{ context: BrowserContext; page: Page; requests: string[] }> {
  const context = await browser.newContext();
  const requests: string[] = [];
  await context.route(/googletagmanager\.com|connect\.facebook\.net/, (route) => {
    requests.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* stub */' });
  });
  const page = await context.newPage();
  return { context, page, requests };
}

const gtmRequested = (requests: string[], id: string) => requests.some((u) => u.includes(`/gtm.js?id=${id}`));
const pixelRequested = (requests: string[]) => requests.some((u) => new URL(u).hostname === 'connect.facebook.net');

test.describe.serial('1.38.0 GTM snippet bundled with a Meta Pixel (#385 review)', () => {
  // null = not snapshotted yet. An empty string is a real snapshot: the
  // global setup deletes faz_gcm_settings, and an absent option must be
  // restored as absent, not left with the opt-in switched on.
  let gcm: string | null = null;

  test.beforeAll(async ({}, testInfo) => {
    test.skip(!WP_PATH, 'WP_PATH is required to print the theme snippets');
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    resetDefaultBannerState();
    gcm = snapshotOption('faz_gcm_settings');
    fs.mkdirSync(path.dirname(MU_PLUGIN), { recursive: true });
    const alone = Buffer.from(`<script id="faz-e2e-gtm-alone">${GTM(ALONE_ID)}</script>`).toString('base64');
    const bundle = Buffer.from(`<script id="faz-e2e-gtm-bundle">${GTM(BUNDLE_ID)}${PIXEL}</script>`).toString('base64');
    fs.writeFileSync(
      MU_PLUGIN,
      `<?php
/* E2E fixture (release-1-38-gtm-bundled-snippet.spec.ts): a theme header box with two snippets. Removed by the spec. */
add_action( 'wp_head', function () {
	echo base64_decode( '${alone}' ) . "\\n" . base64_decode( '${bundle}' ) . "\\n"; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- fixed fixture markup.
}, 99 );
`,
    );
    // Google tag ids left empty: only the two pasted snippets are on the page.
    setGcm({ status: true, advanced_mode: true, advanced_mode_gtm: true, google_tag_ids: '' });
  });

  test.afterAll(async () => {
    await runTeardown([
      ['snippets mu-plugin', () => { if (WP_PATH) fs.rmSync(MU_PLUGIN, { force: true }); }],
      ['faz_gcm_settings', () => { if (gcm !== null) restoreOption('faz_gcm_settings', gcm); }],
      // A no-op when this worker never got the lock.
      ['shared WordPress lock', releaseSharedWordPressLock],
    ]);
  });

  test('before consent: the GTM-only snippet loads, the bundle with the Pixel waits', async ({ browser }) => {
    const { context, page, requests } = await visitor(browser);
    try {
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-faz-tag="notice"], .faz-consent-container', { state: 'attached', timeout: 20_000 });
      // The exemption still works for the container on its own (premise).
      await expect.poll(() => gtmRequested(requests, ALONE_ID), { timeout: 10_000, message: 'GTM-only snippet loads before consent' }).toBe(true);
      await page.waitForTimeout(1500);
      expect(gtmRequested(requests, BUNDLE_ID), 'the bundled container is not requested before consent').toBe(false);
      expect(pixelRequested(requests), 'the Meta Pixel is not requested before consent').toBe(false);
      expect(await page.evaluate(() => typeof (window as any).fbq), 'the Pixel code did not run').toBe('undefined');
      expect(await page.getAttribute('#faz-e2e-gtm-bundle', 'type'), 'the bundled tag is parked').toBe('text/plain');
    } finally {
      await context.close();
    }
  });

  test('after Accept all the bundle runs, Pixel included', async ({ browser }) => {
    const { context, page, requests } = await visitor(browser);
    try {
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      const accept = page.locator('[data-faz-tag="notice"] [data-faz-tag="accept-button"]').first();
      await expect(accept).toBeVisible({ timeout: 20_000 });
      // What runs after Accept must be what consent released, not what had
      // already run: the bundle has done nothing yet, the Pixel is undefined.
      await page.waitForTimeout(1500);
      expect(pixelRequested(requests), 'no Pixel request before the click').toBe(false);
      expect(gtmRequested(requests, BUNDLE_ID), 'the bundled container waited for the click').toBe(false);
      expect(await page.evaluate(() => typeof (window as any).fbq), 'the Pixel code waited for the click').toBe('undefined');
      await accept.click();
      await expect.poll(() => pixelRequested(requests), { timeout: 15_000, message: 'the Pixel loads once consent is given' }).toBe(true);
      await expect.poll(() => gtmRequested(requests, BUNDLE_ID), { timeout: 15_000 }).toBe(true);
      expect(await page.evaluate(() => typeof (window as any).fbq)).toBe('function');
    } finally {
      await context.close();
    }
  });
});
