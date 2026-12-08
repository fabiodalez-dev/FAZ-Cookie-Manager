import { expect, test } from '../fixtures/wp-fixture';
import type { BrowserContext, Page } from '@playwright/test';
import { restoreInTest, runTeardown } from '../utils/teardown';
import { clickFirstVisible } from '../utils/ui';
import { upsertPage, wp, wpEval } from '../utils/wp-env';
import { acquireSharedWordPressLock } from '../utils/shared-wordpress-lock';

/**
 * E2E — 1.35.0: hand-declared cookies as consent services (#360, #365 review).
 *
 * declared-cookie-services.spec.ts covers the REST fields, the public map,
 * the replay on later page loads and the link in the preference centre. This
 * spec covers the surfaces and rules it does not reach:
 *
 *   - the provider policy link in the [faz_cookie_table] shortcode and in the
 *     generated cookie policy, and the one URL contract on that policy;
 *   - with per-service consent on: the declared service's own toggle, the
 *     opt-out script and the shredder when only that service is revoked;
 *   - no replay on a record nobody answered, nor for a rejected category;
 *   - which rows are services at all (Necessary, a cross-category key clash,
 *     a name that collides with a known provider id);
 *   - the cookie dialog: read-only Service ID, policy URL, run-each-load flag.
 *
 * All rows are created through the REST API and removed in afterAll; the
 * per-service setting is put back after every test that changes it.
 */

const COOKIE_NAME = '_faz_e2e_135_bk';
const NECESSARY_NAME = '_faz_e2e_135_needed';
const CLASH_NAME = '_faz_e2e_135_clash';
const PROVIDER_COOKIE_DESCRIPTION = 'E2E 1.35 provider-named cookie';
const POLICY_URL = 'https://provider.example/privacy-135';
const OPT_IN = 'window._fazE2E135 = (window._fazE2E135 || 0) + 1;';
const OPT_OUT_KEY = 'faz_e2e_135_optout';
const OPT_OUT = `try { localStorage.setItem('${OPT_OUT_KEY}', String(Date.now())); } catch (e) {}`;
const TABLE_PAGE_SLUG = 'faz-e2e-135-cookie-table';
const POLICY_PAGE_SLUG = 'faz-e2e-135-cookie-policy';

type Json = Record<string, unknown>;

function lastLine(out: string): string {
  return out.trim().split('\n').pop() || '';
}

function categoryId(slug: string): number {
  return parseInt(lastLine(wpEval(`
    global $wpdb;
    echo (int) $wpdb->get_var( $wpdb->prepare( "SELECT category_id FROM {$wpdb->prefix}faz_cookie_categories WHERE slug = %s", '${slug}' ) );
  `)), 10);
}

function bustCaches(): void {
  wpEval(`
    do_action( 'faz_after_update_cookie' );
    $r = '\\\\FazCookie\\\\Admin\\\\Modules\\\\Cookie_Policy_Generator\\\\Includes\\\\Renderer';
    if ( class_exists( $r ) && method_exists( $r, 'clear_cookie_declaration_cache' ) ) { $r::clear_cookie_declaration_cache(); }
    echo 'ok';
  `);
}

async function fazInit(page: Page): Promise<void> {
  await page.waitForFunction(() => !!(window as unknown as { fazcookie?: { _fazInitDone?: boolean } }).fazcookie?._fazInitDone, { timeout: 15_000 });
}

function readCounter(page: Page): Promise<number | undefined> {
  return page.evaluate(() => (window as unknown as Record<string, number | undefined>)._fazE2E135);
}

function readServices(page: Page): Promise<Record<string, boolean>> {
  return page.evaluate(() => {
    const api = (window as unknown as { getFazConsent?: () => { services: Record<string, boolean> } }).getFazConsent;
    return api ? api().services : {};
  });
}

function declaredServices(page: Page): Promise<Array<{ id: string; category: string; cookies: string[] }>> {
  return page.evaluate(() => {
    const cfg = (window as unknown as { _fazConfig?: { _declaredServices?: Array<{ id: string; category: string; cookies: string[] }> } })._fazConfig;
    return cfg?._declaredServices ?? [];
  });
}

test.describe('1.35.0 — declared cookie services on every surface (#360)', () => {
  test.describe.configure({ mode: 'serial' });

  let adminPage: Page;
  let nonce = '';
  let baseURL = '';
  let cookieId = 0;
  let serviceId = '';
  let functionalId = 0;
  let analyticsId = 0;
  let necessaryId = 0;
  let rev = '1';
  const extraIds: number[] = [];

  async function rest(method: 'GET' | 'POST', route: string, data?: Json, override?: string) {
    const headers: Record<string, string> = { 'X-WP-Nonce': nonce };
    if (data) headers['Content-Type'] = 'application/json';
    if (override) headers['X-HTTP-Method-Override'] = override;
    const url = `${baseURL}/?rest_route=${route}`;
    return method === 'GET'
      ? adminPage.request.get(url, { headers })
      : adminPage.request.post(url, { headers, data });
  }

  async function createCookie(data: Json): Promise<Json> {
    const res = await rest('POST', '/faz/v1/cookies', data);
    const body = await res.json() as Json;
    expect(typeof body.id === 'number' && body.id > 0, `create cookie: ${JSON.stringify(body)}`).toBe(true);
    return body;
  }

  async function deleteCookie(id: number): Promise<void> {
    const res = await rest('POST', `/faz/v1/cookies/${id}`, undefined, 'DELETE');
    expect(res.status(), `delete cookie ${id}`).toBe(200);
  }

  async function getCookie(id: number): Promise<Json> {
    const res = await rest('GET', `/faz/v1/cookies/${id}&context=edit`);
    expect(res.status()).toBe(200);
    return await res.json() as Json;
  }

  async function setPerServiceConsent(on: boolean): Promise<boolean> {
    const res = await rest('GET', '/faz/v1/settings/');
    const current = await res.json() as Json;
    const control = (current.banner_control as Json) ?? {};
    const was = !!control.per_service_consent;
    const saved = await rest('POST', '/faz/v1/settings/', { ...current, banner_control: { ...control, per_service_consent: on } });
    expect(saved.status(), 'settings save').toBe(200);
    return was;
  }

  async function seedConsent(context: BrowserContext, pairs: string): Promise<void> {
    await context.clearCookies();
    await context.addCookies([{
      name: 'fazcookie-consent',
      value: encodeURIComponent(`consentid:e2e-135,consent:yes,action:yes,necessary:yes,${pairs},rev:${rev}`),
      domain: new URL(baseURL).hostname,
      path: '/',
      sameSite: 'Lax',
    }]);
  }

  /**
   * Rows an interrupted run of this spec left behind. The provider-named cookie
   * carries a name the site may really use, so it is recognised by this spec's
   * own description, never by its name.
   */
  function purgeLeftovers(): void {
    wpEval(`
      global $wpdb;
      $wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->prefix}faz_cookies WHERE name IN ( %s, %s, %s )", '${COOKIE_NAME}', '${NECESSARY_NAME}', '${CLASH_NAME}' ) );
      $wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->prefix}faz_cookies WHERE description LIKE %s", '%' . $wpdb->esc_like( '${PROVIDER_COOKIE_DESCRIPTION}' ) . '%' ) );
      do_action( 'faz_after_delete_cookie' );
      do_action( 'faz_after_update_cookie' );
      echo 'ok';
    `);
  }

  test.beforeAll(async ({ browser, wpBaseURL, loginAsAdmin }, testInfo) => {
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    baseURL = wpBaseURL;
    adminPage = await browser.newPage();
    adminPage.setDefaultNavigationTimeout(30_000);
    await loginAsAdmin(adminPage);
    await adminPage.goto(`${wpBaseURL}/wp-admin/admin.php?page=faz-cookie-manager-cookies`, { waitUntil: 'domcontentloaded' });
    nonce = await adminPage.evaluate(() => (window as unknown as { fazConfig?: { api?: { nonce?: string } } }).fazConfig?.api?.nonce ?? '');
    expect(nonce.length, 'admin REST nonce').toBeGreaterThan(0);

    functionalId = categoryId('functional');
    analyticsId = categoryId('analytics');
    necessaryId = categoryId('necessary');
    expect(functionalId * analyticsId * necessaryId, 'functional, analytics and necessary categories exist').toBeGreaterThan(0);
    rev = lastLine(wpEval('echo faz_get_consent_revision();')).trim() || '1';

    purgeLeftovers();
    const body = await createCookie({
      name: COOKIE_NAME,
      domain: new URL(wpBaseURL).hostname,
      category: functionalId,
      duration: { en: 'session' },
      description: { en: 'E2E 1.35 booking widget cookie' },
      opt_in_script: OPT_IN,
      opt_in_run_each_load: true,
      opt_out_script: OPT_OUT,
      policy_url: POLICY_URL,
    });
    cookieId = body.id as number;
    // Not asserted here: a failure in beforeAll would mask every test's own
    // verdict. The tests below assert the service key where it matters.
    serviceId = String(body.service_id || COOKIE_NAME);

    upsertPage(TABLE_PAGE_SLUG, 'FAZ E2E 1.35 cookie table', '[faz_cookie_table]');
    upsertPage(POLICY_PAGE_SLUG, 'FAZ E2E 1.35 cookie policy', '[faz_cookie_policy_complete]');
    bustCaches();
  });

  test.afterAll(async () => {
    await runTeardown([
      ...extraIds.map((id) => [`cookie ${id}`, () => deleteCookie(id)] as const),
      ['the declared cookie', () => (cookieId ? deleteCookie(cookieId) : undefined)],
      ...[TABLE_PAGE_SLUG, POLICY_PAGE_SLUG].map((slug) => [`page ${slug}`, () => {
        const ids = wp(['post', 'list', '--post_type=page', `--name=${slug}`, '--post_status=any', '--field=ID'])
          .split(/\s+/).filter(Boolean);
        for (const id of ids) wp(['post', 'delete', id, '--force'], { allowRetry: false });
      }] as const),
      ['caches', bustCaches],
      ['admin page', () => adminPage?.close()],
    ]);
  });

  test('[faz_cookie_table] shows the provider privacy-policy link under the cookie', async ({ browser, wpBaseURL }) => {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto(`${wpBaseURL}/${TABLE_PAGE_SLUG}/`, { waitUntil: 'domcontentloaded' });
      const link = page.locator(`.faz-cookie-table-wrap a.faz-audit-policy-link[href="${POLICY_URL}"]`);
      await expect(link).toHaveCount(1);
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', /noopener/);
      await expect(link).toHaveAttribute('rel', /noreferrer/);
    } finally {
      await context.close();
    }
  });

  test('the generated cookie policy shows the provider privacy-policy link in the cookie row', async ({ browser, wpBaseURL }) => {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto(`${wpBaseURL}/${POLICY_PAGE_SLUG}/`, { waitUntil: 'domcontentloaded' });
      const row = page.locator('.faz-cookie-policy tr', { hasText: COOKIE_NAME });
      await expect(row).toHaveCount(1);
      const link = row.locator('a.faz-audit-policy-link');
      await expect(link).toHaveAttribute('href', POLICY_URL);
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', /noopener/);
    } finally {
      await context.close();
    }
  });

  test('the generated cookie policy refuses a stored policy URL the REST API and the banner treat as empty', async ({ browser, wpBaseURL }) => {
    // A value written straight into the row (an import, an older version):
    // the policy used to judge it with its own looser regex.
    wpEval(`
      global $wpdb;
      $t    = $wpdb->prefix . 'faz_cookies';
      $meta = json_decode( (string) $wpdb->get_var( $wpdb->prepare( "SELECT meta FROM {$t} WHERE cookie_id = %d", ${cookieId} ) ), true );
      $meta = is_array( $meta ) ? $meta : array();
      $meta['policy_url'] = 'https:///faz-e2e-135';
      $wpdb->update( $t, array( 'meta' => wp_json_encode( $meta ) ), array( 'cookie_id' => ${cookieId} ) );
      echo 'ok';
    `);
    bustCaches();
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto(`${wpBaseURL}/${POLICY_PAGE_SLUG}/`, { waitUntil: 'domcontentloaded' });
      const row = page.locator('.faz-cookie-policy tr', { hasText: COOKIE_NAME });
      await expect(row).toHaveCount(1);
      await expect(row.locator('a.faz-audit-policy-link'), 'no link for a URL without a host').toHaveCount(0);
    } finally {
      await restoreInTest('policy URL', async () => {
        const res = await rest('POST', `/faz/v1/cookies/${cookieId}`, { policy_url: POLICY_URL });
        expect(res.status()).toBe(200);
        bustCaches();
      });
      await context.close();
    }
  });

  test('with per-service consent on, the declared cookie gets its own toggle in the preference centre', async ({ browser, wpBaseURL }) => {
    const context = await browser.newContext();
    const was = await setPerServiceConsent(true);
    try {
      const page = await context.newPage();
      await page.goto(wpBaseURL, { waitUntil: 'domcontentloaded' });
      await page.locator('[data-faz-tag="notice"]').waitFor({ state: 'visible', timeout: 15_000 });
      const opened = await clickFirstVisible(page, ['[data-faz-tag="settings-button"] button', '[data-faz-tag="settings-button"]', '.faz-btn-customize']);
      expect(opened, 'preference centre opens').toBe(true);
      const toggle = page.locator(`.faz-service-toggle[data-service="${serviceId}"]`);
      await expect(toggle).toHaveCount(1);
      await expect(toggle).toHaveAttribute('data-category', 'functional');
      await expect(toggle, 'unticked before consent (opt-in)').not.toBeChecked();
    } finally {
      await restoreInTest('per-service consent', () => setPerServiceConsent(was));
      await context.close();
    }
  });

  /** Per-service on, Functional granted, the declared service granted; then the visitor turns only the service off. */
  async function revokeOnlyTheService(context: BrowserContext, wpBaseURL: string): Promise<Page> {
    await seedConsent(context, `functional:yes,analytics:no,performance:no,uncategorized:no,marketing:no,svc.${serviceId}:yes`);
    await context.addCookies([{ name: COOKIE_NAME, value: '1', domain: new URL(wpBaseURL).hostname, path: '/', sameSite: 'Lax' }]);
    const page = await context.newPage();
    await page.goto(wpBaseURL, { waitUntil: 'domcontentloaded' });
    await fazInit(page);
    expect((await context.cookies()).some((c) => c.name === COOKIE_NAME), 'the cookie is kept while its service is granted').toBe(true);
    await page.evaluate((key) => { try { localStorage.removeItem(key); } catch (e) { /* ignore */ } }, OPT_OUT_KEY);
    await page.evaluate(() => {
      const w = window as unknown as { revisitFazConsent?: () => void };
      if (typeof w.revisitFazConsent === 'function') w.revisitFazConsent();
    });
    // Revisiting brings the notice back; the per-service switches live in the preference centre behind it.
    const customized = await clickFirstVisible(page, ['[data-faz-tag="settings-button"] button', '[data-faz-tag="settings-button"]', '.faz-btn-customize'], 8_000);
    expect(customized, 'preference centre opens from the revisited notice').toBe(true);
    await expect(page.locator('[data-faz-tag="detail-save-button"]').first()).toBeVisible({ timeout: 8_000 });
    const toggle = page.locator(`.faz-service-toggle[data-service="${serviceId}"]`);
    await expect(toggle).toHaveCount(1);
    await expect.poll(() => toggle.isChecked(), { timeout: 8_000 }).toBe(true);
    await page.evaluate((id) => {
      const el = document.querySelector(`.faz-service-toggle[data-service="${id}"]`) as HTMLInputElement | null;
      if (el) { el.checked = false; el.dispatchEvent(new Event('change', { bubbles: true })); }
    }, serviceId);
    const functionalStillOn = await page.evaluate(() => {
      const el = (document.getElementById('fazSwitchfunctional') || document.getElementById('fazCategoryDirectfunctional')) as HTMLInputElement | null;
      return el ? el.checked : null;
    });
    expect(functionalStillOn, 'the Functional category itself stays granted').not.toBe(false);
    const saved = await clickFirstVisible(page, ['[data-faz-tag="detail-save-button"]'], 5_000);
    expect(saved, 'save my preferences').toBe(true);
    return page;
  }

  test('revoking only the owning service runs the cookie\'s opt-out script', async ({ browser, wpBaseURL }) => {
    const context = await browser.newContext();
    const was = await setPerServiceConsent(true);
    try {
      const page = await revokeOnlyTheService(context, wpBaseURL);
      await expect.poll(async () => {
        try {
          return await page.evaluate((key) => localStorage.getItem(key), OPT_OUT_KEY);
        } catch { return null; } // the runtime may reload the page after a service revoke
      }, { timeout: 10_000 }).not.toBeNull();
      const consent = (await context.cookies()).find((c) => c.name === 'fazcookie-consent');
      const decoded = decodeURIComponent(consent?.value ?? '');
      expect(decoded, 'the service is stored as denied').toContain(`svc.${serviceId}:no`);
      expect(decoded, 'the category stays granted').toContain('functional:yes');
    } finally {
      await restoreInTest('per-service consent', () => setPerServiceConsent(was));
      await context.close();
    }
  });

  test('revoking only the owning service removes its cookie (shredder)', async ({ browser, wpBaseURL }) => {
    const context = await browser.newContext();
    const was = await setPerServiceConsent(true);
    try {
      await revokeOnlyTheService(context, wpBaseURL);
      await expect.poll(async () => (await context.cookies()).some((c) => c.name === COOKIE_NAME), { timeout: 10_000 })
        .toBe(false);
      const consent = (await context.cookies()).find((c) => c.name === 'fazcookie-consent');
      expect(decodeURIComponent(consent?.value ?? ''), 'removed for the service: its category is still granted').toContain('functional:yes');
    } finally {
      await restoreInTest('per-service consent', () => setPerServiceConsent(was));
      await context.close();
    }
  });

  test('the run-each-load script is not replayed on a record nobody answered', async ({ browser, wpBaseURL }) => {
    // A Global Privacy Control / Do Not Sell record carries the jurisdiction
    // defaults and the raw `undecided` marker. The same record without the
    // marker proves the setup would replay.
    const context = await browser.newContext();
    try {
      await seedConsent(context, 'functional:yes,analytics:no,performance:no,uncategorized:no,marketing:no');
      const control = await context.newPage();
      await control.goto(wpBaseURL, { waitUntil: 'domcontentloaded' });
      await control.waitForFunction(() => typeof (window as unknown as Record<string, unknown>)._fazE2E135 === 'number', { timeout: 10_000 });
      expect(await readCounter(control), 'answered record: replayed once').toBe(1);
      await control.close();

      await seedConsent(context, 'functional:yes,analytics:no,performance:no,uncategorized:no,marketing:no,undecided:1');
      const page = await context.newPage();
      await page.goto(wpBaseURL, { waitUntil: 'domcontentloaded' });
      await fazInit(page);
      await page.waitForTimeout(500);
      expect(await readCounter(page), 'unanswered record: no replay').toBeUndefined();
    } finally {
      await context.close();
    }
  });

  test('a rejected category neither replays the script nor reports the service as accepted', async ({ browser, wpBaseURL }) => {
    const context = await browser.newContext();
    try {
      await seedConsent(context, 'functional:no,analytics:no,performance:no,uncategorized:no,marketing:no');
      const page = await context.newPage();
      await page.goto(wpBaseURL, { waitUntil: 'domcontentloaded' });
      await fazInit(page);
      await page.waitForTimeout(500);
      expect(await readCounter(page)).toBeUndefined();
      expect(await readServices(page)).toHaveProperty(serviceId, false);
    } finally {
      await context.close();
    }
  });

  test('a Necessary cookie declared by hand is not exposed as a service on the page', async ({ browser, wpBaseURL }) => {
    const body = await createCookie({ name: NECESSARY_NAME, domain: new URL(wpBaseURL).hostname, category: necessaryId, duration: { en: 'session' }, description: { en: 'E2E 1.35 necessary' } });
    extraIds.push(body.id as number);
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto(wpBaseURL, { waitUntil: 'domcontentloaded' });
      const declared = await declaredServices(page);
      expect(declared.some((s) => s.id === serviceId), 'the Functional cookie is a service').toBe(true);
      expect(declared.some((s) => (s.cookies || []).includes(NECESSARY_NAME)), 'the Necessary one is not').toBe(false);
      expect(Object.keys(await readServices(page))).not.toContain(NECESSARY_NAME);
    } finally {
      await context.close();
    }
  });

  test('the REST API advertises no service id for a Necessary cookie', async () => {
    let id = extraIds.find(Boolean);
    if (!id) {
      const body = await createCookie({ name: NECESSARY_NAME, domain: new URL(baseURL).hostname, category: necessaryId, duration: { en: 'session' }, description: { en: 'E2E 1.35 necessary' } });
      id = body.id as number;
      extraIds.push(id);
    }
    expect((await getCookie(id)).service_id, 'no key getFazConsent().services would never answer').toBe('');
  });

  test('a name already used as a service in another category gets a distinct key', async ({ browser, wpBaseURL }) => {
    const first = await createCookie({ name: CLASH_NAME, domain: new URL(wpBaseURL).hostname, category: functionalId, duration: { en: 'session' }, description: { en: 'E2E 1.35 clash A' } });
    extraIds.push(first.id as number);
    const second = await createCookie({ name: CLASH_NAME, domain: new URL(wpBaseURL).hostname, category: analyticsId, duration: { en: 'session' }, description: { en: 'E2E 1.35 clash B' } });
    extraIds.push(second.id as number);

    expect((await getCookie(first.id as number)).service_id).toBe(CLASH_NAME);
    expect((await getCookie(second.id as number)).service_id, 'the second category gets a suffixed key').toBe(`${CLASH_NAME}-2`);

    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto(wpBaseURL, { waitUntil: 'domcontentloaded' });
      const declared = await declaredServices(page);
      expect(declared.find((s) => s.id === CLASH_NAME)?.category).toBe('functional');
      expect(declared.find((s) => s.id === `${CLASH_NAME}-2`)?.category, 'both rows are services, each under its own key').toBe('analytics');
    } finally {
      await context.close();
    }
  });

  test('a cookie named like a known provider id does not take the provider\'s key', async () => {
    // Any catalogue id will do, so take one the site has no cookie row for and
    // whose expected key no row holds, derived or frozen in its meta: a key
    // taken in another category would get a -2, and the rows are not this
    // spec's to delete.
    const providerId = lastLine(wpEval(`
      global $wpdb;
      $rows = $wpdb->get_results( "SELECT name, slug, meta FROM {$wpdb->prefix}faz_cookies" );
      if ( '' !== $wpdb->last_error ) { WP_CLI::error( 'Cookie rows not read: ' . $wpdb->last_error ); }
      $taken = array();
      foreach ( $rows as $row ) {
        $taken[ strtolower( (string) $row->name ) ] = true;
        $taken[ strtolower( (string) $row->slug ) ] = true;
        $taken[ \\FazCookie\\Admin\\Modules\\Cookies\\Includes\\Cookie::service_id_for_row( $row->slug, $row->name, $row->meta ) ] = true;
      }
      $ids = array_unique( array_merge( array( 'hotjar' ), array_keys( \\FazCookie\\Includes\\Known_Providers::get_all() ) ) );
      foreach ( $ids as $id ) {
        if ( ! isset( \\FazCookie\\Includes\\Known_Providers::get_all()[ $id ] ) || sanitize_key( sanitize_title( $id ) ) !== $id ) { continue; }
        if ( \\FazCookie\\Admin\\Modules\\Cookies\\Includes\\Cookie::is_provider_cookie_name( $id ) ) { continue; }
        if ( ! isset( $taken[ $id ] ) && ! isset( $taken[ $id . '-cookie' ] ) ) { echo "\\n" . $id; return; }
      }
    `));
    expect(providerId, 'a Known_Providers id whose name and key no cookie of this site uses').not.toBe('');
    const body = await createCookie({ name: providerId, domain: new URL(baseURL).hostname, category: functionalId, duration: { en: 'session' }, description: { en: PROVIDER_COOKIE_DESCRIPTION } });
    extraIds.push(body.id as number);
    expect((await getCookie(body.id as number)).service_id).toBe(`${providerId}-cookie`);
  });

  test('the cookie dialog shows the read-only Service ID, the policy URL and the run-each-load flag', async ({ wpBaseURL }) => {
    await adminPage.goto(`${wpBaseURL}/wp-admin/admin.php?page=faz-cookie-manager-cookies`, { waitUntil: 'domcontentloaded' });
    const row = adminPage.locator('#faz-cookies-tbody tr', { hasText: COOKIE_NAME }).first();
    await row.waitFor({ state: 'visible', timeout: 15_000 });
    await row.locator('button', { hasText: 'Edit' }).click();

    await adminPage.waitForSelector('[data-field="policy_url"]', { timeout: 5_000 });
    const serviceField = adminPage.locator('input[aria-readonly="true"]');
    await expect(serviceField).toHaveCount(1);
    await expect(serviceField).toHaveValue(COOKIE_NAME);
    expect(await serviceField.evaluate((el) => (el as HTMLInputElement).readOnly)).toBe(true);
    await expect(adminPage.locator('[data-field="policy_url"]')).toHaveValue(POLICY_URL);
    const eachLoad = adminPage.locator('.faz-optin-each-load');
    await expect(eachLoad).toBeChecked();

    await eachLoad.uncheck();
    try {
      await Promise.all([
        adminPage.waitForResponse((res) => res.url().includes('/faz/v1/cookies/') && res.request().method() === 'POST'),
        adminPage.locator('button', { hasText: 'Update Cookie' }).click(),
      ]);
      const saved = await getCookie(cookieId);
      expect(saved.opt_in_run_each_load, 'the dialog saves the flag').toBe(false);
      expect(saved.service_id, 'and the read-only id is unchanged').toBe(COOKIE_NAME);
      expect(saved.policy_url).toBe(POLICY_URL);
    } finally {
      await restoreInTest('run-each-load flag', async () => {
        const res = await rest('POST', `/faz/v1/cookies/${cookieId}`, { opt_in_run_each_load: true });
        expect(res.status()).toBe(200);
      });
    }
  });
});
