/**
 * E2E — the optional plugin link in the standard cookie-policy disclaimer.
 *
 * The link is a public credit, so it exists only after the administrator
 * turns it on. These tests take the real route end to end: the toggle on the
 * admin page, the Save button, the stored option, a reload of the admin page
 * and the published [faz_cookie_policy_complete] page a visitor reads. Nothing
 * is mocked — the companion test in cookie-policy-1.16.2-regressions.spec.ts
 * stubs the settings response and only looks at the preview.
 */

import { test, expect, type Page } from '../fixtures/wp-fixture';
import { wpEval } from '../utils/wp-env';
import { acquireSharedWordPressLock, releaseSharedWordPressLock } from '../utils/shared-wordpress-lock';

const ADMIN_PAGE = '/wp-admin/admin.php?page=faz-cookie-manager-cookie-policy';
const REST_BASE = '/wp-json/faz/v1/cookie-policy';
const OPTION = 'faz_cookie_policy_data';
const POLICY_PUBLIC_PATH = '/policy/';
const PLUGIN_URL = 'https://fabiodalez.it/progetti/faz-cookie-manager/';
const PLUGIN_LINK = `<a href="${PLUGIN_URL}" rel="noopener" target="_blank">FAZ Cookie Manager</a>`;

let adminPage: Page;
let nonce = '';
let optionSnapshot = '';
let lockHeld = false;

type Disclaimer = { show?: unknown; link_plugin?: unknown; text?: unknown };

function settings(disclaimer?: Disclaimer, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {
    jurisdiction: 'gdpr-strict',
    default_lang: 'en',
    company: { name: 'ACME Test', address: 'Via Test 1', email: 'test@acme.test', registry: '' },
    dpo: { name: 'Test Information Officer', email: 'io@acme.test', address: '' },
    third_party_services: [],
    retention_months: 12,
    privacy_policy_url: 'https://acme.test/privacy',
    ...overrides,
  };
  if (disclaimer) out.disclaimer = disclaimer;
  return out;
}

function ensurePolicyPage(): void {
  wpEval(`
    $existing = get_page_by_path( 'policy', OBJECT, 'page' );
    if ( $existing instanceof WP_Post ) {
      $needs = array();
      if ( 'publish' !== $existing->post_status ) { $needs['post_status'] = 'publish'; }
      if ( false === strpos( (string) $existing->post_content, 'faz_cookie_policy' ) ) { $needs['post_content'] = '[faz_cookie_policy_complete]'; }
      if ( $needs ) { $needs['ID'] = $existing->ID; wp_update_post( $needs ); }
    } else {
      wp_insert_post( array(
        'post_title' => 'Cookie Policy', 'post_name' => 'policy', 'post_status' => 'publish',
        'post_type' => 'page', 'post_content' => '[faz_cookie_policy_complete]',
      ) );
    }
  `);
}

/** The stored value of disclaimer.link_plugin, as PHP sees it. */
function storedLinkFlag(): string {
  return wpEval(`
    wp_cache_delete( '${OPTION}', 'options' );
    $o = get_option( '${OPTION}', array() );
    echo var_export( $o['disclaimer']['link_plugin'] ?? 'MISSING', true );
  `).trim();
}

async function restSave(body: Record<string, unknown>): Promise<{ status: number; json: any }> {
  const res = await adminPage.request.post(`${REST_BASE}/settings`, {
    headers: { 'X-WP-Nonce': nonce, 'Content-Type': 'application/json' },
    data: body,
  });
  return { status: res.status(), json: await res.json() };
}

async function restGet(): Promise<any> {
  const res = await adminPage.request.get(`${REST_BASE}/settings`, { headers: { 'X-WP-Nonce': nonce } });
  expect(res.ok()).toBeTruthy();
  return res.json();
}

async function preview(body: Record<string, unknown>): Promise<string> {
  const res = await adminPage.request.post(`${REST_BASE}/preview`, {
    headers: { 'X-WP-Nonce': nonce, 'Content-Type': 'application/json' },
    data: body,
  });
  expect(res.ok(), `preview ${res.status()}`).toBeTruthy();
  return String((await res.json()).html || '');
}

function disclaimerOf(html: string): string {
  const m = html.match(/<div class="faz-cookie-policy-disclaimer">([\s\S]*?)<\/div>/);
  return m ? m[1] : '';
}

/** The disclaimer a logged-out visitor gets on the published policy page. */
async function publicDisclaimer(wpBaseURL: string): Promise<string> {
  const visitor = await adminPage.context().browser()!.newContext();
  try {
    const page = await visitor.newPage();
    await page.goto(`${wpBaseURL}${POLICY_PUBLIC_PATH}?faz_nocache=${Date.now()}`, { waitUntil: 'domcontentloaded' });
    const box = page.locator('article.faz-cookie-policy .faz-cookie-policy-disclaimer');
    if (await box.count() === 0) return '';
    return await box.first().innerHTML();
  } finally {
    await visitor.close();
  }
}

/** Open the admin page on the stored settings and wait for the form to hydrate. */
async function openAdminForm(): Promise<void> {
  const loaded = adminPage.waitForResponse(r =>
    r.url().includes('/cookie-policy/settings') && r.request().method() === 'GET');
  await adminPage.goto(ADMIN_PAGE, { waitUntil: 'domcontentloaded' });
  await loaded;
  await expect(adminPage.locator('#cp-services-auto-detect')).toBeEnabled();
}

/** Click the real Save button and return the request body and the response. */
async function clickSave(): Promise<{ sent: any; saved: any }> {
  const response = adminPage.waitForResponse(r =>
    r.url().includes('/cookie-policy/settings') && r.request().method() === 'POST');
  await adminPage.locator('#faz-cookie-policy-form button[type="submit"]').click();
  const res = await response;
  expect(res.ok(), `save ${res.status()}`).toBeTruthy();
  await expect(adminPage.locator('#cp-save-status')).toHaveText(/\S/);
  return { sent: res.request().postDataJSON(), saved: await res.json() };
}

test.describe('Cookie policy — plugin link in the standard disclaimer', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async ({}, testInfo) => {
    // The option is shared with the other cookie-policy specs. The lock can
    // wait for a long-running cache-compatibility worker, so the hook timeout
    // stays above its 40-minute acquisition window.
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    lockHeld = true;
    ensurePolicyPage();
    optionSnapshot = wpEval(`
      $o = get_option( '${OPTION}', null );
      echo null === $o ? 'NONE' : base64_encode( serialize( $o ) );
    `).trim();
  });

  test.afterAll(() => {
    try {
      if (!optionSnapshot) return;
      if ('NONE' === optionSnapshot) {
        wpEval(`delete_option( '${OPTION}' ); do_action( 'faz_purge_page_cache' );`);
      } else {
        wpEval(`
          update_option( '${OPTION}', unserialize( base64_decode( '${optionSnapshot}' ) ), false );
          do_action( 'faz_purge_page_cache' );
        `);
      }
    } finally {
      if (lockHeld) {
        releaseSharedWordPressLock();
        lockHeld = false;
      }
    }
  });

  test.beforeEach(async ({ page, loginAsAdmin }) => {
    adminPage = page;
    await loginAsAdmin(adminPage);
    await adminPage.goto(ADMIN_PAGE, { waitUntil: 'domcontentloaded' });
    await adminPage.waitForFunction(
      () => typeof (window as any).fazConfig?.api?.nonce === 'string', undefined, { timeout: 15_000 });
    nonce = await adminPage.evaluate(() => (window as any).fazConfig?.api?.nonce ?? '');
    expect(nonce.length).toBeGreaterThan(0);
  });

  test('an install that never saved the setting reports the link as off', async () => {
    wpEval(`delete_option( '${OPTION}' );`);
    const got = await restGet();
    expect(got.disclaimer.link_plugin).toBe(false);
    expect(got.disclaimer.show).toBe(true);
    await openAdminForm();
    await expect(adminPage.locator('#cp-disclaimer-link-plugin')).not.toBeChecked();
  });

  test('ticking the toggle and clicking Save stores the opt-in', async () => {
    expect((await restSave(settings({ show: true, text: '' }))).status).toBe(200);
    expect(storedLinkFlag()).toBe('false');
    await openAdminForm();
    const toggle = adminPage.locator('#cp-disclaimer-link-plugin');
    await expect(toggle).not.toBeChecked();
    await adminPage.locator('label[for="cp-disclaimer-link-plugin"]').click();
    await expect(toggle).toBeChecked();
    const { sent, saved } = await clickSave();
    expect(sent.disclaimer.link_plugin).toBe(true);
    expect(saved.saved).toBe(true);
    expect(saved.data.disclaimer.link_plugin).toBe(true);
    expect(storedLinkFlag()).toBe('true');
  });

  test('the saved opt-in is still ticked after the admin page is reloaded', async () => {
    expect(storedLinkFlag(), 'depends on the save in the previous test').toBe('true');
    await openAdminForm();
    await expect(adminPage.locator('#cp-disclaimer-link-plugin')).toBeChecked();
    expect((await restGet()).disclaimer.link_plugin).toBe(true);
  });

  test('saving again without touching the toggle keeps the opt-in', async () => {
    await openAdminForm();
    await adminPage.locator('[name="company.name"]').fill('ACME Renamed');
    const { sent } = await clickSave();
    expect(sent.company.name).toBe('ACME Renamed');
    expect(sent.disclaimer.link_plugin).toBe(true);
    expect(storedLinkFlag()).toBe('true');
  });

  test('the published policy page carries the link once, on the plugin name only', async ({ wpBaseURL }) => {
    expect(storedLinkFlag()).toBe('true');
    const html = await publicDisclaimer(wpBaseURL);
    expect(html.split(PLUGIN_URL).length - 1, 'one link to the plugin page').toBe(1);
    expect(html).toContain(PLUGIN_LINK);
    // The plugin name appears once, inside the link — not a second time as plain text.
    expect(html.split('FAZ Cookie Manager').length - 1).toBe(1);
  });

  test('unticking the toggle and clicking Save removes the link from the published page', async ({ wpBaseURL }) => {
    await openAdminForm();
    const toggle = adminPage.locator('#cp-disclaimer-link-plugin');
    await expect(toggle).toBeChecked();
    await adminPage.locator('label[for="cp-disclaimer-link-plugin"]').click();
    await expect(toggle).not.toBeChecked();
    const { sent } = await clickSave();
    expect(sent.disclaimer.link_plugin).toBe(false);
    expect(storedLinkFlag()).toBe('false');
    const html = await publicDisclaimer(wpBaseURL);
    expect(html).toContain('FAZ Cookie Manager');
    expect(html).not.toContain('fabiodalez.it');
    await adminPage.reload();
    await expect(adminPage.locator('#cp-services-auto-detect')).toBeEnabled();
    await expect(toggle).not.toBeChecked();
  });

  test('only a JSON true opts in: look-alike values are stored as off', async () => {
    for (const value of ['true', '1', 'on', 'yes', 1, [true], { on: true }, null]) {
      const { status, json } = await restSave(settings({ show: true, link_plugin: value, text: '' }));
      expect(status).toBe(200);
      expect(json.data.disclaimer.link_plugin, `link_plugin=${JSON.stringify(value)}`).toBe(false);
      expect(storedLinkFlag()).toBe('false');
    }
    const on = await restSave(settings({ show: true, link_plugin: true, text: '' }));
    expect(on.json.data.disclaimer.link_plugin).toBe(true);
    expect(storedLinkFlag()).toBe('true');
  });

  test('a save that does not carry the setting leaves the link off', async () => {
    expect((await restSave(settings({ show: true, link_plugin: true, text: '' }))).status).toBe(200);
    expect(storedLinkFlag()).toBe('true');
    // An older client, or an import, that knows nothing about the key.
    expect((await restSave(settings({ show: true, text: '' }))).json.data.disclaimer.link_plugin).toBe(false);
    expect(storedLinkFlag()).toBe('false');
    expect((await restSave(settings({ show: true, link_plugin: true, text: '' }))).status).toBe(200);
    expect((await restSave(settings())).json.data.disclaimer.link_plugin).toBe(false);
    expect(storedLinkFlag()).toBe('false');
  });

  test('a stored custom disclaimer or a hidden one never shows the link, even opted in', async ({ wpBaseURL }) => {
    const custom = 'Custom notice written by FAZ Cookie Manager users.';
    expect((await restSave(settings({ show: true, link_plugin: true, text: custom }))).status).toBe(200);
    expect(storedLinkFlag()).toBe('true');
    let html = await publicDisclaimer(wpBaseURL);
    expect(html).toContain(custom);
    expect(html).not.toContain('fabiodalez.it');
    expect((await restSave(settings({ show: false, link_plugin: true, text: '' }))).status).toBe(200);
    html = await publicDisclaimer(wpBaseURL);
    expect(html).toBe('');
  });

  test('opted in, every bundled language links the name and nothing else changes', async () => {
    for (const lang of ['en', 'it', 'fr', 'de', 'es', 'pt-BR', 'bg', 'cs', 'nl', 'hr', 'tr']) {
      const off = disclaimerOf(await preview({
        lang, settings: settings({ show: true, link_plugin: false, text: '' }, { default_lang: lang }),
      }));
      const on = disclaimerOf(await preview({
        lang, settings: settings({ show: true, link_plugin: true, text: '' }, { default_lang: lang }),
      }));
      expect(off.length, `disclaimer(${lang}) rendered`).toBeGreaterThan(50);
      expect(off, `disclaimer(${lang}) off`).not.toContain('fabiodalez.it');
      expect(on.split(PLUGIN_LINK).length - 1, `disclaimer(${lang}) links once`).toBe(1);
      expect(on.replace(PLUGIN_LINK, 'FAZ Cookie Manager'), `disclaimer(${lang}) otherwise identical`).toBe(off);
      // The jurisdiction label stays bold text and the authority link is untouched.
      expect(on).toMatch(/<strong>[^<]+<\/strong>/);
      expect(on.match(/<a /g)?.length, `disclaimer(${lang}) anchors`).toBe(2);
    }
  });
});
