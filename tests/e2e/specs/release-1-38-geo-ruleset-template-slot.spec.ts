/**
 * 1.38.0 — each geo ruleset's banner config has its own template slot
 * (c8bb2c25, with 96e6a821).
 *
 * A geo ruleset rewrites the banner config in memory before the template is
 * built: equal prominence copies Accept's styles onto Reject, a separate
 * sensitive-data opt-in switches the Customize button and the preference
 * centre's Save on. The cached template was keyed by banner, language, regime
 * and rendition only, so two rulesets of the same regime shared it, and the
 * first visitor's markup was served to the other one.
 *
 * Here both visitors are in the "other" (non-EU) opt-in regime: South Africa
 * (POPIA, no sensitive-data rule) and China (PIPL, sensitive data needs its
 * own choice, so Customize is forced on). The banner has Customize switched
 * off. The South African visitor comes first and must see no Customize
 * button; the Chinese visitor after him must get it; a second South African
 * visitor must again not.
 *
 * Country and runtime are pinned per browser context by a must-use plugin
 * that only acts on requests carrying its cookie, the same way
 * geo-runtime-enforcement.spec.ts does it.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Browser } from '@playwright/test';
import { test, expect } from '../fixtures/wp-fixture';
import { resetDefaultBannerState } from '../utils/seed-defaults';
import { acquireSharedWordPressLock } from '../utils/shared-wordpress-lock';
import { runTeardown } from '../utils/teardown';
import { WP_PATH, clearAllFazCookieCaches, wpEval } from '../utils/wp-env';

const GEO_COOKIE = 'faz_e2e_geo_slot';
const MU_FILE = path.join(WP_PATH, 'wp-content', 'mu-plugins', 'faz-e2e-geo-ruleset-slot.php');
const CUSTOMIZE = '[data-faz-tag="notice"] [data-faz-tag="settings-button"]';

let snapshot = '';

async function customizeShownTo(browser: Browser, wpBaseURL: string, country: string): Promise<{ count: number; runtimeGeo: boolean; law: string }> {
  const context = await browser.newContext();
  try {
    await context.addCookies([{ name: GEO_COOKIE, value: country, url: wpBaseURL }]);
    const page = await context.newPage();
    await page.goto(`${wpBaseURL}/`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.faz-consent-container').first(), `${country}: a banner is shown`).toBeVisible({ timeout: 15_000 });
    const store = await page.evaluate(() => ({
      runtimeGeo: !!(window as any)._fazConfig?._runtimeGeo,
      law: String((window as any)._fazConfig?._activeLaw ?? ''),
    }));
    return { count: await page.locator(`${CUSTOMIZE}:visible`).count(), ...store };
  } finally {
    await context.close();
  }
}

test.describe.serial('1.38.0 geo ruleset template slots', () => {
  test.beforeAll(async ({}, testInfo) => {
    test.skip(!WP_PATH, 'WP_PATH is required for the geo fixture');
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    // Whole rows: the reset below also clears target_countries and priority, and
    // saving a banner rewrites its contents for the selected languages only.
    snapshot = wpEval(`
      global $wpdb;
      $rows = $wpdb->get_results( "SELECT * FROM {$wpdb->prefix}faz_banners", ARRAY_A );
      // A failed read also answers with no rows: stop before anything is changed.
      if ( '' !== $wpdb->last_error || empty( $rows ) ) { WP_CLI::error( 'Banner rows not read: ' . $wpdb->last_error ); }
      echo "\\n" . base64_encode( wp_json_encode( $rows ) );
    `).trim().split('\n').pop() as string;
    resetDefaultBannerState();
    // One active banner, GDPR, with Customize switched off.
    wpEval(`
      global $wpdb;
      $t  = $wpdb->prefix . 'faz_banners';
      $id = (int) $wpdb->get_var( "SELECT banner_id FROM {$t} WHERE banner_default = 1 ORDER BY banner_id ASC LIMIT 1" );
      $wpdb->query( $wpdb->prepare( "UPDATE {$t} SET status = 0 WHERE banner_id <> %d", $id ) );
      $banner = new \\FazCookie\\Admin\\Modules\\Banners\\Includes\\Banner( $id );
      $s = $banner->get_settings();
      $s['config']['notice']['elements']['buttons']['elements']['settings']['status'] = false;
      $banner->set_settings( $s );
      $banner->save();
      \\FazCookie\\Admin\\Modules\\Banners\\Includes\\Controller::get_instance()->delete_cache();
      faz_clear_banner_template_cache();
    `);
    fs.mkdirSync(path.dirname(MU_FILE), { recursive: true });
    fs.writeFileSync(
      MU_FILE,
      `<?php
/* E2E fixture (release-1-38-geo-ruleset-template-slot.spec.ts): pins runtime geo and the country for requests carrying ${GEO_COOKIE}. Removed by the spec. */
$faz_e2e_slot_cc = isset( $_COOKIE['${GEO_COOKIE}'] ) ? strtoupper( preg_replace( '/[^A-Za-z]/', '', (string) $_COOKIE['${GEO_COOKIE}'] ) ) : '';
if ( 1 === preg_match( '/^[A-Z]{2}$/', $faz_e2e_slot_cc ) ) {
	add_filter( 'faz_geo_ruleset_runtime', '__return_true', PHP_INT_MAX );
	add_filter( 'faz_visitor_country', function () use ( $faz_e2e_slot_cc ) { return $faz_e2e_slot_cc; } );
	add_filter( 'faz_geo_admin_override_country', function () use ( $faz_e2e_slot_cc ) { return $faz_e2e_slot_cc; } );
}
`,
      'utf8',
    );
    clearAllFazCookieCaches();
  });

  test.afterAll(async () => {
    if (!WP_PATH) return;
    await runTeardown([
      ['geo mu-plugin', () => fs.rmSync(MU_FILE, { force: true })],
      ['banner rows', () => {
        if (!snapshot) return;
        wpEval(`
          global $wpdb;
          $rows = json_decode( base64_decode( '${snapshot}' ), true );
          $failed = array();
          foreach ( (array) $rows as $row ) {
            $id = (int) $row['banner_id'];
            unset( $row['banner_id'] );
            // 0 is a row that was already as saved; only false is a failure.
            if ( false === $wpdb->update( $wpdb->prefix . 'faz_banners', $row, array( 'banner_id' => $id ) ) ) { $failed[] = "banner {$id}: {$wpdb->last_error}"; }
          }
          \\FazCookie\\Admin\\Modules\\Banners\\Includes\\Controller::get_instance()->delete_cache();
          faz_clear_banner_template_cache();
          if ( $failed ) { WP_CLI::error( 'Not restored: ' . implode( '; ', $failed ) ); }
        `);
      }],
      ['cookie caches', clearAllFazCookieCaches],
    ]);
  });

  test('a ruleset that forces Customize on is not served the template cached for one that does not, and back', async ({ browser, wpBaseURL }) => {
    const first = await customizeShownTo(browser, wpBaseURL, 'ZA');
    expect(first.runtimeGeo, 'the geo ruleset runtime applied').toBe(true);
    expect(first.law).toBe('gdpr');
    expect(first.count, 'South Africa (POPIA): Customize stays off as configured').toBe(0);

    const china = await customizeShownTo(browser, wpBaseURL, 'CN');
    expect(china.runtimeGeo).toBe(true);
    expect(china.law).toBe('gdpr');
    expect(china.count, 'China (PIPL): the sensitive-data rule puts Customize on the banner').toBeGreaterThan(0);

    const again = await customizeShownTo(browser, wpBaseURL, 'ZA');
    expect(again.count, 'South Africa again: not served the Chinese template').toBe(0);
  });
});
