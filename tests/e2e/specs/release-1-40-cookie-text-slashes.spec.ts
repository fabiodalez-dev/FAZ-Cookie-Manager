/**
 * 1.40.0 — cookie and category text is stored without slashes (#408).
 *
 * wp.org support, "Extra slashes in cookie tables": an apostrophe in a cookie
 * description showed as \' in [faz_cookie_table]. The setters sanitised with
 * wp_filter_post_kses(), a pre_* filter for slashed input that returns
 * addslashes( wp_kses( stripslashes( $data ) ) ): every apostrophe reached the
 * table as \' and a real backslash was eaten on the way in.
 *
 *  - d9594626: the text is stored as typed, and the visitor-facing table shows
 *    it as typed, apostrophes and backslashes included.
 *  - fea97a6d: the import runs the one-time unslash migration first, and is
 *    refused with 503 while it cannot complete (a clean file written into
 *    unconverted rows would lose a real backslash later).
 *  - 74e5d18d: the export is refused the same way, instead of writing a file
 *    marked text_unslashed: false that a later import would strip again.
 *
 * The "migration cannot complete" state is produced the way a concurrent
 * request produces it: the flag reads as pending and the migration's lock is
 * held. Both are put back exactly as they were.
 */
import { test, expect } from '../fixtures/wp-fixture';
import { fazApiGet, fazApiPost, findCategoryId, openCookiesPage } from '../utils/faz-api';
import { acquireSharedWordPressLock } from '../utils/shared-wordpress-lock';
import { restoreInTest, restoreSite, runTeardown } from '../utils/teardown';
import { clearAllFazCookieCaches, wpEval } from '../utils/wp-env';

const WP_BASE = process.env.WP_BASE_URL ?? 'http://127.0.0.1:9998';
const NAME = `faz_e2e_slashes_${Date.now()}`;
const DESCRIPTION = 'The visitor\'s "first" choice, kept in C:\\temp';
const DURATION = '1 year\'s time';

function lastLine(out: string): string {
  return out.trim().split('\n').pop() || '';
}

function settingsHash(): string {
  return lastLine(wpEval(`echo "\\n" . md5( maybe_serialize( get_option( 'faz_settings' ) ) );`));
}

/**
 * Runs fn while the flag reads as pending and the migration lock is held by
 * "another request", then puts the flag row back exactly as it was.
 */
async function whileMigrationPending(fn: () => Promise<void>): Promise<void> {
  const snapshot = lastLine(wpEval(`
    global $wpdb;
    $row = $wpdb->get_row( $wpdb->prepare( "SELECT option_value, autoload FROM {$wpdb->options} WHERE option_name = %s", 'faz_cookie_text_unslashed_done' ), ARRAY_A );
    // No row is a flag that was never set; a failed read is not.
    if ( '' !== $wpdb->last_error ) { WP_CLI::error( 'Migration flag not read: ' . $wpdb->last_error ); }
    echo "\\n" . base64_encode( wp_json_encode( $row ) );
  `));
  try {
    wpEval(`
      global $wpdb;
      $wpdb->query( $wpdb->prepare( "INSERT IGNORE INTO {$wpdb->options} (option_name, option_value, autoload) VALUES (%s, %s, 'no')", 'faz_cookie_text_unslash_lock', (string) time() ) );
      $wpdb->query( $wpdb->prepare( "UPDATE {$wpdb->options} SET option_value = '' WHERE option_name = %s", 'faz_cookie_text_unslashed_done' ) );
      wp_cache_delete( 'faz_cookie_text_unslashed_done', 'options' );
      wp_cache_delete( 'alloptions', 'options' );
    `);
    await fn();
  } finally {
    await restoreInTest('text migration flag and lock', () => restoreSite(`
      $row = json_decode( base64_decode( '${snapshot}' ), true );
      $written = is_array( $row )
        ? $wpdb->query( $wpdb->prepare( "UPDATE {$wpdb->options} SET option_value = %s, autoload = %s WHERE option_name = %s", $row['option_value'], $row['autoload'], 'faz_cookie_text_unslashed_done' ) )
        : $wpdb->delete( $wpdb->options, array( 'option_name' => 'faz_cookie_text_unslashed_done' ) );
      $stored = $wpdb->get_var( $wpdb->prepare( "SELECT option_value FROM {$wpdb->options} WHERE option_name = %s", 'faz_cookie_text_unslashed_done' ) );
      $back   = false !== $written && '' === $wpdb->last_error && $stored === ( is_array( $row ) ? $row['option_value'] : null );
      $check( 'migration flag', $back );
      // Last, and only once the flag is back: with the flag pending and no lock,
      // any request would run the migration again over clean text.
      if ( $back ) { $check( 'migration lock', $wpdb->delete( $wpdb->options, array( 'option_name' => 'faz_cookie_text_unslash_lock' ) ) ); }
      wp_cache_delete( 'faz_cookie_text_unslashed_done', 'options' );
      wp_cache_delete( 'alloptions', 'options' );
    `));
  }
}

let pageId = 0;
let pageUrl = '';
let cookieId = 0;

test.describe('cookie text without slashes (#408)', () => {
  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    pageId = Number(lastLine(wpEval(
      `echo wp_insert_post(array('post_type'=>'page','post_status'=>'publish','post_title'=>'FAZ E2E cookie table slashes','post_content'=>'[faz_cookie_table]'));`,
    )));
    pageUrl = lastLine(wpEval(`echo get_permalink(${pageId});`));
  });

  test.afterAll(async () => {
    await runTeardown([
      ['cookie table page', () => { if (pageId) restoreSite(`$delete_post( ${pageId} );`); }],
      ['cookie', () => {
        if (!cookieId) return;
        restoreSite(`$check( 'cookie ${cookieId}', $wpdb->delete( $wpdb->prefix . 'faz_cookies', array( 'cookie_id' => ${cookieId} ) ) );`);
      }],
      ['cookie caches', clearAllFazCookieCaches],
    ]);
  });

  test('an apostrophe and a backslash typed in a cookie reach the public cookie table as typed', async ({ page, browser, loginAsAdmin }) => {
    const nonce = await openCookiesPage(page, loginAsAdmin);
    const category = await findCategoryId(page, nonce, 'analytics');
    const created = await fazApiPost<any>(page, nonce, 'cookies', {
      name: NAME,
      category,
      domain: 'example.com',
      description: { en: DESCRIPTION },
      duration: { en: DURATION },
    });
    expect(created.status).toBe(200);
    cookieId = Number(created.data.id ?? created.data.cookie_id);
    expect(cookieId).toBeGreaterThan(0);
    clearAllFazCookieCaches();

    // The admin reads back what was typed.
    const read = await fazApiGet<any>(page, nonce, `cookies/${cookieId}`);
    const readDescription = typeof read.data.description === 'object' ? read.data.description.en : read.data.description;
    expect(readDescription).toBe(DESCRIPTION);

    // And so does a visitor.
    const context = await browser.newContext();
    const visitor = await context.newPage();
    try {
      await visitor.goto(`${pageUrl}${pageUrl.includes('?') ? '&' : '?'}n=${Date.now()}`, { waitUntil: 'domcontentloaded' });
      const row = visitor.locator('.faz-cookie-table-wrap tr', { hasText: NAME });
      await expect(row).toHaveCount(1);
      const text = await row.innerText();
      expect(text).toContain(DESCRIPTION);
      expect(text).toContain(DURATION);
      expect(text, 'no slash before the apostrophe').not.toContain("\\'");
    } finally {
      await context.close();
    }
  });

  test('while the unslash migration cannot complete, the export is refused with 503 instead of writing an unmarked file', async ({ page, loginAsAdmin }) => {
    const nonce = await openCookiesPage(page, loginAsAdmin);
    const ready = await fazApiGet<any>(page, nonce, 'settings/export');
    expect(ready.status, 'a migrated site exports').toBe(200);
    expect(ready.data.text_unslashed, 'and marks the file clean').toBe(true);

    await whileMigrationPending(async () => {
      const exported = await fazApiGet<any>(page, nonce, 'settings/export');
      expect(exported.status, 'the export is refused, not written with text_unslashed: false').toBe(503);
      expect(exported.data.code).toBe('faz_text_migration_pending');
    });

    const again = await fazApiGet<any>(page, nonce, 'settings/export');
    expect(again.status, 'the export works again once the migration is done').toBe(200);
  });

  test('while the unslash migration cannot complete, the import is refused with 503 and writes nothing', async ({ page, loginAsAdmin }) => {
    const nonce = await openCookiesPage(page, loginAsAdmin);
    const ready = await fazApiGet<any>(page, nonce, 'settings/export');
    expect(ready.status).toBe(200);
    // The file differs from the site in one setting: importing the site's own
    // settings would leave them unchanged even if the import had written them.
    const control = ready.data.settings.banner_control ?? {};
    const file = { ...ready.data, settings: { ...ready.data.settings, banner_control: { ...control, gtm_datalayer: !control.gtm_datalayer } } };
    const settingsBefore = settingsHash();
    const settingsSnapshot = lastLine(wpEval(`echo "\\n" . base64_encode( maybe_serialize( get_option( 'faz_settings' ) ) );`));

    try {
      await whileMigrationPending(async () => {
        const imported = await page.request.post(`${WP_BASE}/?rest_route=/faz/v1/settings/import`, {
          headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': nonce },
          data: file,
          timeout: 60_000,
        });
        expect(imported.status(), 'the import is refused').toBe(503);
        expect((await imported.json()).code).toBe('faz_text_migration_pending');
        expect(settingsHash(), 'nothing was written').toBe(settingsBefore);
      });
    } finally {
      await restoreInTest('faz_settings', () => {
        // Only an import that wrongly wrote has anything to undo.
        if (settingsHash() === settingsBefore) return;
        restoreSite(`$restore_option( 'faz_settings', base64_decode( '${settingsSnapshot}' ) ); $drop_option( 'faz_banner_template' );`);
      });
    }
  });
});
