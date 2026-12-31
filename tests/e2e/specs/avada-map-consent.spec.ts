/**
 * An Avada Google map shows the consent notice, and draws on Accept in every
 * generation of Avada's map code.
 *
 * Avada is commercial and cannot be in the repository. The fixture prints what
 * three versions print, copied from their source:
 *  - 5.x: the Google script, the info-box library, a map script that calls
 *    `google.maps` at once;
 *  - 7.11: the same, plus an empty callback attached to the Google script;
 *  - 7.17: the queue, and a map script that waits in it.
 * Avada's map plugin and info-box library are reduced to what decides the
 * outcome. Google is answered locally.
 */
import { test, expect } from '../fixtures/wp-fixture';
import { upsertPage, wpEval } from '../utils/wp-env';
import { resetDefaultBannerState } from '../utils/seed-defaults';
import * as fs from 'fs';
import * as path from 'path';

const MU_DIR = path.join(process.env.WP_PATH || '', 'wp-content/mu-plugins');
const FIXTURE = path.join(MU_DIR, 'faz-e2e-avada-map.php');
const FILES: Record<string, string> = {
  'infobox_packed.js': 'window.InfoBox=function(){};InfoBox.prototype=new google.maps.OverlayView();',
  'infobox_packed_queue.js': '!function(e){"undefined"!=typeof awbGoogleMaps?awbGoogleMaps.ready(e):e()}(function(){window.InfoBox=function(){};InfoBox.prototype=new google.maps.OverlayView();});',
  // As in Avada, a map already drawn is left alone.
  'fusion_maps.js': 'jQuery.fn.fusion_maps=function(){return this.each(function(){if(jQuery.data(this,"plugin_fusion_maps"))return;new google.maps.Map(this);new InfoBox();jQuery.data(this,"plugin_fusion_maps",{});this.setAttribute("data-drawn",String(Number(this.getAttribute("data-drawn")||0)+1));this.setAttribute("data-width-when-drawn",String(this.offsetWidth));});};',
};
const file = (name: string) => path.join(MU_DIR, `faz-e2e-avada-${name}`);
const SLUG = 'faz-e2e-avada-map';

test.beforeAll(() => {
  resetDefaultBannerState();
  upsertPage(SLUG, 'FAZ E2E Avada map', '[faz_e2e_avada_map]');
  fs.mkdirSync(MU_DIR, { recursive: true });
  for (const [name, code] of Object.entries(FILES)) fs.writeFileSync(file(name), `${code}\n`);
  fs.writeFileSync(FIXTURE, `<?php
function faz_e2e_avada_version() {
	return isset( $_GET['avada'] ) ? sanitize_key( $_GET['avada'] ) : '717';
}
// Before the page is built: a block theme renders the content ahead of
// wp_enqueue_scripts, which is where Avada registers these.
add_action( 'template_redirect', function () {
	if ( ! is_page( '${SLUG}' ) ) {
		return;
	}
	$version = faz_e2e_avada_version();
	$url     = 'https://maps.googleapis.com/maps/api/js?language=en' . array( '5' => '', '711' => '&callback=awbMapInit', '717' => '&loading=async&callback=awbMapInit' )[ $version ];
	wp_register_script( 'google-maps-api', $url, array(), '1', true );
	if ( '711' === $version ) {
		wp_add_inline_script( 'google-maps-api', 'function awbMapInit() {}', 'before' );
	} elseif ( '717' === $version ) {
		wp_add_inline_script( 'google-maps-api', <<<'JS'
window.awbGoogleMaps=window.awbGoogleMaps||{loaded:false,queue:[],ready:function(c){if(this.loaded){c();}else{this.queue.push(c);}}};function awbMapInit(){var c=false,f=window;awbGoogleMaps.loaded=true;while(awbGoogleMaps.queue.length){awbGoogleMaps.queue.shift()();}if(c){c.split(".").forEach(function(p){f=f&&f[p];});if("function"===typeof f){f();}}}
JS
		, 'before' );
	}
	wp_register_script( 'google-maps-infobox', WPMU_PLUGIN_URL . '/faz-e2e-avada-infobox_packed' . ( '717' === $version ? '_queue' : '' ) . '.js', array(), '1', true );
	wp_enqueue_script( 'faz-e2e-fusion-maps', WPMU_PLUGIN_URL . '/faz-e2e-avada-fusion_maps.js', array( 'jquery' ), '1', true );
} );
add_shortcode( 'faz_e2e_avada_map', function () {
	ob_start();
	wp_print_scripts( 'google-maps-api' );
	wp_print_scripts( 'google-maps-infobox' );
	?>
	<script type="text/javascript">
		var map_fusion_map_e2e1;
		var markers = [];
		function fusion_run_map_fusion_map_e2e1() {
			jQuery('#fusion_map_e2e1').fusion_maps({ addresses: [{"address":"Padova"}], zoom: 14 });
		}
		<?php if ( '717' === faz_e2e_avada_version() ) : ?>
		awbGoogleMaps.ready( function() {
			if ( 'complete' === document.readyState ) {
				fusion_run_map_fusion_map_e2e1();
			} else {
				window.addEventListener( 'load', fusion_run_map_fusion_map_e2e1 );
			}
		} );
		<?php else : ?>
		google.maps.event.addDomListener(window, 'load', fusion_run_map_fusion_map_e2e1);
		<?php endif; ?>
	</script>
	<div class="shortcode-map fusion-google-map" id="fusion_map_e2e1" style="height:300px;width:100%;"></div>
	<?php
	return ob_get_clean();
} );
`);
  wpEval('faz_clear_banner_template_cache();');
});

test.afterAll(() => {
  fs.rmSync(FIXTURE, { force: true });
  for (const name of Object.keys(FILES)) fs.rmSync(file(name), { force: true });
  wpEval(`$p = get_page_by_path( '${SLUG}' ); if ( $p ) { wp_delete_post( $p->ID, true ); }`);
});

for (const version of ['5', '711', '717']) {
  test(`Avada ${version}: a notice before consent, the map on Accept, no error`, async ({ page, wpBaseURL }) => {
    const errors: string[] = [];
    let requests = 0;
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.route(/maps\.googleapis\.com/, async (route) => {
      requests += 1;
      await route.fulfill({
        contentType: 'application/javascript',
        body: 'window.google={maps:{Map:function(){},OverlayView:function(){},event:{addDomListener:function(t,n,f){t.addEventListener(n,f);}}}};if(window.awbMapInit)awbMapInit();',
      });
    });
    const map = page.locator('#fusion_map_e2e1');
    const notice = page.locator('.faz-social-placeholder[data-faz-service="google-maps"]');

    await page.goto(`${wpBaseURL}/${SLUG}/?avada=${version}`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    // The case that failed: the visitor accepts after the load event.
    await page.waitForLoadState('load', { timeout: 90_000 });
    await expect(page.locator('html')).toHaveClass(/faz-ready/, { timeout: 60_000 });
    await expect(notice).toHaveCount(1);
    await expect(notice).toBeVisible();
    await expect(map).toBeHidden();
    expect({ requests, errors }).toEqual({ requests: 0, errors: [] });

    // Gone if the page is reloaded.
    await page.evaluate(() => { (window as unknown as { e2eSamePage?: number }).e2eSamePage = 1; });
    await notice.locator('[data-faz-accept]').click();
    await expect(map).toHaveAttribute('data-drawn', '1', { timeout: 60_000 });
    await expect(notice).toHaveCount(0);
    await expect(map).toBeVisible();
    // Drawn in a hidden box, a Google map comes out grey.
    expect(Number(await map.getAttribute('data-width-when-drawn'))).toBeGreaterThan(0);
    expect({ requests, errors }).toEqual({ requests: 1, errors: [] });
    expect(await page.evaluate(() => (window as unknown as { e2eSamePage?: number }).e2eSamePage)).toBe(1);
  });
}
