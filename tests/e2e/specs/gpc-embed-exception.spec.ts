/**
 * E2E — a visitor sending Global Privacy Control can open a blocked map by
 * clicking Accept on it, and nothing else is loosened.
 *
 * Reported as "strange behaviour in Firefox" on a GDPR site: the Maps
 * placeholder's Accept button did nothing. Brave, Zen and Waterfox send GPC,
 * GPC opts the visitor out of every category flagged sale/share, and on that
 * site Functional was still flagged (the pre-1.17.2 default). The click wrote
 * svc.google-maps:yes and the same save removed it again as a sale/share
 * bypass.
 *
 * This spec reproduces the reporter's configuration on the real stack — the
 * placeholder rendered by PHP, the click handled by the shipped script, the
 * reload served by the server-side blocker with a Sec-GPC header — because the
 * bug lived exactly where those three meet. The jsdom suites
 * (gpc-embed-exception, consent-liveness-matrix) cover the rule itself.
 */
import type { BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../fixtures/wp-fixture';
import { wpEval } from '../utils/wp-env';

const STATE_MU = 'faz-e2e-gpc-state.php';

const MAPS_SRC = 'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d2800!2d11.9!3d45.4';

function lastLine(out: string): string {
  return out.trim().split('\n').pop() || '';
}

async function gpcContext(browser: import('@playwright/test').Browser, headers: Record<string, string> = {}): Promise<BrowserContext> {
  // Sec-GPC reaches the server-side blocker; navigator.globalPrivacyControl
  // reaches script.js. Real GPC browsers send both.
  const ctx = await browser.newContext({ extraHTTPHeaders: { 'Sec-GPC': '1', ...headers } });
  await ctx.addInitScript(() => {
    Object.defineProperty(navigator, 'globalPrivacyControl', { get: () => true, configurable: true });
  });
  // Keep the run hermetic: the iframe gets its real URL, Google gets no request.
  await ctx.route(/^https:\/\/www\.google\.com\/maps\//, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>map</body></html>' }));
  return ctx;
}

async function openPage(page: Page, url: string): Promise<void> {
  await page.goto(`${url}${url.includes('?') ? '&' : '?'}n=${Date.now()}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.documentElement.classList.contains('faz-ready'), undefined, { timeout: 10_000 });
}

const placeholder = (page: Page) => page.locator('.faz-placeholder[data-faz-service="google-maps"]');
const liveMap = (page: Page) => page.locator('iframe[src^="https://www.google.com/maps/embed"]');

test.describe('GPC: Accept on a blocked embed grants that service only', () => {
  let snapshot = '';
  let url = '';
  let postId = '';

  test.beforeAll(() => {
    // Snapshot what this spec changes, then apply the reporter's configuration:
    // Functional flagged sale/share, per-service consent on.
    snapshot = lastLine(wpEval(
      `global $wpdb;$t=$wpdb->prefix.'faz_cookie_categories';` +
      `$r=$wpdb->get_row("SELECT sell_personal_data s,share_personal_data h FROM $t WHERE slug='functional'");` +
      `$o=get_option('faz_settings',array());` +
      `echo wp_json_encode(array('s'=>(int)$r->s,'h'=>(int)$r->h,'ps'=>!empty($o['banner_control']['per_service_consent'])));`,
    ));
    wpEval(
      `global $wpdb;$t=$wpdb->prefix.'faz_cookie_categories';` +
      `$wpdb->update($t,array('sell_personal_data'=>1,'share_personal_data'=>1),array('slug'=>'functional'));` +
      `\\FazCookie\\Admin\\Modules\\Cookies\\Includes\\Category_Controller::get_instance()->delete_cache();` +
      `$o=get_option('faz_settings',array());$o['banner_control']['per_service_consent']=true;update_option('faz_settings',$o);` +
      `delete_option('faz_banner_template');`,
    );
    postId = lastLine(wpEval(
      `echo wp_insert_post(array('post_type'=>'page','post_status'=>'publish','post_title'=>'FAZ E2E GPC map',` +
      `'post_content'=>'<iframe src="${MAPS_SRC}" width="600" height="450" title="Map"></iframe>'));`,
    )).replace(/\D/g, '');
    url = lastLine(wpEval(`echo get_permalink(${postId});`));
  });

  test.afterAll(() => {
    if (postId) wpEval(`wp_delete_post(${postId}, true);`);
    if (!snapshot) return;
    const s = JSON.parse(snapshot) as { s: number; h: number; ps: boolean };
    wpEval(
      `global $wpdb;$t=$wpdb->prefix.'faz_cookie_categories';` +
      `$wpdb->update($t,array('sell_personal_data'=>${s.s},'share_personal_data'=>${s.h}),array('slug'=>'functional'));` +
      `\\FazCookie\\Admin\\Modules\\Cookies\\Includes\\Category_Controller::get_instance()->delete_cache();` +
      `$o=get_option('faz_settings',array());$o['banner_control']['per_service_consent']=${s.ps ? 'true' : 'false'};update_option('faz_settings',$o);` +
      `delete_option('faz_banner_template');`,
    );
  });

  test('the map opens on the click and is still open after a reload', async ({ browser, getConsentCookie, parseConsentCookie }) => {
    const ctx = await gpcContext(browser);
    const page = await ctx.newPage();
    try {
      await openPage(page, url);
      await expect(placeholder(page), 'a GPC visitor first sees the map blocked').toHaveCount(1);
      await expect(liveMap(page)).toHaveCount(0);

      await placeholder(page).locator('[data-faz-accept]').first().click();

      // Same page: this is where the bug showed — the click did nothing.
      await expect(liveMap(page), 'the map loads on the click').toHaveCount(1, { timeout: 10_000 });
      await expect(placeholder(page)).toHaveCount(0);

      const parsed = parseConsentCookie((await getConsentCookie(ctx))!.value);
      expect(parsed['svc.google-maps'], 'the service is granted').toBe('yes');
      expect(parsed['gpcx.google-maps'], 'and marked as a GPC exception').toBe('1');
      expect(parsed.functional, 'the CATEGORY stays denied').toBe('no');
      expect(parsed.gpc, 'GPC is still recorded').toBe('1');

      // Reload: script.js re-applies GPC at init and the server-side blocker
      // sees Sec-GPC. Before the fix the grant was wiped here.
      await openPage(page, url);
      await expect(liveMap(page), 'the map is still open after a reload').toHaveCount(1, { timeout: 10_000 });
      await expect(placeholder(page)).toHaveCount(0);
      const after = parseConsentCookie((await getConsentCookie(ctx))!.value);
      expect(after['svc.google-maps']).toBe('yes');
      expect(after['gpcx.google-maps']).toBe('1');
    } finally {
      await ctx.close();
    }
  });

  test('with per-service consent off the click opens the map too, and only the map', async ({ browser, getConsentCookie, parseConsentCookie }) => {
    // The default configuration. The click accepted the category there, which
    // GPC keeps closed, so the button did nothing.
    const setPerService = (on: boolean) => wpEval(
      `$o=get_option('faz_settings',array());$o['banner_control']['per_service_consent']=${on ? 'true' : 'false'};update_option('faz_settings',$o);` +
      `delete_option('faz_banner_template');`,
    );
    setPerService(false);
    const ctx = await gpcContext(browser);
    const page = await ctx.newPage();
    try {
      await openPage(page, url);
      await expect(placeholder(page)).toHaveCount(1);
      await placeholder(page).locator('[data-faz-accept]').first().click();
      await expect(liveMap(page), 'the map loads on the click').toHaveCount(1, { timeout: 10_000 });

      const parsed = parseConsentCookie((await getConsentCookie(ctx))!.value);
      expect(parsed['svc.google-maps']).toBe('yes');
      expect(parsed['gpcx.google-maps']).toBe('1');
      expect(parsed.functional, 'the CATEGORY stays denied').toBe('no');

      await openPage(page, url);
      await expect(liveMap(page), 'the map is still open after a reload').toHaveCount(1, { timeout: 10_000 });
      await expect(placeholder(page)).toHaveCount(0);
    } finally {
      await ctx.close();
      setPerService(true);
    }
  });

  test('the server blocks the same grant once the marker is gone', async ({ browser }) => {
    // The rule has to hold on the PHP render path too, not only in script.js:
    // is_cookie_allowed() consults the per-service map BEFORE the category, so
    // an unmarked svc.<id>:yes reopened a GPC-closed category server-side and
    // the embed was served before any script could clear the grant. Same
    // visitor, same cookie, marker removed — nothing else changes.
    const ctx = await gpcContext(browser);
    const page = await ctx.newPage();
    try {
      await openPage(page, url);
      await placeholder(page).locator('[data-faz-accept]').first().click();
      await expect(liveMap(page)).toHaveCount(1, { timeout: 10_000 });

      const cookies = await ctx.cookies();
      const consent = cookies.find((c) => c.name === 'fazcookie-consent');
      expect(consent, 'the click must have written a consent cookie').toBeDefined();
      const stripped = decodeURIComponent(consent!.value)
        .split(',')
        .filter((pair) => !pair.startsWith('gpcx.'))
        .join(',');
      expect(stripped).toContain('svc.google-maps:yes');
      await ctx.clearCookies();
      await ctx.addCookies([{ ...consent!, value: encodeURIComponent(stripped) }]);

      await openPage(page, url);
      await expect(placeholder(page), 'without the marker the server blocks it again').toHaveCount(1);
      await expect(liveMap(page)).toHaveCount(0);
    } finally {
      await ctx.close();
    }
  });

  test('the banner stays until the visitor answers it, then gives way to the icon', async ({ browser, getConsentCookie, parseConsentCookie }) => {
    // The other half of the report: "the banner doesn't appear, only the
    // cookie icon". GPC records its opt-out on the first page; the init path
    // then read that record as a decision and dropped the banner from the
    // second page on. The signal answers the sale/sharing question only.
    const ctx = await gpcContext(browser);
    const page = await ctx.newPage();
    const notice = page.locator('[data-faz-tag="notice"]');
    const icon = page.locator('[data-faz-tag="revisit-consent"]');
    let updates = 0;
    await page.exposeFunction('__fazCountUpdate', () => { updates += 1; });
    await page.addInitScript(() => {
      document.addEventListener('fazcookie_consent_update', () => (window as unknown as { __fazCountUpdate: () => void }).__fazCountUpdate());
    });
    try {
      for (const n of [1, 2, 3]) {
        await openPage(page, url);
        await expect(notice, `page ${n}: the banner is offered`).toBeVisible({ timeout: 10_000 });
        await expect(icon, `page ${n}: no revisit icon yet`).toBeHidden();
      }
      const undecided = parseConsentCookie((await getConsentCookie(ctx))!.value);
      expect(undecided.undecided, 'the record the signal created is marked undecided').toBe('1');
      expect(undecided.functional, 'and it still denies the flagged category').toBe('no');
      await page.waitForTimeout(500);
      expect(updates, 'one consent update in three pages — the opt-out itself, not one per page').toBe(1);

      await page.locator('[data-faz-tag="reject-button"]').first().click();
      await expect(notice).toBeHidden({ timeout: 10_000 });
      const decided = parseConsentCookie((await getConsentCookie(ctx))!.value);
      expect(decided.undecided, 'a choice clears the flag').toBeUndefined();

      await openPage(page, url);
      await expect(notice, 'after a choice the banner is not offered again').toBeHidden();
      await expect(icon, 'and the revisit icon takes its place').toBeVisible({ timeout: 10_000 });
    } finally {
      await ctx.close();
    }
  });

  test('Accept All on the banner does not open the map under GPC', async ({ browser, getConsentCookie, parseConsentCookie }) => {
    // The other half of the rule: GPC still binds the category, so a broad
    // Accept All cannot re-grant it. Only an Accept on the embed itself can.
    const ctx = await gpcContext(browser);
    const page = await ctx.newPage();
    try {
      await openPage(page, url);
      const accept = page.locator('[data-faz-tag="accept-button"]').first();
      await expect(accept).toBeVisible({ timeout: 10_000 });
      await accept.click();
      await page.waitForTimeout(800);

      await expect(placeholder(page), 'the map stays blocked after Accept All').toHaveCount(1);
      await expect(liveMap(page)).toHaveCount(0);
      const parsed = parseConsentCookie((await getConsentCookie(ctx))!.value);
      expect(parsed.functional).toBe('no');
      expect(parsed['svc.google-maps'] === 'yes').toBeFalsy();
      // Nor a stray exception marker without its grant: a regression writing
      // gpcx.<id>:1 here would leave the map blocked and pass the line above.
      expect(parsed['gpcx.google-maps']).not.toBe('1');

      // The banner is gone and the map is still blocked: the page says why.
      const why = page.locator('#faz-gpc-notice');
      await expect(why.locator('[role="status"]')).toContainText('Global Privacy Control');
      await expect(why.locator('[role="status"]'), 'naming what the signal closed').toContainText(/Functional/);
      await why.locator('.faz-gpc-notice-close').click();
      await expect(why).toHaveCount(0);

      await openPage(page, url);
      await expect(placeholder(page), 'and after a reload').toHaveCount(1);
      await expect(why, 'the explanation belongs to the click, not to every page').toHaveCount(0);
    } finally {
      await ctx.close();
    }
  });

  test('"Turn them on anyway" opens the map on every page until the visitor rejects', async ({ browser, getConsentCookie, parseConsentCookie }) => {
    const ctx = await gpcContext(browser);
    const page = await ctx.newPage();
    const logged: string[] = [];
    page.on('request', (r) => { if (/faz(\/|%2F)v1(\/|%2F)consent/.test(r.url()) && r.method() === 'POST') logged.push(r.postData() || ''); });
    const cookie = async () => parseConsentCookie((await getConsentCookie(ctx))!.value);
    try {
      await openPage(page, url);
      await page.locator('[data-faz-tag="accept-button"]').first().click();
      const on = page.locator('#faz-gpc-notice .faz-gpc-notice-accept');
      await expect(on).toBeVisible({ timeout: 10_000 });
      await expect(liveMap(page), 'Accept All alone opens nothing').toHaveCount(0);

      await on.click();
      await expect(liveMap(page), 'the button opens the map').toHaveCount(1, { timeout: 10_000 });
      await expect(page.locator('#faz-gpc-notice')).toHaveCount(0);
      const parsed = await cookie();
      expect([parsed.functional, parsed.gpc]).toEqual(['yes', undefined]);
      expect(parsed.gpc_override.split('.'), 'the categories the notice named').toContain('functional');
      await expect.poll(() => logged.some((body) => body.includes('meta.gpc_override')), { message: 'the log row says why' }).toBe(true);

      // The server decides on the next page: it must not park the map again.
      const response = await ctx.request.get(`${url}${url.includes('?') ? '&' : '?'}n=${Date.now()}`);
      expect(await response.text()).not.toContain('class="faz-placeholder"');
      await openPage(page, url);
      await expect(liveMap(page)).toHaveCount(1);
      await expect(placeholder(page)).toHaveCount(0);
      await expect(page.locator('[data-faz-tag="notice"]')).toBeHidden();

      await page.locator('[data-faz-tag="revisit-consent"]').first().click();
      const reloaded = page.waitForEvent('load');
      await page.locator('[data-faz-tag="reject-button"]:visible, [data-faz-tag="detail-reject-button"]:visible').first().click();
      await reloaded;
      await expect(placeholder(page), 'a Reject closes it').toHaveCount(1, { timeout: 10_000 });
      const after = await cookie();
      expect([after.functional, after.gpc_override, after.gpc]).toEqual(['no', undefined, '1']);
    } finally {
      await ctx.close();
    }
  });

  test('in Colorado the explanation has no button, in California it does', async ({ browser, getConsentCookie, parseConsentCookie }) => {
    // The visitor's state, for the requests of this test only.
    wpEval(`
      $code = <<<'FAZPHP'
<?php
$faz_e2e_state = isset( $_SERVER['HTTP_X_FAZ_E2E_STATE'] ) ? preg_replace( '/[^A-Z]/', '', $_SERVER['HTTP_X_FAZ_E2E_STATE'] ) : '';
if ( $faz_e2e_state ) {
	add_filter( 'faz_geo_ruleset_runtime', '__return_true', PHP_INT_MAX );
	add_filter( 'faz_visitor_country', function () { return 'US'; }, PHP_INT_MAX );
	add_filter( 'faz_visitor_region', function () use ( $faz_e2e_state ) { return 'US-' . $faz_e2e_state; }, PHP_INT_MAX );
}
FAZPHP;
      wp_mkdir_p( WP_CONTENT_DIR . '/mu-plugins' );
      file_put_contents( WP_CONTENT_DIR . '/mu-plugins/${STATE_MU}', $code );
    `);
    try {
      for (const [state, buttons] of [['CO', 0], ['CA', 1]] as const) {
        const ctx = await gpcContext(browser, { 'X-FAZ-E2E-State': state });
        const page = await ctx.newPage();
        try {
          await openPage(page, url);
          await page.locator('[data-faz-tag="accept-button"]').first().click();
          const why = page.locator('#faz-gpc-notice');
          await expect(why.locator('[role="status"]'), state).toContainText(/Functional/, { timeout: 10_000 });
          await expect(why.locator('.faz-gpc-notice-accept'), state).toHaveCount(buttons);
          await expect(why.locator('.faz-gpc-notice-close'), state).toBeVisible();
          await expect(liveMap(page), state).toHaveCount(0);
          expect(parseConsentCookie((await getConsentCookie(ctx))!.value).functional, state).toBe('no');

          // What a cached page asks for says the same.
          // @ts-expect-error runtime global of script.js
          const endpoint = await page.evaluate(() => `${_fazStore._bannerEndpoint}${_fazStore._language || 'en'}`);
          const live = await (await ctx.request.get(endpoint)).json();
          expect(live.gpcNoticeOnly, state).toBe(!buttons);
        } finally {
          await ctx.close();
        }
      }
    } finally {
      wpEval(`@unlink( WP_CONTENT_DIR . '/mu-plugins/${STATE_MU}' );`);
    }
  });

  test('a Do Not Sell request still wins over "Turn them on anyway"', async ({ browser, getConsentCookie, parseConsentCookie }) => {
    const ctx = await gpcContext(browser);
    const page = await ctx.newPage();
    try {
      await openPage(page, url);
      await page.locator('[data-faz-tag="accept-button"]').first().click();
      await page.locator('#faz-gpc-notice .faz-gpc-notice-accept').click();
      await expect(liveMap(page)).toHaveCount(1, { timeout: 10_000 });
      const { hostname } = new URL(url);
      await ctx.addCookies([{ name: 'fazcookie-dnsmpi', value: '1', domain: hostname, path: '/' }]);
      await openPage(page, url);
      await expect(placeholder(page)).toHaveCount(1);
      await expect(liveMap(page)).toHaveCount(0);
      const parsed = parseConsentCookie((await getConsentCookie(ctx))!.value);
      expect([parsed.functional, parsed.gpc_override]).toEqual(['no', undefined]);
    } finally {
      await ctx.close();
    }
  });

  test('the explanation survives "reload after Accept" and fits beside the revisit icon on a phone', async ({ browser }) => {
    const ctx = await gpcContext(browser);
    const page = await ctx.newPage();
    try {
      await page.setViewportSize({ width: 360, height: 740 });
      await openPage(page, url);
      await page.evaluate(() => {
        // @ts-expect-error runtime global of script.js
        _fazStore._bannerConfig.behaviours.reloadBannerOnAccept = true;
      });
      const reloaded = page.waitForEvent('load');
      await page.locator('[data-faz-tag="accept-button"]').first().click();
      await reloaded;
      const why = page.locator('#faz-gpc-notice');
      await expect(why.locator('[role="status"]')).toContainText('Global Privacy Control', { timeout: 10_000 });
      const icon = page.locator('[data-faz-tag="revisit-consent"]');
      await expect(icon).toBeVisible();
      const [box, iconBox] = [(await why.boundingBox())!, (await icon.boundingBox())!];
      expect(box.x >= 0 && box.x + box.width <= 360, 'inside the screen').toBe(true);
      expect(box.y + box.height <= iconBox.y, 'above the icon, not over it').toBe(true);
    } finally {
      await ctx.close();
    }
  });

  test('a visitor without the signal gets no explanation', async ({ browser }) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    try {
      await ctx.route(/^https:\/\/www\.google\.com\/maps\//, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: 'map' }));
      await openPage(page, url);
      await page.locator('[data-faz-tag="accept-button"]').first().click();
      await expect(liveMap(page)).toHaveCount(1, { timeout: 10_000 });
      await expect(page.locator('#faz-gpc-notice')).toHaveCount(0);
    } finally {
      await ctx.close();
    }
  });
});
