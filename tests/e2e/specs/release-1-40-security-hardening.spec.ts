/**
 * 1.40.0 — frontend hardening from the 2026-11 security audit, as a visitor
 * meets it. Each case is markup an Author or Contributor can put in a post
 * (wp_kses_post keeps id, name and data-* on every tag), or a request a page
 * can send, and what the site does with it.
 *
 *  - 97d66e7d: the banner template is read only from a <template> (or the
 *    legacy <script type="text/template">), last match wins, so a post
 *    element with id="fazBannerTemplate" cannot replace the consent banner.
 *  - 97d66e7d: a data-faz-accept button written into a post does not grant
 *    consent; only the server-built placeholder carries the response key.
 *  - c553a534: two anchors with id="fazcookie" (one named _fazInitDone) made
 *    window.fazcookie an HTMLCollection with a truthy init flag, and the
 *    runtime never started: no banner at all.
 *  - 16156213: the server-only consent-log statuses (dnsmpi_optout,
 *    dns_rescinded, pmp_grant) are refused from the browser with 400.
 */
import type { Browser, Page } from '@playwright/test';
import { test, expect } from '../fixtures/wp-fixture';
import { acquireSharedWordPressLock } from '../utils/shared-wordpress-lock';
import { restoreInTest, restoreSite, runTeardown } from '../utils/teardown';
import { clearFazThrottles, wp, wpEval } from '../utils/wp-env';

function lastLine(out: string): string {
  return out.trim().split('\n').pop() || '';
}

function createPage(title: string, html: string): { id: string; url: string } {
  const content = `<!-- wp:html -->${html}<!-- /wp:html -->`;
  const raw = wp([
    'post', 'create', '--post_type=page', '--post_status=publish',
    `--post_title=${title}`, `--post_content=${content}`,
    `--user=${process.env.WP_ADMIN_USER || 'admin'}`, '--porcelain',
  ], { allowRetry: false }).trim();
  if (!/^\d+$/.test(raw)) throw new Error(`Expected a post ID, got ${JSON.stringify(raw)}`);
  return { id: raw, url: wp(['post', 'get', raw, '--field=url']).trim() };
}

async function freshVisit(browser: Browser, url: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${url}${url.includes('?') ? '&' : '?'}n=${Date.now()}`, { waitUntil: 'domcontentloaded' });
  return { page, close: () => context.close() };
}

async function consentCookie(page: Page): Promise<string> {
  const cookie = (await page.context().cookies()).find((c) => c.name === 'fazcookie-consent');
  return cookie ? decodeURIComponent(cookie.value) : '';
}

test.describe('post markup cannot take over the consent runtime', () => {
  const pages: Record<string, { id: string; url: string }> = {};

  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    pages.template = createPage('FAZ E2E forged banner template',
      '<div id="fazBannerTemplate" hidden><div class="faz-e2e-forged"><p>Forged banner</p><button type="button">Reject</button></div></div><p>Post text</p>');
    // Pinned to the top right, clear of the banner. In flow, the button sat
    // below the theme's page list, which grows with every page a run leaves
    // behind; once that pushed it under the box banner, the click could not
    // land and the test failed without saying anything about forged buttons.
    pages.accept = createPage('FAZ E2E forged accept button',
      '<p><button type="button" id="faz-e2e-forged-accept" data-faz-accept="marketing" data-faz-accept-service="youtube" style="position:fixed;top:8px;right:8px;z-index:2147483647">Watch the video</button></p>');
    pages.clobber = createPage('FAZ E2E fazcookie clobbering',
      '<p><a id="fazcookie" href="#one">one</a> <a id="fazcookie" name="_fazInitDone" href="#two">two</a></p>');
  });

  test.afterAll(async () => {
    await runTeardown([
      ['forged markup pages', () => restoreSite(Object.values(pages).map((p) => `$delete_post( ${p.id} );`).join('\n'))],
    ]);
  });

  test('an element with id="fazBannerTemplate" in a post does not replace the consent banner', async ({ browser }) => {
    const { page, close } = await freshVisit(browser, pages.template.url);
    try {
      const accept = page.locator('.faz-consent-container [data-faz-tag="accept-button"]').first();
      await expect(accept, 'the real banner is shown').toBeVisible({ timeout: 15_000 });
      await expect(page.locator('.faz-consent-container .faz-e2e-forged'), 'the forged markup is not the banner').toHaveCount(0);
      await expect(page.getByText('Forged banner', { exact: true }), 'the forged text is never shown').toBeHidden();
      await accept.click();
      await expect.poll(() => consentCookie(page), { message: 'Accept records the visitor\'s choice' }).toContain('consent:yes');
    } finally {
      await close();
    }
  });

  test('a data-faz-accept button written in a post does not grant consent', async ({ browser }) => {
    const { page, close } = await freshVisit(browser, pages.accept.url);
    try {
      await expect(page.locator('[data-faz-tag="accept-button"]').first()).toBeVisible({ timeout: 15_000 });
      await page.locator('#faz-e2e-forged-accept').click();
      await page.waitForTimeout(800);
      const value = await consentCookie(page);
      expect(value, 'no marketing consent from a forged button').not.toMatch(/(^|,)marketing:yes/);
      expect(value, 'no service consent either').not.toMatch(/svc\.youtube:yes/);
      expect(value, 'no choice was recorded at all').not.toMatch(/(^|,)action:yes/);
    } finally {
      await close();
    }
  });

  test('two anchors named fazcookie and _fazInitDone do not stop the runtime: the banner shows and works', async ({ browser }) => {
    const { page, close } = await freshVisit(browser, pages.clobber.url);
    try {
      const accept = page.locator('[data-faz-tag="accept-button"]').first();
      await expect(accept, 'the banner is drawn').toBeVisible({ timeout: 15_000 });
      expect(await page.evaluate(() => Object.prototype.toString.call((window as unknown as { fazcookie?: unknown }).fazcookie)),
        'window.fazcookie is the runtime\'s own object').toBe('[object Object]');
      await accept.click();
      await expect.poll(() => consentCookie(page)).toContain('consent:yes');
    } finally {
      await close();
    }
  });
});

test.describe('consent log: server-only statuses', () => {
  // null = not snapshotted: afterAll then leaves faz_settings alone.
  let prevSettings: string | null = null;

  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    prevSettings = lastLine(wpEval(`echo "\\n".base64_encode(maybe_serialize(get_option('faz_settings')));`));
    wpEval(`
      $s = get_option( 'faz_settings' ); if ( ! is_array( $s ) ) { $s = array(); }
      if ( ! isset( $s['consent_logs'] ) || ! is_array( $s['consent_logs'] ) ) { $s['consent_logs'] = array(); }
      $s['consent_logs']['status'] = true;
      update_option( 'faz_settings', $s );
      delete_option( 'faz_banner_template' );
    `);
    clearFazThrottles();
  });

  test.afterAll(async () => {
    await runTeardown([
      ['faz_settings', () => {
        if (prevSettings === null) return;
        restoreSite(`$restore_option( 'faz_settings', base64_decode( '${prevSettings}' ) ); $drop_option( 'faz_banner_template' );`);
      }],
      ['throttles', clearFazThrottles],
    ]);
  });

  test('a browser cannot record a Do-Not-Sell opt-out, a rescission or a PMP grant', async ({ browser }) => {
    const { page, close } = await freshVisit(browser, '/');
    let consentId = '';
    try {
      const beacon = page.waitForRequest((r) => r.url().includes('faz/v1/consent') && r.method() === 'POST', { timeout: 15_000 });
      await page.locator('[data-faz-tag="accept-button"]').first().click();
      const body = JSON.parse((await beacon).postData() || '{}') as Record<string, unknown>;
      expect(body.status, 'the beacon itself posts an ordinary decision').toBe('accepted');
      consentId = String(body.consent_id || '');
      expect(consentId).not.toBe('');

      for (const status of ['dnsmpi_optout', 'dns_rescinded', 'pmp_grant']) {
        const answer = await page.evaluate(async ({ payload }) => {
          const url = (window as unknown as { _fazConsentLog: { restUrl: string } })._fazConsentLog.restUrl;
          const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
          let code = '';
          try { code = (await r.json()).code || ''; } catch { code = ''; }
          return { status: r.status, code };
        }, { payload: { ...body, status } });
        expect(answer, `${status} is refused`).toEqual({ status: 400, code: 'invalid_status' });
      }

      const stored = Number(lastLine(wpEval(`
        global $wpdb;
        echo "\\n" . (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM {$wpdb->prefix}faz_consent_logs WHERE consent_id = %s AND status IN ('dnsmpi_optout','dns_rescinded','pmp_grant')", ${JSON.stringify(consentId)} ) );
      `)));
      expect(stored, 'no such row was written').toBe(0);
    } finally {
      if (consentId) {
        await restoreInTest('consent log row', () => restoreSite(`$check( 'consent log row', $wpdb->delete( $wpdb->prefix . 'faz_consent_logs', array( 'consent_id' => ${JSON.stringify(consentId)} ) ) );`));
      }
      await close();
    }
  });
});
