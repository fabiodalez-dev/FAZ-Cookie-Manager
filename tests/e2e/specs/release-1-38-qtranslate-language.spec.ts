/**
 * 1.38.0 — the banner follows the visitor's qTranslate language (33ef487b).
 *
 * A wordpress.org user on qTranslate-XT reported that the banner ignored the
 * language chosen in qTranslate. FAZ only knew Polylang, WPML, TranslatePress
 * and Weglot, so on a qTranslate site the server rendered the FAZ default and,
 * because the install looked monolingual with two languages selected, browser
 * detection was switched on: the banner followed the browser, not qTranslate.
 *
 * qTranslate is not installed on the test site, so a must-use plugin provides
 * exactly what FAZ reads from it: qTranslate-XT's public accessor
 * qtranxf_getLanguage() and the shared `$q_config` global (enabled languages,
 * default, locale map, url_mode 2 = pre-path, the URL-keyed mode). It is inert
 * unless the request carries `faz_e2e_qt=<code>`, which stands in for the
 * /it/ prefix qTranslate would read, so no other request or spec sees it.
 *
 *   - qTranslate on Italian, browser on English: the banner is Italian;
 *   - qTranslate on English, browser on Italian: the banner stays English,
 *     with no client-side swap to the browser's language.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/wp-fixture';
import { resetDefaultBannerState } from '../utils/seed-defaults';
import { acquireSharedWordPressLock } from '../utils/shared-wordpress-lock';
import { runTeardown } from '../utils/teardown';
import { wpEval } from '../utils/wp-env';
import {
  emulateNavigatorLanguages,
  readFazConfig,
  restoreLanguages,
  setSelectedLanguages,
  waitForBannerReady,
  type LanguagesSnapshot,
} from '../utils/multilingual';

const WP_PATH = process.env.WP_PATH || '';
const FIXTURE = path.join(WP_PATH, 'wp-content', 'mu-plugins', 'faz-e2e-qtranslate.php');
const IT_TITLE = 'Diamo valore alla tua privacy';

let adminPage: Page;
let languages: LanguagesSnapshot | null = null;
let contentsSnapshot = '';

test.describe.serial('1.38.0 qTranslate language', () => {
  test.beforeAll(async ({ browser, wpBaseURL, loginAsAdmin }, testInfo) => {
    test.skip(!WP_PATH, 'WP_PATH is required to install the qTranslate stand-in');
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    resetDefaultBannerState();
    adminPage = await browser.newPage();
    await loginAsAdmin(adminPage);
    await adminPage.goto(`${wpBaseURL}/wp-admin/admin.php?page=faz-cookie-manager-settings`, { waitUntil: 'domcontentloaded' });
    // The same two languages qTranslate has enabled, selected in FAZ first:
    // the fixture is not active for these admin requests.
    languages = await setSelectedLanguages(adminPage, ['en', 'it'], 'en');

    // The bundled Italian copy is what is measured: drop the stored Italian
    // slot of the default banner for the run, keep the row to put it back.
    contentsSnapshot = wpEval(`
      global $wpdb;
      $t   = $wpdb->prefix . 'faz_banners';
      $row = $wpdb->get_row( "SELECT banner_id, contents FROM {$t} WHERE banner_default = 1 ORDER BY banner_id ASC LIMIT 1", ARRAY_A );
      if ( ! $row ) { WP_CLI::error( 'Default banner not read: ' . $wpdb->last_error ); }
      echo "\\n" . base64_encode( wp_json_encode( $row ) );
    `).trim().split('\n').pop() as string;
    wpEval(`
      global $wpdb;
      $t   = $wpdb->prefix . 'faz_banners';
      $row = $wpdb->get_row( "SELECT banner_id, contents FROM {$t} WHERE banner_default = 1 ORDER BY banner_id ASC LIMIT 1", ARRAY_A );
      $contents = $row ? json_decode( (string) $row['contents'], true ) : null;
      if ( is_array( $contents ) && isset( $contents['it'] ) ) {
        unset( $contents['it'] );
        $wpdb->update( $t, array( 'contents' => wp_json_encode( $contents ) ), array( 'banner_id' => (int) $row['banner_id'] ) );
      }
      \\FazCookie\\Admin\\Modules\\Banners\\Includes\\Controller::get_instance()->delete_cache();
      faz_clear_banner_template_cache();
    `);

    fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
    fs.writeFileSync(
      FIXTURE,
      `<?php
/* E2E stand-in for qTranslate-XT (release-1-38-qtranslate-language.spec.ts). Active only with ?faz_e2e_qt=xx. Removed by the spec. */
if ( isset( $_GET['faz_e2e_qt'] ) && in_array( $_GET['faz_e2e_qt'], array( 'en', 'it' ), true ) ) {
	$GLOBALS['q_config'] = array(
		'language'          => $_GET['faz_e2e_qt'],
		'default_language'  => 'en',
		'enabled_languages' => array( 'en', 'it' ),
		'url_mode'          => 2,
		'locale'            => array( 'en' => 'en_US', 'it' => 'it_IT' ),
	);
	if ( ! defined( 'QTX_URL_PATH' ) ) {
		define( 'QTX_URL_PATH', 2 );
	}
	if ( ! function_exists( 'qtranxf_getLanguage' ) ) {
		function qtranxf_getLanguage(): string {
			return (string) $GLOBALS['q_config']['language'];
		}
	}
}
`,
    );
  });

  test.afterAll(async () => {
    await runTeardown([
      ['qTranslate stand-in', () => { if (WP_PATH) fs.rmSync(FIXTURE, { force: true }); }],
      ['banner contents', () => {
        if (!contentsSnapshot) return;
        wpEval(`
          global $wpdb;
          $row = json_decode( base64_decode( '${contentsSnapshot}' ), true );
          $restored = is_array( $row ) && ! empty( $row['banner_id'] )
            ? $wpdb->update( $wpdb->prefix . 'faz_banners', array( 'contents' => $row['contents'] ), array( 'banner_id' => (int) $row['banner_id'] ) )
            : false;
          $error = $wpdb->last_error;
          \\FazCookie\\Admin\\Modules\\Banners\\Includes\\Controller::get_instance()->delete_cache();
          faz_clear_banner_template_cache();
          if ( false === $restored ) { WP_CLI::error( 'Banner contents not restored: ' . $error ); }
        `);
      }],
      ['languages', () => (languages && adminPage ? restoreLanguages(adminPage, languages) : undefined)],
      ['admin page', () => adminPage?.close()],
    ]);
  });

  test('qTranslate on Italian, browser on English: the banner is Italian', async ({ browser, wpBaseURL }) => {
    const context = await browser.newContext({ locale: 'en-US' });
    await emulateNavigatorLanguages(context, ['en-US', 'en']);
    const page = await context.newPage();
    try {
      await page.goto(`${wpBaseURL}/?faz_e2e_qt=it`, { waitUntil: 'domcontentloaded' });
      await waitForBannerReady(page, 15_000);
      const cfg = await readFazConfig(page);
      expect(cfg?._language, 'the server rendered the qTranslate language').toBe('it');
      expect(!!cfg?._browserDetect && cfg?._browserDetect !== '0', 'browser detection is off on a qTranslate site').toBe(false);
      await expect(page.locator('[data-faz-tag="notice"] [data-faz-tag="title"]').first()).toHaveText(IT_TITLE, { timeout: 15_000 });
    } finally {
      await context.close();
    }
  });

  test('qTranslate on English, browser on Italian: the banner stays English and is not swapped', async ({ browser, wpBaseURL }) => {
    const context = await browser.newContext({ locale: 'it-IT' });
    await emulateNavigatorLanguages(context, ['it-IT', 'it']);
    const page = await context.newPage();
    const swaps: string[] = [];
    page.on('request', (req) => {
      if (/\/faz\/v1\/banner\/it\b|rest_route=%2Ffaz%2Fv1%2Fbanner%2Fit\b|rest_route=\/faz\/v1\/banner\/it\b/.test(req.url())) swaps.push(req.url());
    });
    try {
      await page.goto(`${wpBaseURL}/?faz_e2e_qt=en`, { waitUntil: 'domcontentloaded' });
      await waitForBannerReady(page, 15_000);
      await expect(page.locator('[data-faz-tag="notice"]').first()).toBeVisible({ timeout: 15_000 });
      // Let a (wrong) client-side swap have its chance before asserting it did not happen.
      await page.waitForFunction(() => (window as any)._fazConfig?._swapResolved === true, null, { timeout: 10_000 }).catch(() => {});
      await page.waitForTimeout(1000);
      const cfg = await readFazConfig(page);
      expect(cfg?._language, 'the banner keeps the qTranslate language').toBe('en');
      expect(swaps, 'no fetch of the Italian banner for the browser language').toEqual([]);
      await expect(page.locator('[data-faz-tag="notice"] [data-faz-tag="title"]').first()).not.toHaveText(IT_TITLE);
    } finally {
      await context.close();
    }
  });
});
