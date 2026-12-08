/**
 * 1.40.0 — WP Maps: which map is a Google map, and which rule decides it.
 *
 * wpgmp-map-consent.spec.ts covers the feature itself (placeholder before
 * consent, map after Accept, nothing on Reject). This spec covers the fixes
 * that followed it, each on the markup WP Maps 5 prints and through the real
 * server-side blocker:
 *
 *  - 87d31ae0: a `wpgmp-map-provider-*` class applies only underneath its own
 *    container. A closed OpenStreetMap (Leaflet) container no longer makes the
 *    next standalone Google canvas a Leaflet one (the Google map showed with
 *    no consent notice), and a Google map nested in a Leaflet container no
 *    longer turns the Leaflet canvas after it into a Google one (the
 *    OpenStreetMap map was hidden behind a Google placeholder).
 *  - 9f443f04: a `</div>` written inside <noscript> closes nothing.
 *  - 281239b9: `class="wpgmp_map"` quoted inside another attribute's value
 *    (a tooltip keeping HTML in data-tip) does not make a div a map.
 *  - 7c8df3ad: a rule written on the Maps API handle (wpgmp-google-api)
 *    decides the map as it decides the API tag.
 *  - 4d6d1647: when a handle rule and a URL rule both match, the first one in
 *    map order decides, as for the API tag.
 */
import type { Browser, Page } from '@playwright/test';
import { test, expect } from '../fixtures/wp-fixture';
import { acquireSharedWordPressLock } from '../utils/shared-wordpress-lock';
import { restoreInTest, restoreSite, runTeardown } from '../utils/teardown';
import { wpEval } from '../utils/wp-env';

function lastLine(out: string): string {
  return out.trim().split('\n').pop() || '';
}

function createPage(title: string, html: string): { id: string; url: string } {
  const content = `<!-- wp:html -->${html}<!-- /wp:html -->`;
  const id = lastLine(wpEval(
    `kses_remove_filters();echo wp_insert_post(array('post_type'=>'page','post_status'=>'publish','post_title'=>${JSON.stringify(title)},` +
    `'post_content'=>${JSON.stringify(content).replace(/\$/g, '\\$')}));`,
  )).replace(/\D/g, '');
  if (!id) throw new Error(`could not create the page "${title}"`);
  return { id, url: lastLine(wpEval(`echo get_permalink(${id});`)) };
}

const canvas = (id: number) => `<div class="wpgmp_map " style="width:100%;height:200px" id="map${id}" data-map-id="${id}"></div>`;
const container = (provider: string | null, inner: string) =>
  `<div class="wpgmp_map_container${provider ? ` wpgmp-map-provider-${provider}` : ''}" data-plugin-version="5.0.3"><div class="wpgmp_map_parent">${inner}</div></div>`;

/** Google is never reached: the Maps API is answered by a stub. */
async function visitor(browser: Browser, consent?: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const ctx = await browser.newContext();
  await ctx.route(/^https:\/\/maps\.google(apis)?\.com\//, (route) =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: 'window.google={maps:{}};' }));
  if (consent) {
    const rev = parseInt(wpEval('echo faz_get_consent_revision();').trim(), 10) || 1;
    const host = new URL(process.env.WP_BASE_URL ?? 'http://127.0.0.1:9998').hostname;
    await ctx.addCookies([{
      name: 'fazcookie-consent',
      value: encodeURIComponent(`consentid:e2e-maps,consent:yes,action:yes,${consent},rev:${rev}`),
      domain: host, path: '/', sameSite: 'Lax',
    }]);
  }
  return { page: await ctx.newPage(), close: () => ctx.close() };
}

async function open(page: Page, url: string): Promise<void> {
  await page.goto(`${url}${url.includes('?') ? '&' : '?'}n=${Date.now()}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.documentElement.classList.contains('faz-ready'), undefined, { timeout: 10_000 });
}

const placeholders = (page: Page) => page.locator('[data-faz-service="google-maps"]').filter({ has: page.locator('[data-faz-accept]') });

test.describe('WP Maps: the provider of a map is read from its own container', () => {
  const pages: Record<string, { id: string; url: string }> = {};

  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    pages.closed = createPage('FAZ E2E WP Maps closed Leaflet container',
      container('leaflet', '<div>Filters</div>') + canvas(11));
    pages.nested = createPage('FAZ E2E WP Maps nested Google map',
      container('leaflet', container('google', canvas(12)) + '<span title="&lt;/div&gt;">Filters</span>' + canvas(13)));
    pages.noscript = createPage('FAZ E2E WP Maps noscript close',
      // The <noscript> sits directly in the container, ahead of the map parent: a
      // `</div>` counted there would close the container itself, not the parent.
      '<div class="wpgmp_map_container wpgmp-map-provider-leaflet" data-plugin-version="5.0.3">'
        + '<noscript><p></div></p></noscript>'
        + `<div class="wpgmp_map_parent">${canvas(14)}</div></div>`);
    pages.tooltip = createPage('FAZ E2E WP Maps class in an attribute',
      // The angle brackets are entity-encoded as a theme writes them: a raw '>' inside an
      // attribute is split by WordPress's own content filters (wptexturize) before FAZ
      // sees the page, which leaves the attribute unterminated in the served HTML.
      `<div id="faz-e2e-tooltip" style="height:40px" data-tip='&lt;div class="wpgmp_map"&gt;x&lt;/div&gt;'>Tooltip text</div>` + container('google', canvas(15)));
  });

  test.afterAll(async () => {
    await runTeardown([
      ['map pages', () => restoreSite(Object.values(pages).map((p) => `$delete_post( ${p.id} );`).join('\n'))],
    ]);
  });

  test('a standalone Google canvas after a closed Leaflet container gets the consent placeholder', async ({ browser }) => {
    const { page, close } = await visitor(browser);
    try {
      await open(page, pages.closed.url);
      await expect(placeholders(page), 'one Google Maps notice, for the canvas outside the Leaflet container').toHaveCount(1);
      await expect(page.locator('#map11')).toHaveAttribute('data-faz-category', /\S+/);
      await expect(page.locator('#map11'), 'the Google canvas waits behind the placeholder').toBeHidden();
    } finally {
      await close();
    }
  });

  test('a Google map nested in a Leaflet container does not hide the Leaflet canvas after it', async ({ browser }) => {
    const { page, close } = await visitor(browser);
    try {
      await open(page, pages.nested.url);
      await expect(placeholders(page), 'only the nested Google map is gated').toHaveCount(1);
      await expect(page.locator('#map12')).toHaveAttribute('data-faz-category', /\S+/);
      await expect(page.locator('#map13'), 'the OpenStreetMap canvas is not touched').not.toHaveAttribute('data-faz-category', /.*/);
      await expect(page.locator('#map13'), 'and is shown before consent').toBeVisible();
    } finally {
      await close();
    }
  });

  test('a </div> inside <noscript> does not end the Leaflet container around it', async ({ browser }) => {
    const { page, close } = await visitor(browser);
    try {
      await open(page, pages.noscript.url);
      await expect(placeholders(page), 'no Google placeholder on an OpenStreetMap-only page').toHaveCount(0);
      await expect(page.locator('#map14')).not.toHaveAttribute('data-faz-category', /.*/);
      await expect(page.locator('#map14')).toBeVisible();
    } finally {
      await close();
    }
  });

  test('a map class quoted inside another attribute does not turn a div into a map', async ({ browser }) => {
    const { page, close } = await visitor(browser);
    try {
      await open(page, pages.tooltip.url);
      await expect(placeholders(page), 'only the real Google map is gated').toHaveCount(1);
      await expect(page.locator('#faz-e2e-tooltip'), 'the tooltip div is left alone').toBeVisible();
      await expect(page.locator('#faz-e2e-tooltip')).not.toHaveAttribute('data-faz-category', /.*/);
      await expect(page.locator('#faz-e2e-tooltip'), 'its attribute is kept as written')
        .toHaveAttribute('data-tip', '<div class="wpgmp_map">x</div>');
      await expect(page.locator('#map15')).toHaveAttribute('data-faz-category', /\S+/);
    } finally {
      await close();
    }
  });
});

test.describe('WP Maps: the map follows the rules of its API script', () => {
  let googlePage: { id: string; url: string } | null = null;
  // null = not snapshotted: there is then nothing to put back.
  let prevSettings: string | null = null;
  const MU = 'faz-e2e-maps-rule-order.php';

  function restoreSettings(): void {
    if (prevSettings === null) return;
    restoreSite(`$restore_option( 'faz_settings', base64_decode( '${prevSettings}' ) ); $drop_option( 'faz_banner_template' ); $drop_transient( 'faz_cookie_scripts_map' );`);
  }

  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    googlePage = createPage('FAZ E2E WP Maps handle rule', container('google', canvas(21)));
    prevSettings = lastLine(wpEval(`echo "\\n".base64_encode(maybe_serialize(get_option('faz_settings')));`));
  });

  test.afterAll(async () => {
    await runTeardown([
      ['map page', () => { if (googlePage) restoreSite(`$delete_post( ${googlePage.id} );`); }],
      ['rule-order mu-plugin', () => restoreSite(`$remove_file( WPMU_PLUGIN_DIR . '/${MU}' );`)],
      ['faz_settings', restoreSettings],
    ]);
  });

  test('a custom rule on the API handle keeps the map behind its category when only that category is refused', async ({ browser }) => {
    // Settings → Script Blocking: wpgmp-google-api → Marketing. The visitor
    // accepted everything but Marketing, so the Maps API (judged on its handle)
    // stays blocked — and the map must wait with it, not show as an empty box.
    wpEval(`
      $s = get_option( 'faz_settings' ); if ( ! is_array( $s ) ) { $s = array(); }
      $s['script_blocking'] = isset( $s['script_blocking'] ) && is_array( $s['script_blocking'] ) ? $s['script_blocking'] : array();
      $rules = isset( $s['script_blocking']['custom_rules'] ) && is_array( $s['script_blocking']['custom_rules'] ) ? $s['script_blocking']['custom_rules'] : array();
      $rules[] = array( 'pattern' => 'wpgmp-google-api', 'category' => 'marketing' );
      $s['script_blocking']['custom_rules'] = $rules;
      update_option( 'faz_settings', $s );
      delete_transient( 'faz_cookie_scripts_map' );
    `);
    const { page, close } = await visitor(browser, 'necessary:yes,functional:yes,analytics:yes,performance:yes,uncategorized:yes,marketing:no');
    try {
      await open(page, googlePage!.url);
      await expect(page.locator('#map21'), 'the map is parked under the handle rule category').toHaveAttribute('data-faz-category', 'marketing');
      await expect(page.locator('#map21')).toBeHidden();
      await expect(placeholders(page).locator('[data-faz-accept]'), 'the notice asks for Marketing').toHaveAttribute('data-faz-accept', 'marketing');
    } finally {
      await close();
      await restoreInTest('faz_settings', restoreSettings);
    }
  });

  test('with a handle rule ahead of the URL rule and both refused, the first rule in map order decides', async ({ browser }) => {
    // A developer rule (faz_blocking_rules) put in front of the catalogue's
    // maps.google.com → Functional. The API tag takes the first match, so the
    // map must too: otherwise accepting one category releases only half of it.
    wpEval(`
      $code = '<?php add_filter( "faz_blocking_rules", static function ( $map ) { return array( "wpgmp-google-api" => "marketing" ) + (array) $map; } );';
      if ( ! is_dir( WPMU_PLUGIN_DIR ) ) { wp_mkdir_p( WPMU_PLUGIN_DIR ); }
      file_put_contents( WPMU_PLUGIN_DIR . '/${MU}', $code );
      delete_transient( 'faz_cookie_scripts_map' );
    `);
    const { page, close } = await visitor(browser);
    try {
      await open(page, googlePage!.url);
      await expect(page.locator('#map21')).toHaveAttribute('data-faz-category', 'marketing');
      await expect(placeholders(page).locator('[data-faz-accept]')).toHaveAttribute('data-faz-accept', 'marketing');
    } finally {
      await close();
      await restoreInTest(MU, () => restoreSite(`$remove_file( WPMU_PLUGIN_DIR . '/${MU}' ); $drop_transient( 'faz_cookie_scripts_map' );`));
    }
  });
});
