/**
 * Avada Live opens with the plugin active.
 *
 * Reported on wordpress.org ("Interferes with Avada Theme Live functionality"):
 * uncaught ReferenceError in the console and the page never loads for editing.
 * Avada Live runs on the front end. Its canvas iframe (`?builder=true`) always
 * enqueues the Google Maps API and then a library that reads `google` while it
 * loads; with the API held for consent, that library throws.
 *
 * Avada is commercial and cannot be in the repository, so a must-use plugin stands
 * in for it: same marker function, same URL markers, same two scripts in the
 * same order. The spec proves the plugin's side only.
 */
import { test, expect } from '../fixtures/wp-fixture';
import { upsertPage, wpEval } from '../utils/wp-env';
import { resetDefaultBannerState } from '../utils/seed-defaults';
import * as fs from 'fs';
import * as path from 'path';
import type { Page } from '@playwright/test';

const WP_PATH = process.env.WP_PATH || '';
const MU_DIR = path.join(WP_PATH, 'wp-content/mu-plugins');
const FIXTURE = path.join(MU_DIR, 'faz-e2e-avada-live.php');
const INFOBOX = path.join(MU_DIR, 'faz-e2e-avada-infobox.js');
const SLUG = 'faz-e2e-avada-live';
const MAPS = /maps\.googleapis\.com/;

const EDITOR_WINDOW = 'fb-edit=1';
const CANVAS = 'builder=true&builder_id=0123456789abcdef';

test.beforeAll(() => {
  resetDefaultBannerState();
  upsertPage(SLUG, 'FAZ E2E Avada Live', '<p>Page edited in Avada Live.</p>');
  fs.mkdirSync(MU_DIR, { recursive: true });
  // As in the real library: the API's global is read at load time.
  fs.writeFileSync(INFOBOX, 'window.InfoBox = function () {};\nInfoBox.prototype = new google.maps.OverlayView();\n');
  fs.writeFileSync(FIXTURE, `<?php
if ( ! function_exists( 'fusion_is_builder_frame' ) ) {
	function fusion_is_builder_frame() {
		return isset( $_GET['fb-edit'] );
	}
}
add_action( 'wp_enqueue_scripts', function () {
	if ( ! isset( $_GET['builder'] ) || 'true' !== $_GET['builder'] ) {
		return;
	}
	wp_enqueue_script( 'google-maps-api', 'https://maps.googleapis.com/maps/api/js?language=en&callback=awbMapInit', array(), null, true );
	wp_add_inline_script( 'google-maps-api', 'function awbMapInit() {}', 'before' );
	wp_enqueue_script( 'google-maps-infobox', WPMU_PLUGIN_URL . '/faz-e2e-avada-infobox.js', array(), '1', true );
}, 999 );
`);
  wpEval('faz_clear_banner_template_cache();');
});

test.afterAll(() => {
  fs.rmSync(FIXTURE, { force: true });
  fs.rmSync(INFOBOX, { force: true });
  wpEval(`$p = get_page_by_path( '${SLUG}' ); if ( $p ) { wp_delete_post( $p->ID, true ); }`);
});

/** Signs an editor in without the login form, which is not what is tested here. */
async function signIn(page: Page, baseURL: string): Promise<void> {
  const out = wpEval(
    "$u = get_user_by( 'login', '" + (process.env.WP_ADMIN_USER ?? 'admin') + "' ); $e = time() + 3600;" +
    ' $t = WP_Session_Tokens::get_instance( $u->ID )->create( $e );' +
    " echo LOGGED_IN_COOKIE . '=' . wp_generate_auth_cookie( $u->ID, $e, 'logged_in', $t );",
  ).trim().split('\n').pop() || '';
  const at = out.indexOf('=');
  await page.context().addCookies([{ name: out.slice(0, at), value: encodeURIComponent(out.slice(at + 1)), url: baseURL }]);
}

/** Serves the Maps API locally and records what the page asked for and threw. */
async function watch(page: Page): Promise<{ errors: string[]; maps: string[] }> {
  const seen = { errors: [] as string[], maps: [] as string[] };
  page.on('pageerror', (error) => seen.errors.push(String(error)));
  await page.route(MAPS, async (route) => {
    seen.maps.push(route.request().url());
    await route.fulfill({
      contentType: 'application/javascript',
      body: 'window.google = { maps: { OverlayView: function () {} } }; awbMapInit();',
    });
  });
  return seen;
}

test('the canvas iframe loads its libraries without errors', async ({ page, wpBaseURL }) => {
  await signIn(page, wpBaseURL);
  const seen = await watch(page);
  await page.goto(`${wpBaseURL}/${SLUG}/?${CANVAS}`, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('load');
  expect(seen.errors).toEqual([]);
  expect(seen.maps).toHaveLength(1);
  expect(await page.evaluate(() => typeof (window as unknown as { InfoBox?: unknown }).InfoBox)).toBe('function');
  await expect(page.locator('[data-faz-tag="notice"], .faz-consent-container')).toHaveCount(0);
});

test('the editor window carries nothing of the plugin', async ({ page, wpBaseURL }) => {
  await signIn(page, wpBaseURL);
  const response = await page.goto(`${wpBaseURL}/${SLUG}/?${EDITOR_WINDOW}`, { waitUntil: 'domcontentloaded' });
  expect(response!.status()).toBe(200);
  const html = await response!.text();
  expect(html).toContain('Page edited in Avada Live.');
  expect(html).not.toContain('faz-cookie-manager/frontend/js/script');
  expect(html).not.toContain('faz-consent-container');
});

test('a visitor who opens the canvas URL is still asked first', async ({ page, wpBaseURL }) => {
  await page.context().clearCookies();
  const seen = await watch(page);
  await page.goto(`${wpBaseURL}/${SLUG}/?${CANVAS}`, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('load');
  await expect(page.locator('script#google-maps-api-js')).toHaveAttribute('type', 'text/plain');
  expect(seen.maps).toEqual([]);
  await expect(page.locator('.faz-consent-container').first()).toBeVisible();
});
