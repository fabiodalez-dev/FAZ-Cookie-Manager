/**
 * Hide the banner for chosen user roles (#240).
 *
 * The request was "let me turn the banner off for admins". The dangerous way
 * to grant it is a role check in faz_disable_banner(), which also switches off
 * every blocking layer: the administrator would get the page with all trackers
 * running and no consent recorded. This spec pins the narrow version that
 * shipped, as the people involved see it:
 *
 *   administrator → ticks a role under Settings → Banner Control, saves
 *   anonymous     → still gets the banner
 *   listed role   → the notice stays closed and the tracker tags are STILL
 *                   held; nothing is consented for them. The rest of the
 *                   consent UI is on the page: the revisit button opens the
 *                   notice, and a choice can be made from it
 *   other role    → still gets the banner
 *   listed role with a choice already stored in that browser → the choice is
 *                   honoured (accepted tags run), the notice stays closed,
 *                   and the revisit button withdraws the choice
 *
 * Two tags, as in banner-consent-lifecycle.spec.ts: a server-rendered GTM tag
 * (parked by the output buffer, restored by the runtime) and a script built by
 * page code (held by the bootstrap). The Google request is answered locally.
 */
import { randomUUID } from 'node:crypto';
import type { BrowserContext, Page } from '@playwright/test';
import { completeAdminLogin, expect, test } from '../fixtures/wp-fixture';
import { resetDefaultBannerState } from '../utils/seed-defaults';
import { wp, wpEval } from '../utils/wp-env';
import { clickFirstVisible } from '../utils/ui';

const GTM_URL = 'https://www.googletagmanager.com/gtag/js?id=G-FAZROLEGATE';
const PAGE_CONTENT = `<p>Role gate fixture.</p><script async src="${GTM_URL}"></script>`;
const EDITOR_USER = 'faz_e2e_role_editor';
const EDITOR_PASS = `Faz-e2e-${randomUUID()}`;

let pagePath = '';
let fixtureId = 0;
let originalSettings = '';

function storedRoles(): string[] {
  return JSON.parse(
    wpEval(
      `$s = get_option( 'faz_settings', array() ); echo wp_json_encode( isset( $s['banner_control']['hidden_for_roles'] ) ? $s['banner_control']['hidden_for_roles'] : null );`,
    ).trim() || 'null',
  ) as string[];
}

async function routeGtm(context: BrowserContext): Promise<void> {
  await context.route(/googletagmanager\.com/, (route) => route.fulfill({
    status: 200,
    contentType: 'application/javascript',
    body: new URL(route.request().url()).searchParams.get('id') === 'G-FAZROLEGATE'
      ? 'window.__fazRoleGtm = (window.__fazRoleGtm || 0) + 1;'
      : '',
  }));
}

async function open(page: Page): Promise<Record<string, string>> {
  const response = await page.goto(pagePath, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => (window as any)._fazRuntimeStarted === true, undefined, { timeout: 15_000 });
  return response ? response.headers() : {};
}

async function injectDynamicProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as any;
    w.__fazRoleDyn = w.__fazRoleDyn || 0;
    const s = document.createElement('script');
    s.setAttribute('data-fazcookie', 'fazcookie-analytics');
    s.src = 'data:text/javascript;base64,' + btoa('window.__fazRoleDyn = (window.__fazRoleDyn || 0) + 1;');
    document.head.appendChild(s);
  });
}

async function counters(page: Page): Promise<{ gtm: number; dyn: number }> {
  return page.evaluate(() => ({
    gtm: (window as any).__fazRoleGtm || 0,
    dyn: (window as any).__fazRoleDyn || 0,
  }));
}

/** Held means: still not run after the runtime has had every chance to. */
async function expectHeld(page: Page): Promise<void> {
  await injectDynamicProbe(page);
  await page.waitForTimeout(1_500);
  expect(await counters(page), 'neither the server-rendered tag nor the script-built one ran').toEqual({ gtm: 0, dyn: 0 });
  await expect(
    page.locator('script[src*="G-FAZROLEGATE"][type="text/plain"], script[data-faz-src*="G-FAZROLEGATE"]').first(),
    'the server-side park is still in place',
  ).toBeAttached();
}

async function consentCookie(page: Page): Promise<string> {
  const cookie = (await page.context().cookies()).find((c) => c.name === 'fazcookie-consent');
  if (!cookie) return '';
  try { return decodeURIComponent(cookie.value); } catch { return cookie.value; }
}

const notice = (page: Page) => page.locator('[data-faz-tag="notice"]');
const revisit = (page: Page) => page.locator('.faz-btn-revisit-wrapper');
const REVISIT = ['.faz-btn-revisit-wrapper button', '.faz-btn-revisit'];
const REJECT = ['[data-faz-tag="reject-button"]', '.faz-btn-reject'];

test.describe.serial('Banner hidden for chosen user roles (#240)', () => {
  test.beforeAll(() => {
    resetDefaultBannerState();
    originalSettings = wpEval(`echo base64_encode( serialize( get_option( 'faz_settings', array() ) ) );`).trim();
    wpEval(`
      $s = get_option( 'faz_settings', array() );
      $s['banner_control']['hidden_for_roles'] = array();
      $s['banner_control']['cache_compatibility'] = false;
      update_option( 'faz_settings', $s );
    `);
    const slug = `faz-e2e-role-gate-${randomUUID()}`;
    fixtureId = Number(wp([
      'post', 'create', '--post_type=page', '--post_status=publish',
      '--post_title=Role gate', `--post_name=${slug}`, `--post_content=${PAGE_CONTENT}`, '--porcelain',
    ], { allowRetry: false }));
    if (!fixtureId) throw new Error('Could not create the role gate fixture.');
    pagePath = `/${slug}/`;
    wpEval(`
      $id = username_exists( '${EDITOR_USER}' );
      if ( $id ) { require_once ABSPATH . 'wp-admin/includes/user.php'; wp_delete_user( $id ); }
      $id = wp_insert_user( array( 'user_login' => '${EDITOR_USER}', 'user_pass' => '${EDITOR_PASS}', 'user_email' => '${EDITOR_USER}@example.com', 'role' => 'editor' ) );
      if ( is_wp_error( $id ) ) { throw new RuntimeException( $id->get_error_message() ); }
    `);
  });

  test.afterAll(() => {
    if (originalSettings) {
      wpEval(`update_option( 'faz_settings', unserialize( base64_decode( '${originalSettings}' ) ) );`);
    }
    if (fixtureId) wpEval(`wp_trash_post( ${fixtureId} );`);
    wpEval(`$id = username_exists( '${EDITOR_USER}' ); if ( $id ) { require_once ABSPATH . 'wp-admin/includes/user.php'; wp_delete_user( $id ); }`);
    resetDefaultBannerState();
  });

  test('the administrator picks the role under Banner Control and it is stored', async ({ page, loginAsAdmin }) => {
    await loginAsAdmin(page);
    await page.goto('/wp-admin/admin.php?page=faz-cookie-manager-settings', { waitUntil: 'domcontentloaded' });

    const group = page.locator('#faz-hidden-roles');
    await expect(group).toBeVisible();
    const editor = group.locator('input.faz-hidden-role[value="editor"]');
    const administrator = group.locator('input.faz-hidden-role[value="administrator"]');
    await expect(editor, 'every role of the site is offered').toHaveCount(1);
    await expect(administrator).toHaveCount(1);
    // The form is filled from the stored settings; wait for that, or the
    // tick below would be overwritten by the load.
    await expect(page.locator('input[data-path="banner_control.status"]')).toBeChecked();
    await expect(editor, 'nobody is listed by default').not.toBeChecked();
    await expect(administrator).not.toBeChecked();

    await editor.check();
    const saved = page.waitForResponse((r) => r.url().includes('faz/v1/settings') && r.request().method() !== 'GET');
    await page.locator('#faz-settings-save').click();
    expect((await saved).status()).toBe(200);
    expect(storedRoles(), 'the list is stored as role slugs').toEqual(['editor']);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('#faz-hidden-roles input.faz-hidden-role[value="editor"]'), 'and shown again after a reload').toBeChecked();
    await expect(page.locator('#faz-hidden-roles input.faz-hidden-role[value="administrator"]')).not.toBeChecked();
  });

  test('a role the site does not have is refused by the settings API', async ({ page, loginAsAdmin }) => {
    await loginAsAdmin(page);
    await page.goto('/wp-admin/admin.php?page=faz-cookie-manager-settings', { waitUntil: 'domcontentloaded' });
    const nonce = await page.evaluate(() => (window as any).fazConfig?.api?.nonce ?? '');
    const current = await (await page.request.get('/?rest_route=/faz/v1/settings/', { headers: { 'X-WP-Nonce': nonce } })).json();
    const res = await page.request.post('/?rest_route=/faz/v1/settings/', {
      headers: { 'X-WP-Nonce': nonce, 'Content-Type': 'application/json' },
      data: { banner_control: { ...current.banner_control, hidden_for_roles: ['editor', 'no_such_role', '<script>'] } },
    });
    expect(res.status()).toBe(200);
    expect(storedRoles()).toEqual(['editor']);
  });

  test('an anonymous visitor still gets the banner, with the tags held', async ({ browser }) => {
    const context = await browser.newContext();
    await routeGtm(context);
    const page = await context.newPage();
    await open(page);
    await expect(notice(page)).toBeVisible({ timeout: 10_000 });
    await expectHeld(page);
    await context.close();
  });

  test('the listed role gets no notice, and blocking stays on with nothing consented', async ({ browser, wpBaseURL }) => {
    const context = await browser.newContext();
    await routeGtm(context);
    const page = await context.newPage();
    await completeAdminLogin(page, wpBaseURL, EDITOR_USER, EDITOR_PASS);

    const headers = await open(page);
    // wp_localize_script() prints the boolean as "1".
    expect(
      await page.evaluate(() => (window as any)._fazConfig?._noticeHiddenForRole),
      'the server tells the runtime to keep the notice closed',
    ).toBe('1');
    await expect(revisit(page), 'the revisit button stands in for the notice').toBeVisible({ timeout: 10_000 });
    await expect(notice(page), 'the notice is not shown').toBeHidden();
    // The fail-open watchdog and the late language swap both had a chance.
    await page.waitForTimeout(3_000);
    await expect(notice(page), 'and nothing brings it up later').toBeHidden();

    await expectHeld(page);

    const state = await page.evaluate(() => (window as any).getFazConsent());
    expect(state.isUserActionCompleted, 'no decision was made on their behalf').toBe(false);
    expect(state.categories.analytics, 'analytics is not granted').toBe(false);
    expect(state.categories.necessary).toBe(true);
    expect(await consentCookie(page), 'no grant was written to the consent cookie').not.toMatch(/(?:^|,)(?:analytics|marketing|functional|performance):yes/);

    // WordPress sends no-store to every logged-in request, so that header
    // says nothing here. `Vary: Cookie` on this request comes from the role
    // veto alone.
    expect(headers['vary'] ?? '', 'a page without the banner is kept out of shared caches').toMatch(/\bCookie\b/i);

    // The same on the next page: it is the role, not a one-off.
    await open(page);
    await expect(revisit(page)).toBeVisible({ timeout: 10_000 });
    await expect(notice(page)).toBeHidden();
    await expectHeld(page);

    // What the person opens, opens: the revisit button brings the notice
    // up, and a choice made there is recorded like anyone's.
    expect(await clickFirstVisible(page, REVISIT, 5_000)).toBeTruthy();
    await expect(notice(page), 'the revisit button opens the notice for a listed role').toBeVisible({ timeout: 10_000 });
    expect(await clickFirstVisible(page, REJECT, 5_000)).toBeTruthy();
    await expect(notice(page)).toBeHidden({ timeout: 10_000 });
    const rejected = await consentCookie(page);
    expect(rejected, 'the choice is recorded').toMatch(/(?:^|,)action:yes/);
    expect(rejected).toMatch(/(?:^|,)analytics:no/);
    await context.close();
  });

  test('a role that is not listed still gets the banner', async ({ browser, loginAsAdmin }) => {
    const context = await browser.newContext();
    await routeGtm(context);
    const page = await context.newPage();
    await loginAsAdmin(page);
    await open(page);
    await expect(notice(page), 'the administrator is not on the list').toBeVisible({ timeout: 10_000 });
    await expectHeld(page);
    await context.close();
  });

  test('a choice the person already stored is honoured, and can be withdrawn', async ({ browser, wpBaseURL }) => {
    const context = await browser.newContext();
    await routeGtm(context);
    const page = await context.newPage();

    // Logged out, in this browser: accept.
    await open(page);
    await expect(notice(page)).toBeVisible({ timeout: 10_000 });
    expect(await clickFirstVisible(page, ['[data-faz-tag="accept-button"]', '.faz-btn-accept'], 5_000)).toBeTruthy();
    await expect(notice(page)).toBeHidden({ timeout: 10_000 });
    expect(await consentCookie(page)).toMatch(/(?:^|,)analytics:yes/);

    // Then log in with the listed role.
    await completeAdminLogin(page, wpBaseURL, EDITOR_USER, EDITOR_PASS);
    await open(page);
    await expect(notice(page), 'still no notice').toBeHidden();
    await page.waitForFunction(() => ((window as any).__fazRoleGtm || 0) >= 1, undefined, { timeout: 8_000 });
    expect(await consentCookie(page), 'their own stored choice is untouched').toMatch(/(?:^|,)analytics:yes/);

    // The withdrawal route is still there: this is what the role setting
    // used to take away together with the notice.
    await expect(revisit(page)).toBeVisible({ timeout: 10_000 });
    expect(await clickFirstVisible(page, REVISIT, 5_000)).toBeTruthy();
    await expect(notice(page)).toBeVisible({ timeout: 10_000 });
    expect(await clickFirstVisible(page, REJECT, 5_000)).toBeTruthy();
    await expect.poll(() => consentCookie(page), { message: 'the stored grant is withdrawn', timeout: 10_000 }).toMatch(/(?:^|,)analytics:no/);
    await context.close();
  });

  test('emptying the list brings the banner back for that role', async ({ browser, wpBaseURL }) => {
    wpEval(`$s = get_option( 'faz_settings', array() ); $s['banner_control']['hidden_for_roles'] = array(); update_option( 'faz_settings', $s );`);
    const context = await browser.newContext();
    await routeGtm(context);
    const page = await context.newPage();
    await completeAdminLogin(page, wpBaseURL, EDITOR_USER, EDITOR_PASS);
    await open(page);
    await expect(notice(page)).toBeVisible({ timeout: 10_000 });
    await context.close();
  });
});
