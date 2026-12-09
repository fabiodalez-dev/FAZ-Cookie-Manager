/**
 * PR #418 — the browser scan discovers Web Storage, and records WHEN it saw
 * each item (there when the page had loaded, or only afterwards).
 *
 * Before #418 the browser scan read document.cookie only: a tracker keeping
 * its identifiers in localStorage / sessionStorage left nothing to declare.
 * Now the engine snapshots this origin's Web Storage before each page, imports
 * the keys the page wrote as a separate `storage` list, and the server stores
 * each key in the catalogue with meta.storage. Every observation also carries
 * meta.trigger ('load' | 'after_load'), earliest wins, and an existing row's
 * trigger only ever moves towards 'load'. The admin list, the banner's audit
 * table, [faz_cookie_table] and the generated policy label storage rows
 * "Local storage" / "Session storage".
 *
 * Fixture: tests/e2e/fixtures/plugins/faz-e2e-pr418-lab. Its storage page
 * writes, on load, a localStorage key, a sessionStorage key, a key with the
 * plugin's own `faz_` prefix and a cookie; on the first pointer/key/scroll
 * event it writes a second localStorage key and a second cookie. Every name
 * carries a per-run token.
 *
 * The real crawl is limited to that one page by rewriting the scans/discover
 * response in the browser. A one-page, page-capped run is a partial scan, so
 * the consecutive-miss tally of every other catalogue row is not touched.
 *
 * State: the lab plugin is activated and the previous active set restored;
 * scan history/details/counter, the pre-consent report and the lab options are
 * snapshotted and put back; every catalogue row and page this file creates is
 * deleted in afterAll.
 *
 * Serial dependency: the first test runs the scan. The second, the third and
 * the last one read the rows it imported, so they cannot run on their own:
 * with a --grep that leaves the first test out, listCookiesUntil() gives up
 * after 30 s with "Cookies still missing". Run the whole file, or include the
 * first test in the filter.
 */
import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/wp-fixture';
import {
  fazApiPost,
  fazApiPut,
  findCategoryId,
  listCookies,
  listCookiesUntil,
  openCookiesPage,
} from '../utils/faz-api';
import {
  clearAllFazCookieCaches,
  ensureFixturePlugin,
  listActivePluginFiles,
  restoreActivePluginFiles,
  setLabToken as setScanLabToken,
  upsertPage,
  wp,
  wpEval,
} from '../utils/wp-env';
import {
  ensureLabPage,
  importIntoCatalogue,
  LAB_PLUGIN,
  makeToken,
  purgeLabCookies,
  restoreOptions,
  SCAN_STATE_OPTIONS,
  setLabToken,
  snapshotOptions,
  STORAGE_PAGE_SLUG,
  TOKEN_OPTION,
  type OptionSnapshot,
} from '../utils/pr418-lab';
import { clickFirstVisible } from '../utils/ui';

const WP_BASE = process.env.WP_BASE_URL ?? 'http://127.0.0.1:9998';
const DECLARATIONS_SLUG = 'faz-pr418-declarations';

type CatalogueRow = {
  id?: number;
  cookie_id?: number;
  name: string;
  category?: number;
  storage?: string;
  trigger?: string;
  last_reviewed?: string;
  discovered?: boolean;
};

function decode(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

function rowNamed(rows: CatalogueRow[], name: string): CatalogueRow | undefined {
  return rows.find((row) => String(row.name ?? '') === name);
}

function rowId(row: CatalogueRow | undefined): number {
  return Number(row?.id ?? row?.cookie_id ?? 0);
}

/**
 * Run the Cookies page's own browser scan, restricted to `url`: the discover
 * response is rewritten in the browser so the engine crawls only that page.
 * Everything after discovery — the iframe crawl, the Web Storage snapshot, the
 * interaction step, the import and the follow-up pre-consent request — is the
 * product's own code path.
 */
async function runBrowserScanOn(page: Page, url: string): Promise<{ preconsentRequest: any; preconsentResponse: any }> {
  const isDiscover = (u: URL) => decode(u.toString()).includes('faz/v1/scans/discover');
  await page.route(
    isDiscover,
    async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.urls = [url];
      body.priority_urls = [];
      body.total = 1;
      body.incremental = false;
      await route.fulfill({ response, json: body });
    },
  );
  await page.evaluate(() => {
    try {
      localStorage.removeItem('faz_scan_fingerprint');
    } catch {
      // A blocked storage area only disables incremental scanning.
    }
  });

  const preconsent = page.waitForResponse(
    (r) => decode(r.url()).includes('faz/v1/scans/preconsent') && r.request().method() === 'POST',
    { timeout: 240_000 },
  );

  await page.locator('#faz-scan-btn').click();
  await page.locator('#faz-scan-dropdown .faz-dropdown-item[data-depth="10"]').click();
  await page.waitForFunction(() => !document.querySelector('.faz-scan-progress-wrap'), null, { timeout: 180_000 });
  await expect(page.locator('.faz-toast').last()).toContainText('Scan complete', { timeout: 20_000 });

  const response = await preconsent;
  const preconsentRequest = response.request().postDataJSON();
  const preconsentResponse = await response.json();
  await page.unroute(isDiscover);
  return { preconsentRequest, preconsentResponse };
}

test.describe('PR #418 — Web Storage discovery and scan trigger', () => {
  test.describe.configure({ mode: 'serial', timeout: 300_000 });

  let initialPlugins: string[] = [];
  let snapshot: OptionSnapshot = {};
  let storageUrl = '';
  const token = makeToken('ws');
  const names = {
    lsLoad: `_faz418_ls_load_${token}`,
    ssLoad: `_faz418_ss_load_${token}`,
    lsInt: `_faz418_ls_int_${token}`,
    ckLoad: `_faz418_ck_load_${token}`,
    ckInt: `_faz418_ck_int_${token}`,
    own: `faz_418_own_${token}`,
  };

  test.beforeAll(() => {
    test.setTimeout(180_000);
    initialPlugins = listActivePluginFiles();
    snapshot = snapshotOptions([
      ...SCAN_STATE_OPTIONS,
      TOKEN_OPTION,
      'faz_e2e_scan_lab_token',
      'faz_e2e_woo_lab_token',
    ]);
    ensureFixturePlugin(LAB_PLUGIN);
    purgeLabCookies();
    setLabToken(token);
    storageUrl = ensureLabPage(STORAGE_PAGE_SLUG, 'FAZ PR418 storage lab');
  });

  test.afterAll(() => {
    test.setTimeout(180_000);
    purgeLabCookies();
    for (const slug of [STORAGE_PAGE_SLUG, DECLARATIONS_SLUG]) {
      wpEval(`$p = get_page_by_path( ${JSON.stringify(slug)}, OBJECT, 'page' ); if ( $p ) { wp_delete_post( $p->ID, true ); }`);
    }
    restoreOptions(snapshot);
    restoreActivePluginFiles(initialPlugins);
    clearAllFazCookieCaches();
  });

  test('a browser scan imports the localStorage and sessionStorage keys a page wrote, and leaves the plugin\'s own keys out', async ({ page, loginAsAdmin }) => {
    const nonce = await openCookiesPage(page, loginAsAdmin);
    const { preconsentRequest, preconsentResponse } = await runBrowserScanOn(page, storageUrl);

    const rows = (await listCookiesUntil(page, nonce, [names.lsLoad, names.ssLoad, names.lsInt, names.ckLoad])) as CatalogueRow[];

    expect(rowNamed(rows, names.lsLoad)?.storage, 'localStorage key stored as Local storage').toBe('local');
    expect(rowNamed(rows, names.ssLoad)?.storage, 'sessionStorage key stored as Session storage').toBe('session');
    expect(rowNamed(rows, names.lsInt)?.storage, 'key written after the interaction is still Local storage').toBe('local');
    expect(rowNamed(rows, names.ckLoad)?.storage, 'a cookie stays a cookie').toBe('cookie');
    expect(rowNamed(rows, names.lsLoad)?.discovered, 'storage keys enter the catalogue as discoveries').toBe(true);
    expect(rowNamed(rows, names.own), 'a key with the plugin\'s own faz_ prefix is never imported').toBeUndefined();

    // The Cookies page follows every browser scan with the pre-consent check
    // on the pages it just scanned.
    expect(Array.isArray(preconsentRequest?.urls), 'the follow-up check names the scanned pages').toBe(true);
    expect(preconsentRequest.urls).toContain(storageUrl);
    expect(preconsentResponse?.report?.pages?.[0], 'the check always starts at the home page').toBe(`${WP_BASE}/`);
    expect(preconsentResponse.report.pages).toContain(storageUrl);
  });

  test('each discovery records whether it was there on load or appeared only afterwards', async ({ page, loginAsAdmin }) => {
    const nonce = await openCookiesPage(page, loginAsAdmin);
    const rows = (await listCookiesUntil(page, nonce, [names.lsLoad, names.lsInt, names.ckLoad, names.ckInt])) as CatalogueRow[];

    expect(rowNamed(rows, names.lsLoad)?.trigger, 'storage written while the page loaded').toBe('load');
    expect(rowNamed(rows, names.ssLoad)?.trigger).toBe('load');
    expect(rowNamed(rows, names.ckLoad)?.trigger, 'cookie written while the page loaded').toBe('load');
    expect(rowNamed(rows, names.lsInt)?.trigger, 'storage written only after pointer/key/scroll').toBe('after_load');
    expect(rowNamed(rows, names.ckInt)?.trigger, 'cookie written only after pointer/key/scroll').toBe('after_load');
  });

  test('the Cookies list labels storage rows and rows that appeared after load, and nothing else', async ({ page, loginAsAdmin }) => {
    await openCookiesPage(page, loginAsAdmin);
    const tbody = page.locator('#faz-cookies-tbody');
    await expect(tbody.locator('tr', { hasText: names.lsInt })).toHaveCount(1, { timeout: 20_000 });

    const lsIntRow = tbody.locator('tr', { hasText: names.lsInt });
    await expect(lsIntRow.locator('.faz-cookie-storage-badge')).toHaveText('Local storage');
    await expect(lsIntRow.locator('.faz-cookie-trigger-badge')).toHaveText('After page load');
    await expect(lsIntRow.locator('.faz-cookie-trigger-badge')).toHaveAttribute('title', /simulated a visitor .* or only on a delay/);

    const ssRow = tbody.locator('tr', { hasText: names.ssLoad });
    await expect(ssRow.locator('.faz-cookie-storage-badge')).toHaveText('Session storage');
    await expect(ssRow.locator('.faz-cookie-trigger-badge'), 'a load-time row carries no trigger badge').toHaveCount(0);

    const ckIntRow = tbody.locator('tr', { hasText: names.ckInt });
    await expect(ckIntRow.locator('.faz-cookie-storage-badge'), 'a cookie is not labelled as storage').toHaveCount(0);
    await expect(ckIntRow.locator('.faz-cookie-trigger-badge')).toHaveText('After page load');

    const ckLoadRow = tbody.locator('tr', { hasText: names.ckLoad });
    await expect(ckLoadRow.locator('.faz-cookie-storage-badge')).toHaveCount(0);
    await expect(ckLoadRow.locator('.faz-cookie-trigger-badge')).toHaveCount(0);
  });

  test('the import boundary keeps only local/session keys, drops plugin and wp-admin keys, and never relabels a cookie', async ({ page, loginAsAdmin }) => {
    const nonce = await openCookiesPage(page, loginAsAdmin);
    const t = makeToken('imp');
    const n = {
      local: `_faz418_imp_local_${t}`,
      session: `_faz418_imp_session_${t}`,
      alias: `_faz418_imp_alias_${t}`,
      cookieKind: `_faz418_imp_cookiekind_${t}`,
      noKind: `_faz418_imp_nokind_${t}`,
      own: `faz_418_imp_own_${t}`,
      wpData: `WP_DATA_USER_418${t}`,
      autosave: `wp-autosave-418${t}`,
      dup: `_faz418_imp_dup_${t}`,
      shared: `_faz418_imp_shared_${t}`,
      both: `_faz418_imp_both_${t}`,
      plain: `_faz418_imp_pct_${t}`,
      encoded: `_faz418_imp_pct_${t}%41`,
      long: `_faz418_imp_long_${t}_${'a'.repeat(260)}`,
      slashed: `_faz418_imp_back\\slash_${t}`,
      ckTrig: `_faz418_imp_cktrig_${t}`,
      ckBogus: `_faz418_imp_ckbogus_${t}`,
    };
    try {
      await importIntoCatalogue(page, nonce, {
        cookies: [
          { name: n.shared, domain: '127.0.0.1', trigger: 'after_load' },
          { name: n.ckTrig, domain: '127.0.0.1', trigger: ' After_Load ' },
          { name: n.ckBogus, domain: '127.0.0.1', trigger: 'whenever' },
        ],
        storage: [
          { name: n.local, kind: 'local', trigger: 'after_load', domain: '127.0.0.1' },
          { name: n.session, kind: 'session', trigger: 'load' },
          { name: n.alias, kind: 'localStorage' },
          { name: n.cookieKind, kind: 'cookie' },
          { name: n.noKind },
          { name: n.own, kind: 'local' },
          { name: n.wpData, kind: 'local' },
          { name: n.autosave, kind: 'session' },
          { name: n.dup, kind: 'local' },
          { name: n.dup, kind: 'local' },
          { name: n.shared, kind: 'local', trigger: 'load' },
          { name: n.long, kind: 'local' },
          { name: n.slashed, kind: 'local' },
          { name: n.both, kind: 'local' },
          { name: n.both, kind: 'session' },
          { name: n.plain, kind: 'local' },
          { name: n.encoded, kind: 'local' },
        ],
      });

      const rows = (await listCookiesUntil(page, nonce, [n.local, n.session, n.alias, n.dup, n.shared])) as CatalogueRow[];

      expect(rowNamed(rows, n.local)?.storage).toBe('local');
      expect(rowNamed(rows, n.local)?.trigger).toBe('after_load');
      expect(rowNamed(rows, n.session)?.storage).toBe('session');
      expect(rowNamed(rows, n.session)?.trigger).toBe('load');
      expect(rowNamed(rows, n.alias)?.storage, '"localStorage" is read as local').toBe('local');
      expect(rowNamed(rows, n.alias)?.trigger, 'no trigger sent, none recorded').toBe('');

      for (const dropped of [n.cookieKind, n.noKind, n.own, n.wpData, n.autosave]) {
        expect(rowNamed(rows, dropped), `${dropped.slice(0, 40)} must not enter the catalogue`).toBeUndefined();
      }
      expect(rows.filter((row) => row.name === n.dup), 'one row per kind:name').toHaveLength(1);

      const shared = rows.filter((row) => row.name === n.shared);
      expect(shared, 'a cookie and a storage key with one name stay one row').toHaveLength(1);
      expect(shared[0].storage, 'that row is the cookie, not relabelled as storage').toBe('cookie');
      expect(shared[0].trigger).toBe('after_load');

      const both = rows.filter((row) => row.name === n.both);
      expect(both.map((row) => row.storage).sort(), 'a key in both storage areas is two rows').toEqual(['local', 'session']);

      expect(rowNamed(rows, n.plain)?.storage).toBe('local');
      const encoded = rowNamed(rows, n.encoded);
      expect(encoded?.storage, 'a percent-encoded character is part of the key').toBe('local');
      const saved = await fazApiPut<CatalogueRow>(page, nonce, `cookies/${rowId(encoded)}`, { name: n.encoded, reviewed: true });
      expect(saved.data.name, 'and saving the row keeps it').toBe(n.encoded);

      await importIntoCatalogue(page, nonce, { storage: [{ name: n.slashed, kind: 'local' }] });
      const again = (await listCookies(page, nonce)) as CatalogueRow[];
      expect(again.filter((row) => String(row.name).startsWith('_faz418_imp_back')).map((row) => row.name), 'a key with a backslash is found again by the next scan').toEqual([n.slashed]);

      const long = rows.find((row) => String(row.name).startsWith(`_faz418_imp_long_${t}_`));
      expect(long, 'an over-long key is kept, cut to the catalogue column').toBeTruthy();
      expect(String(long?.name).length).toBe(190);
      expect(long?.storage).toBe('local');

      expect(rowNamed(rows, n.ckTrig)?.trigger, 'cookie trigger is normalised').toBe('after_load');
      expect(rowNamed(rows, n.ckBogus)?.trigger, 'an unknown trigger is not stored').toBe('');
    } finally {
      // The two names outside the _faz418_ prefix, should the boundary ever let them through.
      wpEval(`global $wpdb; $wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->prefix}faz_cookies WHERE name IN (%s,%s)", ${JSON.stringify(n.wpData)}, ${JSON.stringify(n.autosave)} ) );`);
    }
  });

  test('a later scan only moves a row\'s trigger towards "load", never back, and never across kinds or over the review stamp', async ({ page, loginAsAdmin }) => {
    const nonce = await openCookiesPage(page, loginAsAdmin);
    const t = makeToken('trg');
    const key = `_faz418_trg_key_${t}`;
    const cookie = `_faz418_trg_cookie_${t}`;

    await importIntoCatalogue(page, nonce, {
      cookies: [{ name: cookie, domain: '127.0.0.1', trigger: 'after_load' }],
      storage: [{ name: key, kind: 'local', trigger: 'after_load' }],
    });
    let rows = (await listCookiesUntil(page, nonce, [key, cookie])) as CatalogueRow[];
    expect(rowNamed(rows, key)?.trigger).toBe('after_load');
    expect(rowNamed(rows, cookie)?.trigger).toBe('after_load');

    // Mark the key reviewed: a trigger refresh is not a review and must keep the stamp.
    const reviewed = await fazApiPut<CatalogueRow>(page, nonce, `cookies/${rowId(rowNamed(rows, key))}`, { reviewed: true });
    expect(reviewed.status).toBe(200);
    rows = (await listCookies(page, nonce)) as CatalogueRow[];
    const stamp = String(rowNamed(rows, key)?.last_reviewed ?? '');
    expect(stamp).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);

    // Seen on load now; a storage key named like the cookie says nothing about the cookie.
    await importIntoCatalogue(page, nonce, {
      storage: [
        { name: key, kind: 'local', trigger: 'load' },
        { name: cookie, kind: 'local', trigger: 'load' },
      ],
    });
    rows = (await listCookies(page, nonce)) as CatalogueRow[];
    expect(rowNamed(rows, key)?.trigger, 'after_load -> load').toBe('load');
    expect(rowNamed(rows, key)?.last_reviewed, 'the review stamp is left as it was').toBe(stamp);
    expect(rows.filter((row) => row.name === cookie), 'still one row for the cookie name').toHaveLength(1);
    expect(rowNamed(rows, cookie)?.storage).toBe('cookie');
    expect(rowNamed(rows, cookie)?.trigger, 'a storage observation never touches a cookie row').toBe('after_load');

    // A later after-load sighting does not undo the load-time one.
    await importIntoCatalogue(page, nonce, {
      storage: [{ name: key, kind: 'local', trigger: 'after_load' }],
    });
    rows = (await listCookies(page, nonce)) as CatalogueRow[];
    expect(rowNamed(rows, key)?.trigger, 'load never moves back to after_load').toBe('load');
  });

  test('one import carries at most 500 storage keys', async ({ page, loginAsAdmin }) => {
    test.setTimeout(300_000);
    const nonce = await openCookiesPage(page, loginAsAdmin);
    const t = makeToken('cap');
    const prefix = `_faz418_cap_${t}_`;
    const storage = Array.from({ length: 520 }, (_, i) => ({ name: `${prefix}${String(i).padStart(3, '0')}`, kind: 'local' }));
    await importIntoCatalogue(page, nonce, { storage });

    const count = Number(
      wpEval(`global $wpdb; echo (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM {$wpdb->prefix}faz_cookies WHERE name LIKE %s", $wpdb->esc_like( ${JSON.stringify(prefix)} ) . '%' ) );`).trim(),
    );
    expect(count, 'the server bounds the storage list at 500 keys').toBe(500);
  });

  test('the PHP server scan reports Set-Cookie headers as load-time observations', async ({ page, loginAsAdmin }) => {
    ensureFixturePlugin('faz-e2e-scan-lab');
    const labToken = makeToken('hdr');
    setScanLabToken(labToken);
    // The scan-lab fixture page other scanner specs already use; left in place like theirs.
    upsertPage('faz-lab-headers', 'headers');
    const nonce = await openCookiesPage(page, loginAsAdmin);
    const response = await fazApiPost<{ cookies: Array<{ name: string; trigger?: string }> }>(page, nonce, 'scans/server-scan', {
      url: `${WP_BASE}/faz-lab-headers/`,
    });
    expect(response.status).toBe(200);
    const observed = (response.data.cookies ?? []).find((c) => c.name === `_faz_lab_http_${labToken}`);
    expect(observed, 'the scan-lab header cookie is observed').toBeTruthy();
    expect(observed?.trigger, 'a Set-Cookie on the page response is set on load').toBe('load');
  });

  test('the banner, [faz_cookie_table] and the generated cookie policy label storage rows as storage, not as cookies', async ({ page, browser, loginAsAdmin }) => {
    const nonce = await openCookiesPage(page, loginAsAdmin);
    const analytics = await findCategoryId(page, nonce, 'analytics');
    const rows = (await listCookiesUntil(page, nonce, [names.lsLoad, names.ssLoad, names.ckLoad])) as CatalogueRow[];
    for (const name of [names.lsLoad, names.ssLoad, names.ckLoad]) {
      const res = await fazApiPut(page, nonce, `cookies/${rowId(rowNamed(rows, name))}`, { category: analytics });
      expect(res.status, `move ${name} to analytics`).toBe(200);
    }
    ensureLabPage(DECLARATIONS_SLUG, 'FAZ PR418 declarations', '[faz_cookie_table]\n\n[faz_cookie_policy_complete]');
    clearAllFazCookieCaches();
    wp(['cache', 'flush']);

    const visitor = await browser.newContext();
    try {
      const front = await visitor.newPage();

      // Banner preference centre (audit table).
      await front.goto(`${WP_BASE}/?nocache=${Date.now()}`, { waitUntil: 'domcontentloaded' });
      await front.locator('[data-faz-tag="notice"]').waitFor({ state: 'visible', timeout: 15_000 });
      await clickFirstVisible(front, ['[data-faz-tag="settings-button"] button', '[data-faz-tag="settings-button"]', '.faz-btn-customize']);
      const bannerLabels = await front.evaluate((wanted) => {
        const out: Record<string, string[]> = {};
        document.querySelectorAll('.faz-audit-storage').forEach((el) => {
          const host = el.closest('tr, ul');
          const text = host ? host.textContent || '' : '';
          for (const name of wanted) {
            if (text.includes(name)) {
              (out[name] = out[name] || []).push((el.textContent || '').trim());
            }
          }
        });
        return out;
      }, [names.lsLoad, names.ssLoad, names.ckLoad]);
      expect(bannerLabels[names.lsLoad]?.join(' '), 'banner: localStorage key labelled').toContain('Local storage');
      expect(bannerLabels[names.ssLoad]?.join(' '), 'banner: sessionStorage key labelled').toContain('Session storage');
      expect(bannerLabels[names.ckLoad], 'banner: a cookie gets no storage label').toBeUndefined();

      // [faz_cookie_table] and [faz_cookie_policy_complete] on one page.
      await front.goto(`${WP_BASE}/${DECLARATIONS_SLUG}/?nocache=${Date.now()}`, { waitUntil: 'domcontentloaded' });
      const tableCell = front.locator('table.faz-cookie-table td', { hasText: names.lsLoad }).first();
      await expect(tableCell.locator('.faz-cookie-table-storage')).toHaveText('Local storage');
      await expect(front.locator('table.faz-cookie-table td', { hasText: names.ssLoad }).first().locator('.faz-cookie-table-storage')).toHaveText('Session storage');
      await expect(front.locator('table.faz-cookie-table td', { hasText: names.ckLoad }).first().locator('.faz-cookie-table-storage')).toHaveCount(0);

      const policyLabels = await front.evaluate((wanted) => {
        const out: Record<string, string> = {};
        document.querySelectorAll('.faz-cookie-policy-storage').forEach((el) => {
          const row = el.closest('tr');
          const text = row ? row.textContent || '' : '';
          for (const name of wanted) {
            if (text.includes(name)) out[name] = (el.textContent || '').trim();
          }
        });
        return out;
      }, [names.lsLoad, names.ssLoad, names.ckLoad]);
      expect(policyLabels[names.lsLoad], 'policy: localStorage key labelled').toBe('Local storage');
      expect(policyLabels[names.ssLoad], 'policy: sessionStorage key labelled').toBe('Session storage');
      expect(policyLabels[names.ckLoad], 'policy: a cookie gets no storage label').toBeUndefined();
      await expect(front.locator('body')).toContainText(names.ckLoad);
    } finally {
      await visitor.close();
    }
  });
});
