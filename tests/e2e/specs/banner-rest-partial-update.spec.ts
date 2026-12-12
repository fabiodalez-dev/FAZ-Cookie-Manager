/**
 * A banner PUT changes the fields it carries and keeps every field it omits.
 *
 * Found during the 1.41.0 release: coderabbit-fixes-omnibus.spec.ts sent
 * `PUT faz/v1/banners/1` without a name, and the default banner stayed
 * nameless, with its settings and contents back to the defaults and its
 * default flag cleared, until another spec recreated the table. The unit test
 * (tests/unit/test-banner-rest-partial-update-php.php) pins which setters the
 * API calls; this one drives the real model and the real table through REST.
 */
import { test, expect } from '../fixtures/wp-fixture';
import { fazApiGet, fazApiPut, getAdminNonce } from '../utils/faz-api';
import { acquireSharedWordPressLock } from '../utils/shared-wordpress-lock';
import { restoreSite, runTeardown } from '../utils/teardown';
import { wpEval } from '../utils/wp-env';

const WP_BASE = process.env.WP_BASE_URL ?? 'http://127.0.0.1:9998';

type BannerResponse = {
  id: number;
  name: string;
  status: boolean;
  default: boolean;
  properties: unknown;
  contents: unknown;
  target_countries: string[];
  priority: number;
};

// Every banner row, not only banner 1: on the old code the PUT cleared banner
// 1's default flag and the controller promoted another banner to default, so a
// restore of banner 1 alone left the site with two defaults.
let rowSnapshot = '';

test.describe('banner REST partial update', () => {
  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    rowSnapshot = wpEval(`
      global $wpdb;
      $rows = $wpdb->get_results( "SELECT * FROM {$wpdb->prefix}faz_banners", ARRAY_A );
      $ids  = $rows ? wp_list_pluck( $rows, 'banner_id' ) : array();
      echo in_array( '1', array_map( 'strval', $ids ), true ) ? base64_encode( wp_json_encode( $rows ) ) : '';
    `).trim();
  });

  test.afterAll(async () => {
    await runTeardown([
      ['banner rows', () => {
        if (!rowSnapshot) return;
        restoreSite(`
          foreach ( json_decode( base64_decode( '${rowSnapshot}' ), true ) as $row ) {
            $id = (int) $row['banner_id'];
            unset( $row['banner_id'] );
            $check( 'banner ' . $id, $wpdb->update( $wpdb->prefix . 'faz_banners', $row, array( 'banner_id' => $id ) ) );
          }
          \\FazCookie\\Admin\\Modules\\Banners\\Includes\\Controller::get_instance()->delete_cache();
          $drop_option( 'faz_banner_template' );
        `);
      }],
    ]);
  });

  test('a PUT carrying only status keeps the name, settings, contents and default flag', async ({ page, loginAsAdmin }) => {
    expect(rowSnapshot, 'banner 1 exists and the banner rows were snapshotted').toMatch(/^[A-Za-z0-9+/=]+$/);
    await loginAsAdmin(page);
    await page.goto(`${WP_BASE}/wp-admin/admin.php?page=faz-cookie-manager-banner`, { waitUntil: 'domcontentloaded' });
    const nonce = await getAdminNonce(page);
    expect(nonce, 'admin nonce').not.toBe('');

    const readRawContents = () => wpEval(`
      global $wpdb;
      echo base64_encode( (string) $wpdb->get_var( "SELECT contents FROM {$wpdb->prefix}faz_banners WHERE banner_id = 1" ) );
    `).trim();
    wpEval(`
      global $wpdb;
      $table = $wpdb->prefix . 'faz_banners';
      $contents = json_decode( (string) $wpdb->get_var( "SELECT contents FROM {$table} WHERE banner_id = 1" ), true );
      $contents = is_array( $contents ) ? $contents : array();
      $contents['zz-e2e'] = array( 'notice' => array( 'elements' => array( 'title' => 'Inactive translation' ) ) );
      if ( false === $wpdb->update( $table, array( 'contents' => wp_json_encode( $contents ) ), array( 'banner_id' => 1 ) ) ) {
        WP_CLI::error( 'Could not seed an inactive translation' );
      }
      \\FazCookie\\Admin\\Modules\\Banners\\Includes\\Controller::get_instance()->delete_cache();
    `);
    const rawBefore = readRawContents();
    expect(Buffer.from(rawBefore, 'base64').toString('utf8')).toContain('Inactive translation');

    const before = await fazApiGet<BannerResponse>(page, nonce, 'banners/1');
    expect(before.status).toBe(200);
    expect(before.data.name, 'the stored banner has a name to lose').not.toBe('');

    // Send the status it already has, so the active banner never changes while
    // the test runs: the only way the row can differ afterwards is a field the
    // request did not carry.
    const put = await fazApiPut<BannerResponse>(page, nonce, 'banners/1', { status: before.data.status });
    expect(put.status).toBe(200);
    expect(readRawContents(), 'raw contents also keep the inactive translation').toBe(rawBefore);

    const after = await fazApiGet<BannerResponse>(page, nonce, 'banners/1');
    expect(after.status).toBe(200);
    expect(after.data.name, 'name').toBe(before.data.name);
    expect(after.data.default, 'default flag').toBe(before.data.default);
    expect(after.data.status, 'status').toBe(before.data.status);
    expect(after.data.properties, 'settings').toEqual(before.data.properties);
    expect(after.data.contents, 'contents').toEqual(before.data.contents);
    expect(after.data.target_countries, 'target countries').toEqual(before.data.target_countries);
    expect(after.data.priority, 'priority').toBe(before.data.priority);
  });
});
