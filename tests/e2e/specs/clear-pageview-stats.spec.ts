/**
 * "Clear pageview and interaction stats" (#427) on a real WordPress.
 *
 *  - Only an administrator with a REST nonce can clear: an anonymous visitor,
 *    an editor and an administrator without a nonce are refused, and the
 *    rows stay.
 *  - In Settings, cancelling the confirmation sends nothing; confirming
 *    empties the table, leaves the consent logs alone, and works through
 *    several time-bounded requests when the table is larger than one slice
 *    (a test-only mu-plugin makes every request delete one batch of 100).
 *
 * The site's own pageview rows are copied aside in beforeAll and put back in
 * afterAll.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { APIRequestContext, Page } from '@playwright/test';
import { expect, test } from '../fixtures/wp-fixture';
import { openSettingsPage } from '../utils/faz-api';
import { getWpLoginPath } from '../utils/wp-auth';
import { acquireSharedWordPressLock } from '../utils/shared-wordpress-lock';
import { restoreSite, runTeardown } from '../utils/teardown';
import { WP_PATH, wpEval } from '../utils/wp-env';

const ROUTE = '/?rest_route=/faz/v1/pageviews/stats';
const SLICES_MU = WP_PATH ? join(WP_PATH, 'wp-content', 'mu-plugins', 'faz-e2e-clear-stats-slices.php') : '';
const EDITOR = { login: 'faz_e2e_427_editor', pass: 'Faz-e2e-427-Editor!pw' };
const CLEARED = 'Pageview and banner interaction stats cleared.';

const lastLine = (out: string): string => out.trim().split('\n').pop() || '';

/**
 * A DELETE as wp.apiFetch sends it: POST with X-HTTP-Method-Override, which
 * WordPress honours and which servers that refuse the DELETE verb (the nginx
 * test stack answers 405) let through.
 */
function restDelete(request: APIRequestContext, url: string, headers: Record<string, string> = {}) {
  return request.post(url, { headers: { 'X-HTTP-Method-Override': 'DELETE', ...headers } });
}

/** Rows in the pageviews table. */
function pageviewCount(): number {
  return Number(lastLine(wpEval(`global $wpdb; echo "\\n" . (int) $wpdb->get_var( "SELECT COUNT(*) FROM {$wpdb->prefix}faz_pageviews" );`)));
}

/** Rows in the consent log, which clearing the stats must not touch. */
function consentLogCount(): number {
  return Number(lastLine(wpEval(`global $wpdb; echo "\\n" . (int) $wpdb->get_var( "SELECT COUNT(*) FROM {$wpdb->prefix}faz_consent_logs" );`)));
}

/** A consent record this spec owns, so the check never rests on an empty log. */
const CONSENT_PROBE = 'faz-e2e-427-consent-probe';
function consentProbePresent(): boolean {
  return lastLine(wpEval(`global $wpdb; echo "\\n" . (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM {$wpdb->prefix}faz_consent_logs WHERE consent_id = %s", '${CONSENT_PROBE}' ) );`)) === '1';
}

/** Adds `rows` pageview and banner-interaction events. */
function seed(rows: number): void {
  wpEval(`
    global $wpdb;
    $t = $wpdb->prefix . 'faz_pageviews';
    $now = current_time( 'mysql' );
    for ( $done = 0; $done < ${rows}; $done += 200 ) {
      $values = array();
      for ( $i = $done; $i < min( ${rows}, $done + 200 ); $i++ ) {
        $values[] = $wpdb->prepare( '(%s,%s,%s,%s,%s)', 'https://example.test/p' . $i, 'faz-e2e-427', 0 === $i % 3 ? 'banner_accept' : 'pageview', 's' . $i, $now );
      }
      $wpdb->query( "INSERT INTO {$t} (page_url, page_title, event_type, session_id, created_at) VALUES " . implode( ',', $values ) );
    }
  `);
}

async function loginAs(page: Page, baseURL: string, login: string, pass: string): Promise<void> {
  await page.goto(baseURL + getWpLoginPath(), { waitUntil: 'domcontentloaded' });
  await page.fill('#user_login', login);
  await page.fill('#user_pass', pass);
  await Promise.all([page.waitForURL(/\/wp-admin\//), page.click('#wp-submit')]);
}

test.describe('Clear pageview and interaction stats (#427)', () => {
  test.skip(!WP_PATH, 'WP_PATH is required to seed and restore the pageviews table');

  let backedUp = false;
  let editorId = 0;
  let consentProbe = false;

  test.beforeAll(async ({}, testInfo) => { // biome-ignore lint/style/noEmptyPattern: Playwright fixture API
    testInfo.setTimeout(10 * 60_000);
    await acquireSharedWordPressLock();
    const copied = lastLine(wpEval(`
      global $wpdb;
      $t = $wpdb->prefix . 'faz_pageviews';
      $b = $t . '_e2e427';
      $wpdb->query( "DROP TABLE IF EXISTS {$b}" );
      $wpdb->query( "CREATE TABLE {$b} LIKE {$t}" );
      $wpdb->query( "INSERT INTO {$b} SELECT * FROM {$t}" );
      echo "\\nbackup:" . ( '' === $wpdb->last_error ? 'ok' : $wpdb->last_error );
    `));
    expect(copied, 'the pageviews table was copied aside').toBe('backup:ok');
    backedUp = true;
    editorId = Number(lastLine(wpEval(`
      $old = get_user_by( 'login', '${EDITOR.login}' );
      if ( $old ) { require_once ABSPATH . 'wp-admin/includes/user.php'; wp_delete_user( $old->ID ); }
      $id = wp_insert_user( array( 'user_login' => '${EDITOR.login}', 'user_pass' => '${EDITOR.pass}', 'user_email' => '${EDITOR.login}@example.test', 'role' => 'editor' ) );
      echo "\\n" . ( is_wp_error( $id ) ? 0 : (int) $id );
    `)));
    expect(editorId, 'an editor account exists for the test').toBeGreaterThan(0);
    const probe = lastLine(wpEval(`
      global $wpdb;
      $t = $wpdb->prefix . 'faz_consent_logs';
      $wpdb->delete( $t, array( 'consent_id' => '${CONSENT_PROBE}' ) );
      $ok = $wpdb->insert( $t, array( 'consent_id' => '${CONSENT_PROBE}', 'status' => 'accepted', 'categories' => '{}', 'created_at' => current_time( 'mysql' ), 'created_at_gmt' => current_time( 'mysql', true ) ) );
      echo "\\n" . ( $ok ? 'probe:ok' : 'probe:' . $wpdb->last_error );
    `));
    expect(probe, 'a consent record exists that clearing must not touch').toBe('probe:ok');
    consentProbe = true;
  });

  test.afterAll(async () => {
    await runTeardown([
      ['slices mu-plugin', () => { if (SLICES_MU && existsSync(SLICES_MU)) rmSync(SLICES_MU); }],
      ['consent probe', () => {
        if (!consentProbe) return;
        restoreSite(`
          $check( 'consent probe', $wpdb->delete( $wpdb->prefix . 'faz_consent_logs', array( 'consent_id' => '${CONSENT_PROBE}' ) ) );
        `);
      }],
      ['editor account', () => {
        if (!editorId) return;
        restoreSite(`
          require_once ABSPATH . 'wp-admin/includes/user.php';
          $check( 'editor account', wp_delete_user( ${editorId} ) );
        `);
      }],
      ['pageviews table', () => {
        if (!backedUp) return;
        restoreSite(`
          $t = $wpdb->prefix . 'faz_pageviews';
          $b = $t . '_e2e427';
          // The copy is dropped only once the rows are back: a failed
          // restore keeps it, and says where it is.
          $emptied = $wpdb->query( "DELETE FROM {$t}" );
          $restored = false === $emptied ? false : $wpdb->query( "INSERT INTO {$t} SELECT * FROM {$b}" );
          if ( false === $emptied || false === $restored ) {
            $failed[] = 'the pageviews rows were not put back (' . $wpdb->last_error . '); the original rows are kept in ' . $b;
          } else {
            $check( 'drop the copy', $wpdb->query( "DROP TABLE IF EXISTS {$b}" ) );
          }
        `);
      }],
    ]);
  });

  test('only an administrator with a REST nonce can clear the stats', async ({ browser, request, wpBaseURL, loginAsAdmin }) => {
    seed(30);
    const before = pageviewCount();
    expect(before, 'there are rows to protect').toBeGreaterThanOrEqual(30);

    const anonymous = await restDelete(request, wpBaseURL + ROUTE);
    expect(anonymous.status(), 'an anonymous visitor is refused').toBe(401);

    const editorContext = await browser.newContext();
    try {
      const page = await editorContext.newPage();
      await loginAs(page, wpBaseURL, EDITOR.login, EDITOR.pass);
      const nonce = (await (await page.request.get(wpBaseURL + '/wp-admin/admin-ajax.php?action=rest-nonce')).text()).trim();
      expect(nonce, 'the editor has a REST nonce').toMatch(/^[0-9a-f]{10}$/);
      const editor = await restDelete(page.request, wpBaseURL + ROUTE, { 'X-WP-Nonce': nonce });
      expect(editor.status(), 'an editor is refused').toBe(403);
    } finally {
      await editorContext.close();
    }

    const adminContext = await browser.newContext();
    try {
      const page = await adminContext.newPage();
      await loginAsAdmin(page);
      const noNonce = await restDelete(page.request, wpBaseURL + ROUTE);
      expect([401, 403], 'an administrator without a nonce is refused').toContain(noNonce.status());
    } finally {
      await adminContext.close();
    }

    expect(pageviewCount(), 'no row was deleted by a refused request').toBe(before);
  });

  test('Settings: cancel sends nothing; confirm empties the table in several slices and keeps the consent logs', async ({ page, loginAsAdmin }) => {
    test.setTimeout(3 * 60_000);
    // Every request deletes one batch of 100 and answers: a 350-row table
    // needs several requests, which the admin screen must chain on its own.
    mkdirSync(dirname(SLICES_MU), { recursive: true });
    writeFileSync(SLICES_MU, `<?php
/* FAZ E2E (#427), NEVER ship this: one batch of 100 per "clear stats" request. */
add_filter( 'faz_retention_batch_size', static function () { return 100; } );
add_filter( 'faz_clear_stats_time_budget', static function () { return 0; } );
`);
    seed(350);
    expect(consentProbePresent(), 'the consent record to protect is there').toBe(true);
    const consentLogs = consentLogCount();
    expect(consentLogs, 'the consent log is not empty').toBeGreaterThan(0);
    const before = pageviewCount();
    expect(before).toBeGreaterThanOrEqual(350);

    await openSettingsPage(page, loginAsAdmin);
    const button = page.locator('#faz-clear-pageview-stats');
    await expect(button, 'the button is on the settings page').toBeVisible();
    const requests: string[] = [];
    page.on('request', (r) => { if (r.url().includes('pageviews/stats')) requests.push(r.method()); });

    page.once('dialog', (dialog) => dialog.dismiss());
    await button.click();
    await page.waitForTimeout(500);
    expect(requests, 'cancelling sends no request').toEqual([]);
    expect(pageviewCount(), 'and deletes nothing').toBe(before);

    page.once('dialog', (dialog) => {
      expect(dialog.message()).toContain('Permanently delete');
      void dialog.accept();
    });
    await button.click();
    await expect(page.locator('.faz-toast').filter({ hasText: CLEARED }), 'the outcome is announced').toBeVisible({ timeout: 60_000 });
    await expect(button, 'the button is released').toBeEnabled();
    expect(requests.length, 'the work took several requests (one batch each)').toBeGreaterThanOrEqual(4);
    expect(pageviewCount(), 'the table is empty').toBe(0);
    expect(consentLogCount(), 'the consent logs are untouched').toBe(consentLogs);
    expect(consentProbePresent(), 'the consent record this spec added is still there').toBe(true);
  });
});
