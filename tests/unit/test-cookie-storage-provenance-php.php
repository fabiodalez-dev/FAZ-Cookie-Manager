<?php
/**
 * Standalone unit tests: Web Storage rows, scan trigger and review stamp on
 * the cookie model and on every surface a visitor reads.
 *
 * The browser scan now imports localStorage / sessionStorage keys into the
 * cookie catalogue (meta.storage) with the moment it saw them (meta.trigger),
 * and an administrator's save from the edit dialog stamps meta.last_reviewed.
 *
 *   1. Cookie getters: legacy rows read as a cookie with no trigger and no
 *      review; unknown values collapse to the defaults.
 *   2. set_reviewed(): only an explicit true stamps, in UTC; the scanner's
 *      provenance writer never touches the stamp, and neither touches scripts.
 *   3. get_prepared_data() carries the three fields (REST and the recycle bin
 *      both read it).
 *   4. The banner's audit tables label a storage row "Local storage" /
 *      "Session storage" and leave a cookie row exactly as before.
 *
 * Run:
 *   php tests/unit/test-cookie-storage-provenance-php.php
 *
 * @package FazCookie\Tests\Unit
 */

namespace FazCookie\Frontend {
	class Frontend {
		public static function is_declaration_suppressed( $name ) {
			return 0 === strpos( (string) $name, 'wp-' );
		}
	}
}

namespace FazCookie\Admin\Modules\Cookies\Includes {
	// Stand-in for the inventory map (#365 review): get_prepared_data() reports
	// the id the RUNTIME exposes, read from Cookie_Controller. The real map is
	// exercised in test-cookie-controller-edge-php.php against a mock $wpdb.
	class Cookie_Controller {
		public static $map = array( 'services' => array(), 'by_cookie' => array() );
		private static $instance;
		public static function get_instance() {
			if ( null === self::$instance ) {
				self::$instance = new self();
			}
			return self::$instance;
		}
		public function get_declared_service_map() {
			return self::$map;
		}
		public function forget_declared_service_map() {}
		public function unique_declared_service_id( $id, $category_id, $cookie_id ) {
			return $id;
		}
	}
}

namespace {

error_reporting( E_ALL & ~E_DEPRECATED );

if ( ! defined( 'ABSPATH' ) ) {
	define( 'ABSPATH', __DIR__ . '/' );
}
if ( ! defined( 'HOUR_IN_SECONDS' ) ) {
	define( 'HOUR_IN_SECONDS', 3600 );
}

// ---------------------------------------------------------------------------
// WP helper polyfills.
// ---------------------------------------------------------------------------
function do_action( $hook, ...$args ) {}
function apply_filters( $hook, $value, ...$rest ) { return $value; }
function add_action( ...$a ) {}
function add_filter( ...$a ) {}
function add_shortcode( ...$a ) {}
function do_shortcode( $v ) { return $v; }
function current_user_can( $cap ) { return true; }
function absint( $v ) { return abs( (int) $v ); }
function wp_strip_all_tags( $v ) { return preg_replace( '#<[^>]*>#', '', (string) $v ); }
function sanitize_text_field( $v ) {
	$v = is_scalar( $v ) ? (string) $v : '';
	$v = wp_strip_all_tags( $v );
	$v = preg_replace( '/[\r\n\t]+/', ' ', $v );
	$v = preg_replace( '/%[a-f0-9]{2}/i', '', $v ); // As core does.
	return trim( preg_replace( '/\s+/', ' ', $v ) );
}
// Array-hostile like WP core: an array cast to string is ''.
function sanitize_textarea_field( $v ) { return is_scalar( $v ) ? preg_replace( '#<[^>]*>#', '', (string) $v ) : ''; }
function sanitize_title( $v ) {
	$v = strtolower( trim( (string) $v ) );
	$v = preg_replace( '/[^a-z0-9_\-\s]+/', '', $v );
	return trim( preg_replace( '/[\s\-]+/', '-', $v ), '-' );
}
function sanitize_key( $v ) { return preg_replace( '/[^a-z0-9_-]/', '', strtolower( (string) $v ) ); }
// Mirrors the three core behaviours that matter here: a scheme-less value
// gets "http://" prepended, a space becomes %20, a disallowed scheme yields ''.
// The first two are exactly why sanitize_policy_url_value() must judge the raw
// input BEFORE calling this.
function esc_url_raw( $url, $protocols = null ) {
	$url = str_replace( ' ', '%20', ltrim( (string) $url ) );
	if ( '' === $url ) {
		return '';
	}
	if ( false === strpos( $url, ':' ) && ! in_array( $url[0], array( '/', '#', '?' ), true ) ) {
		$url = 'http://' . $url;
	}
	if ( preg_match( '#^([a-z][a-z0-9+.\-]*):#i', $url, $m ) ) {
		$allowed = is_array( $protocols ) ? $protocols : array( 'http', 'https', 'ftp', 'mailto', 'tel' );
		if ( ! in_array( strtolower( $m[1] ), $allowed, true ) ) {
			return '';
		}
	}
	return $url;
}
function esc_url( $v ) { return htmlspecialchars( (string) $v, ENT_QUOTES, 'UTF-8' ); }
function wp_json_encode( $v ) { return json_encode( $v ); }
// Store::legacy_slashes_pending() reads the unslash flag. Absent = migration
// pending, so the getters keep their pre-fix unslashing.
if ( ! function_exists( 'get_option' ) ) {
	function get_option( $name, $default = false ) { return $default; }
}
function wp_kses_post( $v ) { return strip_tags( (string) $v, '<a><strong><em><span><small><br><code>' ); }
function wp_kses( $string, $allowed = array() ) { return strip_tags( (string) $string, '<a><strong><em><span><small><br><code>' ); }
function wp_filter_post_kses( $v ) { return (string) $v; }
function faz_allowed_html() { return array(); }
function esc_html( $v ) { return htmlspecialchars( (string) $v, ENT_QUOTES, 'UTF-8' ); }
function esc_attr( $v ) { return htmlspecialchars( (string) $v, ENT_QUOTES, 'UTF-8' ); }
function __( $t, $d = '' ) { return $t; }
function esc_html__( $t, $d = '' ) { return htmlspecialchars( (string) $t, ENT_QUOTES, 'UTF-8' ); }
function current_time( $type, $gmt = false ) { return $gmt ? '2026-12-02 09:30:00' : '2026-12-02 10:30:00'; }
function faz_default_language() { return 'en'; }
function faz_current_language( $reset_cache = false ) { return 'en'; }
function faz_selected_languages( $language = '' ) { return array( 'en' ); }
function faz_array_search( $array, $key, $value ) {
	foreach ( (array) $array as $item ) {
		if ( isset( $item[ $key ] ) && $item[ $key ] === $value ) {
			return $item;
		}
	}
	return '';
}
$GLOBALS['_cache'] = array();
function wp_cache_get( $key, $group = '' ) { $k = $group . '|' . $key; return array_key_exists( $k, $GLOBALS['_cache'] ) ? $GLOBALS['_cache'][ $k ] : false; }
function wp_cache_set( $key, $data, $group = '', $ttl = 0 ) { $GLOBALS['_cache'][ $group . '|' . $key ] = $data; return true; }
function wp_cache_delete( $key, $group = '' ) { unset( $GLOBALS['_cache'][ $group . '|' . $key ] ); return true; }

// ---------------------------------------------------------------------------
// Load real plugin classes.
// ---------------------------------------------------------------------------
$root = dirname( __DIR__, 2 );
require_once $root . '/includes/class-formatting.php';
require_once $root . '/includes/class-store.php';
require_once $root . '/admin/modules/cookies/includes/class-cookie.php';
require_once $root . '/frontend/modules/shortcodes/class-shortcodes.php';
// Loaded so the reserved-id rule in Cookie::derive_service_id() is exercised
// against the real provider catalogue, not a stub.
require_once $root . '/includes/class-known-providers.php';

use FazCookie\Admin\Modules\Cookies\Includes\Cookie;
use FazCookie\Frontend\Modules\Shortcodes\Shortcodes;

// ---------------------------------------------------------------------------
// Assertion harness.
// ---------------------------------------------------------------------------
$tests_run = $tests_passed = $tests_failed = 0;
function assert_eq( $a, $e, $label ) {
	global $tests_run, $tests_passed, $tests_failed;
	$tests_run++;
	if ( $a === $e ) {
		$tests_passed++;
		echo "  \033[32m✓\033[0m $label\n";
	} else {
		$tests_failed++;
		echo "  \033[31m✗\033[0m $label\n      expected: " . var_export( $e, true ) . "\n      actual:   " . var_export( $a, true ) . "\n";
	}
}
function assert_true( $c, $l ) { assert_eq( (bool) $c, true, $l ); }
function assert_false( $c, $l ) { assert_eq( (bool) $c, false, $l ); }
function assert_contains( $h, $n, $l ) { assert_true( is_string( $h ) && false !== strpos( $h, $n ), $l ); }
function assert_not_contains( $h, $n, $l ) { assert_true( is_string( $h ) && false === strpos( $h, $n ), $l ); }

/** Build a Cookie from a raw DB-shaped row. */
function make_cookie( $name, $slug, $meta_array ) {
	$row                = new stdClass();
	$row->cookie_id     = 42;
	$row->name          = $name;
	$row->slug          = $slug;
	$row->description   = wp_json_encode( array( 'en' => 'Booking widget session' ) );
	$row->duration      = wp_json_encode( array( 'en' => 'session' ) );
	$row->domain        = 'booking.example';
	$row->category      = 2;
	$row->type          = 0;
	$row->discovered    = 0;
	$row->url_pattern   = '';
	$row->meta          = wp_json_encode( $meta_array );
	$row->date_created  = '2026-01-01 00:00:00';
	$row->date_modified = '2026-01-01 00:00:00';
	return new Cookie( $row );
}

echo "\n== Web Storage rows, scan trigger and review stamp ==\n\n";

$has = method_exists( Cookie::class, 'get_storage' ) && method_exists( Cookie::class, 'get_trigger' )
	&& method_exists( Cookie::class, 'get_last_reviewed' ) && method_exists( Cookie::class, 'set_reviewed' )
	&& method_exists( Cookie::class, 'set_scan_provenance' );
assert_true( $has, 'the model exposes storage, trigger and review accessors' );

if ( $has ) {
	// 1. Defaults and normalisation.
	$legacy = make_cookie( '_ga', '', array() );
	assert_eq( $legacy->get_storage(), 'cookie', 'a row without the field is a cookie' );
	assert_eq( $legacy->get_trigger(), '', 'a row without the field has no trigger' );
	assert_eq( $legacy->get_last_reviewed(), '', 'a row without the field was never reviewed' );
	$local = make_cookie( '_hjSessionUser_1', '', array( 'storage' => 'local', 'trigger' => 'after_load', 'last_reviewed' => '2026-11-30 08:00:00' ) );
	assert_eq( $local->get_storage(), 'local', 'storage=local is read back' );
	assert_eq( $local->get_trigger(), 'after_load', 'trigger=after_load is read back' );
	assert_eq( $local->get_last_reviewed(), '2026-11-30 08:00:00', 'the review stamp is read back' );
	$bad = make_cookie( 'x', '', array( 'storage' => 'indexedDB', 'trigger' => 'click', 'last_reviewed' => 'yesterday' ) );
	assert_eq( array( $bad->get_storage(), $bad->get_trigger(), $bad->get_last_reviewed() ), array( 'cookie', '', '' ), 'unknown values collapse to cookie / none / never' );

	// 2. Review stamp.
	$row = make_cookie( 'bk_session', '', array( 'opt_in_script' => 'console.log(1)' ) );
	$row->set_reviewed( false );
	assert_eq( $row->get_last_reviewed(), '', 'set_reviewed(false) does not stamp' );
	$row->set_reviewed( 'nope' );
	assert_eq( $row->get_last_reviewed(), '', 'a non-boolean value does not stamp' );
	$row->set_reviewed( true );
	assert_eq( $row->get_last_reviewed(), '2026-12-02 09:30:00', 'set_reviewed(true) stamps the current UTC time' );
	assert_eq( $row->get_opt_in_script(), 'console.log(1)', 'stamping a review keeps the row\'s scripts' );
	$row->set_scan_provenance( 'session', 'load' );
	assert_eq( array( $row->get_storage(), $row->get_trigger(), $row->get_last_reviewed() ), array( 'session', 'load', '2026-12-02 09:30:00' ), 'the scanner\'s provenance write leaves the review stamp alone' );
	$row->set_scan_provenance( 'cookie', '' );
	assert_eq( array( $row->get_storage(), $row->get_trigger() ), array( 'cookie', 'load' ), 'an empty trigger never erases a recorded one' );

	// 2b. A storage key is named as the browser spells it.
	$encoded = make_cookie( '_foo%41', '', array( 'storage' => 'local' ) );
	assert_eq( $encoded->get_name(), '_foo%41', 'a storage key is read back with its percent signs' );
	$encoded->set_name( '<i>_foo%41</i>' );
	assert_eq( $encoded->get_name(), '_foo%41', 'and saving the row from the dialog keeps them; tags still go' );
	$slashed = make_cookie( 'vendor\\id', '', array( 'storage' => 'session' ) );
	assert_eq( $slashed->get_name(), 'vendor\\id', 'a backslash is part of a storage key too, or the next scan would not find its row' );
	$plain = make_cookie( '_foo%41', '', array() );
	$plain->set_name( '_bar%41' );
	assert_eq( $plain->get_name(), '_bar', 'a cookie name is cleaned as before' );
	assert_eq( Cookie::storage_kind_of_row( (object) array( 'meta' => '{"storage":"session"}' ) ), 'session', 'a row says its kind from JSON meta' );
	assert_eq( Cookie::storage_kind_of_row( array( 'meta' => array( 'storage' => 'local' ) ) ), 'local', 'or from decoded meta' );
	assert_eq( Cookie::storage_kind_of_row( array( 'storage' => 'local' ) ), 'local', 'or from prepared data' );
	assert_eq( Cookie::storage_kind_of_row( (object) array( 'meta' => null ) ), 'cookie', 'and a row without any is a cookie' );

	// 3. Prepared data.
	$prepared = $local->get_prepared_data();
	assert_eq( array( $prepared['storage'] ?? null, $prepared['trigger'] ?? null, $prepared['last_reviewed'] ?? null ), array( 'local', 'after_load', '2026-11-30 08:00:00' ), 'get_prepared_data() carries storage, trigger and last_reviewed' );
	$prepared_legacy = $legacy->get_prepared_data();
	assert_eq( array( $prepared_legacy['storage'] ?? null, $prepared_legacy['trigger'] ?? null, $prepared_legacy['last_reviewed'] ?? null ), array( 'cookie', '', '' ), 'a legacy row reports the defaults' );
}

// 4. Banner audit tables.
$ref_sc = new ReflectionClass( Shortcodes::class );
$sc     = $ref_sc->newInstanceWithoutConstructor();
foreach ( array(
	'language'   => 'en',
	'law'        => 'gdpr',
	'shortcodes' => array( array( 'uiTag' => 'audit-table', 'content' => array( 'container' => '<ul>[CONTENT]</ul>' ) ) ),
	'properties' => array( 'config' => array( array( 'tag' => 'audit-table', 'status' => true ) ) ),
	'contents'   => array( 'auditTable' => array( 'elements' => array( 'headers' => array( 'elements' => array() ) ) ) ),
) as $prop => $value ) {
	$pp = $ref_sc->getProperty( $prop );
	$pp->setAccessible( true );
	$pp->setValue( $sc, $value );
}
$rows  = array(
	array( 'name' => '_hjSessionUser_1', 'storage' => 'local', 'description' => array( 'en' => 'Hotjar user' ), 'duration' => array( 'en' => 'persistent' ), 'transfer' => array( 'enabled' => false ), 'policy_url' => '' ),
	array( 'name' => 'chat_state', 'storage' => 'session', 'description' => array( 'en' => 'Chat' ), 'duration' => array( 'en' => 'session' ), 'transfer' => array( 'enabled' => false ), 'policy_url' => '' ),
	array( 'name' => '_gid', 'description' => array( 'en' => 'Analytics' ), 'duration' => array( 'en' => '1 day' ), 'transfer' => array( 'enabled' => false ), 'policy_url' => '' ),
);
$table = $sc->faz_audit_table( $rows );
$items = explode( '</ul>', $table );
assert_contains( $items[0] ?? '', '<li class="faz-audit-storage"><div>Type</div><div>Local storage</div></li>', 'preference centre: a localStorage key is labelled "Local storage"' );
assert_contains( $items[1] ?? '', '<div>Session storage</div>', 'preference centre: a sessionStorage key is labelled "Session storage"' );
assert_not_contains( $items[2] ?? '', 'faz-audit-storage', 'preference centre: a cookie row gains no type row' );
$cat    = new class( $rows ) {
	private $c;
	public function __construct( $c ) { $this->c = $c; }
	public function get_cookies() { return $this->c; }
};
$by_cat = $sc->faz_audit_table_by_category( $cat );
assert_contains( $by_cat, '<td>_hjSessionUser_1 <small class="faz-audit-storage">Local storage</small></td>', 'category table: the storage kind sits next to the key' );
assert_contains( $by_cat, '<td>_gid</td>', 'category table: a cookie row is unchanged' );

// 5. REST contract: the provenance is read-only, the review is write-only,
//    and a bulk move never stamps a review.
$api_src = (string) file_get_contents( dirname( __DIR__, 2 ) . '/admin/modules/cookies/api/class-cookies-api.php' );
$squeeze = static function ( $t ) { return preg_replace( '/\s+/', ' ', (string) $t ); };
$faz_block = static function ( $src, $field ) {
	// One schema property: from its key to the "),"-line that closes it.
	if ( ! preg_match( "/\n\t\t\t\t'" . $field . "'\s*=> array\((.*?)\n\t\t\t\t\),/s", $src, $m ) ) {
		return '';
	}
	return $m[1];
};
foreach ( array( 'storage', 'trigger', 'last_reviewed' ) as $faz_field ) {
	assert_true( 1 === preg_match( "/'readonly'\s*=> true/", $faz_block( $api_src, $faz_field ) ), "REST schema: {$faz_field} is read-only" );
}
assert_true( 1 === preg_match( "/'reviewed'\s*=> array\((?:(?!'readonly').)*?'type'\s*=> 'boolean',\s*'context'\s*=> array\( 'edit' \),\s*\)/s", $api_src ), 'REST schema: reviewed is a writable, edit-only boolean' );
assert_true( false !== strpos( $squeeze( $api_src ), "if ( 'reviewed' === \$key ) { continue; }" ), 'bulk update skips the review flag' );

echo "\n--\n";
echo "Tests:  $tests_run\n";
echo "Passed: $tests_passed\n";
echo "Failed: $tests_failed\n\n";
if ( $tests_failed > 0 ) {
	echo "\033[31mFAIL\033[0m\n";
	exit( 1 );
}
echo "\033[32mPASS\033[0m\n";
}
