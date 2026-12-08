/**
 * PR #418 — review state of a catalogue row.
 *
 * An administrator's save from the cookie dialog stamps meta.last_reviewed:
 * the dialog sends `reviewed: true`, and nothing automatic (the scanner,
 * auto-categorise, bulk moves) does. The REST schema exposes last_reviewed
 * read-only. The Cookies list shows "Reviewed <date>" or "Never reviewed"
 * under each name and can be filtered to the rows never reviewed, with a
 * count and an "all reviewed" empty state. The recycle-bin restore puts the
 * scan provenance (storage, trigger) and the review stamp back.
 *
 * State: every row this file creates carries the `_faz418_rv_` prefix and is
 * deleted in afterAll; the recycle bin and the options a scan import writes
 * (the restore test runs one) are snapshotted and restored byte-for-byte.
 */
import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/wp-fixture';
import {
  fazApiGet,
  fazApiPost,
  fazApiPut,
  listCategories,
  listCookies,
  openCookiesPage,
} from '../utils/faz-api';
import {
  importIntoCatalogue,
  makeToken,
  purgeLabCookies,
  restoreOptions,
  SCAN_STATE_OPTIONS,
  snapshotOptions,
  type OptionSnapshot,
} from '../utils/pr418-lab';

const STAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const BIN_OPTION = 'faz_cookies_recycle_bin';

type Row = {
  id?: number;
  cookie_id?: number;
  name: string;
  category?: number;
  storage?: string;
  trigger?: string;
  last_reviewed?: string;
};

function idOf(row: Row | undefined): number {
  return Number(row?.id ?? row?.cookie_id ?? 0);
}

async function hostCategory(page: Page, nonce: string, skip: number[] = []): Promise<number> {
  const categories = await listCategories(page, nonce);
  const target = categories.find(
    (c: any) => c.slug && c.slug !== 'necessary' && c.slug !== 'wordpress-internal' && !skip.includes(Number(c.id ?? c.category_id)),
  );
  expect(target, 'a non-necessary category exists').toBeTruthy();
  return Number(target.id ?? target.category_id);
}

async function createRow(page: Page, nonce: string, name: string, extra: Record<string, unknown> = {}): Promise<number> {
  const res = await fazApiPost<Row>(page, nonce, 'cookies', {
    name,
    category: await hostCategory(page, nonce),
    domain: 'review.example.test',
    description: { en: 'PR418 review-state fixture.' },
    duration: { en: '1 year' },
    ...extra,
  });
  expect(res.status, `create ${name}`).toBeGreaterThanOrEqual(200);
  expect(res.status, `create ${name}`).toBeLessThan(300);
  const id = idOf(res.data);
  expect(id).toBeGreaterThan(0);
  return id;
}

async function readRow(page: Page, nonce: string, id: number): Promise<Row> {
  const res = await fazApiGet<Row>(page, nonce, `cookies/${id}&context=edit`);
  expect(res.status).toBe(200);
  return res.data;
}

/** Seconds between a GMT 'Y-m-d H:i:s' stamp and now. */
function ageSeconds(stamp: string): number {
  return Math.abs(Date.now() - Date.parse(stamp.replace(' ', 'T') + 'Z')) / 1000;
}

test.describe('PR #418 — review state on the Cookies page', () => {
  test.describe.configure({ mode: 'serial', timeout: 120_000 });

  let snapshot: OptionSnapshot = {};

  test.beforeAll(() => {
    snapshot = snapshotOptions([BIN_OPTION, ...SCAN_STATE_OPTIONS]);
    purgeLabCookies();
  });

  test.afterAll(() => {
    purgeLabCookies();
    restoreOptions(snapshot);
  });

  test('only an explicit `reviewed` flag stamps last_reviewed; ordinary edits and the read-only field do not', async ({ page, loginAsAdmin }) => {
    const nonce = await openCookiesPage(page, loginAsAdmin);
    const t = makeToken('rv');
    const id = await createRow(page, nonce, `_faz418_rv_rest_${t}`);

    expect((await readRow(page, nonce, id)).last_reviewed, 'a new row was never reviewed').toBe('');

    const edit = await fazApiPut(page, nonce, `cookies/${id}`, { domain: 'edited.example.test' });
    expect(edit.status).toBe(200);
    expect((await readRow(page, nonce, id)).last_reviewed, 'an edit without the flag is not a review').toBe('');

    const forged = await fazApiPut(page, nonce, `cookies/${id}`, { last_reviewed: '2001-02-03 04:05:06' });
    expect(forged.status).toBeLessThan(500);
    expect((await readRow(page, nonce, id)).last_reviewed, 'last_reviewed is read-only through REST').toBe('');

    const no = await fazApiPut(page, nonce, `cookies/${id}`, { reviewed: false });
    expect(no.status).toBe(200);
    expect((await readRow(page, nonce, id)).last_reviewed, 'reviewed:false stamps nothing').toBe('');

    const yes = await fazApiPut(page, nonce, `cookies/${id}`, { reviewed: true });
    expect(yes.status).toBe(200);
    const stamp = String((await readRow(page, nonce, id)).last_reviewed ?? '');
    expect(stamp, 'reviewed:true records the moment').toMatch(STAMP);
    expect(ageSeconds(stamp), 'the stamp is now, in GMT').toBeLessThan(600);

    // Created from the dialog ("Add Cookie" sends the flag too).
    const added = await createRow(page, nonce, `_faz418_rv_added_${t}`, { reviewed: true });
    expect(String((await readRow(page, nonce, added)).last_reviewed ?? '')).toMatch(STAMP);
  });

  test('a bulk move is not a review of each row it touches', async ({ page, loginAsAdmin }) => {
    const nonce = await openCookiesPage(page, loginAsAdmin);
    const t = makeToken('rvb');
    const id = await createRow(page, nonce, `_faz418_rv_bulk_${t}`);
    const before = await readRow(page, nonce, id);
    const target = await hostCategory(page, nonce, [Number(before.category)]);

    const res = await fazApiPost<any>(page, nonce, 'cookies/bulk-update', {
      cookies: [{ id, category: target, reviewed: true }],
    });
    expect(res.status).toBe(200);
    const after = await readRow(page, nonce, id);
    expect(Number(after.category), 'the bulk move itself was applied').toBe(target);
    expect(after.last_reviewed, 'bulk-update ignores the review flag').toBe('');
  });

  test('saving from the cookie dialog marks the row reviewed, and the list says so', async ({ page, loginAsAdmin }) => {
    let nonce = await openCookiesPage(page, loginAsAdmin);
    const name = `_faz418_rv_dialog_${makeToken('rvd')}`;
    const id = await createRow(page, nonce, name);

    nonce = await openCookiesPage(page, loginAsAdmin);
    const row = page.locator('#faz-cookies-tbody tr', { hasText: name });
    await expect(row).toHaveCount(1, { timeout: 20_000 });
    await expect(row.locator('.faz-cookie-review-state')).toHaveText('Never reviewed');

    await row.locator('button', { hasText: 'Edit' }).click();
    await expect(page.locator('[data-field="name"]')).toHaveValue(name, { timeout: 10_000 });
    const saved = page.waitForResponse(
      (r) => new RegExp(`faz/v1/cookies/${id}(?:[?&]|$)`).test(decodeURIComponent(r.url())) && r.request().method() === 'POST',
    );
    await page.locator('button', { hasText: 'Update Cookie' }).click();
    const response = await saved;
    expect(response.status()).toBe(200);
    expect(response.request().postDataJSON()?.reviewed, 'the dialog sends the review flag').toBe(true);

    const stamp = String((await readRow(page, nonce, id)).last_reviewed ?? '');
    expect(stamp).toMatch(STAMP);
    const expectedDate = await page.evaluate((gmt) => new Date(gmt.replace(' ', 'T') + 'Z').toLocaleDateString(), stamp);
    await expect(page.locator('#faz-cookies-tbody tr', { hasText: name }).locator('.faz-cookie-review-state')).toHaveText(`Reviewed ${expectedDate}`, { timeout: 15_000 });
  });

  test('"Show only entries never reviewed" hides reviewed rows and counts the rest', async ({ page, loginAsAdmin }) => {
    let nonce = await openCookiesPage(page, loginAsAdmin);
    const t = makeToken('rvf');
    const reviewedName = `_faz418_rv_done_${t}`;
    const pendingName = `_faz418_rv_todo_${t}`;
    await createRow(page, nonce, reviewedName, { reviewed: true });
    await createRow(page, nonce, pendingName);

    nonce = await openCookiesPage(page, loginAsAdmin);
    const tbody = page.locator('#faz-cookies-tbody');
    await expect(tbody.locator('tr', { hasText: reviewedName })).toHaveCount(1, { timeout: 20_000 });
    await expect(tbody.locator('tr', { hasText: pendingName })).toHaveCount(1);

    const all = (await listCookies(page, nonce)) as Row[];
    const neverReviewed = all.filter((row) => !row.last_reviewed).length;
    await expect(page.locator('#faz-unreviewed-count'), 'the label counts every row never reviewed').toHaveText(`(${neverReviewed})`);

    await page.locator('#faz-unreviewed-only').check();
    await expect(tbody.locator('tr', { hasText: reviewedName }), 'a reviewed row is hidden').toHaveCount(0);
    await expect(tbody.locator('tr', { hasText: pendingName }), 'a row never reviewed stays').toHaveCount(1);
    await expect(tbody.locator('.faz-cookie-review-state', { hasText: /^Reviewed / }), 'no reviewed row is left in the filtered view').toHaveCount(0);

    await page.locator('#faz-unreviewed-only').uncheck();
    await expect(tbody.locator('tr', { hasText: reviewedName })).toHaveCount(1);
  });

  test('when every row in the view is reviewed, the filter says so instead of showing an empty table', async ({ page, loginAsAdmin }) => {
    let nonce = await openCookiesPage(page, loginAsAdmin);
    const name = `_faz418_rv_only_${makeToken('rvo')}`;
    const id = await createRow(page, nonce, name, { reviewed: true });
    const row = await readRow(page, nonce, id);

    // Serve the list as a view that holds only that reviewed row.
    await page.route(
      (u) => {
        const decoded = decodeURIComponent(u.toString());
        return /faz\/v1\/cookies(?:[?&]|$)/.test(decoded) && !/faz\/v1\/cookies\//.test(decoded);
      },
      async (route) => {
        if (route.request().method() !== 'GET') return route.continue();
        return route.fulfill({ status: 200, contentType: 'application/json', json: [row] });
      },
    );
    nonce = await openCookiesPage(page, loginAsAdmin);
    const tbody = page.locator('#faz-cookies-tbody');
    await expect(tbody.locator('tr', { hasText: name })).toHaveCount(1, { timeout: 20_000 });
    await expect(page.locator('#faz-unreviewed-count')).toHaveText('(0)');

    await page.locator('#faz-unreviewed-only').check();
    await expect(tbody.locator('td.faz-empty')).toHaveText('Every entry in this view has been reviewed.');
    await expect(tbody.locator('tr', { hasText: name })).toHaveCount(0);
    expect(nonce).toBeTruthy();
  });

  test('a recycle-bin restore gives the row back its storage kind, trigger and review stamp', async ({ page, loginAsAdmin }) => {
    const nonce = await openCookiesPage(page, loginAsAdmin);
    const name = `_faz418_rv_bin_${makeToken('rvr')}`;
    await importIntoCatalogue(page, nonce, { storage: [{ name, kind: 'session', trigger: 'after_load' }] });
    let rows = (await listCookies(page, nonce)) as Row[];
    const id = idOf(rows.find((r) => r.name === name));
    expect(id, 'the storage key was imported').toBeGreaterThan(0);

    expect((await fazApiPut(page, nonce, `cookies/${id}`, { reviewed: true })).status).toBe(200);
    const before = await readRow(page, nonce, id);
    expect(before.storage).toBe('session');
    expect(before.trigger).toBe('after_load');
    expect(String(before.last_reviewed)).toMatch(STAMP);

    const del = await fazApiPost<{ deleted: number; restorable: number }>(page, nonce, 'cookies/bulk-delete', { ids: [id] });
    expect(del.status).toBe(200);
    expect(del.data.deleted).toBe(1);
    rows = (await listCookies(page, nonce)) as Row[];
    expect(rows.find((r) => r.name === name), 'deleted').toBeUndefined();

    const restore = await fazApiPost<{ restored: number }>(page, nonce, 'cookies/restore-deleted', {});
    expect(restore.status).toBe(200);
    expect(restore.data.restored).toBeGreaterThanOrEqual(1);

    rows = (await listCookies(page, nonce)) as Row[];
    const back = rows.find((r) => r.name === name);
    expect(back, 'the row is back').toBeTruthy();
    expect(back?.storage, 'storage kind restored').toBe('session');
    expect(back?.trigger, 'scan trigger restored').toBe('after_load');
    expect(back?.last_reviewed, 'review stamp restored exactly').toBe(before.last_reviewed);
  });
});
