import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test';
import { completeAdminLogin, expect, test } from '../fixtures/wp-fixture';
import { fazApiGet, fazApiPost, getAdminNonce } from '../utils/faz-api';
import { emulateNavigatorLanguages } from '../utils/multilingual';
import { resetBaseline } from '../utils/seed-defaults';
import { acquireSharedWordPressLock } from '../utils/shared-wordpress-lock';
import { restoreInTest, restoreSite, runTeardown } from '../utils/teardown';
import { WP_PATH, wpEval } from '../utils/wp-env';

/**
 * "Follow the page language" (#424) in a real browser.
 *
 * With languages.language_detection = 'page' the banner takes its language
 * from the page's <html lang> instead of navigator.languages. The jsdom unit
 * tests (tests/unit/js/page-language*.test.mjs) cover the decision logic; this
 * spec covers what they cannot: real layout and visibility, the real REST
 * round trip, the pushdown preference centre and the CCPA opt-out popup.
 *
 * A page is made "German" without a multilingual plugin by a test-only
 * mu-plugin (fixtures/faz-e2e-page-language.php), per request:
 *   ?faz_e2e_page_lang=attr    <html lang="de-DE"> is printed, the locale stays
 *                              English. A translator that rewrites the output:
 *                              the server renders English, script.js must swap.
 *   ?faz_e2e_page_lang=locale  the request locale is de_DE, as with a URL-prefix
 *                              translation plugin: the server renders German.
 * Both print a parked analytics script that records when the runtime restored
 * it, which is how the returning-visitor tests tell that init did not wait.
 *
 * Selected languages are en + de. German ships as banner contents
 * (contents/de.json) and as a .mo, so the German payload differs from the
 * English one in every string asserted here.
 */

const FIXTURE = 'faz-e2e-page-language.php';
const FIXTURE_SRC = fileURLToPath(new URL('../fixtures/' + FIXTURE, import.meta.url));
const MU_DEST = WP_PATH ? join(WP_PATH, 'wp-content', 'mu-plugins', FIXTURE) : '';

const ATTR_PAGE = '/?faz_e2e_page_lang=attr';
const LOCALE_PAGE = '/?faz_e2e_page_lang=locale';
// The CCPA banner is served to a Californian visitor only (see
// ccpa-revisit-popup-direct.spec.ts); the fake-CF mu-plugin reads these.
const CCPA_ATTR_PAGE = ATTR_PAGE + '&faz_geo=US&faz_region=CA';

const EN = {
  title: 'We value your privacy',
  accept: 'Accept All',
  settings: 'Customize',
  readMore: 'Cookie Policy',
};
const DE = {
  title: 'Wir schätzen Ihre Privatsphäre',
  accept: 'Alle akzeptieren',
  reject: 'Alles ablehnen',
  settings: 'Anpassen',
  readMore: 'Cookie-Richtlinie',
  preferenceTitle: 'Einstellungen für die Zustimmung anpassen',
  save: 'Speichern Sie meine Einstellungen',
  revisit: 'Einstellungen zustimmen',
  analytics: 'Analyse',
  doNotSell: 'Verkaufen oder teilen Sie meine persönlichen Daten nicht',
  optoutTitle: 'Opt-out-Präferenzen',
};

const BANNER_ROUTE = /\/faz\/v1\/banner\//;
// A different privacy-policy address per language, so a swap is checked on
// where the link goes and not only on what it says (#424).
const POLICY = {
  en: 'https://legal.example/en/cookie-policy',
  de: 'https://legal.example/de/cookie-richtlinie',
};
const VIEWPORT = { width: 1280, height: 900 };

type Detection = 'browser' | 'page';
type BannerVariant = 'box' | 'pushdown' | 'ccpa';

/** What the page-side recorder (see recorder()) collects. */
type Recording = {
  events: Array<{ name: string; t: number }>;
  /**
   * end/ok: fetch() delivered the response (headers). parsed/parsedOk: the
   * runtime's response.json() settled, i.e. the payload it can act on.
   */
  fetches: Array<{
    url: string; cache: string; start: number; end: number | null; ok: boolean | null;
    parsed: number | null; parsedOk: boolean | null;
  }>;
  titles: Array<{ text: string | null; t: number }>;
  busy: Array<{ busy: boolean; t: number }>;
  cursorBusy: Array<{ busy: boolean; t: number }>;
  revisitClicks: number[];
  revisitShownAt: number | null;
};

/**
 * Runs in the page before any of its scripts. Records, with performance.now():
 *  - the consent events;
 *  - every fetch() of the banner endpoint: its cache mode, start, end (headers)
 *    and when its JSON body was parsed;
 *  - each change of the notice title that is actually on screen (null = none);
 *  - aria-busy on the revisit control and the busy marker on <html>;
 *  - clicks on the revisit widget, and when the widget first had a box.
 * A MutationObserver sees every DOM state the page passes through, including
 * the ones that last less than a Playwright poll.
 */
function recorder(): void {
  const rec: Recording = {
    events: [], fetches: [], titles: [], busy: [], cursorBusy: [], revisitClicks: [], revisitShownAt: null,
  };
  (window as unknown as { __fazE2e: Recording }).__fazE2e = rec;
  const now = () => performance.now();
  ['fazcookie_consent_update', 'fazcookie_consent_ready', 'fazcookie_banner_loaded'].forEach((name) => {
    document.addEventListener(name, () => rec.events.push({ name, t: now() }));
  });
  const nativeFetch = window.fetch;
  window.fetch = function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
    if (url.indexOf('/faz/v1/banner/') === -1) return nativeFetch.call(window, input, init);
    const entry = {
      url, cache: (init && init.cache) || '', start: now(), end: null as number | null, ok: null as boolean | null,
      parsed: null as number | null, parsedOk: null as boolean | null,
    };
    rec.fetches.push(entry);
    // Chained, not a side branch: the json() wrapper must be on the response
    // before the runtime's own .then() reads it. The runtime's deadline also
    // covers the body, so headers alone do not prove the payload was usable.
    return nativeFetch.call(window, input, init).then(
      (response) => {
        entry.end = now();
        entry.ok = response.ok;
        const json = response.json.bind(response);
        response.json = () => json().then(
          (body: unknown) => { entry.parsed = now(); entry.parsedOk = true; return body; },
          (error: unknown) => { entry.parsed = now(); entry.parsedOk = false; throw error; },
        );
        return response;
      },
      (error: unknown) => { entry.end = now(); entry.ok = false; throw error; },
    );
  } as typeof window.fetch;
  const onScreen = (el: Element | null): el is Element =>
    !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  let lastTitle: string | null = null;
  let lastBusy = false;
  let lastCursor = false;
  const scan = () => {
    const title = document.querySelector('.faz-consent-container [data-faz-tag="title"]');
    const text = onScreen(title) ? (title.textContent || '').trim() : null;
    if (text !== lastTitle) { rec.titles.push({ text, t: now() }); lastTitle = text; }
    const control = document.querySelector('[data-faz-tag="revisit-consent"] .faz-btn-revisit');
    const busy = !!control && control.getAttribute('aria-busy') === 'true';
    if (busy !== lastBusy) { rec.busy.push({ busy, t: now() }); lastBusy = busy; }
    const cursor = !!document.documentElement && document.documentElement.hasAttribute('data-faz-busy');
    if (cursor !== lastCursor) { rec.cursorBusy.push({ busy: cursor, t: now() }); lastCursor = cursor; }
    if (rec.revisitShownAt === null && onScreen(control)) rec.revisitShownAt = now();
  };
  new MutationObserver(scan).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  document.addEventListener('click', (event) => {
    const target = event.target as Element | null;
    if (target && target.closest && target.closest('[data-faz-tag="revisit-consent"]')) rec.revisitClicks.push(now());
  }, true);
}

async function readRecording(page: Page): Promise<Recording & { probeRanAt: number | null }> {
  return page.evaluate(() => {
    const w = window as unknown as { __fazE2e: Recording; __fazE2eAnalyticsRanAt?: number };
    return { ...JSON.parse(JSON.stringify(w.__fazE2e)), probeRanAt: typeof w.__fazE2eAnalyticsRanAt === 'number' ? w.__fazE2eAnalyticsRanAt : null };
  });
}

/** Resolves once script.js has settled its client-side language decision. */
async function languageSettled(page: Page): Promise<void> {
  await page.waitForFunction(
    () => (window as unknown as { _fazConfig?: { _swapResolved?: boolean } })._fazConfig?._swapResolved === true,
    null,
    { timeout: 15_000 },
  );
}

type Visitor = {
  context: BrowserContext;
  page: Page;
  /** URLs of every banner-endpoint request the page made, as the network saw them. */
  bannerRequests: string[];
  /** The Cache-Control of each banner-endpoint response. */
  bannerCacheControl: string[];
  container: Locator;
  title: Locator;
  revisit: Locator;
  revisitButton: Locator;
};

async function openVisitor(browser: Browser, navigatorLanguages: string[] = ['en-US', 'en']): Promise<Visitor> {
  const context = await browser.newContext({ viewport: VIEWPORT, locale: navigatorLanguages[0] });
  await emulateNavigatorLanguages(context, navigatorLanguages);
  await context.addInitScript(recorder);
  const page = await context.newPage();
  const bannerRequests: string[] = [];
  page.on('request', (request) => {
    if (BANNER_ROUTE.test(request.url())) bannerRequests.push(request.url());
  });
  const bannerCacheControl: string[] = [];
  page.on('response', (response) => {
    if (BANNER_ROUTE.test(response.url())) bannerCacheControl.push(response.headers()['cache-control'] ?? '');
  });
  const container = page.locator('.faz-consent-container');
  const revisit = page.locator('[data-faz-tag="revisit-consent"]');
  return {
    context,
    page,
    bannerRequests,
    bannerCacheControl,
    container,
    title: container.locator('[data-faz-tag="title"]'),
    revisit,
    revisitButton: revisit.locator('.faz-btn-revisit'),
  };
}

/** Loads a page and returns the document the server sent for it. */
async function load(page: Page, path: string): Promise<string> {
  const response = await page.goto(path, { waitUntil: 'domcontentloaded' });
  if (!response) throw new Error('No response for ' + path);
  expect(response.status(), path + ' is served').toBe(200);
  return response.text();
}

/**
 * The German answer, taken from the server before the page that will ask for
 * it is loaded. A route can then let it through at once, so the request's own
 * 1.5 s budget measures the browser only, never the server's round trip.
 */
async function germanAnswer(visitor: Visitor): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  const url = visitor.bannerRequests.find((u) => /\/faz\/v1\/banner\/de(?:[?&]|$)/.test(decodeURIComponent(u)));
  expect(url, 'the first visit asked for the German banner').toBeTruthy();
  const response = await visitor.context.request.get(url as string);
  expect(response.status(), 'the German answer is served').toBe(200);
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(response.headers())) {
    if (!/^(content-encoding|content-length|transfer-encoding)$/i.test(name)) headers[name] = value;
  }
  return { status: response.status(), headers, body: await response.text() };
}

/** The banner language the server rendered into the document. */
function serverLanguage(html: string): string {
  const match = html.match(/"_language":"([^"]*)"/);
  return match ? match[1] : '';
}

function htmlLang(html: string): string {
  const match = html.match(/<html[^>]*\blang="([^"]*)"/i);
  return match ? match[1] : '';
}

async function consentCookie(context: BrowserContext): Promise<{ value: string; expires: number }> {
  const cookie = (await context.cookies()).find((c) => c.name === 'fazcookie-consent');
  if (!cookie) throw new Error('No fazcookie-consent cookie.');
  return { value: cookie.value, expires: cookie.expires };
}

/**
 * One consent UI, no id twice. A rebuild of the hidden UI that left the old
 * nodes in place would show here as two containers or repeated faz* ids.
 */
async function expectSingleUi(page: Page, what: string): Promise<void> {
  const found = await page.evaluate(() => {
    const ids: Record<string, number> = {};
    document.querySelectorAll('[id]').forEach((el) => { ids[el.id] = (ids[el.id] || 0) + 1; });
    const count = (selector: string) => document.querySelectorAll(selector).length;
    return {
      duplicateIds: Object.keys(ids).filter((id) => ids[id] > 1 && /^faz/i.test(id)),
      containers: count('.faz-consent-container'),
      notices: count('[data-faz-tag="notice"]'),
      revisitWidgets: count('[data-faz-tag="revisit-consent"]'),
      preferenceCentres: count('[data-faz-tag="detail"]'),
      optoutPopups: count('[data-faz-tag="optout-popup"]'),
      switches: count('#fazSwitchanalytics'),
    };
  });
  expect(found.duplicateIds, what + ': no faz id appears twice').toEqual([]);
  expect(found.containers, what + ': one banner container').toBe(1);
  expect(found.notices, what + ': one notice').toBe(1);
  expect(found.revisitWidgets, what + ': one revisit widget').toBe(1);
  expect(found.preferenceCentres, what + ': at most one preference centre').toBeLessThanOrEqual(1);
  expect(found.optoutPopups, what + ': at most one opt-out popup').toBeLessThanOrEqual(1);
  expect(found.switches, what + ': at most one analytics switch').toBeLessThanOrEqual(1);
}

type Box = { x: number; y: number; width: number; height: number };

/**
 * The element's box once it has stopped moving. The preference centre and the
 * pushdown bar slide in over about a second; a box read during that is a frame
 * of the animation, not the layout.
 */
async function settledBox(locator: Locator, what: string): Promise<Box> {
  let last: Box | null = null;
  let stillFor = 0;
  // Three equal reads in a row: the ease-out tail of the slide moves by
  // under a pixel per frame, and two reads could land on either side of it.
  await expect(async () => {
    const box = await locator.boundingBox();
    const still = !!box && !!last && (['x', 'y', 'width', 'height'] as const).every((k) => Math.abs(box[k] - (last as Box)[k]) < 0.5);
    stillFor = still ? stillFor + 1 : 0;
    last = box;
    expect(stillFor >= 2, what + ' has come to rest').toBe(true);
  }).toPass({ timeout: 8_000, intervals: [200] });
  return last as unknown as Box;
}

/** Two boxes are the same layout, to the pixel a font hint can move. */
function expectSameBox(actual: Box, expected: Box, what: string): void {
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    expect(Math.abs(actual[key] - expected[key]), what + ': same ' + key + ' (' + actual[key] + ' vs ' + expected[key] + ')').toBeLessThanOrEqual(2);
  }
}

/** The element lies inside the viewport, with a real box. */
async function expectInsideViewport(locator: Locator, what: string): Promise<void> {
  const box = await settledBox(locator, what);
  expect(box.width, what + ' has a width').toBeGreaterThan(0);
  expect(box.height, what + ' has a height').toBeGreaterThan(0);
  expect(box.x, what + ' starts inside the viewport').toBeGreaterThanOrEqual(0);
  expect(box.y, what + ' starts inside the viewport').toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, what + ' ends inside the viewport').toBeLessThanOrEqual(VIEWPORT.width + 1);
  expect(box.y + box.height, what + ' ends inside the viewport').toBeLessThanOrEqual(VIEWPORT.height + 1);
}

/** Every title that was on screen, in order. */
function titlesShown(rec: Recording, since = 0): string[] {
  return rec.titles.filter((entry) => entry.text !== null && entry.t >= since).map((entry) => entry.text as string);
}

function eventCount(rec: Recording, name: string): number {
  return rec.events.filter((event) => event.name === name).length;
}

test.describe('Follow the page language (#424) in a real browser', () => {
  test.skip(!WP_PATH, 'WP_PATH is required to install the page-language fixture mu-plugin');

  let adminContext: BrowserContext | null = null;
  let adminPage: Page | null = null;
  let adminNonce = '';
  let baseURL = '';
  // Snapshots, base64: the whole faz_settings option (serialized) and the
  // default banner's settings JSON. Empty until taken.
  let settingsSnapshot = '';
  let bannerSnapshot = '';
  // The default banner's per-language contents (base64), put back in afterAll;
  // null until it has been read (an empty column reads as '').
  let contentsSnapshot: string | null = null;
  let originalBannerControl: Record<string, unknown> = {};
  // The audit-lab fixture's "jurisdiction runtime off" lever, base64 of the
  // serialized option (null = absent). Set only by the Cache Compatibility test.
  let runtimeOffSnapshot = '';
  // The mu-plugin slot: whether this run installed the fixture, and a
  // different file that was already there under the same name, put back in
  // afterAll instead of being deleted. A byte-identical file is a leftover of
  // an interrupted run of this spec: it is ours to remove.
  let muInstalled = false;
  let muOriginal: Buffer | null = null;

  const clearBannerCaches = `
    \\FazCookie\\Admin\\Modules\\Banners\\Includes\\Controller::get_instance()->delete_cache();
    delete_option( 'faz_banner_template' );
    if ( function_exists( 'faz_clear_banner_template_cache' ) ) { faz_clear_banner_template_cache(); }
  `;

  /**
   * Puts the default banner into one of the three shapes under test, always
   * starting from the snapshot so the shapes do not accumulate.
   */
  function setBanner(variant: BannerVariant): void {
    if (contentsSnapshot === null) throw new Error('The banner contents were not read: nothing would put them back.');
    const shape = {
      box: '',
      // Full-width banner whose preference centre opens inside the bar.
      pushdown: `
        $s['settings']['type'] = 'banner';
        $s['settings']['preferenceCenterType'] = 'pushdown';
        $s['settings']['position'] = 'bottom';
      `,
      // Switching the law alone leaves every CCPA-only element off; overlay
      // the ccpa.json defaults as the editor does (ccpa-revisit-popup-direct).
      ccpa: `
        $s['settings']['applicableLaw'] = 'ccpa';
        $ccpa = json_decode( file_get_contents( trailingslashit( WP_PLUGIN_DIR ) . 'faz-cookie-manager/admin/modules/banners/includes/configs/ccpa.json' ), true );
        if ( ! is_array( $ccpa ) || ! isset( $ccpa['config'] ) ) { WP_CLI::error( 'ccpa.json could not be read' ); }
        $s['config'] = array_replace_recursive( isset( $s['config'] ) && is_array( $s['config'] ) ? $s['config'] : array(), $ccpa['config'] );
      `,
    }[variant];
    wpEval(`
      global $wpdb;
      $s = json_decode( base64_decode( '${bannerSnapshot}' ), true );
      if ( ! is_array( $s ) ) { WP_CLI::error( 'the banner snapshot is not JSON' ); }
      ${shape}
      if ( false === $wpdb->update( $wpdb->prefix . 'faz_banners', array( 'settings' => wp_json_encode( $s ) ), array( 'banner_default' => 1 ) ) ) {
        WP_CLI::error( 'the banner was not updated: ' . $wpdb->last_error );
      }
      ${clearBannerCaches}
      // A different policy address per language. Each slot is complete (a
      // link-only slot would skip the bundled wording) and built for the law
      // just set, so the CCPA shape keeps its own copy.
      $table = $wpdb->prefix . 'faz_banners';
      $id = (int) $wpdb->get_var( "SELECT banner_id FROM {$table} WHERE banner_default = 1" );
      $banner = new \\FazCookie\\Admin\\Modules\\Banners\\Includes\\Banner( $id );
      $contents = json_decode( base64_decode( '${contentsSnapshot ?? ''}' ), true );
      if ( ! is_array( $contents ) ) { $contents = array(); }
      foreach ( array( 'en' => '${POLICY.en}', 'de' => '${POLICY.de}' ) as $lang => $url ) {
        $slot = isset( $contents[ $lang ] ) && is_array( $contents[ $lang ] ) && $contents[ $lang ] ? $contents[ $lang ] : $banner->get_translations( $lang );
        $slot['notice']['elements']['privacyLink'] = $url;
        $contents[ $lang ] = $slot;
      }
      if ( false === $wpdb->update( $table, array( 'contents' => wp_json_encode( $contents ) ), array( 'banner_id' => $id ) ) ) {
        WP_CLI::error( 'the banner contents were not updated: ' . $wpdb->last_error );
      }
      ${clearBannerCaches}
    `);
  }

  /**
   * Saves the language source and Cache Compatibility Mode through the admin
   * settings REST endpoint, the way the settings screen does, then sets the
   * banner shape and warms the frontend.
   */
  async function configure(options: { detection: Detection; cacheCompatibility?: boolean; banner?: BannerVariant }): Promise<void> {
    if (!adminPage) throw new Error('No admin session.');
    const cacheCompatibility = options.cacheCompatibility === true;
    const saved = await fazApiPost<any>(adminPage, adminNonce, 'settings/', {
      languages: { default: 'en', selected: ['en', 'de'], language_detection: options.detection },
      banner_control: { ...originalBannerControl, status: true, cache_compatibility: cacheCompatibility },
    });
    expect(saved.status, 'the settings were saved').toBe(200);
    const { data } = await fazApiGet<any>(adminPage, adminNonce, 'settings/');
    expect(data?.languages?.language_detection, 'the language source was stored').toBe(options.detection);
    expect(data?.languages?.selected, 'English and German are selected').toEqual(['en', 'de']);
    expect(!!data?.banner_control?.cache_compatibility, 'Cache Compatibility Mode was stored').toBe(cacheCompatibility);
    setBanner(options.banner ?? 'box');
    // The first request after a settings change rebuilds the banner template.
    const warm = await adminPage.request.get(baseURL + '/');
    expect(warm.status(), 'the frontend answers after the change').toBe(200);
  }

  /** Puts the audit-lab fixture's runtime lever back as it was found. */
  function restoreRuntimeLever(): void {
    if (!runtimeOffSnapshot) return;
    restoreSite(`
      $lever = unserialize( base64_decode( '${runtimeOffSnapshot}' ) );
      if ( null === $lever ) { $drop_option( 'faz_e2e_geo_runtime_off' ); } else { $set_option( 'faz_e2e_geo_runtime_off', $lever ); }
      $drop_option( 'faz_banner_template' );
      if ( function_exists( 'faz_clear_banner_template_cache' ) ) { faz_clear_banner_template_cache(); }
    `, 'jurisdiction runtime lever');
  }

  test.beforeAll(async ({ browser, wpCreds }, testInfo) => {
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    baseURL = wpCreds.baseURL;
    resetBaseline();
    const snapshots = wpEval(`
      global $wpdb;
      echo "\n" . base64_encode( serialize( get_option( 'faz_settings' ) ) )
        . '|' . base64_encode( (string) $wpdb->get_var( "SELECT settings FROM {$wpdb->prefix}faz_banners WHERE banner_default = 1" ) );
    `).trim().split('\n').pop() || '';
    [settingsSnapshot, bannerSnapshot] = snapshots.split('|');
    runtimeOffSnapshot = (wpEval(`echo "\n" . base64_encode( serialize( get_option( 'faz_e2e_geo_runtime_off', null ) ) );`).trim().split('\n').pop() || '');
    expect(settingsSnapshot, 'faz_settings has a value to put back').not.toBe('');
    expect(bannerSnapshot, 'the default banner has settings to put back').not.toBe('');
    const contentsRead = wpEval(`
      global $wpdb;
      echo "\ncontents:" . base64_encode( (string) $wpdb->get_var( "SELECT contents FROM {$wpdb->prefix}faz_banners WHERE banner_default = 1" ) );
    `).trim().split('\n').pop() || '';
    expect(contentsRead.startsWith('contents:'), 'the banner contents were read, to be put back').toBe(true);
    contentsSnapshot = contentsRead.slice('contents:'.length);

    mkdirSync(dirname(MU_DEST), { recursive: true });
    if (existsSync(MU_DEST)) {
      const existing = readFileSync(MU_DEST);
      if (!existing.equals(readFileSync(FIXTURE_SRC))) muOriginal = existing;
    }
    copyFileSync(FIXTURE_SRC, MU_DEST);
    muInstalled = true;

    adminContext = await browser.newContext();
    adminPage = await adminContext.newPage();
    await completeAdminLogin(adminPage, wpCreds.baseURL, wpCreds.adminUser, wpCreds.adminPass);
    await adminPage.goto(wpCreds.baseURL + '/wp-admin/admin.php?page=faz-cookie-manager-settings', { waitUntil: 'domcontentloaded' });
    adminNonce = await getAdminNonce(adminPage);
    expect(adminNonce, 'the settings screen carries a REST nonce').not.toBe('');
    const { data } = await fazApiGet<any>(adminPage, adminNonce, 'settings/');
    originalBannerControl = (data && data.banner_control) || {};
  });

  test.afterAll(async () => {
    if (adminContext) await adminContext.close().catch(() => {});
    await runTeardown([
      ['page-language mu-plugin', () => {
        if (!muInstalled || !MU_DEST) return;
        if (muOriginal) writeFileSync(MU_DEST, muOriginal);
        else if (existsSync(MU_DEST)) rmSync(MU_DEST);
      }],
      ['jurisdiction runtime lever', restoreRuntimeLever],
      ['settings (languages, language source, Cache Compatibility Mode)', () => {
        if (!settingsSnapshot) return;
        restoreSite(`
          $settings = unserialize( base64_decode( '${settingsSnapshot}' ) );
          if ( is_array( $settings ) ) {
            $set_option( 'faz_settings', $settings );
            do_action( 'rest_api_init' );
            do_action( 'faz_after_update_settings', $settings );
          } else {
            $failed[] = 'the faz_settings snapshot could not be read';
          }
        `);
      }],
      ['banner (type, preference centre, law, policy addresses)', () => {
        if (!bannerSnapshot) return;
        restoreSite(`
          $check( 'banner settings', $wpdb->update( $wpdb->prefix . 'faz_banners', array( 'settings' => base64_decode( '${bannerSnapshot}' ) ), array( 'banner_default' => 1 ) ) );
          ${contentsSnapshot === null ? '' : `$check( 'banner contents', $wpdb->update( $wpdb->prefix . 'faz_banners', array( 'contents' => base64_decode( '${contentsSnapshot}' ) ), array( 'banner_default' => 1 ) ) );`}
          $drop_option( 'faz_banner_template' );
          \\FazCookie\\Admin\\Modules\\Banners\\Includes\\Controller::get_instance()->delete_cache();
          if ( function_exists( 'faz_clear_banner_template_cache' ) ) { faz_clear_banner_template_cache(); }
        `);
      }],
    ]);
  });

  /**
   * First visit to the German page: German notice, then "analytics only" saved
   * from the preference centre. Returns the box of the open preference centre
   * (the whole bar for pushdown), the layout a reopened one is compared with.
   */
  async function decideAnalyticsOnly(visitor: Visitor, variant: 'box' | 'pushdown'): Promise<Box> {
    const { page, container, title, revisitButton } = visitor;
    await load(page, ATTR_PAGE);
    await expect(title, 'the first-visit notice is German').toHaveText(DE.title);
    await container.locator('[data-faz-tag="settings-button"]').first().click();
    const panel = variant === 'pushdown' ? container.locator('.faz-preference-wrapper') : page.locator('.faz-modal.faz-modal-open');
    await expect(panel, 'the preference centre opens').toBeVisible();
    await expect(panel.locator('[data-faz-tag="detail-title"]'), 'in German').toHaveText(DE.preferenceTitle);
    const openBox = await settledBox(
      variant === 'pushdown' ? container : panel.locator('[data-faz-tag="detail"]'),
      'the first-visit preference centre',
    );
    await page.locator('#fazSwitchanalytics').check();
    await panel.locator('[data-faz-tag="detail-save-button"]').first().click();
    await expect(container, 'the notice closes once the choice is saved').toBeHidden();
    await expect(revisitButton, 'the revisit widget replaces it').toBeVisible();
    const decoded = decodeURIComponent((await consentCookie(visitor.context)).value);
    expect(decoded, 'analytics was accepted').toMatch(/analytics:yes/);
    expect(decoded, 'marketing was not').toMatch(/marketing:no/);
    return openBox;
  }

  /** The reopened preference centre is German and drawn from the stored consent. */
  async function expectGermanPreferences(page: Page, panel: Locator): Promise<void> {
    await expect(panel, 'the preference centre is on screen').toBeVisible();
    await expect(panel.locator('[data-faz-tag="detail-title"]'), 'its title is German').toHaveText(DE.preferenceTitle);
    await expect(panel.locator('[data-faz-tag="detail-save-button"]').first(), 'its save button is German').toHaveText(DE.save);
    const analytics = page.locator('#fazSwitchanalytics');
    await expect(analytics, 'analytics is on, as stored').toBeChecked();
    await expect(page.locator('#fazSwitchmarketing'), 'marketing is off, as stored').not.toBeChecked();
    await expect(page.locator('#fazSwitchfunctional'), 'functional is off, as stored').not.toBeChecked();
    await expect(page.locator('#fazSwitchnecessary'), 'necessary stays locked').toBeDisabled();
    await expect(analytics, 'the switch is visible').toBeVisible();
    // The whole label is German, not just the category name: the label
    // template travels with the swapped payload too.
    await expect(analytics, 'the switch label is wholly German')
      .toHaveAttribute('aria-label', `${DE.analytics} aktiviert, ${DE.analytics} deaktivieren`);
  }

  test('first visit, <html lang> rewritten: the notice is German before it is shown, from one cacheable request', async ({ browser }) => {
    await configure({ detection: 'page' });
    const visitor = await openVisitor(browser);
    const { page, container, title } = visitor;
    try {
      const html = await load(page, ATTR_PAGE);
      // The premise: the server rendered English into a page that says German.
      expect(htmlLang(html), 'the document is printed as German').toBe('de-DE');
      expect(serverLanguage(html), 'the server rendered the English banner').toBe('en');

      await expect(title, 'the notice title is German').toHaveText(DE.title);
      await expect(container.locator('[data-faz-tag="accept-button"]'), 'Accept is German').toHaveText(DE.accept);
      await expect(container.locator('[data-faz-tag="reject-button"]'), 'Reject is German').toHaveText(DE.reject);
      await expect(container.locator('[data-faz-tag="settings-button"]'), 'Customize is German').toHaveText(DE.settings);
      const policy = container.locator('[data-faz-tag="readmore-button"]');
      await expect(policy, 'the privacy link is German').toHaveText(DE.readMore);
      await expect(policy, 'and goes to the German policy').toHaveAttribute('href', POLICY.de);
      await expect(policy, 'the privacy link is visible').toBeVisible();
      await expect(policy).toHaveAttribute('aria-label', DE.readMore);
      await expect(container.locator('[data-faz-tag="accept-button"]')).toBeVisible();
      await expectInsideViewport(container, 'the notice');
      await expectInsideViewport(policy, 'the privacy link');
      expect(await page.evaluate(() => document.documentElement.lang), 'the page still says German').toBe('de-DE');

      await languageSettled(page);
      // Long enough for a second request to have left, had one been queued.
      await page.waitForTimeout(750);
      const rec = await readRecording(page);
      expect(titlesShown(rec), 'no other title was ever on screen: the English notice was never shown').toEqual([DE.title]);
      expect(visitor.bannerRequests.map((url) => new URL(url).pathname), 'exactly one banner request, for German')
        .toEqual([expect.stringMatching(/\/faz\/v1\/banner\/de$/)]);
      expect(rec.fetches.map((f) => f.cache), 'the request leaves the endpoint\'s Cache-Control in charge').toEqual(['default']);
      expect(rec.fetches[0].ok, 'the request succeeded').toBe(true);
      const firstShown = rec.titles.find((entry) => entry.text !== null);
      expect(firstShown && firstShown.t, 'the notice was mounted after the German payload arrived')
        .toBeGreaterThanOrEqual(rec.fetches[0].end as number);

      // Nothing was decided or unblocked by localizing the notice.
      expect((await visitor.context.cookies()).some((c) => c.name === 'fazcookie-consent' && /action:yes/.test(decodeURIComponent(c.value))),
        'no decision was recorded').toBe(false);
      expect(rec.probeRanAt, 'the parked analytics script stayed parked').toBeNull();
      await expectSingleUi(page, 'first visit');
    } finally {
      await visitor.context.close();
    }
  });

  test('first visit, locale switched: the server renders German and the client asks for nothing', async ({ browser }) => {
    await configure({ detection: 'page' });
    const visitor = await openVisitor(browser);
    const { page, container, title } = visitor;
    try {
      const html = await load(page, LOCALE_PAGE);
      expect(htmlLang(html), 'the document is German').toMatch(/^de\b/);
      expect(serverLanguage(html), 'the server rendered the German banner').toBe('de');

      await expect(title, 'the notice title is German').toHaveText(DE.title);
      await expect(container.locator('[data-faz-tag="accept-button"]'), 'Accept is German').toHaveText(DE.accept);
      await expect(container.locator('[data-faz-tag="readmore-button"]'), 'the privacy link is German').toHaveText(DE.readMore);
      await expect(container.locator('[data-faz-tag="readmore-button"]'), 'and goes to the German policy').toHaveAttribute('href', POLICY.de);
      await expectInsideViewport(container, 'the notice');
      await languageSettled(page);
      await page.waitForTimeout(750);
      const rec = await readRecording(page);
      expect(visitor.bannerRequests, 'no banner request: the page already carries its language').toEqual([]);
      expect(rec.fetches, 'no banner fetch').toEqual([]);
      expect(titlesShown(rec), 'only the German notice was on screen').toEqual([DE.title]);

      // The German render must not have become the site's cached template:
      // the same visitor on an English page gets English, again without a request.
      const english = await load(page, '/');
      expect(serverLanguage(english), 'an English page is still rendered in English').toBe('en');
      await expect(title, 'the English page shows the English notice').toHaveText(EN.title);
      await languageSettled(page);
      expect(visitor.bannerRequests, 'still no banner request').toEqual([]);
    } finally {
      await visitor.context.close();
    }
  });

  test('browser mode is unchanged: a German page in an English browser stays English', async ({ browser }) => {
    await configure({ detection: 'browser' });
    const english = await openVisitor(browser, ['en-US', 'en']);
    try {
      const html = await load(english.page, ATTR_PAGE);
      expect(htmlLang(html), 'the document is printed as German').toBe('de-DE');
      expect(serverLanguage(html), 'the server rendered English').toBe('en');
      await expect(english.title, 'the notice is English').toHaveText(EN.title);
      await expect(english.container.locator('[data-faz-tag="accept-button"]')).toHaveText(EN.accept);
      await expect(english.container.locator('[data-faz-tag="readmore-button"]')).toHaveText(EN.readMore);
      await expect(english.container.locator('[data-faz-tag="readmore-button"]'), 'the English policy address').toHaveAttribute('href', POLICY.en);
      await languageSettled(english.page);
      await english.page.waitForTimeout(750);
      const rec = await readRecording(english.page);
      expect(english.bannerRequests, 'the page language is not read: no banner request').toEqual([]);
      expect(titlesShown(rec), 'only the English notice was on screen').toEqual([EN.title]);
    } finally {
      await english.context.close();
    }

    // And the browser is still what decides: a German browser on an English
    // page gets German. Without this the assertion above could not tell
    // "browser mode" from "detection switched off".
    const german = await openVisitor(browser, ['de-DE', 'de']);
    try {
      const html = await load(german.page, '/');
      expect(htmlLang(html), 'the document is English').toMatch(/^en\b/);
      await expect(german.title, 'a German browser gets the German notice').toHaveText(DE.title);
      expect(german.bannerRequests.map((url) => new URL(url).pathname), 'one request, for German')
        .toEqual([expect.stringMatching(/\/faz\/v1\/banner\/de$/)]);
    } finally {
      await german.context.close();
    }
  });

  test('returning visitor: init does not wait for the request, and the reopened UI is German with the stored choices', async ({ browser }) => {
    await configure({ detection: 'page' });
    const visitor = await openVisitor(browser);
    const { context, page, container, title, revisit, revisitButton } = visitor;
    try {
      const firstOpenBox = await decideAnalyticsOnly(visitor, 'box');
      const stored = await consentCookie(context);

      // Come back, with the page-language request held for a second.
      const DELAY_MS = 1_000;
      await page.route(BANNER_ROUTE, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
        await route.continue().catch(() => {});
      });
      visitor.bannerRequests.length = 0;
      const html = await load(page, ATTR_PAGE);
      expect(serverLanguage(html), 'the server rendered English').toBe('en');
      await languageSettled(page);

      const rec = await readRecording(page);
      expect(visitor.bannerRequests.map((url) => new URL(url).pathname), 'one background request, for German')
        .toEqual([expect.stringMatching(/\/faz\/v1\/banner\/de$/)]);
      expect(rec.fetches.map((f) => f.cache), 'through the HTTP cache').toEqual(['default']);
      const request = rec.fetches[0];
      expect(request.ok, 'the request succeeded').toBe(true);
      expect((request.end as number) - request.start, 'the request really was held').toBeGreaterThanOrEqual(DELAY_MS - 50);
      // Everything init does for this visitor happened while it was in flight.
      const ready = rec.events.find((event) => event.name === 'fazcookie_consent_ready');
      expect(ready, 'the initial consent state was announced').toBeTruthy();
      expect(ready && ready.t, 'consent was reconciled before the request answered').toBeLessThan(request.end as number);
      expect(rec.probeRanAt, 'the consented analytics script was restored').not.toBeNull();
      expect(rec.probeRanAt as number, 'and restored before the request answered').toBeLessThan(request.end as number);
      expect(rec.revisitShownAt, 'the revisit widget was on screen').not.toBeNull();
      expect(rec.revisitShownAt as number, 'before the request answered').toBeLessThan(request.end as number);
      expect(titlesShown(rec), 'the notice stayed hidden throughout').toEqual([]);
      expect(eventCount(rec, 'fazcookie_consent_ready'), 'the initial state was announced once').toBe(1);
      expect(eventCount(rec, 'fazcookie_consent_update'), 'localizing the hidden UI is not a consent update').toBe(0);

      // The hidden UI is German now, the widget included, and nothing doubled.
      await expect(revisitButton, 'the revisit widget is visible').toBeVisible();
      await expect(revisitButton, 'its accessible name is German').toHaveAttribute('aria-label', DE.revisit);
      await expect(revisit, 'its tooltip is German').toHaveAttribute('data-tooltip', DE.revisit);
      await expectInsideViewport(revisitButton, 'the revisit widget');
      await expect(container, 'the notice is hidden').toBeHidden();
      await expectSingleUi(page, 'after the hidden rebuild');
      const settled = await consentCookie(context);
      expect(settled.value, 'the consent cookie kept its value across the reload').toBe(stored.value);

      // Reopen.
      await revisitButton.click();
      await expect(title, 'the reopened notice is German').toHaveText(DE.title);
      await expect(container.locator('[data-faz-tag="accept-button"]')).toHaveText(DE.accept);
      await expect(container.locator('[data-faz-tag="readmore-button"]')).toHaveText(DE.readMore);
      await expect(container, 'the notice is on screen').toBeVisible();
      await expectInsideViewport(container, 'the reopened notice');
      await expect(revisit, 'the widget gives way to the notice').toBeHidden();
      await container.locator('[data-faz-tag="settings-button"]').first().click();
      const modal = page.locator('.faz-modal.faz-modal-open');
      await expectGermanPreferences(page, modal);
      const detail = modal.locator('[data-faz-tag="detail"]');
      await expectInsideViewport(detail, 'the preference centre');
      expectSameBox(await settledBox(detail, 'the preference centre'), firstOpenBox, 'the rebuilt preference centre is laid out as the first one was');
      await expect(modal.locator('[data-faz-tag="detail-save-button"]').first(), 'its save button can be reached').toBeInViewport();
      await expectSingleUi(page, 'after reopening');

      const after = await readRecording(page);
      expect(titlesShown(after), 'the English notice was never on screen').toEqual([DE.title]);
      expect(eventCount(after, 'fazcookie_consent_update'), 'reopening is not a consent update').toBe(0);
      expect(eventCount(after, 'fazcookie_consent_ready'), 'nor a second initial state').toBe(1);
      expect(visitor.bannerRequests.length, 'reopening asked for nothing more').toBe(1);
      expect(await consentCookie(context), 'the consent cookie was not rewritten: same value, same expiry').toEqual(settled);
      expect(await page.evaluate(() => document.documentElement.hasAttribute('data-faz-busy')), 'no busy marker is left').toBe(false);
    } finally {
      await context.close();
    }
  });

  test('returning visitor: a click that lands while the request is in flight waits for it and opens German', async ({ browser }) => {
    await configure({ detection: 'page' });
    const visitor = await openVisitor(browser);
    const { context, page, container, title, revisitButton } = visitor;
    try {
      await decideAnalyticsOnly(visitor, 'box');
      const stored = await consentCookie(context);
      // The real German answer, taken beforehand and held until the click has
      // landed: the click is always first, and the answer is let through well
      // inside the 600 ms click wait, whatever the speed of the stack.
      const answer = await germanAnswer(visitor);
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => { release = resolve; });
      await page.route(BANNER_ROUTE, async (route) => {
        await gate;
        await route.fulfill(answer).catch(() => {});
      });
      await load(page, ATTR_PAGE);
      await expect(revisitButton).toBeVisible();
      await revisitButton.click();
      await expect(revisitButton, 'the click waits for the answer, and says so').toHaveAttribute('aria-busy', 'true');
      await expect(container, 'nothing opens in the server language meanwhile').toBeHidden();
      release();
      await expect(title, 'the reopened notice is German').toHaveText(DE.title);
      await expect(container).toBeVisible();
      await languageSettled(page);
      const rec = await readRecording(page);
      expect(titlesShown(rec), 'the English notice was never on screen').toEqual([DE.title]);
      expect(rec.fetches.length, 'one request').toBe(1);
      expect(rec.busy.map((entry) => entry.busy), 'aria-busy was set, then removed').toEqual([true, false]);
      const clickedAt = rec.revisitClicks[0];
      const opened = rec.titles.find((entry) => entry.text !== null && entry.t >= clickedAt);
      expect((opened as { t: number }).t - clickedAt, 'it opened on the answer, before the click wait ran out').toBeLessThan(600);
      expect(await page.evaluate(() => document.documentElement.hasAttribute('data-faz-busy')), 'no busy marker is left').toBe(false);
      expect(await page.evaluate(() => document.documentElement.style.cursor), 'the page cursor is back').toBe('');
      expect((await consentCookie(context)).value, 'the consent cookie kept its value').toBe(stored.value);
      await expectSingleUi(page, 'after a click during the request');
    } finally {
      await context.close();
    }
  });

  test('returning visitor, slow request: the click is answered in about 600 ms in the server language, and says it is waiting', async ({ browser }) => {
    await configure({ detection: 'page' });
    const visitor = await openVisitor(browser);
    const { context, page, container, title, revisit, revisitButton } = visitor;
    try {
      await decideAnalyticsOnly(visitor, 'box');
      const stored = await consentCookie(context);

      // The real German answer, taken beforehand and held past the click wait.
      const answer = await germanAnswer(visitor);
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => { release = resolve; });
      await page.route(BANNER_ROUTE, async (route) => {
        await gate;
        await route.fulfill(answer).catch(() => {});
      });
      visitor.bannerRequests.length = 0;
      await load(page, ATTR_PAGE);
      await expect(revisitButton).toBeVisible();
      await revisitButton.click();
      await expect(title, 'the notice opens without the answer').toBeVisible({ timeout: 5_000 });
      await expect(title, 'in the server language').toHaveText(EN.title);
      // Now a valid answer goes through, inside the request's own 1.5 s
      // budget: what keeps it off the screen must be the guard for an open
      // UI, not an aborted request.
      release();
      await expect(container.locator('[data-faz-tag="accept-button"]')).toHaveText(EN.accept);
      await expectInsideViewport(container, 'the notice');
      await expect(revisit, 'the widget gave way to the notice').toBeHidden();

      const rec = await readRecording(page);
      expect(rec.fetches.length, 'the request had been sent').toBe(1);
      expect(rec.revisitClicks.length, 'one click').toBe(1);
      const clickedAt = rec.revisitClicks[0];
      const opened = rec.titles.find((entry) => entry.text !== null && entry.t >= clickedAt);
      expect(opened, 'the notice came on screen after the click').toBeTruthy();
      // Unanswered when the notice opened. By the time this is read the
      // runtime may have given up on it (its own budget), so compare times.
      const fetchEnd = rec.fetches[0].end;
      expect(fetchEnd === null || fetchEnd > (opened as { t: number }).t,
        'and was still unanswered when the notice opened (ended at ' + fetchEnd + ')').toBe(true);
      const waited = (opened as { t: number }).t - clickedAt;
      // The test's premise, stated so a slow machine fails here and says why:
      // the answer let through at the opening must still be inside the
      // request's 1.5 s budget, which started with the request.
      expect(clickedAt - rec.fetches[0].start, 'premise: the click came early enough in the 1.5 s request budget').toBeLessThan(700);
      expect(waited, 'not before the 600 ms click wait').toBeGreaterThanOrEqual(550);
      expect(waited, 'and not long after it').toBeLessThanOrEqual(1_100);
      // aria-busy on the control and the busy marker on <html>: on at the
      // click, off when the notice opened.
      expect(rec.busy.map((entry) => entry.busy), 'aria-busy was set, then removed').toEqual([true, false]);
      expect(rec.busy[0].t - clickedAt, 'set at the click').toBeLessThan(150);
      expect(Math.abs(rec.busy[1].t - (opened as { t: number }).t), 'removed as the notice opened').toBeLessThan(150);
      expect(rec.cursorBusy.map((entry) => entry.busy), 'the page was marked busy, then not').toEqual([true, false]);
      expect(await page.evaluate(() => document.documentElement.style.cursor), 'the page cursor is back').toBe('');
      await expect(revisitButton, 'aria-busy is gone').not.toHaveAttribute('aria-busy', /.*/);

      // The answer that was let through arrived, valid, after the notice had
      // opened, and changed nothing.
      await languageSettled(page);
      const answered = await readRecording(page);
      expect(answered.fetches[0].ok, 'a valid answer did arrive').toBe(true);
      expect(answered.fetches[0].end as number, 'after the notice had opened').toBeGreaterThan((opened as { t: number }).t);
      // Headers are not the payload: the runtime's 1.5 s deadline also covers
      // response.json(). The body must have been parsed after the opening and
      // inside the budget (its timer starts just after the request), or the
      // English notice would be the timeout's doing, not the open-UI guard's.
      await expect.poll(async () => (await readRecording(page)).fetches[0].parsed, 'the body was parsed').not.toBeNull();
      const parsed = (await readRecording(page)).fetches[0];
      expect(parsed.parsedOk, 'the body parsed as JSON').toBe(true);
      expect(parsed.parsed as number, 'the body was parsed after the notice had opened').toBeGreaterThan((opened as { t: number }).t);
      expect((parsed.parsed as number) - parsed.start, 'and before the 1.5 s request deadline').toBeLessThan(1_500);
      await expect(title, 'the open notice keeps its language').toHaveText(EN.title);
      await expect(container, 'and stays open').toBeVisible();
      const after = await readRecording(page);
      expect(titlesShown(after, clickedAt), 'one notice, one language, no flicker').toEqual([EN.title]);
      expect(visitor.bannerRequests.length, 'one request in all').toBe(1);
      expect(eventCount(after, 'fazcookie_consent_update'), 'no consent update').toBe(0);
      expect((await consentCookie(context)).value, 'the consent cookie kept its value').toBe(stored.value);
      await expectSingleUi(page, 'after the late answer');
      // The notice that opened in English still works.
      await container.locator('[data-faz-tag="settings-button"]').first().click();
      await expect(page.locator('.faz-modal.faz-modal-open #fazSwitchanalytics'), 'analytics is on, as stored').toBeChecked();
      await expect(page.locator('#fazSwitchmarketing'), 'marketing is off, as stored').not.toBeChecked();
    } finally {
      await context.close();
    }
  });

  test('returning visitor, pushdown banner: the bar and its inline preference centre reopen in German', async ({ browser }) => {
    await configure({ detection: 'page', banner: 'pushdown' });
    const visitor = await openVisitor(browser);
    const { context, page, container, title, revisit, revisitButton } = visitor;
    try {
      const firstOpenBox = await decideAnalyticsOnly(visitor, 'pushdown');
      const stored = await consentCookie(context);

      visitor.bannerRequests.length = 0;
      const html = await load(page, ATTR_PAGE);
      expect(serverLanguage(html), 'the server rendered English').toBe('en');
      await languageSettled(page);
      await expect(revisitButton, 'the revisit widget is German').toHaveAttribute('aria-label', DE.revisit);
      await expect(container, 'the bar is hidden').toBeHidden();
      await expectSingleUi(page, 'pushdown, after the hidden rebuild');
      const settled = await consentCookie(context);
      expect(settled.value, 'the consent cookie kept its value across the reload').toBe(stored.value);

      await revisitButton.click();
      await expect(title, 'the reopened bar is German').toHaveText(DE.title);
      await expect(container.locator('[data-faz-tag="accept-button"]').first()).toHaveText(DE.accept);
      await expect(container, 'the bar is on screen').toBeVisible();
      await expect(revisit).toBeHidden();
      // A full-width bar on the bottom edge.
      const bar = await settledBox(container, 'the reopened bar');
      expect(Math.round(bar.width), 'the bar spans the viewport').toBe(VIEWPORT.width);
      expect(Math.round(bar.y + bar.height), 'the bar sits on the bottom edge').toBe(VIEWPORT.height);

      await container.locator('[data-faz-tag="settings-button"]').first().click();
      const panel = container.locator('.faz-preference-wrapper');
      await expectGermanPreferences(page, panel);
      await expect(container, 'the bar is expanded').toHaveClass(/faz-consent-bar-expand/);
      await expect(page.locator('.faz-modal.faz-modal-open'), 'no separate window').toHaveCount(0);
      const open = await settledBox(container, 'the expanded bar');
      expect(open.height, 'the bar grew to hold the preference centre').toBeGreaterThan(bar.height);
      expect(open.y, 'and its top stays inside the viewport').toBeGreaterThanOrEqual(0);
      expect(Math.round(open.width), 'still spanning the viewport').toBe(VIEWPORT.width);
      // At rest the expanded bar sits on the bottom edge. (It slides up from
      // below the edge over about a second, so only a settled box says so.)
      expect(Math.round(open.y + open.height), 'the expanded bar ends on the bottom edge').toBe(VIEWPORT.height);
      // The rebuilt bar is laid out exactly as the one mounted on the first visit was.
      expectSameBox(open, firstOpenBox, 'the rebuilt bar is laid out as the first one was');
      await expect(panel.locator('[data-faz-tag="detail-title"]'), 'the panel title can be seen').toBeInViewport();
      await expect(panel.locator('[data-faz-tag="detail-save-button"]').first(), 'the save button can be reached').toBeInViewport();
      await expectSingleUi(page, 'pushdown, after reopening');

      const rec = await readRecording(page);
      expect(titlesShown(rec), 'the English bar was never on screen').toEqual([DE.title]);
      expect(visitor.bannerRequests.map((url) => new URL(url).pathname), 'one request, for German')
        .toEqual([expect.stringMatching(/\/faz\/v1\/banner\/de$/)]);
      expect(eventCount(rec, 'fazcookie_consent_update'), 'no consent update').toBe(0);
      expect(await consentCookie(context), 'the consent cookie was not rewritten').toEqual(settled);
    } finally {
      await context.close();
    }
  });

  test('returning visitor, CCPA banner: the revisit widget opens the German opt-out popup with the stored opt-out', async ({ browser }) => {
    await configure({ detection: 'page', banner: 'ccpa' });
    const visitor = await openVisitor(browser);
    const { context, page, container, title, revisit, revisitButton } = visitor;
    const popup = page.locator('[data-faz-tag="optout-popup"]');
    const optOut = page.locator('#fazCCPAOptOut');
    try {
      // First visit: the German CCPA notice, from one request.
      const first = await load(page, CCPA_ATTR_PAGE);
      expect(serverLanguage(first), 'the server rendered English').toBe('en');
      await expect(title, 'the CCPA notice is German').toHaveText(DE.title);
      const doNotSell = container.locator('[data-faz-tag="donotsell-button"]').first();
      await expect(doNotSell, 'the Do Not Sell link is German').toHaveText(DE.doNotSell);
      await languageSettled(page);
      const firstRec = await readRecording(page);
      expect(titlesShown(firstRec), 'only the German notice was on screen').toEqual([DE.title]);
      expect(visitor.bannerRequests.map((url) => new URL(url).pathname), 'one request, for German')
        .toEqual([expect.stringMatching(/\/faz\/v1\/banner\/de$/)]);

      // Opt out. Opting out revokes what the opt-out regime had allowed, so
      // the runtime reloads the page once the popup is closed; mark this
      // document to tell when that has happened.
      await page.evaluate(() => { (window as unknown as { __fazE2eFirstDocument?: boolean }).__fazE2eFirstDocument = true; });
      await doNotSell.click();
      await expect(popup, 'the opt-out popup opens').toBeVisible();
      await expect(popup.locator('[data-faz-tag="optout-title"]'), 'its title is German').toHaveText(DE.optoutTitle);
      await optOut.check();
      await popup.locator('[data-faz-tag="optout-confirm-button"]').first().click();
      await expect(popup.locator('[data-faz-tag="optout-success"]').first(), 'the opt-out is confirmed').toBeVisible();
      await popup.locator('[data-faz-tag="optout-close"]').first().click();
      await page.waitForFunction(
        () => !(window as unknown as { __fazE2eFirstDocument?: boolean }).__fazE2eFirstDocument
          && (window as unknown as { _fazConfig?: { _swapResolved?: boolean } })._fazConfig?._swapResolved === true,
        null,
        { timeout: 15_000 },
      );
      await expect(container, 'the notice stays closed').toBeHidden();
      await expect(revisitButton, 'the revisit widget appears').toBeVisible();
      const stored = await consentCookie(context);
      expect(decodeURIComponent(stored.value), 'a decision was recorded').toMatch(/action:yes/);

      // Come back.
      visitor.bannerRequests.length = 0;
      const second = await load(page, CCPA_ATTR_PAGE);
      expect(serverLanguage(second), 'the server rendered English again').toBe('en');
      await languageSettled(page);
      expect(visitor.bannerRequests.map((url) => new URL(url).pathname), 'one background request, for German')
        .toEqual([expect.stringMatching(/\/faz\/v1\/banner\/de$/)]);
      await expect(revisitButton, 'the revisit widget is German').toHaveAttribute('aria-label', DE.revisit);
      await expectSingleUi(page, 'CCPA, after the hidden rebuild');
      const settled = await consentCookie(context);
      expect(settled.value, 'the consent cookie kept its value across the reload').toBe(stored.value);

      // The widget opens the opt-out popup directly, not the notice.
      await revisitButton.click();
      await expect(popup, 'the opt-out popup opens').toBeVisible();
      await expect(popup.locator('[data-faz-tag="optout-title"]'), 'its title is German').toHaveText(DE.optoutTitle);
      await expect(popup.locator('[data-faz-tag="optout-option-title"]').first(), 'its option is German').toHaveText(DE.doNotSell);
      await expect(popup.locator('[data-faz-tag="optout-confirm-button"]').first(), 'its button is German').toHaveText(DE.save);
      await expect(optOut, 'the opt-out is still on').toBeChecked();
      await expect(container, 'the notice stays hidden').toBeHidden();
      await expect(revisit, 'the widget gives way to the popup').toBeHidden();
      await expectInsideViewport(popup.locator('[data-faz-tag="optout-title"]'), 'the popup title');
      await expectInsideViewport(popup.locator('[data-faz-tag="optout-confirm-button"]').first(), 'the popup button');
      await expectSingleUi(page, 'CCPA, after reopening');

      const rec = await readRecording(page);
      expect(titlesShown(rec), 'the notice was never on screen').toEqual([]);
      expect(eventCount(rec, 'fazcookie_consent_update'), 'no consent update').toBe(0);
      expect(visitor.bannerRequests.length, 'reopening asked for nothing more').toBe(1);
      expect(await consentCookie(context), 'the consent cookie was not rewritten').toEqual(settled);
    } finally {
      await context.close();
    }
  });

  test('Cache Compatibility Mode: the server stays English even with a German locale, the client swaps, and the answer is cached', async ({ browser }) => {
    try {
      // The mode stands down while jurisdiction routing is on, and the
      // audit-lab fixture forces routing on for the whole suite. Its lever
      // turns routing off, which is the state the mode is active in.
      wpEval(`update_option( 'faz_e2e_geo_runtime_off', 1 );`);
      await configure({ detection: 'page', cacheCompatibility: true });
      const state = wpEval(`echo "\n" . \\FazCookie\\Includes\\Cache_Compatibility::state();`).trim().split('\n').pop();
      expect(state, 'Cache Compatibility Mode is active, not paused').toBe('active');

      for (const [path, what] of [[LOCALE_PAGE, 'locale switched'], [ATTR_PAGE, '<html lang> rewritten']] as const) {
        const visitor = await openVisitor(browser);
        const { page, container, title } = visitor;
        try {
          const html = await load(page, path);
          expect(htmlLang(html), what + ': the document is German').toMatch(/^de\b/);
          // Under the mode only URL-stable sources may pick the server language.
          expect(serverLanguage(html), what + ': the server rendered English').toBe('en');
          await expect(title, what + ': the notice is German').toHaveText(DE.title);
          await expect(container.locator('[data-faz-tag="accept-button"]'), what + ': Accept is German').toHaveText(DE.accept);
          await expect(container.locator('[data-faz-tag="readmore-button"]'), what + ': the privacy link is German').toHaveText(DE.readMore);
          await expectInsideViewport(container, what + ': the notice');
          await languageSettled(page);
          await page.waitForTimeout(750);
          const rec = await readRecording(page);
          expect(titlesShown(rec), what + ': the English notice was never on screen').toEqual([DE.title]);
          expect(visitor.bannerRequests.map((url) => new URL(url).pathname), what + ': one request, for German')
            .toEqual([expect.stringMatching(/\/faz\/v1\/banner\/de$/)]);
          expect(rec.fetches.map((f) => f.cache), what + ': through the HTTP cache').toEqual(['default']);
          await expectSingleUi(page, what);

          // With nothing country-dependent in it the endpoint marks the payload
          // cacheable, and the request above left the cache in charge: the next
          // German page this visitor opens is localized without the network.
          expect(visitor.bannerCacheControl, what + ': the payload is publicly cacheable').toEqual([expect.stringMatching(/public/)]);
          expect(visitor.bannerCacheControl[0], what + ': for a while').toMatch(/max-age=[1-9]/);
          const again = await load(page, path + '&again=1');
          expect(serverLanguage(again), what + ': the next page is rendered in English too').toBe('en');
          await expect(title, what + ': and shows the German notice').toHaveText(DE.title);
          await languageSettled(page);
          const transfers = await page.evaluate(() => performance.getEntriesByType('resource')
            .filter((entry) => /\/faz\/v1\/banner\/de/.test(entry.name))
            .map((entry) => (entry as PerformanceResourceTiming).transferSize));
          expect(transfers, what + ': one banner fetch on the next page, answered from the HTTP cache').toEqual([0]);
          expect(titlesShown(await readRecording(page)), what + ': again never English').toEqual([DE.title]);

          const cachedUrl = (await readRecording(page)).fetches[0].url;
          wpEval('faz_clear_banner_template_cache();');
          await load(page, path + '&generation=next');
          await expect(title, what + ': the notice stays German after invalidation').toHaveText(DE.title);
          await languageSettled(page);
          const fresh = new URL((await readRecording(page)).fetches[0].url);
          expect(fresh.searchParams.get('template_generation'), what + ': a new browser cache key after invalidation')
            .not.toBe(new URL(cachedUrl).searchParams.get('template_generation'));
          const freshTransfer = await page.evaluate((url) =>
            (performance.getEntriesByName(url)[0] as PerformanceResourceTiming)?.transferSize ?? 0, fresh.href);
          expect(freshTransfer, what + ': the new template generation comes from the network').toBeGreaterThan(0);
        } finally {
          await visitor.context.close();
        }
      }
    } finally {
      await restoreInTest('jurisdiction runtime lever', restoreRuntimeLever);
    }
  });
});
