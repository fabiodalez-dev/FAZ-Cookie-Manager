/**
 * 1.34.3 — "Allow anti-spam services before consent" (#343), the parts that
 * antispam-before-consent.spec.ts does not reach.
 *
 * That spec proves the switch holds reCAPTCHA under Functional on a default
 * install. Here:
 *  - hCaptcha and Cloudflare Turnstile are held too, with the shipped
 *    exceptions still stored (874bb689: the catalogue files them as
 *    necessary and the shipped exceptions used to win over every rule);
 *  - an exception the administrator wrote that is NOT a copy of a shipped
 *    entry (a broader "google.com/recaptcha/") still lets the CAPTCHA load
 *    (874bb689). A bare word such as "recaptcha" would not do: patterns with
 *    no dot or slash match id/class tokens only, never a src;
 *  - with Functional hidden, the CAPTCHA is held under a category the banner
 *    actually offers instead of one the visitor can never accept (0794ed21);
 *  - the help text under the switch says both of the above (14fed20f, 404567e8).
 *
 * Every assertion reads the HTML an anonymous visitor receives; requests to
 * the CAPTCHA vendors are never made (the page is fetched with the request API,
 * which runs no scripts).
 */
import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/wp-fixture';
import { fazApiGet, fazApiPost, openSettingsPage } from '../utils/faz-api';
import { acquireSharedWordPressLock, releaseSharedWordPressLock } from '../utils/shared-wordpress-lock';
import { runTeardown } from '../utils/teardown';
import { clearAllFazCookieCaches, wpEval } from '../utils/wp-env';

const SLUG = 'faz-e2e-release-1343-antispam';
const RECAPTCHA_SRC = 'https://www.google.com/recaptcha/api.js?render=FAZE2E1343';
const HCAPTCHA_SRC = 'https://js.hcaptcha.com/1/api.js';
const TURNSTILE_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
// Settings::DEFAULT_ANTISPAM_EXCEPTIONS — what a fresh install stores in Script Blocking Exceptions.
const SHIPPED_EXCEPTIONS = ['www.google.com/recaptcha/api', 'www.gstatic.com/recaptcha/', 'challenges.cloudflare.com/', 'hcaptcha.com/'];
const CAPTCHA_RE = /recaptcha|hcaptcha|turnstile|challenges\.cloudflare/i;

type Settings = Record<string, any>;

function ensurePage(): string {
  const content = [
    '<p>anti-spam 1.34.3 probe</p>',
    `<script src="${RECAPTCHA_SRC}" id="faz-e2e-1343-recaptcha"></script>`,
    `<script src="${HCAPTCHA_SRC}" id="faz-e2e-1343-hcaptcha"></script>`,
    `<script src="${TURNSTILE_SRC}" id="faz-e2e-1343-turnstile"></script>`,
  ].join('');
  const b64 = Buffer.from(content, 'utf8').toString('base64');
  // kses would strip the <script> tags; WP-CLI runs as user 0.
  return wpEval(`
    kses_remove_filters();
    $existing = get_page_by_path( '${SLUG}', OBJECT, 'page' );
    $data = array( 'post_type' => 'page', 'post_status' => 'publish', 'post_name' => '${SLUG}', 'post_title' => 'FAZ E2E anti-spam 1.34.3', 'post_content' => base64_decode( '${b64}' ) );
    if ( $existing ) { $data['ID'] = $existing->ID; $id = wp_update_post( $data ); } else { $id = wp_insert_post( $data ); }
    echo get_permalink( $id );
  `).trim();
}

async function getSettings(page: Page, nonce: string): Promise<Settings> {
  const res = await fazApiGet<Settings>(page, nonce, 'settings');
  expect(res.status).toBe(200);
  return res.data;
}

/**
 * Save the switch with the four shipped exceptions in place (as on a default
 * install), no custom CAPTCHA rule, and optionally extra exceptions.
 */
async function saveAntispam(page: Page, nonce: string, allow: boolean, extraExceptions: string[] = []): Promise<void> {
  const current = await getSettings(page, nonce);
  const rules = Array.isArray(current.script_blocking?.custom_rules) ? current.script_blocking.custom_rules : [];
  const stored = Array.isArray(current.script_blocking?.whitelist_patterns) ? current.script_blocking.whitelist_patterns : [];
  const whitelist = [...new Set([...stored.filter((p: string) => !CAPTCHA_RE.test(p)), ...SHIPPED_EXCEPTIONS, ...extraExceptions])];
  const res = await fazApiPost<Settings>(page, nonce, 'settings', {
    ...current,
    script_blocking: {
      ...(current.script_blocking ?? {}),
      allow_antispam_before_consent: allow,
      custom_rules: rules.filter((r: any) => !CAPTCHA_RE.test(r?.pattern ?? '')),
      whitelist_patterns: whitelist,
    },
  });
  expect(res.status).toBe(200);
  const saved = await getSettings(page, nonce);
  expect(saved.script_blocking.allow_antispam_before_consent).toBe(allow);
}

/** The probe <script> tags exactly as an anonymous visitor receives them. */
async function visitorTags(page: Page, url: string): Promise<Record<'recaptcha' | 'hcaptcha' | 'turnstile', string>> {
  const ctx = await page.context().browser()!.newContext();
  try {
    const res = await ctx.request.get(`${url}${url.includes('?') ? '&' : '?'}faz_e2e_nocache=${Date.now()}`);
    expect(res.status()).toBe(200);
    const html = await res.text();
    const out: Record<string, string> = {};
    for (const key of ['recaptcha', 'hcaptcha', 'turnstile']) {
      const match = html.match(new RegExp(`<script\\b[^>]*faz-e2e-1343-${key}[^>]*>`, 'i'));
      expect(match, `the ${key} probe script is on the page`).not.toBeNull();
      out[key] = match![0];
    }
    return out as Record<'recaptcha' | 'hcaptcha' | 'turnstile', string>;
  } finally {
    await ctx.close();
  }
}

function setFunctionalVisibility(visibility: number): void {
  wpEval(`global $wpdb; $wpdb->update( $wpdb->prefix . 'faz_cookie_categories', array( 'visibility' => ${visibility} ), array( 'slug' => 'functional' ) );`);
}

function categoryOf(tag: string): string {
  return (tag.match(/data-faz-category="([^"]*)"/i) ?? [])[1] ?? '';
}

test.describe('1.34.3 — anti-spam switch: hCaptcha/Turnstile, owner exceptions, hidden Functional, help text', () => {
  test.describe.configure({ mode: 'serial' });

  let url = '';
  let originalScriptBlocking = '';
  let functionalVisibility: string | null = null;

  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    url = ensurePage();
    originalScriptBlocking = wpEval(`$s = get_option( 'faz_settings', array() ); echo base64_encode( wp_json_encode( isset( $s['script_blocking'] ) ? $s['script_blocking'] : array() ) );`).trim();
    const vis = wpEval(`global $wpdb; $v = $wpdb->get_var( $wpdb->prepare( "SELECT visibility FROM {$wpdb->prefix}faz_cookie_categories WHERE slug = %s", 'functional' ) ); echo null === $v ? '' : (string) $v;`).trim();
    functionalVisibility = vis === '' ? null : vis;
  });

  test.afterAll(async () => {
    await runTeardown([
      ['script blocking settings', () => {
        if (originalScriptBlocking) {
          wpEval(`$s = get_option( 'faz_settings', array() ); $s['script_blocking'] = json_decode( base64_decode( '${originalScriptBlocking}' ), true ); update_option( 'faz_settings', $s ); delete_option( 'faz_banner_template' );`);
        }
      }],
      ['Functional visibility', () => {
        if (functionalVisibility !== null) setFunctionalVisibility(Number(functionalVisibility));
      }],
      ['probe page', () => wpEval(`$p = get_page_by_path( '${SLUG}', OBJECT, 'page' ); if ( $p ) { wp_delete_post( $p->ID, true ); }`)],
      ['cookie caches', clearAllFazCookieCaches],
      // A no-op when this worker never got the lock.
      ['shared WordPress lock', releaseSharedWordPressLock],
    ]);
  });

  test('switched off, hCaptcha and Turnstile are held under Functional too, with the shipped exceptions still stored', async ({ page, loginAsAdmin }) => {
    test.skip(functionalVisibility === null, 'this site has no Functional category');
    // A site may hide Functional, and then the switch holds the CAPTCHAs
    // elsewhere (the hidden case has its own test below).
    setFunctionalVisibility(1);
    clearAllFazCookieCaches();
    const nonce = await openSettingsPage(page, loginAsAdmin);
    await saveAntispam(page, nonce, false);
    const tags = await visitorTags(page, url);
    for (const key of ['hcaptcha', 'turnstile'] as const) {
      expect(tags[key], `${key} must be parked before consent`).toContain('type="text/plain"');
      expect(categoryOf(tags[key]), `${key} is held under a category the visitor can accept`).toBe('functional');
    }

    // Switched back on, both load before consent again (nothing changes for existing sites).
    await saveAntispam(page, nonce, true);
    const after = await visitorTags(page, url);
    expect(after.hcaptcha).not.toContain('text/plain');
    expect(after.turnstile).not.toContain('text/plain');
  });

  test('switched off, an exception the administrator wrote that differs from the defaults still lets reCAPTCHA load', async ({ page, loginAsAdmin }) => {
    const nonce = await openSettingsPage(page, loginAsAdmin);
    // Without the owner's own entry the switch holds reCAPTCHA...
    await saveAntispam(page, nonce, false);
    const held = await visitorTags(page, url);
    expect(held.recaptcha, 'held by the switch alone').toContain('type="text/plain"');

    // ...and a broader URL pattern the owner typed is not one of the shipped
    // entries ("www.google.com/recaptcha/api"), so it is honoured and
    // reCAPTCHA loads before consent.
    const OWNER_PATTERN = 'google.com/recaptcha/';
    await saveAntispam(page, nonce, false, [OWNER_PATTERN]);
    const saved = await getSettings(page, nonce);
    expect(saved.script_blocking.whitelist_patterns).toContain(OWNER_PATTERN);
    expect(SHIPPED_EXCEPTIONS).not.toContain(OWNER_PATTERN);
    const allowed = await visitorTags(page, url);
    expect(allowed.recaptcha, 'the owner exception wins').not.toContain('text/plain');
    expect(allowed.recaptcha).toContain(`src="${RECAPTCHA_SRC}"`);
    // hCaptcha matches no owner entry, so it stays held.
    expect(allowed.hcaptcha).toContain('type="text/plain"');
  });

  test('switched off with Functional hidden, the CAPTCHA is held under a category the banner shows', async ({ page, loginAsAdmin }) => {
    test.skip(functionalVisibility === null, 'this site has no Functional category');
    const nonce = await openSettingsPage(page, loginAsAdmin);
    await saveAntispam(page, nonce, false);

    setFunctionalVisibility(0);
    clearAllFazCookieCaches();
    // The categories a visitor can accept: visible, not necessary / wordpress-internal.
    const consentable = JSON.parse(wpEval(`
      global $wpdb;
      $rows = $wpdb->get_col( "SELECT slug FROM {$wpdb->prefix}faz_cookie_categories WHERE visibility = 1 AND slug NOT IN ( 'necessary', 'wordpress-internal' ) ORDER BY priority ASC, category_id ASC" );
      echo wp_json_encode( array_values( $rows ) );
    `).trim()) as string[];
    test.skip(consentable.length === 0, 'the banner offers only Necessary: there is nothing to hold the CAPTCHA under');

    const tags = await visitorTags(page, url);
    const category = categoryOf(tags.recaptcha);
    expect(tags.recaptcha, 'still held before consent').toContain('type="text/plain"');
    expect(category, 'never under the hidden Functional category').not.toBe('functional');
    expect(category, 'never let through as necessary').not.toBe('necessary');
    expect(consentable, `"${category}" is a category the banner offers`).toContain(category);
    if (consentable.includes('uncategorized')) expect(category).toBe('uncategorized');

    // The banner really offers that category to the visitor.
    const ctx = await page.context().browser()!.newContext();
    try {
      const visitor = await ctx.newPage();
      await visitor.goto(url, { waitUntil: 'domcontentloaded' });
      const offered = await visitor.evaluate(() => ((window as any)._fazConfig?._categories ?? []).map((c: any) => c.slug));
      expect(offered).toContain(category);
      expect(offered).not.toContain('functional');
    } finally {
      await ctx.close();
    }
  });

  test('the help text names the category fallback and the Necessary-only case', async ({ page, loginAsAdmin }) => {
    await openSettingsPage(page, loginAsAdmin);
    const help = page.locator('input[data-path="script_blocking.allow_antispam_before_consent"]').locator('xpath=ancestor::div[contains(@class,"faz-form-group")][1]').locator('.faz-help');
    await expect(help).toHaveCount(1);
    await expect(help).toContainText('under Uncategorized, or another category your banner shows, when Functional is deleted or hidden');
    await expect(help).toContainText('If your banner offers only Necessary, there is no category to hold them under');
  });

  test('the help text separates manual copies of the defaults from other custom exceptions', async ({ page, loginAsAdmin }) => {
    await openSettingsPage(page, loginAsAdmin);
    const help = page.locator('input[data-path="script_blocking.allow_antispam_before_consent"]').locator('xpath=ancestor::div[contains(@class,"faz-form-group")][1]').locator('.faz-help');
    await expect(help).toContainText('unless a custom exception pattern that differs from the defaults lets them load');
    await expect(help).toContainText('exceptions matching a default CAPTCHA pattern are ignored, even if you added them yourself');
    await expect(help).toContainText('other custom exception patterns still apply');
  });
});
