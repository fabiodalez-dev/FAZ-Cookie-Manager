import { expect, test } from '../fixtures/wp-fixture';
import type { Page } from '@playwright/test';
import { bustDetectionCache, removeSeededCookie, seedDetectedCookie, wpEval } from '../utils/wp-env';

/**
 * Per-service consent can be found (#252).
 *
 * The option is off by default and used to appear in one place only: a switch
 * in Settings → Banner Control, between the ad-blocker options. An administrator
 * looking at the category list had no way to learn it existed.
 *
 * Covered here, on the real admin pages:
 *   - with the option off and a recognised service on the site, the Cookies
 *     page says so, names the service and links to the setting;
 *   - the link lands on the "Consent granularity" card, which holds the
 *     per-service and per-cookie switches (and Banner Control no longer does);
 *   - turning the switch on there and saving persists it;
 *   - once it is on, the Cookies page hint is gone.
 */

const SEED = '_ga';

function perServiceStored(): string {
  return wpEval(
    `$s = get_option( 'faz_settings', array() ); echo empty( $s['banner_control']['per_service_consent'] ) ? 'off' : 'on';`,
  ).trim();
}

function setPerService(on: boolean): void {
  wpEval(
    `$s = get_option( 'faz_settings', array() ); if ( ! is_array( $s ) ) { $s = array(); }` +
      `if ( ! isset( $s['banner_control'] ) || ! is_array( $s['banner_control'] ) ) { $s['banner_control'] = array(); }` +
      `$s['banner_control']['per_service_consent'] = ${on ? 'true' : 'false'};` +
      `if ( ! ${on ? 'true' : 'false'} ) { $s['banner_control']['per_cookie_consent'] = false; }` +
      `update_option( 'faz_settings', $s );`,
  );
}

async function openCookies(page: Page): Promise<void> {
  await page.goto('/wp-admin/admin.php?page=faz-cookie-manager-cookies', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#faz-category-edit-table')).toBeVisible();
}

test.describe('Per-service consent is discoverable (#252)', () => {
  test.describe.configure({ mode: 'serial' });

  let originalSettings = '';

  test.beforeAll(() => {
    originalSettings = wpEval(`echo base64_encode( serialize( get_option( 'faz_settings', array() ) ) );`).trim();
    seedDetectedCookie(SEED);
    setPerService(false);
    bustDetectionCache();
  });

  test.afterAll(() => {
    if (originalSettings) {
      wpEval(`update_option( 'faz_settings', unserialize( base64_decode( '${originalSettings}' ) ) );`);
    }
    removeSeededCookie(SEED);
    bustDetectionCache();
  });

  test('with the option off, the Cookies page names the recognised service and links to the setting', async ({
    page,
    loginAsAdmin,
  }) => {
    await loginAsAdmin(page);
    await openCookies(page);

    const hint = page.locator('#faz-per-service-hint');
    await expect(hint, 'the hint sits in the Cookie Categories card').toBeVisible();
    await expect(hint).toContainText('Google Analytics');
    await expect(
      page.locator('.faz-card', { has: page.locator('#faz-category-edit-table') }).locator('#faz-per-service-hint'),
      'the hint is next to the category list, not elsewhere on the page',
    ).toHaveCount(1);

    const link = hint.locator('a');
    await expect(link).toHaveAttribute('href', /page=faz-cookie-manager-settings#faz-consent-granularity$/);

    await link.click();
    await expect(page).toHaveURL(/page=faz-cookie-manager-settings#faz-consent-granularity$/);
    const card = page.locator('#faz-consent-granularity');
    await expect(card).toBeVisible();
    await expect(card, 'the anchor scrolls the card into view').toBeInViewport();
  });

  test('the Consent granularity card holds the switches, saves, and the hint then disappears', async ({
    page,
    loginAsAdmin,
  }) => {
    await loginAsAdmin(page);
    await page.goto('/wp-admin/admin.php?page=faz-cookie-manager-settings', { waitUntil: 'domcontentloaded' });

    const card = page.locator('#faz-consent-granularity');
    const perService = card.locator('input[data-path="banner_control.per_service_consent"]');
    const perCookie = card.locator('input[data-path="banner_control.per_cookie_consent"]');
    await expect(perService, 'the per-service switch lives in the card').toHaveCount(1);
    await expect(perCookie, 'so does the per-cookie switch').toHaveCount(1);
    await expect(
      page.locator('input[data-path="banner_control.per_service_consent"]'),
      'and nowhere else on the page',
    ).toHaveCount(1);

    const bannerControl = page.locator('.faz-card', {
      has: page.locator('input[data-path="banner_control.adblock_resilience"]'),
    });
    await expect(
      bannerControl.locator('input[data-path="banner_control.per_service_consent"]'),
      'Banner Control no longer carries it under the ad-blocker options',
    ).toHaveCount(0);

    // The form is filled from the stored settings: off, and the per-cookie
    // group hidden behind it.
    await expect(perService).not.toBeChecked();
    const perCookieGroup = card.locator('[data-show-if="banner_control.per_service_consent"]');
    await expect(perCookieGroup).toBeHidden();

    await card.locator('label.faz-toggle:has(input[data-path="banner_control.per_service_consent"])').click();
    await expect(perService).toBeChecked();
    await expect(perCookieGroup, 'the per-cookie option appears once its parent is on').toBeVisible();

    const saved = page.waitForResponse(
      (response) => response.url().includes('faz/v1/settings') && response.request().method() !== 'GET',
    );
    await page.locator('#faz-settings-save').click();
    expect((await saved).status()).toBe(200);
    expect(perServiceStored(), 'the switch in its new card still saves the same setting').toBe('on');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(
      page.locator('#faz-consent-granularity input[data-path="banner_control.per_service_consent"]'),
      'and the saved state is shown after a reload',
    ).toBeChecked();

    await openCookies(page);
    await expect(
      page.locator('#faz-per-service-hint'),
      'with per-service consent on there is nothing left to point at',
    ).toHaveCount(0);
  });

  test('turning it off again brings the hint back', async ({ page, loginAsAdmin }) => {
    setPerService(false);
    await loginAsAdmin(page);
    await openCookies(page);
    await expect(page.locator('#faz-per-service-hint')).toBeVisible();
  });
});
