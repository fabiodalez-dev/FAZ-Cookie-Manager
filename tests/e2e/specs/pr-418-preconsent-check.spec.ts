/**
 * PR #418 — "what does a first visit get before the visitor chooses?"
 *
 * The cookie scan runs with the plugin's blocking switched off, because it
 * exists to discover. Preconsent_Check answers the other question: it fetches
 * up to ten same-site pages server-side the way a first visit arrives (no
 * cookies, a browser User-Agent, no scan marker, blocking on) and reports
 *   - Set-Cookie headers for cookies that are not necessary, judged by the
 *     site's own catalogue first (unknown ones reported as unclassified);
 *   - third-party scripts, iframes and tracking pixels left executable in the
 *     markup, and inline tracker bootstraps.
 * GET scans/preconsent reads the latest report, POST runs a new one; the
 * Cookies page draws it and offers a button; the local PHP scan runs it on the
 * pages it reached.
 *
 * Fixture: tests/e2e/fixtures/plugins/faz-e2e-pr418-lab. Its pre-consent page
 * answers with four Set-Cookie headers (catalogued marketing, catalogued
 * necessary, unknown, a deletion) and markup holding an executable unknown
 * third-party script and frame, a 1x1 third-party image, an ordinary
 * third-party image, a parked script, a commented-out script, a <noscript>
 * pixel and a first-party script.
 *
 * State: the plugin's `script_blocking` and `banner_control` settings, the
 * stored report, scan history/details/counter and the lab options are
 * snapshotted and put back; every catalogue row this file creates is deleted.
 */
import type { Browser, Page } from '@playwright/test';
import { expect, test } from '../fixtures/wp-fixture';
import {
  fazApiGet,
  fazApiPost,
  listCategories,
  listCookies,
  openCookiesPage,
} from '../utils/faz-api';
import {
  clearAllFazCookieCaches,
  ensureFixturePlugin,
  listActivePluginFiles,
  restoreActivePluginFiles,
  setOption,
  wp,
  wpEval,
} from '../utils/wp-env';
import {
  ensureLabPage,
  HOME_COOKIE_OPTION,
  LAB_PLUGIN,
  makeToken,
  PRECONSENT_OPTION,
  PRECONSENT_PAGE_SLUG,
  purgeLabCookies,
  restoreOptions,
  SCAN_STATE_OPTIONS,
  setLabToken,
  snapshotOptions,
  TOKEN_OPTION,
  type OptionSnapshot,
} from '../utils/pr418-lab';

const WP_BASE = process.env.WP_BASE_URL ?? 'http://127.0.0.1:9998';
const HOME = `${WP_BASE}/`;
// The User-Agent the check itself sends (Preconsent_Check::USER_AGENT), so the
// spec's own first-visit fetch receives the same render.
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

type ReportCookie = { name: string; category: string; page: string; pages: number };
type ReportResource = { kind: string; url: string; host: string; tracker: boolean; label: string; category: string; page: string; pages: number };
type Report = {
  date: string;
  pages: string[];
  pages_failed: number;
  cookies: ReportCookie[];
  resources: ReportResource[];
  trackers: number;
  truncated: boolean;
};

function decode(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

async function runCheck(page: Page, nonce: string, urls: string[]): Promise<Report> {
  const res = await fazApiPost<{ report: Report }>(page, nonce, 'scans/preconsent', { urls });
  expect(res.status, `scans/preconsent POST answers 200: ${JSON.stringify(res.data).slice(0, 200)}`).toBe(200);
  expect(res.data.report, 'the POST returns the report it stored').toBeTruthy();
  return res.data.report;
}

/** What a first visit really receives: a fresh context, no cookies, the check's own User-Agent. */
async function firstVisit(browser: Browser, url: string): Promise<{ setCookie: string; html: string }> {
  const ctx = await browser.newContext({ userAgent: BROWSER_UA });
  try {
    const res = await ctx.request.get(url, { maxRedirects: 0 });
    expect(res.status(), `${url} answers 200 to a first visit`).toBe(200);
    const setCookie = res
      .headersArray()
      .filter((h) => h.name.toLowerCase() === 'set-cookie')
      .map((h) => h.value)
      .join('\n');
    return { setCookie, html: await res.text() };
  } finally {
    await ctx.close();
  }
}

function categoryName(categories: any[], slug: string): string {
  const cat = categories.find((c: any) => c.slug === slug);
  expect(cat, `category ${slug} exists`).toBeTruthy();
  const name = cat.name;
  if (typeof name === 'string') return name;
  return String(name?.en ?? Object.values(name ?? {})[0] ?? slug);
}

test.describe('PR #418 — pre-consent check', () => {
  test.describe.configure({ mode: 'serial', timeout: 180_000 });


  let initialPlugins: string[] = [];
  let snapshot: OptionSnapshot = {};
  let settingsSnapshot: Record<string, any> | null = null; // REST view, the base for each test configuration
  let pcUrl = '';
  const token = makeToken('pc');
  const n = {
    mkt: `_faz418_pc_mkt_${token}`,
    nec: `_faz418_pc_nec_${token}`,
    unk: `_faz418_pc_unk_${token}`,
    del: `_faz418_pc_del_${token}`,
    home: `_faz418_home_${token}`,
  };
  const urls = {
    script: `https://cdn.faz418-unknown.example/widget-${token}.js`,
    frame: `https://embed.faz418-unknown.example/frame-${token}`,
    pixel: `https://px.faz418-unknown.example/collect?id=${token}`,
  };

  async function applyServerCookieGuard(page: Page, nonce: string, on: boolean): Promise<void> {
    if (!settingsSnapshot) {
      const read = await fazApiGet<Record<string, any>>(page, nonce, 'settings');
      expect(read.status).toBe(200);
      expect(read.data?.code, 'settings GET returned a WP_Error').toBeUndefined();
      settingsSnapshot = read.data;
    }
    const res = await fazApiPost(page, nonce, 'settings', {
      script_blocking: { ...(settingsSnapshot.script_blocking ?? {}), block_server_cookies: on },
      banner_control: { ...(settingsSnapshot.banner_control ?? {}), status: true, cache_compatibility: false },
    });
    expect(res.status, 'test configuration applied').toBe(200);
  }

  /** Catalogue the marketing and necessary probes once, through the REST API like an administrator. */
  async function seedCatalogue(page: Page, nonce: string): Promise<void> {
    const existing = await listCookies(page, nonce);
    const categories = await listCategories(page, nonce);
    const idOf = (slug: string) => Number(categories.find((c: any) => c.slug === slug)?.id ?? 0);
    for (const [name, slug] of [[n.mkt, 'marketing'], [n.nec, 'necessary']] as const) {
      if (existing.some((row: any) => row.name === name)) continue;
      expect(idOf(slug), `category ${slug} exists`).toBeGreaterThan(0);
      const res = await fazApiPost(page, nonce, 'cookies', {
        name,
        category: idOf(slug),
        domain: '127.0.0.1',
        description: { en: `PR418 pre-consent probe (${slug}).` },
        duration: { en: '1 year' },
      });
      expect(res.status, `seed ${name}`).toBeGreaterThanOrEqual(200);
      expect(res.status, `seed ${name}`).toBeLessThan(300);
    }
    clearAllFazCookieCaches();
  }

  test.beforeAll(() => {
    test.setTimeout(120_000);
    initialPlugins = listActivePluginFiles();
    // faz_settings is snapshotted whole: the guard tests below change two of its groups.
    snapshot = snapshotOptions([...SCAN_STATE_OPTIONS, TOKEN_OPTION, HOME_COOKIE_OPTION, 'faz_settings']);
    ensureFixturePlugin(LAB_PLUGIN);
    purgeLabCookies();
    setLabToken(token);
    pcUrl = ensureLabPage(PRECONSENT_PAGE_SLUG, 'FAZ PR418 pre-consent lab');
  });

  test.afterAll(() => {
    test.setTimeout(120_000);
    purgeLabCookies();
    wpEval(`$p = get_page_by_path( ${JSON.stringify(PRECONSENT_PAGE_SLUG)}, OBJECT, 'page' ); if ( $p ) { wp_delete_post( $p->ID, true ); }`);
    restoreOptions(snapshot);
    restoreActivePluginFiles(initialPlugins);
    clearAllFazCookieCaches();
  });

  test('before any check GET answers null, and the Cookies page offers the check with its explanation', async ({ page, loginAsAdmin }) => {
    wpEval(`delete_option( '${PRECONSENT_OPTION}' );`);
    const nonce = await openCookiesPage(page, loginAsAdmin);
    const read = await fazApiGet<{ report: Report | null }>(page, nonce, 'scans/preconsent');
    expect(read.status).toBe(200);
    expect(read.data.report).toBeNull();

    const bar = page.locator('#faz-preconsent-bar');
    await expect(bar).toBeVisible({ timeout: 15_000 });
    await expect(bar.locator('strong')).toHaveText('Before consent');
    await expect(bar.getByRole('button', { name: 'Check what loads before consent' })).toBeEnabled();
    await expect(bar).toContainText('the way a first visit arrives');
  });

  test('the endpoints answer administrators only, and an anonymous POST runs nothing', async ({ browser }) => {
    wpEval(`delete_option( '${PRECONSENT_OPTION}' );`);
    const ctx = await browser.newContext();
    try {
      const get = await ctx.request.get(`${WP_BASE}/?rest_route=/faz/v1/scans/preconsent`);
      expect([401, 403], 'anonymous GET is refused').toContain(get.status());
      const post = await ctx.request.post(`${WP_BASE}/?rest_route=/faz/v1/scans/preconsent`, {
        headers: { 'Content-Type': 'application/json' },
        data: { urls: [HOME] },
      });
      expect([401, 403], 'anonymous POST is refused').toContain(post.status());
    } finally {
      await ctx.close();
    }
    const stored = wpEval(`echo false === get_option( '${PRECONSENT_OPTION}', false ) ? 'none' : 'stored';`).trim();
    expect(stored, 'no report was produced by the refused request').toBe('none');
  });

  test('a first visit\'s Set-Cookie headers: non-necessary and unknown cookies are reported, necessary ones and deletions are not', async ({ page, browser, loginAsAdmin }) => {
    const nonce = await openCookiesPage(page, loginAsAdmin);
    await seedCatalogue(page, nonce);
    await applyServerCookieGuard(page, nonce, false);

    // The ground truth this report must describe.
    const visit = await firstVisit(browser, pcUrl);
    expect(visit.setCookie, 'a first visit receives the marketing cookie while the guard is off').toContain(`${n.mkt}=`);

    const report = await runCheck(page, nonce, [pcUrl]);
    expect(report.pages, 'home first, then the requested page').toEqual([HOME, pcUrl]);
    expect(report.pages_failed).toBe(0);

    const byName = new Map(report.cookies.map((c) => [c.name, c]));
    expect(byName.get(n.mkt)?.category, 'catalogued marketing cookie, judged by the site\'s catalogue').toBe('marketing');
    expect(byName.get(n.mkt)?.page).toBe(pcUrl);
    expect(byName.get(n.unk), 'a cookie nothing knows is reported').toBeTruthy();
    expect(byName.get(n.unk)?.category, 'reported as unclassified').toBe('');
    expect(byName.has(n.nec), 'a necessary cookie needs no consent and is not reported').toBe(false);
    expect(byName.has(n.del), 'a deletion header stores nothing').toBe(false);

    const read = await fazApiGet<{ report: Report }>(page, nonce, 'scans/preconsent');
    expect(read.status).toBe(200);
    expect(read.data.report, 'GET returns the report the POST stored').toEqual(report);
  });

  test('the markup: executable third-party script, frame and pixel are listed; parked, commented, noscript, first-party and ordinary images are not', async ({ page, browser, loginAsAdmin }) => {
    const nonce = await openCookiesPage(page, loginAsAdmin);
    await applyServerCookieGuard(page, nonce, false);
    const report = await runCheck(page, nonce, [pcUrl]);
    const resources = report.resources;

    const script = resources.find((r) => r.kind === 'script' && r.url === urls.script);
    expect(script, 'unknown third-party script left executable').toBeTruthy();
    expect(script?.tracker, 'an unknown third party is listed but not called a tracker').toBe(false);
    expect(script?.host).toBe('cdn.faz418-unknown.example');

    const frame = resources.find((r) => r.kind === 'iframe' && r.url === urls.frame);
    expect(frame, 'third-party frame listed').toBeTruthy();
    expect(frame?.tracker).toBe(false);

    const pixel = resources.find((r) => r.kind === 'pixel' && r.url === urls.pixel);
    expect(pixel, 'a 1x1 third-party image is a tracking pixel').toBeTruthy();
    expect(pixel?.tracker).toBe(true);

    const all = resources.map((r) => r.url).join('\n');
    for (const absent of ['faz418-parked.example', 'faz418-commented.example', 'faz418-noscript.example', 'images.faz418-unknown.example', 'faz418-first-party']) {
      expect(all, `${absent} must not be listed`).not.toContain(absent);
    }

    // Trackers first: they are the findings that need action.
    const firstNonTracker = resources.findIndex((r) => !r.tracker);
    const lastTracker = resources.map((r) => r.tracker).lastIndexOf(true);
    expect(firstNonTracker === -1 || lastTracker < firstNonTracker, 'trackers are sorted before other resources').toBe(true);
    expect(report.trackers, 'trackers = tracker resources + reported cookies').toBe(resources.filter((r) => r.tracker).length + report.cookies.length);

    // The inline Pinterest bootstrap: whether the blocker parks it is the site's
    // configuration. The report must match the markup a first visit receives.
    const visit = await firstVisit(browser, pcUrl);
    const tag = visit.html.match(new RegExp(`<script\\b([^>]*)>[^<]*pintrk\\('load','faz418${token}'`));
    expect(tag, 'the fixture\'s inline tag is in the first-visit markup').toBeTruthy();
    const typeAttr = (tag?.[1].match(/\btype\s*=\s*["']?([^"'\s>]+)/i)?.[1] ?? '').toLowerCase();
    const executable = typeAttr === '' || ['text/javascript', 'application/javascript', 'module'].includes(typeAttr);
    const inline = resources.find((r) => r.kind === 'inline' && r.label === 'Pinterest Tag');
    if (executable) {
      expect(inline, 'an executable inline tracker bootstrap is reported').toBeTruthy();
      expect(inline?.tracker).toBe(true);
    } else {
      expect(inline, 'a parked inline bootstrap is not reported').toBeUndefined();
    }
  });

  test('with the server-cookie guard on, a first visit no longer receives the marketing cookie and the report says so', async ({ page, browser, loginAsAdmin }) => {
    const nonce = await openCookiesPage(page, loginAsAdmin);
    await seedCatalogue(page, nonce);
    await applyServerCookieGuard(page, nonce, true);
    try {
      const visit = await firstVisit(browser, pcUrl);
      expect(visit.setCookie, 'the guard strips the catalogued marketing cookie before consent').not.toContain(`${n.mkt}=`);
      expect(visit.setCookie, 'an unknown cookie fails permissive and still arrives').toContain(`${n.unk}=`);

      const report = await runCheck(page, nonce, [pcUrl]);
      const names = report.cookies.map((c) => c.name);
      expect(names, 'measured with blocking on: what was stripped is not reported').not.toContain(n.mkt);
      expect(names).toContain(n.unk);
    } finally {
      await applyServerCookieGuard(page, nonce, false);
    }
  });

  test('the check is bounded: ten pages at most, home first, duplicates and other sites dropped, unreachable pages counted', async ({ page, loginAsAdmin }) => {
    const nonce = await openCookiesPage(page, loginAsAdmin);
    const missing = Array.from({ length: 12 }, (_, i) => `${WP_BASE}/faz418-missing-${token}-${i}/`);
    const report = await runCheck(page, nonce, [pcUrl, pcUrl, 'https://example.org/elsewhere/', ...missing]);

    expect(report.pages, 'never more than ten pages').toHaveLength(10);
    expect(report.pages[0]).toBe(HOME);
    expect(report.pages.filter((u) => u === pcUrl), 'a page is fetched once').toHaveLength(1);
    expect(report.pages.join('\n'), 'another site is never fetched').not.toContain('example.org');
    expect(report.pages_failed, 'the eight 404 pages are counted as not fetched').toBe(8);

    const tooMany = await fazApiPost<any>(page, nonce, 'scans/preconsent', {
      urls: Array.from({ length: 51 }, (_, i) => `${WP_BASE}/?p=${i}`),
    });
    expect(tooMany.status, 'the REST schema refuses more than 50 URLs').toBe(400);
  });

  test('each list in the stored report is cut at 50 entries and the report says it was cut', async ({ page, loginAsAdmin }) => {
    const nonce = await openCookiesPage(page, loginAsAdmin);
    const report = await runCheck(page, nonce, [`${pcUrl}${pcUrl.includes('?') ? '&' : '?'}faz418_many=1`]);
    expect(report.resources, 'at most 50 resources are kept').toHaveLength(50);
    expect(report.truncated, 'the report states it was truncated').toBe(true);
    expect(report.resources.filter((r) => r.host.endsWith('.faz418-many.example')).length).toBeGreaterThan(40);

    const plain = await runCheck(page, nonce, [pcUrl]);
    expect(plain.truncated, 'a page under the bound is not marked truncated').toBe(false);
  });

  test('the Cookies page draws the stored report: cookies with the site\'s category names, trackers, other resources and the limits', async ({ page, loginAsAdmin }) => {
    let nonce = await openCookiesPage(page, loginAsAdmin);
    await seedCatalogue(page, nonce);
    await applyServerCookieGuard(page, nonce, false);
    await runCheck(page, nonce, [pcUrl]);
    const marketing = categoryName(await listCategories(page, nonce), 'marketing');

    nonce = await openCookiesPage(page, loginAsAdmin);
    const bar = page.locator('#faz-preconsent-bar');
    await expect(bar).toContainText('On 2 page(s), these were set or left running before the visitor chose:', { timeout: 15_000 });
    await expect(bar.locator('ul').first().locator('li', { hasText: n.mkt })).toHaveText(`Cookie ${n.mkt} (${marketing})`);
    await expect(bar.locator('li', { hasText: n.unk }).first()).toHaveText(`Cookie ${n.unk} (not classified)`);
    await expect(bar.locator('li', { hasText: n.nec })).toHaveCount(0);
    await expect(bar.locator('li', { hasText: urls.pixel }).first()).toHaveText(`Tracking pixel: ${urls.pixel}`);

    const details = bar.locator('details');
    await expect(details.locator('summary')).toContainText(/\d+ other third-party resource\(s\) load before consent/);
    await details.locator('summary').click();
    await expect(details.locator('li', { hasText: urls.script })).toHaveText(`Script: ${urls.script}`);
    await expect(details.locator('li', { hasText: urls.frame })).toHaveText(`Embedded frame: ${urls.frame}`);
    await expect(bar).toContainText('Server-side, markup and headers only');
  });

  test('the button runs a new check and redraws the result', async ({ page, loginAsAdmin }) => {
    await openCookiesPage(page, loginAsAdmin);
    const before = wpEval(`$r = get_option( '${PRECONSENT_OPTION}' ); echo is_array( $r ) ? $r['date'] : '';`).trim();
    const bar = page.locator('#faz-preconsent-bar');
    const button = bar.getByRole('button', { name: 'Check what loads before consent' });
    await expect(button).toBeVisible({ timeout: 15_000 });
    // The stored date has one-second resolution.
    await page.waitForTimeout(1_100);

    // Hold the request for a moment so the running state can be observed;
    // the request itself goes through unchanged.
    await page.route(
      (u) => decode(u.toString()).includes('faz/v1/scans/preconsent'),
      async (route) => {
        if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 2_000));
        await route.continue();
      },
    );
    const posted = page.waitForResponse(
      (r) => decode(r.url()).includes('faz/v1/scans/preconsent') && r.request().method() === 'POST',
      { timeout: 120_000 },
    );
    await button.click();
    await expect(bar.getByRole('button', { name: 'Checking…' }), 'the button shows the check is running').toBeDisabled();
    const response = await posted;
    expect(response.request().postDataJSON()?.urls, 'the button checks the home page and published content').toEqual([]);
    const body = await response.json();
    const pages = (body?.report?.pages ?? []) as string[];
    expect(pages[0]).toBe(HOME);
    expect(pages.length).toBeLessThanOrEqual(10);

    // The sentence counts the pages that were retrieved, not the ones tried.
    const retrieved = pages.length - Number(body.report.pages_failed ?? 0);
    expect(retrieved, 'at least the home page was retrieved').toBeGreaterThan(0);
    await expect(bar).toContainText(new RegExp(`On ${retrieved} page\\(s\\)`), { timeout: 15_000 });
    await expect(bar.getByRole('button', { name: 'Check what loads before consent' })).toBeEnabled();
    const after = wpEval(`$r = get_option( '${PRECONSENT_OPTION}' ); echo is_array( $r ) ? $r['date'] : '';`).trim();
    expect(after, 'a new report was stored').not.toBe(before);
  });

  test('the local PHP scan leaves a pre-consent report of the pages it reached, and records its cookies as load-time', async ({ page, loginAsAdmin }) => {
    test.setTimeout(240_000);
    const maxId = Number(wpEval(`global $wpdb; echo (int) $wpdb->get_var( "SELECT MAX(cookie_id) FROM {$wpdb->prefix}faz_cookies" );`).trim()) || 0;
    wpEval(`delete_option( '${PRECONSENT_OPTION}' );`);
    setOption(HOME_COOKIE_OPTION, 'yes');
    try {
      const output = wp(['faz', 'scan', '--max-pages=1'], { allowRetry: false });
      expect(output).toContain('Scan complete');

      const report = JSON.parse(wpEval(`echo wp_json_encode( get_option( '${PRECONSENT_OPTION}', null ) );`)) as Report | null;
      expect(report, 'the local scan stored a pre-consent report').toBeTruthy();
      expect(report?.pages?.[0]).toBe(HOME);
      expect(report?.cookies.map((c) => c.name), 'the home page cookie a first visit receives is reported').toContain(n.home);

      const nonce = await openCookiesPage(page, loginAsAdmin);
      const rows = await listCookies(page, nonce);
      const row = rows.find((r: any) => r.name === n.home);
      expect(row, 'the local scan catalogued the home page cookie').toBeTruthy();
      expect(row?.trigger, 'a Set-Cookie on the page response is set on load').toBe('load');
      expect(row?.storage).toBe('cookie');
    } finally {
      setOption(HOME_COOKIE_OPTION, 'no');
      // Rows this local scan added beyond the lab's own (purged in afterAll).
      wpEval(`global $wpdb; $wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->prefix}faz_cookies WHERE cookie_id > %d", ${maxId} ) );`);
      clearAllFazCookieCaches();
    }
  });
});
