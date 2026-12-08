<?php
/**
 * Issue #291 follow-up: catalogue rows already filed as necessary are listed
 * for the administrator, never moved.
 *
 *  - The first run of the new version lists the necessary rows that neither
 *    the built-in Cookie_Database nor the bundled Open Cookie Database
 *    snapshot confirms. WordPress' own cookies are left out.
 *  - Rows in other categories are ignored, and no row is written.
 *  - The stored list and the printed names are bounded.
 *  - The notice is shown on the Cookies page to users who can manage the
 *    plugin, and its dismissal is nonce-protected and permanent.
 *  - A saved, deleted or re-categorised entry leaves the list.
 *
 * Run: php tests/unit/test-necessary-review-php.php
 *
 * @package FazCookie\Tests\Unit
 */

define( 'ABSPATH', __DIR__ . '/' );
define( 'FAZ_PLUGIN_BASEPATH', dirname( __DIR__, 2 ) . '/' );
define( 'ARRAY_A', 'ARRAY_A' );

$options     = array();
$nr_can      = true;
$fail_writes = array(); // option keys whose update_option() fails.
function get_option( $key, $default = false ) { global $options; return array_key_exists( $key, $options ) ? $options[ $key ] : $default; }
// Mirrors WordPress: false both when the value is already identical and when
// the write fails, which $fail_writes simulates per option key.
function update_option( $key, $value, $autoload = null ) {
	global $options, $fail_writes;
	if ( in_array( $key, $fail_writes, true ) ) {
		return false;
	}
	if ( array_key_exists( $key, $options ) && $options[ $key ] === $value ) {
		return false;
	}
	$options[ $key ] = $value;
	return true;
}
function delete_option( $key ) { global $options; $had = array_key_exists( $key, $options ); unset( $options[ $key ] ); return $had; }
function absint( $v ) { return abs( (int) $v ); }
function esc_sql( $v ) { return $v; }
function wp_list_pluck( $list, $field ) { return array_map( function ( $row ) use ( $field ) { return $row[ $field ]; }, $list ); }
function current_user_can( $cap ) { global $nr_can; return $nr_can && 'manage_options' === $cap; }
function sanitize_key( $v ) { return preg_replace( '/[^a-z0-9_\-]/', '', strtolower( (string) $v ) ); }
function sanitize_text_field( $v ) { return trim( (string) $v ); }
function wp_unslash( $v ) { return $v; }
function wp_verify_nonce( $nonce, $action ) { return 'nonce-' . $action === $nonce ? 1 : false; }
function wp_nonce_url( $url, $action, $name ) { return $url . '&' . $name . '=nonce-' . $action; }
function add_query_arg( $key, $value, $url ) { return $url . '&' . $key . '=' . $value; }
function admin_url( $path = '' ) { return 'https://example.test/wp-admin/' . $path; }
function esc_html( $v ) { return htmlspecialchars( (string) $v, ENT_QUOTES, 'UTF-8' ); }
function esc_attr( $v ) { return htmlspecialchars( (string) $v, ENT_QUOTES, 'UTF-8' ); }
function esc_url( $v ) { return str_replace( '&', '&#038;', (string) $v ); }
function esc_html__( $t, $d = 'default' ) { return esc_html( $t ); }
function esc_attr__( $t, $d = 'default' ) { return esc_attr( $t ); }
function __( $t, $d = 'default' ) { return $t; }
function _n( $single, $plural, $n, $d = 'default' ) { return 1 === (int) $n ? $single : $plural; }

/**
 * In-memory wp_faz_cookies / wp_faz_cookie_categories.
 */
class NR_Wpdb {
	public $prefix     = 'wp_';
	public $last_error = '';
	public $queries    = array();
	public $cookies    = array();
	public $categories = array();
	public $tables     = array( 'wp_faz_cookies', 'wp_faz_cookie_categories' );
	public $fail_reads = false;

	public function prepare( $query, ...$args ) {
		if ( 1 === count( $args ) && is_array( $args[0] ) ) {
			$args = $args[0];
		}
		$i = 0;
		return preg_replace_callback(
			'/%[ds]/',
			function ( $m ) use ( &$i, $args ) {
				$v = $args[ $i++ ];
				return '%d' === $m[0] ? (string) (int) $v : "'" . addslashes( (string) $v ) . "'";
			},
			$query
		);
	}

	public function get_var( $query ) {
		$this->queries[] = $query;
		if ( preg_match( "/^SHOW TABLES LIKE '([^']+)'/", $query, $m ) ) {
			return in_array( $m[1], $this->tables, true ) ? $m[1] : null;
		}
		if ( preg_match( "/FROM `wp_faz_cookie_categories` WHERE slug = '([^']+)'/", $query, $m ) ) {
			if ( $this->fail_reads ) {
				$this->last_error = 'read failed';
				return null;
			}
			return isset( $this->categories[ $m[1] ] ) ? (string) $this->categories[ $m[1] ] : null;
		}
		return null;
	}

	public function get_results( $query, $output = null ) {
		$this->queries[] = $query;
		if ( $this->fail_reads ) {
			$this->last_error = 'read failed';
			return null;
		}
		if ( ! preg_match( '/^SELECT cookie_id, name FROM `wp_faz_cookies` WHERE category = (\d+)/', $query, $m ) ) {
			return array();
		}
		$category = (int) $m[1];
		$after    = preg_match( '/cookie_id > (\d+)/', $query, $a ) ? (int) $a[1] : 0;
		$upto     = preg_match( '/cookie_id <= (\d+)/', $query, $u ) ? (int) $u[1] : PHP_INT_MAX;
		$in       = preg_match( '/cookie_id IN \(([\d,]+)\)/', $query, $l ) ? array_map( 'intval', explode( ',', $l[1] ) ) : null;
		$rows     = array();
		ksort( $this->cookies );
		foreach ( $this->cookies as $id => $row ) {
			if ( $row['category'] !== $category || $id <= $after || $id > $upto ) {
				continue;
			}
			if ( null !== $in && ! in_array( $id, $in, true ) ) {
				continue;
			}
			$rows[] = array(
				'cookie_id' => (string) $id,
				'name'      => $row['name'],
			);
		}
		return $rows;
	}

	public function query( $query ) { $this->queries[] = $query; return 0; }
	public function update() { $this->queries[] = 'UPDATE via $wpdb->update'; return 0; }
	public function insert() { $this->queries[] = 'INSERT via $wpdb->insert'; return 0; }
	public function delete() { $this->queries[] = 'DELETE via $wpdb->delete'; return 0; }
	public function replace() { $this->queries[] = 'REPLACE via $wpdb->replace'; return 0; }
}

$root = dirname( __DIR__, 2 );
require_once $root . '/admin/modules/scanner/includes/class-cookie-database.php';
require_once $root . '/frontend/class-frontend.php';
require_once $root . '/includes/class-cookie-definitions.php';
if ( is_readable( $root . '/includes/class-necessary-review.php' ) ) {
	require_once $root . '/includes/class-necessary-review.php';
}

const NR = 'FazCookie\\Includes\\Necessary_Review';
const NR_OPTION = 'faz_necessary_review';
const NR_DONE   = 'faz_necessary_review_done';

$passed = 0;
$failed = 0;
/**
 * A check is a closure, so the suite also runs (and fails) on a tree that
 * does not have the class yet.
 */
function nr_check( $check, $label ) {
	global $passed, $failed;
	try {
		$ok = (bool) $check();
	} catch ( \Throwable $e ) {
		$ok    = false;
		$label .= ' [' . get_class( $e ) . ': ' . $e->getMessage() . ']';
	}
	if ( $ok ) { ++$passed; echo "  PASS: $label\n"; }
	else { ++$failed; echo "  FAIL: $label\n"; }
}
function nr_call( $method, ...$args ) {
	return call_user_func_array( array( NR, $method ), $args );
}
function nr_notice() {
	ob_start();
	try {
		nr_call( 'render_notice' );
	} finally {
		$out = ob_get_clean();
	}
	return (string) $out;
}
function nr_ids() {
	global $options;
	if ( ! isset( $options[ NR_OPTION ]['items'] ) ) {
		// "Not on the list" must not pass because there is no list at all.
		throw new \RuntimeException( 'no list is stored' );
	}
	$items = $options[ NR_OPTION ]['items'];
	return array_map( function ( $item ) { return $item['id']; }, $items );
}
function nr_writes() {
	global $wpdb;
	if ( array() === $wpdb->queries ) {
		// "Wrote nothing" must not pass because nothing ran at all.
		throw new \RuntimeException( 'the catalogue was never read' );
	}
	return array_values( array_filter( $wpdb->queries, function ( $q ) { return ! preg_match( '/^\s*(SELECT|SHOW)\b/i', $q ); } ) );
}
function nr_reset( array $cookies ) {
	global $wpdb, $options, $nr_can, $fail_writes;
	$fail_writes      = array();
	$options          = array();
	$nr_can           = true;
	$_GET             = array();
	$wpdb             = new NR_Wpdb();
	$wpdb->categories = array( 'necessary' => 1, 'analytics' => 3, 'uncategorized' => 5 );
	$wpdb->cookies    = $cookies;
}

$catalogue = array(
	1  => array( 'name' => 'PHPSESSID', 'category' => 1 ),                     // Built-in: necessary.
	2  => array( 'name' => 'wp_woocommerce_session_ab12', 'category' => 1 ),   // Built-in prefix: necessary.
	3  => array( 'name' => 'fazcookie-consent', 'category' => 1 ),             // The plugin's own cookie.
	4  => array( 'name' => '__AntiXsrfToken', 'category' => 1 ),               // Snapshot, exact: Security.
	5  => array( 'name' => 'clerk_db_jwt', 'category' => 1 ),                  // Snapshot, wildcard clerk_: Necessary.
	6  => array( 'name' => 'wordpress_logged_in_0123abcd', 'category' => 1 ),  // WordPress internal.
	7  => array( 'name' => 'evil_tracker', 'category' => 1 ),                  // Known to nobody.
	8  => array( 'name' => '_ga', 'category' => 1 ),                           // Both sources say analytics.
	9  => array( 'name' => '__stripe_mid', 'category' => 1 ),                  // Both sources say functional.
	10 => array( 'name' => 'another_unknown', 'category' => 3 ),               // Not necessary.
	11 => array( 'name' => 'no_category_cookie', 'category' => 5 ),            // Not necessary.
	12 => array( 'name' => '<script>alert(1)</script>', 'category' => 1 ),     // Unconfirmed, hostile name.
);

echo "\n== Bundled snapshot confirmation ==\n";
nr_check(
	function () {
		$defs = new \FazCookie\Includes\Cookie_Definitions();
		return $defs->bundled_vouches_necessary( '__AntiXsrfToken' ) && $defs->bundled_vouches_necessary( '__antixsrftoken' );
	},
	'an exact necessary entry of the snapshot confirms the name, case-insensitively'
);
nr_check(
	function () {
		$defs = new \FazCookie\Includes\Cookie_Definitions();
		return $defs->bundled_vouches_necessary( 'clerk_db_jwt' ) && ! $defs->bundled_vouches_necessary( 'clerk' );
	},
	'a wildcard necessary entry confirms the names it is a prefix of, and only those'
);
nr_check(
	function () {
		$defs = new \FazCookie\Includes\Cookie_Definitions();
		return ! $defs->bundled_vouches_necessary( '_ga' ) && ! $defs->bundled_vouches_necessary( 'evil_tracker' ) && ! $defs->bundled_vouches_necessary( '' );
	},
	'an entry of another category, an unknown name and an empty name are not confirmed'
);

echo "\n== First run ==\n";
nr_reset( $catalogue );
$before = $catalogue;
nr_check( function () { return true === nr_call( 'migrate' ); }, 'the migration step completes' );
nr_check( function () { return ! in_array( 1, nr_ids(), true ) && ! in_array( 2, nr_ids(), true ) && ! in_array( 3, nr_ids(), true ); }, 'rows the built-in database confirms are kept off the list' );
nr_check( function () { return ! in_array( 4, nr_ids(), true ) && ! in_array( 5, nr_ids(), true ); }, 'rows the bundled snapshot confirms are kept off the list' );
nr_check( function () { return ! in_array( 6, nr_ids(), true ); }, 'a WordPress internal cookie is kept off the list' );
nr_check( function () { return array( 7, 8, 9, 12 ) === nr_ids(); }, 'the unconfirmed necessary rows are listed, in id order' );
nr_check( function () { return ! in_array( 10, nr_ids(), true ) && ! in_array( 11, nr_ids(), true ); }, 'rows outside the necessary category are ignored' );
nr_check(
	function () {
		global $options;
		return 'evil_tracker' === $options[ NR_OPTION ]['items'][0]['name'] && 0 === $options[ NR_OPTION ]['more'];
	},
	'each listed row is stored with its name'
);
nr_check( function () use ( $before ) { global $wpdb; return $before === $wpdb->cookies && array() === nr_writes(); }, 'the catalogue is unchanged: no write reached the database' );
nr_check( function () { global $options; return ! empty( $options[ NR_DONE ] ); }, 'the run is recorded' );
nr_check(
	function () {
		global $wpdb, $options;
		$wpdb->cookies[13] = array( 'name' => 'added_later', 'category' => 1 );
		$count             = count( $wpdb->queries );
		return true === nr_call( 'migrate' ) && count( $wpdb->queries ) === $count && array( 7, 8, 9, 12 ) === nr_ids();
	},
	'a second run does not examine the catalogue again'
);

echo "\n== Nothing to list ==\n";
nr_reset( array_slice( $catalogue, 0, 6, true ) );
nr_check( function () { global $options; return true === nr_call( 'migrate' ) && ! array_key_exists( NR_OPTION, $options ) && ! empty( $options[ NR_DONE ] ); }, 'a catalogue with only confirmed rows stores no list' );
nr_check( function () { $_GET = array( 'page' => 'faz-cookie-manager-cookies' ); return '' === nr_notice(); }, 'and shows no notice' );

nr_reset( $catalogue );
$wpdb->fail_reads = true;
nr_check( function () { global $options; return false === nr_call( 'migrate' ) && empty( $options[ NR_DONE ] ) && ! array_key_exists( NR_OPTION, $options ); }, 'a catalogue that cannot be read is retried, not recorded as examined' );
nr_reset( $catalogue );
$wpdb->tables = array( 'wp_faz_cookie_categories' );
nr_check( function () { global $options; return false === nr_call( 'migrate' ) && empty( $options[ NR_DONE ] ); }, 'a missing table is retried' );

echo "\n== Option writes that fail ==\n";
nr_reset( $catalogue );
$fail_writes = array( NR_OPTION );
nr_check( function () { global $options; return false === nr_call( 'migrate' ) && empty( $options[ NR_DONE ] ) && ! array_key_exists( NR_OPTION, $options ); }, 'a list that could not be stored leaves the step incomplete' );
$fail_writes = array();
nr_check( function () { global $options; return true === nr_call( 'migrate' ) && array( 7, 8, 9, 12 ) === nr_ids() && ! empty( $options[ NR_DONE ] ); }, 'the next attempt stores the list and completes' );
nr_reset( $catalogue );
$fail_writes = array( NR_DONE );
nr_check( function () { global $options; return false === nr_call( 'migrate' ) && empty( $options[ NR_DONE ] ) && array( 7, 8, 9, 12 ) === nr_ids(); }, 'a completion flag that could not be written leaves the step incomplete, with the list kept' );
$fail_writes = array();
nr_check( function () { global $options; return true === nr_call( 'migrate' ) && array( 7, 8, 9, 12 ) === nr_ids() && ! empty( $options[ NR_DONE ] ); }, 'the next attempt completes without losing the list' );
nr_check( function () use ( $before ) { global $wpdb; return $before === $wpdb->cookies && array() === nr_writes(); }, 'the retries write nothing to the catalogue' );

echo "\n== Notice ==\n";
nr_reset( $catalogue );
nr_check( function () { return true === nr_call( 'migrate' ); }, 'list armed' );
nr_check(
	function () {
		global $nr_can, $wpdb;
		$_GET   = array( 'page' => 'faz-cookie-manager-cookies' );
		$nr_can = false;
		$count  = count( $wpdb->queries );
		$out    = nr_notice();
		$nr_can = true;
		return '' === $out && count( $wpdb->queries ) === $count;
	},
	'a user who cannot manage the plugin sees nothing'
);
nr_check(
	function () {
		$shown = array();
		foreach ( array( array(), array( 'page' => 'faz-cookie-manager' ), array( 'page' => 'faz-cookie-manager-settings' ) ) as $get ) {
			$_GET    = $get;
			$shown[] = nr_notice();
		}
		return array( '', '', '' ) === $shown;
	},
	'the notice stays off every screen but the Cookies page'
);
$_GET = array( 'page' => 'faz-cookie-manager-cookies' );
nr_check( function () { $out = nr_notice(); return false !== strpos( $out, '4 entries' ) && false !== strpos( $out, 'Necessary' ); }, 'the notice states how many entries need a look' );
nr_check( function () { $out = nr_notice(); return false !== strpos( $out, '<code>evil_tracker</code>' ) && false !== strpos( $out, '<code>_ga</code>' ) && false !== strpos( $out, '<code>__stripe_mid</code>' ); }, 'and names them' );
nr_check( function () { $out = nr_notice(); return false === strpos( $out, '<script>' ) && false !== strpos( $out, '&lt;script&gt;alert(1)&lt;/script&gt;' ); }, 'a cookie name is escaped' );
nr_check( function () { $out = nr_notice(); return false === strpos( $out, 'PHPSESSID' ) && false === strpos( $out, 'another_unknown' ); }, 'confirmed and non-necessary rows are not named' );
nr_check( function () { $out = nr_notice(); return false !== strpos( $out, 'faz_dismiss_necessary_review=1' ) && false !== strpos( $out, '_faz_nonce=nonce-faz_dismiss_necessary_review' ); }, 'the dismiss link carries a nonce' );
nr_check( function () use ( $before ) { global $wpdb; return $before === $wpdb->cookies && array() === nr_writes(); }, 'rendering the notice writes nothing to the catalogue' );

echo "\n== Entries leave the list ==\n";
nr_check( function () { nr_call( 'mark_reviewed', array( 7 ) ); return array( 8, 9, 12 ) === nr_ids(); }, 'an entry an administrator saved leaves the list' );
nr_check( function () { nr_call( 'mark_reviewed', array( 1, 999 ) ); return array( 8, 9, 12 ) === nr_ids(); }, 'saving an entry that was never listed changes nothing' );
nr_check(
	function () {
		global $wpdb;
		unset( $wpdb->cookies[8] );
		$out = nr_notice();
		return array( 9, 12 ) === nr_ids() && false === strpos( $out, '<code>_ga</code>' ) && false !== strpos( $out, '2 entries' );
	},
	'a deleted entry leaves the list on the next visit'
);
nr_check(
	function () {
		global $wpdb;
		$wpdb->cookies[9]['category'] = 3;
		$out                          = nr_notice();
		return array( 12 ) === nr_ids() && false !== strpos( $out, '1 entry' );
	},
	'an entry moved out of necessary leaves the list on the next visit'
);
nr_check(
	function () {
		global $wpdb;
		$wpdb->fail_reads = true;
		$out              = nr_notice();
		$wpdb->fail_reads = false;
		$wpdb->last_error = '';
		return array( 12 ) === nr_ids() && false !== strpos( $out, '1 entry' );
	},
	'a failed read keeps the list as it is'
);
nr_check(
	function () {
		global $options;
		nr_call( 'mark_reviewed', array( 12 ) );
		return ! array_key_exists( NR_OPTION, $options ) && '' === nr_notice();
	},
	'the notice goes away with the last entry'
);

echo "\n== Dismiss ==\n";
nr_reset( $catalogue );
nr_check( function () { return true === nr_call( 'migrate' ); }, 'list armed' );
nr_check(
	function () {
		global $options;
		$_GET = array( 'page' => 'faz-cookie-manager-cookies', 'faz_dismiss_necessary_review' => '1', '_faz_nonce' => 'forged' );
		$out  = nr_notice();
		return array_key_exists( NR_OPTION, $options ) && false !== strpos( $out, 'evil_tracker' );
	},
	'a dismiss request with a bad nonce is ignored'
);
nr_check(
	function () {
		global $options;
		$_GET = array( 'page' => 'faz-cookie-manager-cookies', 'faz_dismiss_necessary_review' => '1' );
		$out  = nr_notice();
		return array_key_exists( NR_OPTION, $options ) && false !== strpos( $out, 'evil_tracker' );
	},
	'a dismiss request without a nonce is ignored'
);
nr_check(
	function () {
		global $options, $nr_can;
		$_GET   = array( 'page' => 'faz-cookie-manager-cookies', 'faz_dismiss_necessary_review' => '1', '_faz_nonce' => 'nonce-faz_dismiss_necessary_review' );
		$nr_can = false;
		nr_notice();
		$nr_can = true;
		return array_key_exists( NR_OPTION, $options );
	},
	'a user who cannot manage the plugin cannot dismiss it'
);
nr_check(
	function () {
		global $options;
		$_GET = array( 'page' => 'faz-cookie-manager-cookies', 'faz_dismiss_necessary_review' => '1', '_faz_nonce' => 'nonce-faz_dismiss_necessary_review' );
		$out  = nr_notice();
		return '' === $out && ! array_key_exists( NR_OPTION, $options );
	},
	'a dismiss request with the nonce removes the list'
);
nr_check(
	function () {
		global $options;
		$_GET = array( 'page' => 'faz-cookie-manager-cookies' );
		return '' === nr_notice() && true === nr_call( 'migrate' ) && ! array_key_exists( NR_OPTION, $options ) && '' === nr_notice();
	},
	'the dismissal persists: later visits and later migration runs do not bring it back'
);
nr_check( function () use ( $before ) { global $wpdb; return $before === $wpdb->cookies && array() === nr_writes(); }, 'dismissing writes nothing to the catalogue' );

echo "\n== Bounds ==\n";
$many = array();
for ( $i = 1; $i <= 260; $i++ ) {
	$many[ $i ] = array( 'name' => 'unknown_cookie_' . $i, 'category' => 1 );
}
nr_reset( $many );
nr_check( function () { return true === nr_call( 'migrate' ); }, 'a catalogue with 260 unconfirmed rows is examined' );
nr_check(
	function () {
		global $options;
		return defined( NR . '::MAX_STORED' ) && 200 === constant( NR . '::MAX_STORED' )
			&& 200 === count( $options[ NR_OPTION ]['items'] ) && 60 === $options[ NR_OPTION ]['more'] && 200 === $options[ NR_OPTION ]['cursor'];
	},
	'the stored list is capped, and the rest is counted'
);
nr_check( function () { global $options; return 260 === $options[ NR_OPTION ]['ceiling']; }, 'the highest id the catalogue had at that moment is recorded' );
// Filed as necessary after the upgrade: not something an earlier version wrote.
$wpdb->cookies[261] = array( 'name' => 'added_after_upgrade', 'category' => 1 );
$many[261]          = $wpdb->cookies[261];
$_GET = array( 'page' => 'faz-cookie-manager-cookies' );
nr_check(
	function () {
		$out = nr_notice();
		return 20 === constant( NR . '::MAX_LISTED' ) && 20 === substr_count( $out, '<code>' )
			&& false !== strpos( $out, '260 entries' ) && false !== strpos( $out, 'and 240 more' );
	},
	'the notice prints a bounded number of names and counts the others'
);
nr_check(
	function () {
		global $options;
		nr_call( 'mark_reviewed', range( 1, 200 ) );
		$out = nr_notice();
		return range( 201, 260 ) === nr_ids() && 0 === $options[ NR_OPTION ]['more'] && false !== strpos( $out, '60 entries' );
	},
	'the rows the cap left out are read in once the stored ones are dealt with'
);
nr_check( function () { return ! in_array( 261, nr_ids(), true ) && false === strpos( nr_notice(), 'added_after_upgrade' ); }, 'a row filed as necessary after the upgrade stays off the list when they are' );
nr_check(
	function () {
		global $options;
		$options[ NR_OPTION ] = array( 'items' => array(), 'more' => 5, 'cursor' => 200 );
		return '' === nr_notice() && ! array_key_exists( NR_OPTION, $options );
	},
	'a stored list with no ceiling reads nothing further in'
);
nr_check( function () use ( $many ) { global $wpdb; return $many === $wpdb->cookies && array() === nr_writes(); }, 'none of it writes to the catalogue' );

echo "\n== Wiring ==\n";
$activator = (string) file_get_contents( $root . '/includes/class-activator.php' );
nr_check(
	function () use ( $activator ) {
		$start = strpos( $activator, 'public static function run_pending_migrations()' );
		$end   = strpos( $activator, "update_option( 'faz_migrations_version', self::MIGRATIONS_VERSION, false );" );
		return false !== $start && false !== $end
			&& false !== strpos( substr( $activator, $start, $end - $start ), '$all_complete = Necessary_Review::migrate() && $all_complete;' );
	},
	'the migration batch runs the step and waits for it'
);
nr_check(
	function () use ( $root ) {
		$admin = (string) file_get_contents( $root . '/admin/class-admin.php' );
		return 1 === preg_match( "/add_action\(\s*'admin_notices',\s*array\(\s*'[^']*Necessary_Review',\s*'render_notice'\s*\)\s*\)/", $admin );
	},
	'the notice is registered on admin_notices'
);
nr_check(
	function () use ( $root ) {
		$api = (string) file_get_contents( $root . '/admin/modules/cookies/api/class-cookies-api.php' );
		return 3 === substr_count( $api, 'Necessary_Review::mark_reviewed(' );
	},
	'saving a cookie, singly or in bulk, reports it as reviewed'
);
nr_check(
	function () use ( $root ) {
		$uninstall = (string) file_get_contents( $root . '/uninstall.php' );
		return false !== strpos( $uninstall, "'faz_necessary_review'" ) && false !== strpos( $uninstall, "'faz_necessary_review_done'" );
	},
	'uninstall removes both options'
);

echo "\n$passed passed, $failed failed\n";
exit( $failed > 0 ? 1 : 0 );
