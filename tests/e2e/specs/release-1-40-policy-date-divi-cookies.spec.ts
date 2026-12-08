/**
 * 1.40.0 — the generated cookie policy's "Last updated" date, and Divi's
 * editor cookies (7bc21bd5, storage reworked in 9a61cf80).
 *
 *  - "Last updated on" printed the day of the request, so it moved every day
 *    while the policy stayed the same. It now prints the day the policy text
 *    last changed: the renderer keeps, per policy variant, the hash of the
 *    text and the date it first appeared (faz_policy_date_<md5>).
 *  - The Divi Builder writes one cookie per edited post (et-editing-post-*,
 *    et-saved-post-*, ...). Only a logged-in editor ever holds them, but a scan
 *    from an editor's browser filed them as ordinary cookies and they reached
 *    the public declaration. They are now internal and never shown to
 *    visitors.
 *
 * The date test ages the recorded date of the variant being read, as if the
 * policy had first appeared on 15 January 2026, and expects the page to say
 * so; then it changes the policy and expects today's date. Every recorded date
 * is put back afterwards.
 */
import type { Browser } from '@playwright/test';
import { test, expect } from '../fixtures/wp-fixture';
import { acquireSharedWordPressLock } from '../utils/shared-wordpress-lock';
import { restoreSite, runTeardown } from '../utils/teardown';
import { clearAllFazCookieCaches, wpEval } from '../utils/wp-env';

function lastLine(out: string): string {
  return out.trim().split('\n').pop() || '';
}

function createPage(title: string, content: string): { id: number; url: string } {
  const id = Number(lastLine(wpEval(
    `echo wp_insert_post(array('post_type'=>'page','post_status'=>'publish','post_title'=>${JSON.stringify(title)},'post_content'=>${JSON.stringify(content)}));`,
  )));
  if (!id) throw new Error(`could not create the page "${title}"`);
  return { id, url: lastLine(wpEval(`echo get_permalink(${id});`)) };
}

/** Inserts a declared cookie in the given category; returns its id. */
function insertCookie(name: string, categorySlug: string): number {
  return Number(lastLine(wpEval(`
    global $wpdb;
    $cat = (int) $wpdb->get_var( $wpdb->prepare( "SELECT category_id FROM {$wpdb->prefix}faz_cookie_categories WHERE slug = %s", ${JSON.stringify(categorySlug)} ) );
    $wpdb->insert( $wpdb->prefix . 'faz_cookies', array(
      'name' => ${JSON.stringify(name)}, 'slug' => sanitize_title( ${JSON.stringify(name)} ),
      'description' => wp_json_encode( array( 'en' => 'FAZ E2E declared cookie' ) ),
      'duration' => wp_json_encode( array( 'en' => '1 year' ) ),
      'domain' => 'example.com', 'category' => $cat, 'type' => 'http', 'discovered' => 1,
      'date_created' => current_time( 'mysql' ), 'date_modified' => current_time( 'mysql' ),
    ) );
    echo "\\n" . (int) $wpdb->insert_id;
  `)));
}

function deleteCookies(ids: number[]): void {
  const list = ids.filter((id) => id > 0).join(',');
  if (list) restoreSite(`$check( 'declared cookies', $wpdb->query( "DELETE FROM {$wpdb->prefix}faz_cookies WHERE cookie_id IN (${list})" ) );`);
}

async function visitText(browser: Browser, url: string, selector: string): Promise<string> {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.goto(`${url}${url.includes('?') ? '&' : '?'}n=${Date.now()}`, { waitUntil: 'domcontentloaded' });
    const el = page.locator(selector).first();
    await expect(el).toBeVisible({ timeout: 15_000 });
    return (await el.innerText()).trim();
  } finally {
    await context.close();
  }
}

/**
 * The date in the policy's header line, "Last updated: January 15, 2026", or ''.
 * The colon matters: the policy body also mentions its own "Last updated" date.
 */
function lastUpdatedDate(text: string): string {
  return text.match(/Last updated:\s*([A-Z][a-z]+ \d{1,2}, \d{4})/)?.[1] ?? '';
}

/** Today on the site's clock, written as the English policy writes a date. */
function siteToday(): string {
  return lastLine(wpEval(`echo "\\n" . gmdate( 'F j, Y', strtotime( current_time( 'mysql' ) ) );`));
}

test.describe('cookie policy "Last updated" moves only when the policy changes', () => {
  let policyPage: { id: number; url: string } | null = null;
  // null = not snapshotted: afterAll then leaves the recorded dates alone.
  let snapshot: string | null = null;
  const added: number[] = [];

  test.beforeAll(async ({}, testInfo) => {
    // The cookie policy specs change the text whose date is read here: serialise with them.
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    snapshot = lastLine(wpEval(`
      global $wpdb;
      $rows = $wpdb->get_results( "SELECT option_name, option_value, autoload FROM {$wpdb->options} WHERE option_name LIKE 'faz\\\\_policy\\\\_date\\\\_%'", ARRAY_A );
      // No rows is a site that never served a policy; a failed read is not.
      if ( '' !== $wpdb->last_error ) { WP_CLI::error( 'Policy dates not read: ' . $wpdb->last_error ); }
      echo "\\n" . base64_encode( wp_json_encode( $rows ) );
    `));
    policyPage = createPage('FAZ E2E policy date', '[faz_cookie_policy_complete lang="en"]');
  });

  test.afterAll(async () => {
    await runTeardown([
      ['policy page', () => { if (policyPage) restoreSite(`$delete_post( ${policyPage.id} );`); }],
      ['declared cookies', () => deleteCookies(added)],
      ['cookie caches', clearAllFazCookieCaches],
      ['recorded policy dates', () => {
        if (snapshot === null) return;
        restoreSite(`
          $rows = json_decode( base64_decode( '${snapshot}' ), true );
          $check( 'policy dates snapshot', is_array( $rows ) );
          if ( is_array( $rows ) ) {
            $check( 'dates recorded by the test', $wpdb->query( "DELETE FROM {$wpdb->options} WHERE option_name LIKE 'faz\\\\_policy\\\\_date\\\\_%'" ) );
            foreach ( $rows as $row ) { $check( $row['option_name'], $wpdb->insert( $wpdb->options, $row ) ); }
          }
          wp_cache_delete( 'alloptions', 'options' );
          wp_cache_flush();
        `);
      }],
    ]);
  });

  test('the date is the day the policy text first appeared, and moves to today when the text changes', async ({ browser }) => {
    const first = await visitText(browser, policyPage!.url, 'article.faz-cookie-policy');
    expect(lastUpdatedDate(first), 'the policy header prints a "Last updated" date').not.toBe('');

    // The policy has been served unchanged since 15 January 2026.
    wpEval(`
      global $wpdb;
      $names = $wpdb->get_col( "SELECT option_name FROM {$wpdb->options} WHERE option_name LIKE 'faz\\\\_policy\\\\_date\\\\_%'" );
      foreach ( $names as $name ) {
        $row = get_option( $name );
        if ( is_array( $row ) && isset( $row['key'] ) ) { $row['since'] = '2026-01-15 09:00:00'; update_option( $name, $row, false ); }
      }
    `);
    const unchanged = await visitText(browser, policyPage!.url, 'article.faz-cookie-policy');
    expect(lastUpdatedDate(unchanged), 'an unchanged policy keeps its date').toBe('January 15, 2026');

    // A new cookie in the declaration is a new policy text.
    added.push(insertCookie(`faz_e2e_policy_${Date.now()}`, 'analytics'));
    clearAllFazCookieCaches();
    const before = siteToday();
    const changed = await visitText(browser, policyPage!.url, 'article.faz-cookie-policy');
    // Two readings of the clock, in case the visit crosses midnight.
    expect([before, siteToday()], 'a changed policy carries the date of the change').toContain(lastUpdatedDate(changed));
  });
});

test.describe('Divi editor cookies never reach the public declaration', () => {
  let tablePage: { id: number; url: string } | null = null;
  const added: number[] = [];
  const DIVI = 'et-editing-post-4242-fb';
  const CONTROL = `faz_e2e_divi_control_${Date.now()}`;

  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    tablePage = createPage('FAZ E2E Divi editor cookies', '[faz_cookie_table]');
    added.push(insertCookie(DIVI, 'analytics'));
    added.push(insertCookie(CONTROL, 'analytics'));
    clearAllFazCookieCaches();
  });

  test.afterAll(async () => {
    await runTeardown([
      ['cookie table page', () => { if (tablePage) restoreSite(`$delete_post( ${tablePage.id} );`); }],
      ['declared cookies', () => deleteCookies(added)],
      ['cookie caches', clearAllFazCookieCaches],
    ]);
  });

  test('a stored et-editing-post-* cookie is left out of the cookie table and the banner, an ordinary one is listed', async ({ browser }) => {
    const table = await visitText(browser, tablePage!.url, '.faz-cookie-table-wrap');
    expect(table, 'the control cookie is declared').toContain(CONTROL);
    expect(table, 'the Divi editor cookie is not').not.toContain(DIVI);

    // The banner's preference centre reads the same declaration.
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto(`/?n=${Date.now()}`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => document.documentElement.classList.contains('faz-ready'), undefined, { timeout: 15_000 });
      // The cookie lists the preference centre draws from: the localized
      // configuration and the rendered banner.
      const banner = await page.evaluate(() => {
        let config = '';
        try { const w = window as unknown as { _fazConfig?: unknown; _fazStaticConfig?: unknown }; config = JSON.stringify([w._fazConfig || {}, w._fazStaticConfig || {}]); } catch { config = ''; }
        const t = document.querySelector('template#fazBannerTemplate') as HTMLTemplateElement | null;
        return config + (t ? t.innerHTML : '') + document.body.innerHTML;
      });
      expect(banner).toContain(CONTROL);
      expect(banner).not.toContain(DIVI);
    } finally {
      await context.close();
    }
  });
});
