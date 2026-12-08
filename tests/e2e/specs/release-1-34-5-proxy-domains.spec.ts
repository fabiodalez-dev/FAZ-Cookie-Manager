import { expect, test } from '../fixtures/wp-fixture';
import type { APIRequestContext, Page } from '@playwright/test';
import { runTeardown } from '../utils/teardown';
import { clearFazThrottles, wpEval } from '../utils/wp-env';
import { acquireSharedWordPressLock, releaseSharedWordPressLock } from '../utils/shared-wordpress-lock';

/**
 * E2E — 1.34.5: a site served on more than one domain (#364).
 *
 * A translation proxy (GTranslate custom domains / language sub-domains,
 * Weglot sub-domains) or a mirror serves this same WordPress site on another
 * host. Before 1.34.5 the visitor's choice was not stored there and consent
 * records were refused as cross-origin. What this spec drives against the
 * live stack:
 *
 *   - Settings → Trusted Alternate Domains: the save warns about the lines it
 *     drops and splits a comma-separated line the way the server does;
 *   - a consent record POSTed from a trusted alternate origin is written, one
 *     from an untrusted origin is still refused;
 *   - admin-ajax answers a trusted origin with credentialed CORS for the
 *     plugin's PUBLIC actions only;
 *   - System Status lists the effective trusted domains with their source;
 *   - the domains GTranslate's own settings describe are trusted without
 *     being typed (GTranslate is simulated by a throw-away mu-plugin that
 *     defines GTRANSLATE_VERSION, plus the `GTranslate` option);
 *   - on a host outside the configured cookie domain the consent cookie is
 *     stored host-only instead of being rejected by the browser.
 *
 * Every option and file the spec touches is snapshotted in beforeAll and put
 * back in afterAll.
 */

const MIRROR = 'faz-e2e-mirror.example';
const MIRROR_ORIGIN = `https://${MIRROR}`;
const UNTRUSTED_ORIGIN = 'https://faz-e2e-not-this-site.example';
const GT_HOST = 'gt-e2e.example.de';
const PROXY_COOKIE_DOMAIN = '.faz-e2e-proxy.example';
const CONSENT_ID_PREFIX = 'e2e-1345-';
const MU_GTRANSLATE = 'faz-e2e-1345-fake-gtranslate.php';
const MU_COOKIE_DOMAIN = 'faz-e2e-1345-cookie-domain.php';

function lastLine(out: string): string {
  return out.trim().split('\n').pop() || '';
}

function installMuPlugin(file: string, php: string): void {
  const b64 = Buffer.from(php, 'utf8').toString('base64');
  wpEval(`
    if ( ! is_dir( WP_CONTENT_DIR . '/mu-plugins' ) ) { wp_mkdir_p( WP_CONTENT_DIR . '/mu-plugins' ); }
    file_put_contents( WP_CONTENT_DIR . '/mu-plugins/${file}', base64_decode( '${b64}' ) );
    echo 'ok';
  `);
}

function removeMuPlugin(file: string): void {
  wpEval(`@unlink( WP_CONTENT_DIR . '/mu-plugins/${file}' ); echo 'ok';`);
}

function setAlternateDomains(list: string[]): void {
  const b64 = Buffer.from(JSON.stringify(list), 'utf8').toString('base64');
  wpEval(`
    $s = get_option( 'faz_settings', array() );
    if ( ! is_array( $s ) ) { $s = array(); }
    $s['trusted_origins'] = array( 'alternate_domains' => json_decode( base64_decode( '${b64}' ), true ) );
    update_option( 'faz_settings', $s );
    echo 'ok';
  `);
}

function storedAlternateDomains(): string[] {
  const raw = lastLine(wpEval(`
    $s = get_option( 'faz_settings', array() );
    echo wp_json_encode( isset( $s['trusted_origins']['alternate_domains'] ) ? array_values( (array) $s['trusted_origins']['alternate_domains'] ) : array() );
  `));
  return JSON.parse(raw) as string[];
}

function consentToken(): string {
  return lastLine(wpEval('echo \\FazCookie\\Frontend\\Modules\\Consent_Logger\\Consent_Logger::current_token();')).trim();
}

function loggedRows(consentId: string): number {
  return Number(lastLine(wpEval(
    `global $wpdb; echo (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM {$wpdb->prefix}faz_consent_logs WHERE consent_id = %s", '${consentId}' ) );`,
  )).replace(/\D/g, '') || '0');
}

async function postConsent(request: APIRequestContext, baseURL: string, headers: Record<string, string>, consentId: string) {
  return request.post(`${baseURL}/wp-json/faz/v1/consent`, {
    headers,
    data: {
      token: consentToken(),
      consent_id: consentId,
      status: 'accepted',
      categories: { necessary: 'yes' },
      url: `${headers.Origin || baseURL}/`,
    },
  });
}

async function openSettings(page: Page, baseURL: string): Promise<void> {
  const loaded = page.waitForResponse((r) => r.url().includes('faz/v1/settings') && r.request().method() === 'GET', { timeout: 30_000 });
  await page.goto(`${baseURL}/wp-admin/admin.php?page=faz-cookie-manager-settings`, { waitUntil: 'domcontentloaded' });
  await loaded;
  await expect(page.locator('#faz-trusted-alternate-domains')).toBeVisible();
}

test.describe('1.34.5 — trusted alternate domains and proxy hosts (#364)', () => {
  test.describe.configure({ mode: 'serial' });

  let settingsSnapshot = '';
  let gtranslateSnapshot = '';

  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    settingsSnapshot = lastLine(wpEval(`echo base64_encode( serialize( get_option( 'faz_settings', array() ) ) );`));
    gtranslateSnapshot = lastLine(wpEval(`$v = get_option( 'GTranslate', null ); echo null === $v ? '__none__' : base64_encode( serialize( $v ) );`));
    // The consent-log endpoint records nothing while the register is off.
    wpEval(`
      $s = get_option( 'faz_settings', array() );
      if ( ! is_array( $s ) ) { $s = array(); }
      $s['consent_logs'] = array_merge( isset( $s['consent_logs'] ) && is_array( $s['consent_logs'] ) ? $s['consent_logs'] : array(), array( 'status' => true ) );
      update_option( 'faz_settings', $s );
      echo 'ok';
    `);
  });

  test.afterAll(async () => {
    await runTeardown([
      ['GTranslate mu-plugin', () => removeMuPlugin(MU_GTRANSLATE)],
      ['cookie domain mu-plugin', () => removeMuPlugin(MU_COOKIE_DOMAIN)],
      ['faz_settings', () => {
        if (settingsSnapshot) {
          wpEval(`update_option( 'faz_settings', unserialize( base64_decode( '${settingsSnapshot}' ) ) ); echo 'ok';`);
        }
      }],
      ['GTranslate option', () => {
        if (gtranslateSnapshot === '__none__') {
          wpEval(`delete_option( 'GTranslate' ); echo 'ok';`);
        } else if (gtranslateSnapshot) {
          wpEval(`update_option( 'GTranslate', unserialize( base64_decode( '${gtranslateSnapshot}' ) ) ); echo 'ok';`);
        }
      }],
      ['consent log rows and status probe', () => wpEval(`
        delete_transient( 'faz_system_status_asset_probe' );
        global $wpdb;
        $wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->prefix}faz_consent_logs WHERE consent_id LIKE %s", '${CONSENT_ID_PREFIX}%' ) );
        echo 'ok';
      `)],
      ['throttles', clearFazThrottles],
      // A no-op when this worker never got the lock.
      ['shared WordPress lock', releaseSharedWordPressLock],
    ]);
  });

  test('saving Trusted Alternate Domains names the lines that are not a domain or URL', async ({ page, wpBaseURL, loginAsAdmin }) => {
    setAlternateDomains([]);
    await loginAsAdmin(page);
    await openSettings(page, wpBaseURL);

    await page.locator('#faz-trusted-alternate-domains').fill(`*.wild.example\nintranet\n${MIRROR}`);
    const saved = page.waitForResponse((r) => r.url().includes('faz/v1/settings') && r.request().method() === 'POST');
    await page.locator('#faz-settings-save').click();
    expect((await saved).status()).toBe(200);

    const warning = page.locator('.faz-toast', { hasText: 'Trusted Alternate Domains' });
    await expect(warning, 'a warning toast names the dropped entries').toBeVisible({ timeout: 10_000 });
    await expect(warning).toContainText('*.wild.example');
    await expect(warning).toContainText('intranet');
    await expect(warning, 'the valid line is not reported as dropped').not.toContainText(MIRROR);

    expect(storedAlternateDomains(), 'only the valid domain is stored').toEqual([MIRROR]);
  });

  test('a comma-separated line is saved as two entries, and the field shows what was stored', async ({ page, wpBaseURL, loginAsAdmin }) => {
    setAlternateDomains([]);
    await loginAsAdmin(page);
    await openSettings(page, wpBaseURL);

    await page.locator('#faz-trusted-alternate-domains').fill(`${MIRROR}, https://Shop.FAZ-E2E-Mirror.example:8443/some/path`);
    const saved = page.waitForResponse((r) => r.url().includes('faz/v1/settings') && r.request().method() === 'POST');
    await page.locator('#faz-settings-save').click();
    expect((await saved).status()).toBe(200);

    const expected = [MIRROR, 'https://shop.faz-e2e-mirror.example:8443'];
    expect(storedAlternateDomains(), 'both entries survive, normalised to lowercase origins').toEqual(expected);
    await expect(page.locator('#faz-trusted-alternate-domains'), 'the field is rewritten with the stored list')
      .toHaveValue(expected.join('\n'));
    await expect(page.locator('.faz-toast', { hasText: 'Trusted Alternate Domains' }), 'nothing was dropped').toHaveCount(0);
  });

  test('a consent record from a trusted alternate domain is written; an untrusted origin is still refused', async ({ request, wpBaseURL }) => {
    setAlternateDomains([MIRROR]);

    clearFazThrottles();
    const refusedId = `${CONSENT_ID_PREFIX}untrusted-${Date.now()}`;
    const refused = await postConsent(request, wpBaseURL, { Origin: UNTRUSTED_ORIGIN, 'Sec-Fetch-Site': 'cross-site' }, refusedId);
    expect(refused.status()).toBe(403);
    expect((await refused.json()).code).toBe('cross_origin_request');
    expect(loggedRows(refusedId)).toBe(0);

    // A browser on the mirror that posts straight to this host (cross-site Fetch Metadata).
    clearFazThrottles();
    const directId = `${CONSENT_ID_PREFIX}mirror-direct-${Date.now()}`;
    const direct = await postConsent(request, wpBaseURL, { Origin: MIRROR_ORIGIN, 'Sec-Fetch-Site': 'cross-site' }, directId);
    expect(direct.status(), 'the trusted origin passes the same-origin gate').toBe(200);
    expect(loggedRows(directId), 'and the record is written').toBe(1);

    // The proxy forwarding the same-origin request without Fetch Metadata.
    clearFazThrottles();
    const proxiedId = `${CONSENT_ID_PREFIX}mirror-proxied-${Date.now()}`;
    const proxied = await postConsent(request, wpBaseURL, { Origin: MIRROR_ORIGIN }, proxiedId);
    expect(proxied.status()).toBe(200);
    expect(loggedRows(proxiedId)).toBe(1);
  });

  test('admin-ajax answers a trusted origin with credentialed CORS on a public plugin action only', async ({ request, wpBaseURL }) => {
    setAlternateDomains([MIRROR]);
    const ajax = (action: string, origin: string) =>
      request.get(`${wpBaseURL}/wp-admin/admin-ajax.php?action=${action}`, { headers: { Origin: origin } });

    const trusted = await ajax('faz_origin_tokens', MIRROR_ORIGIN);
    expect(trusted.headers()['access-control-allow-origin'], 'public action, trusted origin').toBe(MIRROR_ORIGIN);
    expect(trusted.headers()['access-control-allow-credentials']).toBe('true');

    const untrusted = await ajax('faz_origin_tokens', UNTRUSTED_ORIGIN);
    expect(untrusted.headers()['access-control-allow-origin'], 'public action, untrusted origin').toBeUndefined();
  });

  test('an administrator-only faz_ action gets no CORS for a trusted origin', async ({ request, wpBaseURL }) => {
    setAlternateDomains([MIRROR]);
    const res = await request.get(`${wpBaseURL}/wp-admin/admin-ajax.php?action=faz_dismiss_unmatched`, { headers: { Origin: MIRROR_ORIGIN } });
    expect(res.headers()['access-control-allow-origin'], 'the faz_ prefix alone does not widen CORS').toBeUndefined();
    expect(res.headers()['access-control-allow-credentials']).toBeUndefined();
  });

  test('System Status lists the effective trusted domains and where each comes from', async ({ page, wpBaseURL, loginAsAdmin }) => {
    setAlternateDomains([MIRROR]);
    wpEval(`delete_transient( 'faz_system_status_asset_probe' ); echo 'ok';`);
    await loginAsAdmin(page);
    await page.goto(`${wpBaseURL}/wp-admin/admin.php?page=faz-cookie-manager-system-status`, { waitUntil: 'domcontentloaded' });
    const row = page.locator('tr', { has: page.locator('td', { hasText: /^Trusted Alternate Domains$/ }) });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(`${MIRROR} (Settings)`);
  });

  test('the domains GTranslate\'s settings describe are trusted without being typed', async ({ page, request, wpBaseURL, loginAsAdmin }) => {
    setAlternateDomains([]);
    installMuPlugin(MU_GTRANSLATE, "<?php\n// E2E 1.34.5: pretend GTranslate is active (removed by the spec's afterAll).\nif ( ! defined( 'GTRANSLATE_VERSION' ) ) { define( 'GTRANSLATE_VERSION', 'e2e' ); }\n");
    wpEval(`
      update_option( 'GTranslate', array(
        'enterprise_version'  => 1,
        'pro_version'         => 0,
        'custom_domains'      => 1,
        'custom_domains_data' => wp_json_encode( array( 'de' => '${GT_HOST}' ) ),
        'default_language'    => 'en',
      ) );
      echo 'ok';
    `);
    try {
      await loginAsAdmin(page);
      await openSettings(page, wpBaseURL);
      await expect(page.locator('.faz-help', { hasText: 'Detected automatically from your GTranslate settings' }), 'the settings page shows the detected domain')
        .toContainText(GT_HOST);

      await page.goto(`${wpBaseURL}/wp-admin/admin.php?page=faz-cookie-manager-system-status`, { waitUntil: 'domcontentloaded' });
      const row = page.locator('tr', { has: page.locator('td', { hasText: /^Trusted Alternate Domains$/ }) });
      await expect(row).toContainText(`${GT_HOST} (GTranslate, auto-detected)`);

      clearFazThrottles();
      const id = `${CONSENT_ID_PREFIX}gtranslate-${Date.now()}`;
      const res = await postConsent(request, wpBaseURL, { Origin: `https://${GT_HOST}`, 'Sec-Fetch-Site': 'cross-site' }, id);
      expect(res.status(), 'a consent from the translated domain is accepted').toBe(200);
      expect(loggedRows(id)).toBe(1);
    } finally {
      removeMuPlugin(MU_GTRANSLATE);
    }
  });

  test('on a host outside the configured cookie domain the consent cookie is stored host-only', async ({ browser, wpBaseURL }) => {
    // The configured scope is another registrable domain, exactly what a
    // translation proxy leaves in the page: `_rootDomain` is a bare domain the
    // proxy does not rewrite. `domain=.faz-e2e-proxy.example` on 127.0.0.1
    // would be silently rejected by the browser.
    installMuPlugin(MU_COOKIE_DOMAIN, `<?php\n// E2E 1.34.5: a cookie domain that does not cover this host (removed by the spec's afterAll).\nadd_filter( 'faz_cookie_domain', function () { return '${PROXY_COOKIE_DOMAIN}'; }, PHP_INT_MAX );\n`);
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto(wpBaseURL, { waitUntil: 'domcontentloaded' });
      const rootDomain = await page.evaluate(() => (window as unknown as { _fazConfig?: { _rootDomain?: string } })._fazConfig?._rootDomain ?? '');
      expect(rootDomain, 'the page carries the out-of-scope cookie domain').toBe(PROXY_COOKIE_DOMAIN);

      const accept = page.locator('[data-faz-tag="accept-button"]');
      await accept.waitFor({ state: 'visible', timeout: 15_000 });
      await accept.click();
      await page.waitForFunction(() => document.cookie.includes('fazcookie-consent='), { timeout: 5_000 });

      const stored = (await context.cookies()).find((c) => c.name === 'fazcookie-consent');
      expect(stored, 'the choice is stored').toBeTruthy();
      expect(stored?.domain, 'host-only, not .faz-e2e-proxy.example').toBe(new URL(wpBaseURL).hostname);

      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !!(window as unknown as { fazcookie?: { _fazInitDone?: boolean } }).fazcookie?._fazInitDone, { timeout: 15_000 });
      await expect(page.locator('[data-faz-tag="notice"]'), 'the banner does not come back on the next page').toBeHidden();
    } finally {
      await context.close();
      removeMuPlugin(MU_COOKIE_DOMAIN);
    }
  });
});
