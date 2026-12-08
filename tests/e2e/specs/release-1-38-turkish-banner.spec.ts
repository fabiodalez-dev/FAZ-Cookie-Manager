/**
 * 1.38.0 — Turkish banner copy (#381) and Turkish cookie duration units.
 *
 * With Turkish among the selected languages, a visitor whose browser asks for
 * Turkish gets the banner in Turkish: title and buttons come from the bundled
 * tr.json (d665fdf8; refined for KVKK wording in d6ae50d3 and 374d0ccd).
 * Before it, the Turkish slot fell back to the English defaults.
 *
 * The preference centre lists each cookie with its duration. Stock English
 * durations are translated through duration-units.json, which had no Turkish
 * entry, so a Turkish banner showed "2 years" next to Turkish text (dd4dae0e).
 * A cookie with a stock duration is declared in the Necessary category and the
 * Turkish banner payload a visitor's browser fetches is read back.
 *
 * The default banner's stored Turkish slot is removed for the run (and put
 * back afterwards) so the bundled catalogue is what is measured, not copy a
 * previous run or an administrator stored there.
 */
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/wp-fixture';
import { resetDefaultBannerState } from '../utils/seed-defaults';
import { acquireSharedWordPressLock } from '../utils/shared-wordpress-lock';
import { restoreSite, runTeardown } from '../utils/teardown';
import { wpEval } from '../utils/wp-env';
import {
  emulateNavigatorLanguages,
  fetchBannerPayload,
  restoreLanguages,
  setSelectedLanguages,
  waitForBannerReady,
  type LanguagesSnapshot,
} from '../utils/multilingual';

const TR_TITLE = 'Çerezler ve Kişisel Verilerin Korunması';
const TR_ACCEPT = 'Tümünü Kabul Et';
const COOKIE_NAME = 'faz_e2e_tr_duration';

let adminPage: Page;
let nonce = '';
let baseURL = '';
let languages: LanguagesSnapshot | null = null;
let contentsSnapshot = '';
let cookieId = 0;

function purgeProbeCookie(): void {
  restoreSite(`
    $check( 'probe cookie', $wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->prefix}faz_cookies WHERE name = %s", '${COOKIE_NAME}' ) ) );
    do_action( 'faz_after_delete_cookie' );
    if ( function_exists( 'faz_clear_banner_template_cache' ) ) { faz_clear_banner_template_cache(); }
  `, 'probe cookie');
}

test.describe.serial('1.38.0 Turkish banner and durations', () => {
  test.beforeAll(async ({ browser, wpBaseURL, loginAsAdmin }, testInfo) => {
    baseURL = wpBaseURL;
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    // Before the reset: saving a banner drops the copy of languages not selected.
    contentsSnapshot = wpEval(`
      global $wpdb;
      $t   = $wpdb->prefix . 'faz_banners';
      $row = $wpdb->get_row( "SELECT banner_id, contents FROM {$t} WHERE banner_default = 1 ORDER BY banner_id ASC LIMIT 1", ARRAY_A );
      if ( ! $row ) { WP_CLI::error( 'Default banner not read: ' . $wpdb->last_error ); }
      echo "\\n" . base64_encode( wp_json_encode( $row ) );
    `).trim().split('\n').pop() as string;
    resetDefaultBannerState();
    adminPage = await browser.newPage();
    await loginAsAdmin(adminPage);
    await adminPage.goto(`${wpBaseURL}/wp-admin/admin.php?page=faz-cookie-manager-settings`, { waitUntil: 'domcontentloaded' });
    nonce = await adminPage.evaluate(() => (window as any).fazConfig?.api?.nonce ?? '');
    expect(nonce.length, 'admin nonce').toBeGreaterThan(0);
    languages = await setSelectedLanguages(adminPage, ['en', 'tr'], 'en');

    // Drop the stored Turkish slot of the default banner.
    wpEval(`
      global $wpdb;
      $t   = $wpdb->prefix . 'faz_banners';
      $row = $wpdb->get_row( "SELECT banner_id, contents FROM {$t} WHERE banner_default = 1 ORDER BY banner_id ASC LIMIT 1", ARRAY_A );
      $contents = $row ? json_decode( (string) $row['contents'], true ) : null;
      if ( is_array( $contents ) && isset( $contents['tr'] ) ) {
        unset( $contents['tr'] );
        $wpdb->update( $t, array( 'contents' => wp_json_encode( $contents ) ), array( 'banner_id' => (int) $row['banner_id'] ) );
      }
      \\FazCookie\\Admin\\Modules\\Banners\\Includes\\Controller::get_instance()->delete_cache();
      faz_clear_banner_template_cache();
    `);

    purgeProbeCookie();
    const necessaryId = parseInt(wpEval(`
      global $wpdb;
      echo (int) $wpdb->get_var( $wpdb->prepare( "SELECT category_id FROM {$wpdb->prefix}faz_cookie_categories WHERE slug = %s", 'necessary' ) );
    `).trim(), 10);
    expect(necessaryId, 'the Necessary category exists').toBeGreaterThan(0);
    const res = await adminPage.request.post(`${baseURL}/?rest_route=/faz/v1/cookies`, {
      headers: { 'X-WP-Nonce': nonce, 'Content-Type': 'application/json' },
      data: { name: COOKIE_NAME, domain: '127.0.0.1', category: necessaryId, duration: { en: '2 years' }, description: { en: 'E2E Turkish duration probe' } },
    });
    const body = await res.json() as Record<string, unknown>;
    cookieId = typeof body.id === 'number' ? body.id : 0;
    expect(cookieId, `probe cookie created: ${JSON.stringify(body)}`).toBeGreaterThan(0);
    wpEval(`faz_clear_banner_template_cache(); echo 'ok';`);
  });

  test.afterAll(async () => {
    await runTeardown([
      ['probe cookie (REST)', async () => {
        if (cookieId > 0 && adminPage) {
          const res = await adminPage.request.post(`${baseURL}/?rest_route=/faz/v1/cookies/${cookieId}`, {
            headers: { 'X-WP-Nonce': nonce, 'X-HTTP-Method-Override': 'DELETE' },
          });
          expect(res.status(), 'probe cookie deleted').toBe(200);
        }
      }],
      ['probe cookie (row)', purgeProbeCookie],
      ['banner contents', () => {
        if (!contentsSnapshot) return;
        restoreSite(`
          $row = json_decode( base64_decode( '${contentsSnapshot}' ), true );
          $check( 'banner contents', is_array( $row ) && ! empty( $row['banner_id'] )
            ? $wpdb->update( $wpdb->prefix . 'faz_banners', array( 'contents' => $row['contents'] ), array( 'banner_id' => (int) $row['banner_id'] ) )
            : false );
          \\FazCookie\\Admin\\Modules\\Banners\\Includes\\Controller::get_instance()->delete_cache();
          faz_clear_banner_template_cache();
        `);
      }],
      ['languages', () => (languages && adminPage ? restoreLanguages(adminPage, languages) : undefined)],
      ['admin page', () => adminPage?.close()],
    ]);
  });

  test('a visitor whose browser asks for Turkish sees the banner in Turkish', async ({ browser, wpBaseURL }) => {
    const context = await browser.newContext({ locale: 'tr-TR' });
    await emulateNavigatorLanguages(context, ['tr-TR', 'tr']);
    const page = await context.newPage();
    try {
      await page.goto(`${wpBaseURL}/`, { waitUntil: 'domcontentloaded' });
      await waitForBannerReady(page, 15_000, 'tr');
      const notice = page.locator('[data-faz-tag="notice"]').first();
      await expect(notice.locator('[data-faz-tag="title"]').first()).toHaveText(TR_TITLE, { timeout: 15_000 });
      await expect(notice.locator('[data-faz-tag="accept-button"]').first()).toHaveText(TR_ACCEPT);
    } finally {
      await context.close();
    }
  });

  test('the Turkish banner payload lists a stock "2 years" duration as "2 yıl"', async ({ request, wpBaseURL }) => {
    const { status, body } = await fetchBannerPayload(request, wpBaseURL, 'tr');
    expect(status, 'the Turkish banner payload is served').toBe(200);
    const html = String(body?.html ?? '');
    const at = html.indexOf(COOKIE_NAME);
    expect(at, 'the probe cookie is listed in the preference centre').toBeGreaterThan(-1);
    const row = html.slice(at, at + 600);
    expect(row, 'duration shown in Turkish').toContain('2 yıl');
    expect(row, 'no English unit next to Turkish copy').not.toMatch(/2 years/i);
  });
});
