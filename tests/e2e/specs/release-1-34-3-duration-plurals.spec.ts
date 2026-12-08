/**
 * 1.34.3 — cookie durations take the plural CLDR gives a written fraction
 * digit (bbfc6adf).
 *
 * "2.0 years" shows a fraction digit, so in Slovak it is `many` ("2.0 roka"),
 * not `few` ("2.0 roky"); "1.0 years" is `many` too, not `one` ("1.0 rok");
 * Italian "1.0 days" is `other` ("1.0 giorni"), not `one` ("1.0 giorno").
 * The duration translation used to cast the amount to a float first and lost
 * the digit.
 *
 * Observed where a visitor reads it: the cookie list of a published cookie
 * policy page rendered in Slovak and in Italian. The probe cookies, the pages
 * and the policy settings are restored afterwards.
 */
import { expect, test } from '../fixtures/wp-fixture';
import { acquireSharedWordPressLock, releaseSharedWordPressLock } from '../utils/shared-wordpress-lock';
import { runTeardown } from '../utils/teardown';
import { wpEval } from '../utils/wp-env';

const PROBES = [
  { name: 'faz_e2e_1343_two_years', duration: '2.0 years' },
  { name: 'faz_e2e_1343_one_year', duration: '1.0 years' },
  { name: 'faz_e2e_1343_one_day', duration: '1.0 days' },
];
const PAGES = { sk: 'faz-e2e-1343-policy-sk', it: 'faz-e2e-1343-policy-it' } as const;
const RENDERER = '\\FazCookie\\Admin\\Modules\\Cookie_Policy_Generator\\Includes\\Renderer';

/** The text of the table cell that follows the probe cookie's name, as a visitor receives it. */
function durationCell(html: string, cookie: string): string {
  const row = html.match(new RegExp(`<tr\\b[^>]*>(?:(?!</tr>)[\\s\\S])*${cookie}(?:(?!</tr>)[\\s\\S])*</tr>`, 'i'));
  expect(row, `the ${cookie} row is in the policy's cookie list`).not.toBeNull();
  return row![0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

test.describe('1.34.3 — a written fraction digit picks the plural of a cookie duration', () => {
  test.describe.configure({ mode: 'serial' });

  // null = not snapshotted: afterAll then leaves the policy settings alone.
  let savedPolicyData: string | null = null;
  const urls: Record<string, string> = {};
  let available = false;

  test.beforeAll(async ({}, testInfo) => {
    // The cookie policy specs share faz_cookie_policy_data: serialise with them.
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    available = wpEval(`echo class_exists( '${RENDERER}' ) ? '1' : '0';`).trim() === '1';
    if (!available) return;
    savedPolicyData = wpEval(`
      $sentinel = new stdClass();
      $value = get_option( 'faz_cookie_policy_data', $sentinel );
      echo base64_encode( wp_json_encode( array( 'exists' => $value !== $sentinel, 'value' => $value !== $sentinel ? $value : array() ) ) );
    `).trim();
    const probes = Buffer.from(JSON.stringify(PROBES), 'utf8').toString('base64');
    const pages = Buffer.from(JSON.stringify(PAGES), 'utf8').toString('base64');
    const out = wpEval(`
      global $wpdb;
      // A complete controller, so the policy renders for visitors.
      update_option( 'faz_cookie_policy_data', array(
        'company'            => array( 'name' => 'FAZ E2E 1343 Ltd', 'address' => '1 Test Street, Bratislava', 'email' => 'dpo@faz-e2e.test' ),
        'dpo'                => array( 'name' => 'DPO', 'email' => 'dpo@faz-e2e.test' ),
        'privacy_policy_url' => 'https://faz-e2e.test/privacy',
      ) );
      // The first visible category the list shows (necessary is always listed).
      $category = (int) $wpdb->get_var( $wpdb->prepare( "SELECT category_id FROM {$wpdb->prefix}faz_cookie_categories WHERE slug = %s", 'necessary' ) );
      if ( ! $category ) { $category = (int) $wpdb->get_var( "SELECT category_id FROM {$wpdb->prefix}faz_cookie_categories ORDER BY category_id ASC LIMIT 1" ); }
      foreach ( json_decode( base64_decode( '${probes}' ), true ) as $probe ) {
        $wpdb->delete( $wpdb->prefix . 'faz_cookies', array( 'name' => $probe['name'] ) );
        $wpdb->insert( $wpdb->prefix . 'faz_cookies', array(
          'name'        => $probe['name'],
          'slug'        => $probe['name'],
          'category'    => $category,
          'duration'    => wp_json_encode( array( 'en' => $probe['duration'] ) ),
          'domain'      => 'faz-e2e.test',
          'description' => wp_json_encode( array( 'en' => 'FAZ E2E 1.34.3 duration probe.' ) ),
        ) );
      }
      $urls = array();
      foreach ( json_decode( base64_decode( '${pages}' ), true ) as $lang => $slug ) {
        $existing = get_page_by_path( $slug, OBJECT, 'page' );
        $data = array( 'post_type' => 'page', 'post_status' => 'publish', 'post_name' => $slug, 'post_title' => 'FAZ E2E 1343 policy ' . $lang,
          'post_content' => '[faz_cookie_policy_complete lang="' . $lang . '" jurisdiction="gdpr-strict"]' );
        if ( $existing ) { $data['ID'] = $existing->ID; $id = wp_update_post( $data ); } else { $id = wp_insert_post( $data ); }
        $urls[ $lang ] = get_permalink( $id );
      }
      ${RENDERER}::delete_cookie_list_cache( array( 'sk', 'it', 'en' ) );
      \\FazCookie\\Admin\\Modules\\Cookies\\Includes\\Cookie_Controller::get_instance()->delete_cache();
      wp_cache_flush();
      echo wp_json_encode( $urls );
    `).trim();
    Object.assign(urls, JSON.parse(out));
  });

  function restorePolicySite(): void {
    if (savedPolicyData === null) return;
    const names = Buffer.from(JSON.stringify(PROBES.map((p) => p.name)), 'utf8').toString('base64');
    const pages = Buffer.from(JSON.stringify(Object.values(PAGES)), 'utf8').toString('base64');
    wpEval(`
      global $wpdb;
      foreach ( json_decode( base64_decode( '${names}' ), true ) as $name ) { $wpdb->delete( $wpdb->prefix . 'faz_cookies', array( 'name' => $name ) ); }
      foreach ( json_decode( base64_decode( '${pages}' ), true ) as $slug ) { $p = get_page_by_path( $slug, OBJECT, 'page' ); if ( $p ) { wp_delete_post( $p->ID, true ); } }
      $saved = json_decode( base64_decode( '${savedPolicyData}' ), true );
      if ( is_array( $saved ) && ! empty( $saved['exists'] ) ) {
        update_option( 'faz_cookie_policy_data', $saved['value'] );
      } elseif ( is_array( $saved ) ) {
        delete_option( 'faz_cookie_policy_data' );
      }
      ${RENDERER}::delete_cookie_list_cache( array( 'sk', 'it', 'en' ) );
      \\FazCookie\\Admin\\Modules\\Cookies\\Includes\\Cookie_Controller::get_instance()->delete_cache();
      wp_cache_flush();
    `);
  }

  test.afterAll(async () => {
    await runTeardown([
      ['probe cookies, pages and policy settings', restorePolicySite],
      // A no-op when this worker never got the lock.
      ['shared WordPress lock', releaseSharedWordPressLock],
    ]);
  });

  test.beforeEach(() => {
    test.skip(!available, 'the cookie policy generator is not available on this site');
  });

  async function visitorHtml(request: import('@playwright/test').APIRequestContext, url: string): Promise<string> {
    const res = await request.get(`${url}${url.includes('?') ? '&' : '?'}faz_e2e_nocache=${Date.now()}`);
    expect(res.status()).toBe(200);
    return res.text();
  }

  test('Slovak: "2.0 years" reads "2.0 roka" and "1.0 years" reads "1.0 roka"', async ({ browser }) => {
    const ctx = await browser.newContext();
    try {
      const html = await visitorHtml(ctx.request, urls.sk);
      const two = durationCell(html, 'faz_e2e_1343_two_years');
      expect(two).toContain('2.0 roka');
      expect(two).not.toContain('2.0 roky');
      const one = durationCell(html, 'faz_e2e_1343_one_year');
      expect(one).toContain('1.0 roka');
      expect(one).not.toMatch(/1\.0 rok(?!a)/);
    } finally {
      await ctx.close();
    }
  });

  test('Italian: "1.0 days" reads "1.0 giorni", not the singular', async ({ browser }) => {
    const ctx = await browser.newContext();
    try {
      const html = await visitorHtml(ctx.request, urls.it);
      const cell = durationCell(html, 'faz_e2e_1343_one_day');
      expect(cell).toContain('1.0 giorni');
      expect(cell).not.toContain('1.0 giorno');
    } finally {
      await ctx.close();
    }
  });
});
