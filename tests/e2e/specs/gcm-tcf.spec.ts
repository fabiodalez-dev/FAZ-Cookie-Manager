import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/wp-fixture';
import { clickFirstVisible } from '../utils/ui';
import { wpEval } from '../utils/wp-env';
import { resetBaseline } from '../utils/seed-defaults';
import { acquireSharedWordPressLock, releaseSharedWordPressLock } from '../utils/shared-wordpress-lock';

type GcmLayerEntry = [string, unknown?, unknown?];
type GcmScenario = {
  name: string;
  choose: (page: Page) => Promise<void>;
  expected: Record<string, string>;
  npa: number[];
  addtl: string;
};

let lockHeld = false;

function parseCookieConsentTcString(tcString: string | undefined | null): { created: number; lastUpdated: number } | null {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const core = (tcString || '').split('.')[0];
  if (!core) {
    return null;
  }

  const bits: number[] = [];
  for (const ch of core) {
    const value = chars.indexOf(ch);
    if (value === -1) {
      return null;
    }
    for (let bit = 5; bit >= 0; bit -= 1) {
      bits.push((value >> bit) & 1);
    }
  }

  const readBits = (offset: number, length: number): number => {
    let value = 0;
    for (let i = 0; i < length; i += 1) {
      value = (value * 2) + (bits[offset + i] || 0);
    }
    return value;
  };

  return {
    created: readBits(6, 36),
    lastUpdated: readBits(42, 36),
  };
}

async function readGcmLayer(page: Page) {
  return page.evaluate(() => {
    const normalize = (entry: unknown): unknown[] | null => {
      if (!entry) {
        return null;
      }
      try {
        if (typeof (entry as { length?: unknown }).length === 'number') {
          return Array.prototype.slice.call(entry);
        }
      } catch {
        // Ignore and fall through to the object shape below.
      }
      if (Array.isArray(entry)) {
        return entry;
      }
      if (typeof entry === 'object' && Object.prototype.hasOwnProperty.call(entry, '0')) {
        const e = entry as Record<number, unknown>;
        return [e[0], e[1], e[2]].filter((value) => typeof value !== 'undefined');
      }
      return null;
    };

    const dlName =
      (window.fazSettings && typeof window.fazSettings.dataLayerName === 'string'
        ? window.fazSettings.dataLayerName
        : '') || 'dataLayer';
    const layer = ((window as Record<string, unknown>)[dlName] || []) as unknown[];
    const relevant = layer
      .map(normalize)
      .filter((entry): entry is GcmLayerEntry => Array.isArray(entry) && (entry[0] === 'consent' || entry[0] === 'set'));

    return {
      relevant,
      defaults: relevant.filter((entry) => entry[0] === 'consent' && entry[1] === 'default'),
      updates: relevant.filter((entry) => entry[0] === 'consent' && entry[1] === 'update'),
      npaSets: relevant
        .filter((entry) => entry[0] === 'set' && entry[1] && typeof entry[1] === 'object' && Object.prototype.hasOwnProperty.call(entry[1], 'npa'))
        .map((entry) => (entry[1] as { npa: number }).npa),
      addtlConsent: relevant
        .filter((entry) => entry[0] === 'set' && entry[1] === 'addtl_consent')
        .map((entry) => entry[2]),
      decodedConsent: decodeURIComponent((document.cookie.match(/(?:^|; )fazcookie-consent=([^;]+)/) || [,''])[1] || ''),
      bannerVisible: Array.from(document.querySelectorAll('#faz-consent,.faz-consent-container,.faz-modal')).some((el) => {
        const style = window.getComputedStyle(el);
        return !!(el as HTMLElement).offsetWidth || !!(el as HTMLElement).offsetHeight || el.getClientRects().length > 0
          ? style.display !== 'none' && style.visibility !== 'hidden'
          : false;
      }),
    };
  });
}

function expectBaselineDefault(layer: Awaited<ReturnType<typeof readGcmLayer>>) {
  expect(layer.defaults).toHaveLength(1);
  const defaults = layer.defaults[0][2] as Record<string, unknown>;
  expect(defaults).toMatchObject({
    ad_storage: 'denied',
    analytics_storage: 'denied',
    functionality_storage: 'denied',
    personalization_storage: 'denied',
    security_storage: 'granted',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    wait_for_update: 500,
  });
  for (const key of ['ad_storage', 'analytics_storage', 'functionality_storage', 'personalization_storage', 'ad_user_data', 'ad_personalization']) {
    expect(defaults[key], `consent default must not grant ${key}`).not.toBe('granted');
  }
}

function expectConsentUpdate(layer: Awaited<ReturnType<typeof readGcmLayer>>, expected: Record<string, string>) {
  expect(layer.defaults).toHaveLength(1);
  expectBaselineDefault(layer);
  expect(layer.updates.length).toBeGreaterThanOrEqual(1);
  const update = layer.updates[layer.updates.length - 1][2] as Record<string, unknown>;
  expect(update).toMatchObject(expected);
  expect(update).not.toHaveProperty('wait_for_update');
}

function snapshotGcmSettings(): string {
  const raw = wpEval(`
    $sentinel = new stdClass();
    $value = get_option( 'faz_gcm_settings', $sentinel );
    echo wp_json_encode( array(
      'exists' => $value !== $sentinel,
      'value'  => $value !== $sentinel ? $value : array(),
    ) );
  `).trim();
  return Buffer.from(raw, 'utf8').toString('base64');
}

function configureGcm(): void {
  wpEval(`
    $settings = array(
      'status' => true,
      'default_settings' => array(
        array(
          'ad_storage' => 'denied',
          'analytics_storage' => 'denied',
          'ad_user_data' => 'denied',
          'ad_personalization' => 'denied',
          'functionality_storage' => 'denied',
          'personalization_storage' => 'denied',
          'security_storage' => 'granted',
          'analytics' => 'denied',
          'marketing' => 'denied',
          'functional' => 'denied',
          'necessary' => 'granted',
          'regions' => 'All',
        ),
      ),
      'wait_for_update' => 500,
      'url_passthrough' => true,
      'ads_data_redaction' => true,
      'gacm_enabled' => true,
      'gacm_provider_ids' => '89,91,128',
      'non_personalized_ads_fallback' => true,
    );
    update_option( 'faz_gcm_settings', $settings, false );
    wp_cache_delete( 'faz_gcm_settings', 'options' );
    if ( class_exists( '\\FazCookie\\Includes\\Cache' ) ) {
      \\FazCookie\\Includes\\Cache::invalidate_cache_group( 'settings' );
    }
    // Admin modules are deferred outside FAZ/REST requests. Load them before
    // mirroring GCM_Settings::update(), otherwise active page-cache adapters
    // never see the settings hook in this WP-CLI process.
    do_action( 'rest_api_init' );
    do_action( 'faz_after_update_settings', $settings );
  `);
}

function restoreGcmSettings(snapshotB64: string): void {
  wpEval(`
    $snapshot = json_decode( base64_decode( '${snapshotB64}' ), true );
    if ( ! empty( $snapshot['exists'] ) ) {
      $settings = is_array( $snapshot['value'] ) ? $snapshot['value'] : array();
      update_option( 'faz_gcm_settings', $settings, false );
    } else {
      $settings = array();
      delete_option( 'faz_gcm_settings' );
    }
    wp_cache_delete( 'faz_gcm_settings', 'options' );
    if ( class_exists( '\\FazCookie\\Includes\\Cache' ) ) {
      \\FazCookie\\Includes\\Cache::invalidate_cache_group( 'settings' );
    }
    do_action( 'rest_api_init' );
    do_action( 'faz_after_update_settings', $settings );
  `);
}

test.describe('GCM and IAB TCF behavior', () => {
  test.describe.configure({ mode: 'serial' });

  // Start from a clean banner + GCM baseline regardless of what earlier specs
  // in the serial run left behind (a prior GCM spec's enabled config, a banner
  // flipped to classic/ccpa, etc.), so these tests aren't hostage to run order.
  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    lockHeld = true;
    resetBaseline();
  });

  test.afterAll(() => {
    if (lockHeld) {
      releaseSharedWordPressLock();
      lockHeld = false;
    }
  });

  test('GCM default consent is denied when feature is enabled', async ({ page }) => {
    const gcmSettingsSnapshot = snapshotGcmSettings();

    try {
      // Prime any active page cache with the shipped GCM-off baseline. The
      // subsequent settings notification must evict this exact HTML; otherwise
      // a retry on a cold cache could hide the integration regression.
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      const gcmInitiallyActive = await page.evaluate(() => (
        typeof (window as Record<string, unknown>)._fazGcm === 'object' &&
        (window as Record<string, unknown>)._fazGcm !== null
      ));
      expect(gcmInitiallyActive, 'the baseline page must have FAZ GCM disabled').toBe(false);

      configureGcm();
      await page.reload({ waitUntil: 'domcontentloaded' });

      const gcm = await page.evaluate(() => {
        // Resolve dataLayer name: plugin may use a custom name via fazSettings.
        const dlName =
          (window.fazSettings && typeof window.fazSettings.dataLayerName === 'string'
            ? window.fazSettings.dataLayerName
            : '') || 'dataLayer';
        const dl = (window as Record<string, unknown>)[dlName];

        // Use _fazGcm as the authoritative FAZ-specific GCM indicator.
        // Generic signals (gtag, dataLayer, google_tag_data) are unreliable
        // because other plugins (e.g. GTM4WP) create window.dataLayer
        // independently, causing false-positive active detection even when
        // FAZ's GCM module is disabled.
        const active =
          typeof (window as Record<string, unknown>)._fazGcm === 'object' &&
          (window as Record<string, unknown>)._fazGcm !== null;
        if (!active) {
          return { active: false, defaults: null };
        }

        const entries = [...((dl as unknown[]) || [])];
        // dataLayer entries from gtag() are Arguments objects (not real arrays),
        // so we use bracket notation instead of Array.isArray().
        const found = entries.find((entry: unknown) => {
          if (!entry || typeof entry !== 'object') {
            return false;
          }
          const e = entry as Record<number, unknown>;
          return e[0] === 'consent' && e[1] === 'default';
        });

        return {
          active: true,
          defaults: found ? (found as Record<number, unknown>)[2] as Record<string, string> : null,
        };
      });

      expect(gcm.active, 'the test fixture must enable FAZ GCM').toBe(true);
      expect(gcm.defaults).toBeTruthy();
      expect(gcm.defaults?.ad_storage).toBe('denied');
      expect(gcm.defaults?.analytics_storage).toBe('denied');
    } finally {
      restoreGcmSettings(gcmSettingsSnapshot);
    }
  });

  test('GCM restores stored consent with consent update, never a second default (#149)', async ({ browser, wpBaseURL }) => {
    const gcmSettingsSnapshot = snapshotGcmSettings();
    const fazSettingsSnapshot = Buffer.from(wpEval(`
      echo wp_json_encode( array(
        'exists' => false !== get_option( 'faz_settings', false ),
        'value'  => get_option( 'faz_settings', array() ),
      ) );
    `).trim(), 'utf8').toString('base64');
    let activeConsentRevision = 2;

    const scenarios: GcmScenario[] = [
      {
        name: 'accept-all',
        choose: async (page) => {
          await page.getByRole('button', { name: /Accept All/i }).click();
        },
        expected: {
          ad_storage: 'granted',
          analytics_storage: 'granted',
          functionality_storage: 'granted',
          personalization_storage: 'granted',
          security_storage: 'granted',
          ad_user_data: 'granted',
          ad_personalization: 'granted',
        },
        npa: [1, 0],
        addtl: '1~89.91.128',
      },
      {
        name: 'reject-all',
        choose: async (page) => {
          await page.getByRole('button', { name: /Reject All/i }).click();
        },
        expected: {
          ad_storage: 'denied',
          analytics_storage: 'denied',
          functionality_storage: 'denied',
          personalization_storage: 'denied',
          security_storage: 'granted',
          ad_user_data: 'denied',
          ad_personalization: 'denied',
        },
        npa: [1],
        addtl: '1~',
      },
      {
        name: 'custom-marketing-only',
        choose: async (page) => {
          await page.getByRole('button', { name: /Customize/i }).click();
          await page.locator('#fazSwitchmarketing').evaluate((el: HTMLInputElement) => {
            el.checked = true;
            el.dispatchEvent(new Event('change', { bubbles: true }));
          });
          await page.getByRole('button', { name: /Save My Preferences/i }).click();
        },
        expected: {
          ad_storage: 'granted',
          analytics_storage: 'denied',
          functionality_storage: 'denied',
          personalization_storage: 'denied',
          security_storage: 'granted',
          ad_user_data: 'granted',
          ad_personalization: 'granted',
        },
        npa: [1, 0],
        addtl: '1~89.91.128',
      },
      {
        name: 'custom-performance-only',
        choose: async (page) => {
          await page.getByRole('button', { name: /Customize/i }).click();
          await page.locator('#fazSwitchperformance').evaluate((el: HTMLInputElement) => {
            el.checked = true;
            el.dispatchEvent(new Event('change', { bubbles: true }));
          });
          await page.getByRole('button', { name: /Save My Preferences/i }).click();
        },
        expected: {
          ad_storage: 'denied',
          analytics_storage: 'granted',
          functionality_storage: 'denied',
          personalization_storage: 'denied',
          security_storage: 'granted',
          ad_user_data: 'denied',
          ad_personalization: 'denied',
        },
        npa: [1],
        addtl: '1~',
      },
    ];

    const assertScenario = async (scenario: typeof scenarios[number]) => {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      const initial = await readGcmLayer(page);
      expectBaselineDefault(initial);
      expect(initial.updates).toHaveLength(0);
      expect(initial.npaSets).toContain(1);
      expect(initial.addtlConsent).toContain('1~');

      await scenario.choose(page);
      await page.waitForFunction(() => document.cookie.includes('fazcookie-consent='));
      const afterChoice = await readGcmLayer(page);
      expectConsentUpdate(afterChoice, scenario.expected);
      expect(afterChoice.npaSets).toEqual(expect.arrayContaining(scenario.npa));
      expect(afterChoice.addtlConsent).toContain(scenario.addtl);

      const cookies = await context.cookies();
      await context.close();

      const returningContext = await browser.newContext();
      await returningContext.addCookies(cookies.filter((cookie) => cookie.name === 'fazcookie-consent'));
      const returningPage = await returningContext.newPage();
      await returningPage.goto('/', { waitUntil: 'domcontentloaded' });
      const returning = await readGcmLayer(returningPage);
      expect(returning.updates, `${scenario.name}: returning visitor must emit exactly one consent update`).toHaveLength(1);
      expectConsentUpdate(returning, scenario.expected);
      expect(returning.npaSets).toEqual(expect.arrayContaining(scenario.npa));
      expect(returning.addtlConsent).toContain(scenario.addtl);
      await returningContext.close();
    };

    try {
      configureGcm();
      activeConsentRevision = Number(wpEval(`
        $settings = get_option( 'faz_settings', array() );
        $settings = is_array( $settings ) ? $settings : array();
        $settings['general'] = isset( $settings['general'] ) && is_array( $settings['general'] )
          ? $settings['general']
          : array();
        $current = max( 1, absint( $settings['general']['consent_revision'] ?? 1 ) );
        $settings['general']['consent_revision'] = max( 2, $current + 1 );
        update_option( 'faz_settings', $settings, false );
        wp_cache_delete( 'faz_settings', 'options' );
        if ( class_exists( '\\FazCookie\\Includes\\Cache' ) ) {
          \\FazCookie\\Includes\\Cache::invalidate_cache_group( 'settings' );
        }
        do_action( 'rest_api_init' );
        do_action( 'faz_after_update_settings', $settings );
        echo (int) $settings['general']['consent_revision'];
      `).trim());
      expect(activeConsentRevision).toBeGreaterThan(1);

      for (const scenario of scenarios) {
        await assertScenario(scenario);
      }

      const staleContext = await browser.newContext();
      await staleContext.addCookies([
        {
          name: 'fazcookie-consent',
          value: encodeURIComponent(`consentid:stale,consent:yes,action:yes,necessary:yes,functional:yes,analytics:yes,performance:yes,uncategorized:yes,marketing:yes,rev:${activeConsentRevision - 1}`),
          domain: new URL(wpBaseURL).hostname,
          path: '/',
          sameSite: 'Lax',
        },
      ]);
      const stalePage = await staleContext.newPage();
      await stalePage.goto('/', { waitUntil: 'domcontentloaded' });
      const stale = await readGcmLayer(stalePage);
      expectBaselineDefault(stale);
      expect(stale.updates, 'stale consent cookie must not be restored with consent update').toHaveLength(0);
      expect(stale.npaSets).toContain(1);
      expect(stale.addtlConsent).toContain('1~');
      expect(stale.bannerVisible).toBe(true);
      await staleContext.close();
    } finally {
      restoreGcmSettings(gcmSettingsSnapshot);
      wpEval(`
        $snapshot = json_decode( base64_decode( '${fazSettingsSnapshot}' ), true );
        if ( is_array( $snapshot ) && ! empty( $snapshot['exists'] ) ) {
          $settings = is_array( $snapshot['value'] ) ? $snapshot['value'] : array();
          update_option( 'faz_settings', $settings, false );
        } else {
          $settings = array();
          delete_option( 'faz_settings' );
        }
        wp_cache_delete( 'faz_settings', 'options' );
        if ( class_exists( '\\FazCookie\\Includes\\Cache' ) ) {
          \\FazCookie\\Includes\\Cache::invalidate_cache_group( 'settings' );
        }
        do_action( 'rest_api_init' );
        do_action( 'faz_after_update_settings', $settings );
      `);
    }
  });

  test('TCF API responds when enabled', async ({ page }) => {
    const original = wpEval(`echo wp_json_encode(get_option('faz_settings', array()));`);
    const encoded = Buffer.from(original).toString('base64');
    try {
      wpEval(`
        $s = get_option('faz_settings', array());
        $s['iab']['enabled'] = true;
        $s['iab']['cmp_id'] = 123;
        update_option('faz_settings', $s);
        delete_option('faz_banner_template');
        do_action('rest_api_init');
        do_action('faz_after_update_settings', $s);
      `);
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const tcf = await page.evaluate(async () => {
      if (typeof window.__tcfapi !== 'function') {
        return { available: false };
      }

      const ping = await new Promise((resolve) => {
        window.__tcfapi('ping', 2, (data) => resolve(data));
      });

      return {
        available: true,
        ping,
      };
    });

    expect(tcf.available, 'TCF was explicitly enabled for this test').toBe(true);

    expect(tcf.ping).toBeTruthy();
    expect(tcf.ping.cmpLoaded).toBeTruthy();
    expect(typeof tcf.ping.gdprApplies).toBe('boolean');
    expect(tcf.ping.apiVersion).toBe('2.3');
    } finally {
      wpEval(`
        $s = json_decode(base64_decode('${encoded}'), true);
        update_option('faz_settings', $s);
        delete_option('faz_banner_template');
        do_action('rest_api_init');
        do_action('faz_after_update_settings', $s);
      `);
    }
  });

  test('TCF preserves timestamps on getTCData and clears euconsent-v2 after reject', async ({ page, browser }) => {
    const rawSettings = wpEval(`echo wp_json_encode( get_option( 'faz_settings', array() ) );`);
    const originalSettings = JSON.parse(rawSettings) as Record<string, unknown>;
    const settingsB64 = Buffer.from(rawSettings, 'utf8').toString('base64');

    const rawBannerTemplate = wpEval(`
      echo wp_json_encode( array(
        'exists' => false !== get_option( 'faz_banner_template', false ),
        'value'  => get_option( 'faz_banner_template', null ),
      ) );
    `);
    const originalBannerTemplate = JSON.parse(rawBannerTemplate) as { exists: boolean; value: unknown };
    const bannerTemplateB64 = Buffer.from(rawBannerTemplate, 'utf8').toString('base64');

    // Whether euconsent-v2 survives a Reject depends on the selected vendors,
    // which this test used to inherit from whatever the site happened to hold.
    // TCF legitimate interest is established by default and extinguished only
    // by an explicit Right to Object, so a selected vendor declaring LI
    // purposes keeps the TC string meaningful and the cookie is kept on
    // purpose (frontend/js/tcf-cmp.js::buildPurposeLI). Both states are pinned
    // here: none selected below, one LI vendor at the end.
    const rawVendors = wpEval(`
      echo wp_json_encode( array(
        'exists' => false !== get_option( 'faz_gvl_selected_vendors', false ),
        'value'  => get_option( 'faz_gvl_selected_vendors', null ),
      ) );
    `);
    const vendorsB64 = Buffer.from(rawVendors, 'utf8').toString('base64');
    // A selected vendor that declares at least one LI purpose, or 0 when the
    // Global Vendor List has not been downloaded on this site.
    const liVendorId = Number(
      (wpEval(`
        $gvl = get_option( 'faz_gvl_data', array() );
        $id  = 0;
        if ( is_array( $gvl ) && ! empty( $gvl['vendors'] ) ) {
          foreach ( $gvl['vendors'] as $vid => $v ) {
            // A deleted vendor is never served to the CMP, so it could not
            // carry an LI bit whatever the visitor chose.
            if ( \\FazCookie\\Includes\\Gvl::is_vendor_deleted( $v ) ) { continue; }
            if ( ! empty( $v['legIntPurposes'] ) ) { $id = (int) $vid; break; }
          }
        }
        echo $id;
      `).trim().split('\n').pop() || '0').replace(/[^0-9]/g, '') || 0,
    );

    // Use a fresh browser context so consent cookies from prior serial tests
    // cannot leak into this test's consent state.
    const freshContext = await browser.newContext();
    const freshPage = await freshContext.newPage();

    try {
      wpEval(`
        $s = get_option( 'faz_settings', array() );
        if ( ! is_array( $s ) ) {
          $s = array();
        }
        if ( empty( $s['iab'] ) || ! is_array( $s['iab'] ) ) {
          $s['iab'] = array();
        }
        $s['iab']['enabled'] = true;
        $s['iab']['cmp_id'] = 123;
        $s['iab']['purpose_one_treatment'] = false;
        update_option( 'faz_settings', $s );
        delete_option( 'faz_banner_template' );
        wp_cache_delete( 'faz_settings', 'options' );
        if ( class_exists( '\\FazCookie\\Includes\\Cache' ) ) {
          \\FazCookie\\Includes\\Cache::invalidate_cache_group( 'settings' );
        }
        update_option( 'faz_gvl_selected_vendors', array() );
        do_action( 'rest_api_init' );
        do_action( 'faz_after_update_settings', $s );
      `);

      await freshContext.clearCookies();
      await freshPage.goto('/', { waitUntil: 'domcontentloaded' });
      await expect(freshPage.locator('[data-faz-tag="notice"]')).toBeVisible();
      await freshPage.evaluate(() => {
        _fazStore._bannerConfig.behaviours.reloadBannerOnAccept = false;
      });
      await freshPage.waitForFunction(() => typeof window.__tcfapi === 'function', undefined, { timeout: 5_000 });

      const initial = await freshPage.evaluate(async () => {
        if (typeof window.__tcfapi !== 'function') {
          return { available: false };
        }
        const ping = await new Promise((resolve) => {
          window.__tcfapi('ping', 2, (data) => resolve(data));
        });
        return { available: true, ping };
      });

      expect(initial.available).toBe(true);
      expect(initial.ping).toBeTruthy();
      expect(initial.ping.cmpLoaded).toBeTruthy();
      expect(initial.ping.cmpStatus).toBe('loaded');
      expect(initial.ping.apiVersion).toBe('2.3');

      const accepted = await clickFirstVisible(freshPage, [
        '[data-faz-tag="accept-button"] button',
        '[data-faz-tag="accept-button"]',
        '.faz-btn-accept',
      ]);
      expect(accepted).toBeTruthy();

      await freshPage.waitForFunction(() => document.cookie.includes('euconsent-v2='), undefined, { timeout: 5_000 });

      const acceptedState = await freshPage.evaluate(async () => {
        const getTcData = () =>
          new Promise((resolve) => {
            window.__tcfapi('getTCData', 2, (data) => resolve(data));
          });
        const readCookieTc = () => document.cookie.match(/euconsent-v2=([^;]+)/)?.[1] || '';

        const cookieTc = readCookieTc();
        const first = await getTcData();
        await new Promise((resolve) => setTimeout(resolve, 1_200));
        const second = await getTcData();

        return {
          cookieTc,
          firstTc: first?.tcString || '',
          secondTc: second?.tcString || '',
        };
      });

      const cookieTs = parseCookieConsentTcString(acceptedState.cookieTc);
      const firstTs = parseCookieConsentTcString(acceptedState.firstTc);
      const secondTs = parseCookieConsentTcString(acceptedState.secondTc);

      expect(cookieTs).not.toBeNull();
      expect(firstTs).not.toBeNull();
      expect(secondTs).not.toBeNull();
      expect(firstTs).toEqual(cookieTs);
      expect(secondTs).toEqual(cookieTs);

      await freshPage.evaluate(() => {
        if (typeof window.revisitFazConsent === 'function') {
          window.revisitFazConsent();
        }
      });
      await expect(freshPage.locator('[data-faz-tag="notice"]')).toBeVisible();

      // Rejecting after an Accept revokes categories, and the runtime then
      // reloads the document by itself, but only once its storage cleanup
      // (IndexedDB, Cache Storage) has settled. The TC cookie is cleared
      // synchronously, before that. Reloading as soon as the cookie was gone
      // landed inside that window one run in three and the two navigations
      // aborted each other (net::ERR_ABORTED). Listen for the runtime's own
      // reload before the click and let it finish first. The visits above
      // wait for domcontentloaded only: let the current document finish
      // loading first, or its own late `load` would be taken for the reload.
      await freshPage.waitForLoadState('load');
      const runtimeReload = freshPage
        .waitForEvent('load', { timeout: 10_000 })
        .then(() => true, () => false);
      const rejected = await clickFirstVisible(freshPage, [
        '[data-faz-tag="reject-button"] button',
        '[data-faz-tag="reject-button"]',
        '.faz-btn-reject',
        '[data-faz-tag="close-button"]',
      ]);
      expect(rejected).toBeTruthy();

      // Read the browser cookie jar so the assertion remains valid while the
      // old execution context is destroyed.
      await expect.poll(async () => (await freshContext.cookies()).some(
        (cookie) => cookie.name === 'euconsent-v2',
      ), { timeout: 5_000 }).toBe(false);
      expect(await runtimeReload, 'a Reject that revokes categories reloads the document').toBe(true);
      await freshPage.waitForLoadState('domcontentloaded');
      await freshPage.reload({ waitUntil: 'domcontentloaded' });
      await expect(freshPage.locator('[data-faz-tag="revisit-consent"]')).toBeVisible();
      expect((await freshContext.cookies()).some(
        (cookie) => cookie.name === 'euconsent-v2',
      )).toBe(false);

      // The other state: one selected vendor declaring LI purposes. Accept All
      // leaves legitimate interest established (TCF default) and the TC
      // string carries the LI bits. Reject All is the visitor's objection to
      // all of it (IAB TCF Policies, Appendix B; GDPR Art. 21): the CMP must
      // emit a negative LI signal, and with nothing granted and nothing
      // established there is no TC string left to persist, so euconsent-v2 is
      // cleared exactly as in the no-vendor state above. Before the
      // Right-to-Object controls existed the LI bits stayed on after Reject
      // and this test pinned that; it now pins the objection.
      test.skip(liVendorId === 0, 'the Global Vendor List is not downloaded on this site');
      wpEval(`update_option( 'faz_gvl_selected_vendors', array( ${liVendorId} ) ); delete_option( 'faz_banner_template' );`);
      const liContext = await browser.newContext();
      try {
        const liPage = await liContext.newPage();
        await liPage.goto('/', { waitUntil: 'domcontentloaded' });
        await expect(liPage.locator('[data-faz-tag="notice"]')).toBeVisible();
        await liPage.evaluate(() => {
          _fazStore._bannerConfig.behaviours.reloadBannerOnAccept = false;
        });
        expect(await clickFirstVisible(liPage, [
          '[data-faz-tag="accept-button"] button',
          '[data-faz-tag="accept-button"]',
          '.faz-btn-accept',
        ])).toBeTruthy();
        await liPage.waitForFunction(() => document.cookie.includes('euconsent-v2='), undefined, { timeout: 5_000 });
        const afterAccept = await liPage.evaluate((vid) => new Promise<{ vendorLI: boolean; anyPurposeLI: boolean }>((resolve) => {
          window.__tcfapi('getTCData', 2, (data: any) => {
            const li = (data && data.purpose && data.purpose.legitimateInterests) || {};
            resolve({
              vendorLI: !!(data && data.vendor && data.vendor.legitimateInterests && data.vendor.legitimateInterests[String(vid)]),
              anyPurposeLI: Object.keys(li).some((k) => li[k] === true),
            });
          });
        }), liVendorId);
        expect(afterAccept.vendorLI, 'Accept All leaves the LI vendor established (TCF default)').toBe(true);
        expect(afterAccept.anyPurposeLI, 'Accept All leaves its LI purposes established').toBe(true);
        await liPage.evaluate(() => {
          if (typeof window.revisitFazConsent === 'function') window.revisitFazConsent();
        });
        await expect(liPage.locator('[data-faz-tag="notice"]')).toBeVisible();
        expect(await clickFirstVisible(liPage, [
          '[data-faz-tag="reject-button"] button',
          '[data-faz-tag="reject-button"]',
          '.faz-btn-reject',
        ])).toBeTruthy();
        const afterReject = await liPage.evaluate((vid) => new Promise<{ vendorLI: boolean; anyPurposeLI: boolean }>((resolve) => {
          window.__tcfapi('getTCData', 2, (data: any) => {
            const li = (data && data.purpose && data.purpose.legitimateInterests) || {};
            resolve({
              vendorLI: !!(data && data.vendor && data.vendor.legitimateInterests && data.vendor.legitimateInterests[String(vid)]),
              anyPurposeLI: Object.keys(li).some((k) => li[k] === true),
            });
          });
        }), liVendorId);
        expect(afterReject.vendorLI, 'Reject All objects to the vendor\'s legitimate interest').toBe(false);
        expect(afterReject.anyPurposeLI, 'Reject All leaves no LI purpose established').toBe(false);
        await expect.poll(async () => (await liContext.cookies()).some(
          (cookie) => cookie.name === 'euconsent-v2',
        ), { timeout: 5_000 }).toBe(false);
        // Objected vendors travel as one `v:<bitfield>` pair (bit id-1, six
        // bits per base64url character); records from before 1.34.2 used one
        // `<id>:no` pair per vendor. Either form records the objection.
        const objectsTo = (value: string, vid: number): boolean => value.split(',').some((pair) => {
          if (pair === `${vid}:no`) return true;
          if (!pair.startsWith('v:')) return false;
          const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
          const char = alphabet.indexOf(pair.slice(2).charAt(Math.floor((vid - 1) / 6)));
          return char !== -1 && (char & (32 >> ((vid - 1) % 6))) !== 0;
        });
        expect((await liContext.cookies()).some(
          (cookie) => cookie.name === 'fazVendorLI' && objectsTo(cookie.value, Number(liVendorId)),
        ), 'Reject All records the objection for the LI vendor').toBe(true);
      } finally {
        await liContext.clearCookies();
        await liContext.close();
      }
    } finally {
      await freshContext.clearCookies();
      await freshContext.close();
      wpEval(`
        $restored = json_decode( base64_decode( '${settingsB64}' ), true );
        $restored = is_array( $restored ) ? $restored : array();
        update_option( 'faz_settings', $restored );
        $banner_snapshot = json_decode( base64_decode( '${bannerTemplateB64}' ), true );
        if ( is_array( $banner_snapshot ) && ! empty( $banner_snapshot['exists'] ) ) {
          update_option( 'faz_banner_template', $banner_snapshot['value'] );
        } else {
          delete_option( 'faz_banner_template' );
        }
        wp_cache_delete( 'faz_settings', 'options' );
        if ( class_exists( '\\FazCookie\\Includes\\Cache' ) ) {
          \\FazCookie\\Includes\\Cache::invalidate_cache_group( 'settings' );
        }
        $vendor_snapshot = json_decode( base64_decode( '${vendorsB64}' ), true );
        if ( is_array( $vendor_snapshot ) && ! empty( $vendor_snapshot['exists'] ) ) {
          update_option( 'faz_gvl_selected_vendors', $vendor_snapshot['value'] );
        } else {
          delete_option( 'faz_gvl_selected_vendors' );
        }
        do_action( 'rest_api_init' );
        do_action( 'faz_after_update_settings', $restored );
      `);
    }
  });
});
