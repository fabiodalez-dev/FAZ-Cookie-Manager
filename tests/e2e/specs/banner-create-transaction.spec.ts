/**
 * A banner create is one database transaction (#431).
 *
 * The INSERT used to commit on its own; the `name-{id}` slug and the change of
 * the default banner were saved in a second step. When that step failed, the
 * code repaired a row that was already committed, and in the worst case two
 * banners stayed marked as default.
 *
 * The unit test (tests/unit/test-banner-controller-save-php.php) pins the
 * statements against a fake $wpdb. This spec asks the question only a real
 * database can answer: when a statement in the middle of a create fails, does
 * MariaDB actually undo the INSERT that came before it?
 *
 * The failure is injected through WordPress's own `query` filter, in the PHP
 * process that serves the REST request, by replacing one statement with SQL
 * that cannot run. Nothing is stubbed in the plugin.
 */
import { randomUUID } from 'node:crypto';
import { expect, test } from '../fixtures/wp-fixture';
import { wpEval } from '../utils/wp-env';

type Outcome = {
  engine: string;
  name: string;
  status: number;
  returned_id: number;
  rows_with_name: number;
  slug: string;
  defaults_before: number[];
  defaults_after: number[];
  rows_before: number;
  rows_after: number;
  hook_fired: number;
  injected: number;
};

/**
 * POST one banner through the REST API and report what the database holds
 * afterwards. `failOn` is a fragment of the statement to break, or '' for a
 * create that is left alone. Every row the run created is removed and the
 * default flags are put back.
 */
function createBanner(label: string, isDefault: boolean, failOn: string): Outcome {
  const name = `${label}-${randomUUID()}`;
  const raw = wpEval(`
    global $wpdb;
    $admin = get_users( array( 'role' => 'administrator', 'number' => 1 ) );
    wp_set_current_user( $admin[0]->ID );
    $table = $wpdb->prefix . 'faz_banners';
    $name  = ${JSON.stringify(name)};
    $fail  = ${JSON.stringify(failOn)};

    $engine          = (string) $wpdb->get_var( $wpdb->prepare( 'SELECT ENGINE FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = %s', $table ) );
    $default_ids     = function () use ( $wpdb, $table ) { return array_map( 'intval', $wpdb->get_col( "SELECT banner_id FROM {$table} WHERE banner_default = 1 ORDER BY banner_id" ) ); };
    $defaults_before = $default_ids();
    $rows_before     = (int) $wpdb->get_var( "SELECT COUNT(*) FROM {$table}" );

    $injected = 0;
    $breaker  = function ( $query ) use ( $fail, $table, &$injected ) {
      if ( '' !== $fail && false !== strpos( $query, $table ) && false !== strpos( $query, $fail ) ) {
        ++$injected;
        return 'UPDATE faz_e2e_no_such_table SET x = 1';
      }
      return $query;
    };
    $hook_fired = 0;
    $counter    = function () use ( &$hook_fired ) { ++$hook_fired; };
    add_action( 'faz_after_update_banner', $counter );
    add_filter( 'query', $breaker );
    $suppressed = $wpdb->suppress_errors( true );

    $ctrl = \\FazCookie\\Admin\\Modules\\Banners\\Includes\\Controller::get_instance();
    $req  = new WP_REST_Request( 'POST', '/faz/v1/banners' );
    $req->set_header( 'X-WP-Nonce', wp_create_nonce( 'wp_rest' ) );
    $req->set_param( 'name', $name );
    $req->set_param( 'status', true );
    $req->set_param( 'default', ${isDefault ? 'true' : 'false'} );
    $req->set_param( 'properties', $ctrl->get_default_configs( 'gdpr' ) );
    $req->set_param( 'contents', array() );
    $req->set_param( 'target_countries', array() );
    $req->set_param( 'priority', 0 );
    $resp = rest_do_request( $req );

    remove_filter( 'query', $breaker );
    remove_action( 'faz_after_update_banner', $counter );
    $wpdb->suppress_errors( $suppressed );

    $data        = $resp->get_data();
    $returned_id = 0;
    if ( is_object( $data ) && isset( $data->id ) ) { $returned_id = (int) $data->id; }
    if ( is_array( $data ) && isset( $data['id'] ) ) { $returned_id = (int) $data['id']; }

    $rows = $wpdb->get_results( $wpdb->prepare( "SELECT banner_id, slug FROM {$table} WHERE name = %s", $name ) );
    $out  = array(
      'engine'          => $engine,
      'name'            => $name,
      'status'          => $resp->get_status(),
      'returned_id'     => $returned_id,
      'rows_with_name'  => count( $rows ),
      'slug'            => $rows ? (string) $rows[0]->slug : '',
      'defaults_before' => $defaults_before,
      'defaults_after'  => $default_ids(),
      'rows_before'     => $rows_before,
      'rows_after'      => (int) $wpdb->get_var( "SELECT COUNT(*) FROM {$table}" ),
      'hook_fired'      => $hook_fired,
      'injected'        => $injected,
    );

    // Put the table back as it was.
    foreach ( $rows as $row ) { $wpdb->delete( $table, array( 'banner_id' => (int) $row->banner_id ) ); }
    $wpdb->query( "UPDATE {$table} SET banner_default = 0" );
    foreach ( $defaults_before as $id ) { $wpdb->update( $table, array( 'banner_default' => 1 ), array( 'banner_id' => $id ) ); }
    $ctrl->delete_cache();

    echo wp_json_encode( $out );
  `).trim();
  return JSON.parse(raw) as Outcome;
}

test.describe('Banner create is one transaction (#431)', () => {
  test.describe.configure({ mode: 'serial' });

  test('a default create stores the row with its slug and leaves it the only default', () => {
    const r = createBanner('faz-e2e-tx-ok', true, '');
    expect(r.engine, 'the rollback this change relies on needs InnoDB').toBe('InnoDB');
    expect(r.status).toBe(200);
    expect(r.rows_with_name).toBe(1);
    expect(r.returned_id).toBeGreaterThan(0);
    expect(r.slug, 'the slug carries the row id').toBe(`${r.name}-${r.returned_id}`);
    expect(r.defaults_before.length, '(precondition) the site has one default banner').toBe(1);
    expect(r.defaults_after, 'the new banner is the only default').toEqual([r.returned_id]);
    expect(r.hook_fired, 'faz_after_update_banner fires once').toBe(1);
  });

  test('a create whose slug update fails leaves no row behind', () => {
    const r = createBanner('faz-e2e-tx-slug', true, '`slug` =');
    expect(r.injected, 'the slug UPDATE was reached and broken').toBeGreaterThan(0);
    expect(r.status, 'the request reports the failure').toBe(500);
    expect(r.rows_with_name, 'the INSERT was rolled back by the database').toBe(0);
    expect(r.rows_after).toBe(r.rows_before);
    expect(r.defaults_after, 'the default banner is the one it was').toEqual(r.defaults_before);
    expect(r.hook_fired, 'nothing is announced for a create that did not happen').toBe(0);
  });

  test('a default create whose clear of the other defaults fails does not leave two defaults', () => {
    const r = createBanner('faz-e2e-tx-default', true, 'SET `banner_default` = IF');
    expect(r.injected, 'the clear of the other defaults was reached and broken').toBeGreaterThan(0);
    expect(r.status).toBe(500);
    expect(r.rows_with_name, 'no second default row survives').toBe(0);
    expect(r.rows_after).toBe(r.rows_before);
    expect(r.defaults_after, 'exactly the previous default').toEqual(r.defaults_before);
    expect(r.hook_fired).toBe(0);
  });

  test('after the failures a normal create still works', () => {
    const r = createBanner('faz-e2e-tx-after', false, '');
    expect(r.status).toBe(200);
    expect(r.rows_with_name).toBe(1);
    expect(r.slug).toBe(`${r.name}-${r.returned_id}`);
    expect(r.defaults_after, 'a non-default create does not touch the default').toEqual(r.defaults_before);
  });
});
