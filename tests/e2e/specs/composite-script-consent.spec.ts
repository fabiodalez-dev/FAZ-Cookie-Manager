/**
 * An enqueued script with inline "before" code is held whole, and Avada's map
 * draws on Accept without a reload.
 *
 * WordPress prints the inline code and the external script as one string. FAZ
 * held only the first <script> of it:
 *  - a script named by a rule on its handle loaded before consent;
 *  - on an Avada page the queue its maps wait in was held, so the map code ran
 *    at once, failed, and the map stayed empty after Accept.
 *
 * Avada is commercial and cannot be in the repository. The fixture prints what
 * Avada 7.17.3 prints: its queue verbatim, the Google Maps script, a library
 * and the map code that go through the queue. Google is answered locally.
 */
import { test, expect } from '../fixtures/wp-fixture';
import { upsertPage, wpEval } from '../utils/wp-env';
import { resetDefaultBannerState } from '../utils/seed-defaults';
import * as fs from 'fs';
import * as path from 'path';
import type { Page } from '@playwright/test';

const MU_DIR = path.join(process.env.WP_PATH || '', 'wp-content/mu-plugins');
const FIXTURE = path.join(MU_DIR, 'faz-e2e-composite-script.php');
const INFOBOX = path.join(MU_DIR, 'faz-e2e-composite-infobox.js');
const SLUG = 'faz-e2e-composite-script';

test.beforeAll(() => {
  resetDefaultBannerState();
  upsertPage(SLUG, 'FAZ E2E composite script', '<div id="e2e-map" class="fusion-google-map" style="height:200px"></div>');
  fs.mkdirSync(MU_DIR, { recursive: true });
  // A file, as in Avada: inline, its text would be judged as Google Maps code.
  fs.writeFileSync(INFOBOX, '!function(e){"undefined"!=typeof awbGoogleMaps?awbGoogleMaps.ready(e):e()}(function(){window.InfoBox=function(){};InfoBox.prototype=new google.maps.OverlayView();});\n');
  fs.writeFileSync(FIXTURE, `<?php
// The rule names the handle only: the URL says nothing about the script.
add_filter( 'faz_blocking_rules', function ( $map ) {
	$map['faz-e2e-pixel'] = 'marketing';
	return $map;
} );
add_action( 'wp_enqueue_scripts', function () {
	if ( ! is_page( '${SLUG}' ) ) {
		return;
	}
	wp_enqueue_script( 'faz-e2e-pixel', 'https://cdn.faz-e2e.example/p.js', array(), null, true );
	wp_add_inline_script( 'faz-e2e-pixel', 'window.e2ePixelBefore = 1;', 'before' );
	wp_enqueue_script( 'google-maps-api', 'https://maps.googleapis.com/maps/api/js?language=en&loading=async&callback=awbMapInit', array(), null, true );
	wp_add_inline_script( 'google-maps-api', <<<'JS'
window.awbGoogleMaps=window.awbGoogleMaps||{loaded:false,queue:[],ready:function(c){if(this.loaded){c();}else{this.queue.push(c);}}};function awbMapInit(){var c=false,f=window;awbGoogleMaps.loaded=true;while(awbGoogleMaps.queue.length){awbGoogleMaps.queue.shift()();}if(c){c.split(".").forEach(function(p){f=f&&f[p];});if("function"===typeof f){f();}}}
JS
	, 'before' );
	wp_enqueue_script( 'google-maps-infobox', WPMU_PLUGIN_URL . '/faz-e2e-composite-infobox.js', array( 'google-maps-api' ), '1', true );
}, 999 );
add_action( 'wp_print_footer_scripts', function () {
	if ( ! is_page( '${SLUG}' ) ) {
		return;
	}
	?>
	<script>awbGoogleMaps.ready( function() { new InfoBox(); document.getElementById( 'e2e-map' ).setAttribute( 'data-drawn', '1' ); } );</script>
	<?php
}, 99 );
`);
  wpEval('faz_clear_banner_template_cache();');
});

test.afterAll(() => {
  fs.rmSync(FIXTURE, { force: true });
  fs.rmSync(INFOBOX, { force: true });
  wpEval(`$p = get_page_by_path( '${SLUG}' ); if ( $p ) { wp_delete_post( $p->ID, true ); }`);
});

/** Opens the page as a new visitor, recording requests and errors. */
async function visit(page: Page, baseURL: string) {
  const seen = { errors: [] as string[], maps: 0, pixel: 0 };
  page.on('pageerror', (error) => seen.errors.push(String(error)));
  await page.route(/maps\.googleapis\.com/, async (route) => {
    seen.maps += 1;
    await route.fulfill({ contentType: 'application/javascript', body: 'window.google={maps:{OverlayView:function(){}}};awbMapInit();' });
  });
  await page.route(/cdn\.faz-e2e\.example/, async (route) => {
    seen.pixel += 1;
    await route.fulfill({ contentType: 'application/javascript', body: 'window.e2ePixelLoaded = window.e2ePixelBefore;' });
  });
  await page.goto(`${baseURL}/${SLUG}/`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await expect(page.locator('[data-faz-tag="accept-button"]').first()).toBeVisible();
  return seen;
}

test('before a choice neither script is requested and nothing fails', async ({ page, wpBaseURL }) => {
  const seen = await visit(page, wpBaseURL);
  await page.waitForLoadState('load');
  await expect(page.locator('script#faz-e2e-pixel-js')).toHaveAttribute('type', 'text/plain');
  await expect(page.locator('script#google-maps-api-js')).toHaveAttribute('type', 'text/plain');
  expect(seen).toEqual({ errors: [], maps: 0, pixel: 0 });
  expect(await page.evaluate(() => (window as unknown as { e2ePixelBefore?: number }).e2ePixelBefore)).toBeUndefined();
});

test('Accept loads both in order and draws the map without a reload', async ({ page, wpBaseURL }) => {
  const seen = await visit(page, wpBaseURL);
  // Gone if the page is reloaded.
  await page.evaluate(() => { (window as unknown as { e2eSamePage?: number }).e2eSamePage = 1; });
  await page.locator('[data-faz-tag="accept-button"]').first().click();
  await expect(page.locator('#e2e-map')).toHaveAttribute('data-drawn', '1', { timeout: 60_000 });
  await expect.poll(() => page.evaluate(() => (window as unknown as { e2ePixelLoaded?: number }).e2ePixelLoaded)).toBe(1);
  expect(seen).toEqual({ errors: [], maps: 1, pixel: 1 });
  expect(await page.evaluate(() => (window as unknown as { e2eSamePage?: number }).e2eSamePage)).toBe(1);
});
