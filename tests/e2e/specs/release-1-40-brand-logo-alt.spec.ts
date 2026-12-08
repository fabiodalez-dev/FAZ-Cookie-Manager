/**
 * 1.40.0 — the banner's brand logo takes its alt text from the Media Library (#404).
 *
 * The template printed alt="Brand logo" on every site, so a screen reader
 * announced a generic name next to the heading (WCAG 1.1.1).
 *
 *  - 78ca1b21: the logo's alt is the attachment's own alt text; an external
 *    URL keeps "Brand logo".
 *  - fb9c2887: an alt edited on the attachment edit screen (post.php, where
 *    the admin modules are not loaded) reaches the banner on the next view.
 *  - d6261568: that edit also asks the page-cache adapters to purge
 *    (faz_purge_page_cache), but only for the image a banner shows as its logo.
 *  - c7d07438: the logo of a disabled, non-default banner, which is never
 *    rendered, does not count.
 *
 * The purge is observed with a throwaway mu-plugin that counts the action.
 */
import type { Browser, Page } from '@playwright/test';
import { test, expect } from '../fixtures/wp-fixture';
import { resetBaseline } from '../utils/seed-defaults';
import { acquireSharedWordPressLock } from '../utils/shared-wordpress-lock';
import { restoreSite, runTeardown } from '../utils/teardown';
import { wp, wpEval } from '../utils/wp-env';

const WP_PATH = process.env.WP_PATH || '';
const IMAGE = `${WP_PATH}/wp-content/plugins/faz-cookie-manager/frontend/images/cookie.png`;
const PROBE = 'faz-e2e-purge-probe.php';
const LOGO_ALT = 'Acme Coffee Roasters logo';
const OTHER_ALT = 'Barista at work';

let logoId = 0;
let otherId = 0;
let logoUrl = '';
let otherUrl = '';
/** Base64 of the default banner's settings; null = not snapshotted. */
let bannerSettings: string | null = null;

function lastLine(out: string): string {
  return out.trim().split('\n').pop() || '';
}

const clearBannerCaches = `
  \\FazCookie\\Admin\\Modules\\Banners\\Includes\\Controller::get_instance()->delete_cache();
  delete_option( 'faz_banner_template' );
  if ( function_exists( 'faz_clear_banner_template_cache' ) ) { faz_clear_banner_template_cache(); }
`;

/** Puts the default banner back as it was and drops the second banner. */
function restoreBanner(): void {
  if (!bannerSettings) return;
  restoreSite(`
    $check( 'banner settings', $wpdb->update( $wpdb->prefix . 'faz_banners', array( 'settings' => base64_decode( '${bannerSettings}' ) ), array( 'banner_default' => 1 ) ) );
    $check( 'disabled banner', $wpdb->delete( $wpdb->prefix . 'faz_banners', array( 'slug' => 'faz-e2e-disabled-logo' ) ) );
    $drop_option( 'faz_banner_template' );
    ${clearBannerCaches}
  `, 'default banner settings and the disabled banner');
}

/** Shows the default banner's logo with the given URL. */
function setLogo(url: string) {
  wpEval(`
    global $wpdb;
    $t = $wpdb->prefix . 'faz_banners';
    $s = json_decode( $wpdb->get_var( "SELECT settings FROM {$t} WHERE banner_default = 1" ), true );
    $s['config']['notice']['elements']['brandLogo']['status'] = true;
    $s['config']['notice']['elements']['brandLogo']['meta']['url'] = ${JSON.stringify(url)};
    $wpdb->update( $t, array( 'settings' => wp_json_encode( $s ) ), array( 'banner_default' => 1 ) );
    ${clearBannerCaches}
  `);
}

function importImage(alt: string): number {
  const raw = wp(['media', 'import', IMAGE, `--alt=${alt}`, '--porcelain', `--user=${process.env.WP_ADMIN_USER || 'admin'}`], { allowRetry: false }).trim();
  const id = Number(lastLine(raw));
  if (!id) throw new Error(`media import failed: ${raw}`);
  return id;
}

function purgeCount(): number {
  return Number(lastLine(wpEval(`echo (int) get_option( 'faz_e2e_purge_count', 0 );`))) || 0;
}

async function bannerLogoAlt(browser: Browser): Promise<string | null> {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.goto(`/?n=${Date.now()}`, { waitUntil: 'domcontentloaded' });
    const logo = page.locator('.faz-consent-container .faz-custom-brand-logo').first();
    await expect(logo).toBeVisible({ timeout: 15_000 });
    return await logo.getAttribute('alt');
  } finally {
    await context.close();
  }
}

/** Saves a new alt text from the attachment edit screen, as an editor does. */
async function editAltOnAttachmentScreen(page: Page, id: number, alt: string) {
  await page.goto(`/wp-admin/post.php?post=${id}&action=edit`, { waitUntil: 'domcontentloaded' });
  const field = page.locator('#attachment_alt');
  await expect(field).toBeVisible();
  await field.fill(alt);
  await Promise.all([
    page.waitForURL(/message=\d+/, { waitUntil: 'domcontentloaded' }),
    page.locator('#publish').click(),
  ]);
  await expect(page.locator('#attachment_alt')).toHaveValue(alt);
}

test.describe('brand logo alt text from the Media Library (#404)', () => {
  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    resetBaseline();
    bannerSettings = lastLine(wpEval(`
      global $wpdb;
      echo "\\n" . base64_encode( (string) $wpdb->get_var( "SELECT settings FROM {$wpdb->prefix}faz_banners WHERE banner_default = 1" ) );
    `));
    expect(bannerSettings, 'the default banner has settings to put back').not.toBe('');
    wpEval(`
      $code = '<?php add_action( "faz_purge_page_cache", static function () { update_option( "faz_e2e_purge_count", (int) get_option( "faz_e2e_purge_count", 0 ) + 1, false ); } );';
      if ( ! is_dir( WPMU_PLUGIN_DIR ) ) { wp_mkdir_p( WPMU_PLUGIN_DIR ); }
      file_put_contents( WPMU_PLUGIN_DIR . '/${PROBE}', $code );
    `);
    logoId = importImage(LOGO_ALT);
    otherId = importImage(OTHER_ALT);
    logoUrl = lastLine(wpEval(`echo wp_get_attachment_url( ${logoId} );`));
    otherUrl = lastLine(wpEval(`echo wp_get_attachment_url( ${otherId} );`));
  });

  test.beforeEach(restoreBanner);

  test.afterAll(async () => {
    await runTeardown([
      ['banner', restoreBanner],
      ['purge probe', () => restoreSite(`
        $remove_file( WPMU_PLUGIN_DIR . '/${PROBE}' );
        $drop_option( 'faz_e2e_purge_count' );
      `)],
      ['images', () => restoreSite(`
        foreach ( array( ${logoId}, ${otherId} ) as $id ) { if ( $id > 0 ) { $delete_post( $id ); } }
      `)],
    ]);
  });

  test('the logo carries the alt text of its Media Library image', async ({ browser }) => {
    setLogo(logoUrl);
    expect(await bannerLogoAlt(browser)).toBe(LOGO_ALT);
    // Control: a URL that is not a Media Library image keeps the generic text.
    setLogo(`${new URL(logoUrl).origin}/wp-content/plugins/faz-cookie-manager/frontend/images/cookie.png`);
    expect(await bannerLogoAlt(browser)).toBe('Brand logo');
  });

  test('an alt saved on the attachment edit screen shows on the banner at the next view', async ({ page, browser, loginAsAdmin }) => {
    setLogo(logoUrl);
    expect(await bannerLogoAlt(browser), 'the cached template holds the first alt').toBe(LOGO_ALT);

    await loginAsAdmin(page);
    const edited = `${LOGO_ALT} (edited ${Date.now()})`;
    await editAltOnAttachmentScreen(page, logoId, edited);

    expect(await bannerLogoAlt(browser), 'the banner was rebuilt with the new alt').toBe(edited);
  });

  test('an alt edited on the image the banner shows as its logo purges cached pages', async ({ page, loginAsAdmin }) => {
    setLogo(logoUrl);
    await loginAsAdmin(page);
    wpEval(`update_option( 'faz_e2e_purge_count', 0, false );`);
    await editAltOnAttachmentScreen(page, logoId, `${LOGO_ALT} (purge ${Date.now()})`);
    expect(purgeCount(), 'the page cache was asked to purge').toBeGreaterThanOrEqual(1);
  });

  test('an alt edited on an image no banner shows does not purge the page cache', async ({ page, loginAsAdmin }) => {
    setLogo(logoUrl);
    await loginAsAdmin(page);
    wpEval(`update_option( 'faz_e2e_purge_count', 0, false );`);
    await editAltOnAttachmentScreen(page, otherId, `${OTHER_ALT} ${Date.now()}`);
    expect(purgeCount(), 'editing an image no banner shows leaves the page cache alone').toBe(0);
    // Control in the same session: the purge does happen for the logo, so the
    // zero above is the image being told apart, not a purge that never runs.
    await editAltOnAttachmentScreen(page, logoId, `${LOGO_ALT} (control ${Date.now()})`);
    expect(purgeCount(), 'editing the logo image does purge').toBeGreaterThanOrEqual(1);
  });

  test('the logo of a disabled, non-default banner does not count as shown', async ({ page, loginAsAdmin }) => {
    setLogo(logoUrl);
    // A second banner, switched off and not the default, whose logo is the
    // other image. It is never rendered, so editing that image's alt must not
    // empty the page cache.
    const inserted = lastLine(wpEval(`
      global $wpdb;
      $t = $wpdb->prefix . 'faz_banners';
      $row = $wpdb->get_row( "SELECT * FROM {$t} WHERE banner_default = 1", ARRAY_A );
      unset( $row['banner_id'] );
      $s = json_decode( $row['settings'], true );
      $s['config']['notice']['elements']['brandLogo']['status'] = true;
      $s['config']['notice']['elements']['brandLogo']['meta']['url'] = ${JSON.stringify(otherUrl)};
      $row['settings'] = wp_json_encode( $s );
      $row['name'] = 'FAZ E2E disabled logo banner';
      $row['slug'] = 'faz-e2e-disabled-logo';
      $row['status'] = 0;
      $row['banner_default'] = 0;
      $inserted = $wpdb->insert( $t, $row );
      ${clearBannerCaches}
      echo "\\n" . (int) $inserted;
    `));
    expect(inserted, 'the disabled banner is on the site').toBe('1');
    await loginAsAdmin(page);
    wpEval(`update_option( 'faz_e2e_purge_count', 0, false );`);
    await editAltOnAttachmentScreen(page, otherId, `${OTHER_ALT} ${Date.now()}`);
    expect(purgeCount()).toBe(0);
  });
});
