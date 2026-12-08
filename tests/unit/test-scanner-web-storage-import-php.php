<?php
/**
 * Scanner import: Web Storage keys and the scan trigger reach the catalogue.
 *
 * The browser engine now reports localStorage / sessionStorage keys the
 * scanned pages wrote (in a separate `storage` list) and, for every
 * observation, whether it appeared on page load or only after the simulated
 * interaction. This suite drives the real Controller with stubbed models:
 *
 *  - sanitize_storage_observations() is the trust boundary for the client
 *    list (kinds, ignored keys, bound, duration by kind);
 *  - save_cookies() writes the storage kind and trigger on new rows, and
 *    nothing on rows that carry neither;
 *  - an existing row's trigger only moves towards "load", only for the same
 *    kind of item, and nothing else about the row changes;
 *  - the REST import merges the storage rows AFTER the cookies, and the PHP
 *    scanner marks its Set-Cookie observations as load-time.
 *
 * Run: php tests/unit/test-scanner-web-storage-import-php.php
 */

namespace FazCookie\Includes {
	class Base_Controller {
		public static $suspended = false;
		public static function suspend_cache_invalidation() { self::$suspended = true; }
		public static function resume_cache_invalidation() { self::$suspended = false; }
	}
	class Cookie_Definitions {
		public static function get_instance() { return new self(); }
		public function lookup( $name ) { return false; }
	}
	class Known_Providers {
		public static function get_cookie_map() { return array(); }
	}
}

namespace FazCookie\Admin\Modules\Scanner\Includes {
	class Scanner_Logger {
		public static function get_instance() { return new self(); }
		public function log( $message, $context = null ) {}
		public function start( $label ) {}
		public function finish() {}
	}
	class Cookie_Database {
		public static function lookup( $name ) { return null; }
		public static function lookup_scripts( $urls, $domain = '' ) { return array(); }
	}
}

namespace FazCookie\Admin\Modules\Cookies\Includes {
	class Cookie {
		public $data = array();
		public $provenance = null;
		public $meta = array();
		public function __construct( $row = null ) {
			$this->data = (array) $row;
			if ( is_object( $row ) && isset( $row->meta ) ) {
				$decoded    = json_decode( (string) $row->meta, true );
				$this->meta = is_array( $decoded ) ? $decoded : array();
			}
		}
		public function get_storage() { return isset( $this->meta['storage'] ) ? $this->meta['storage'] : 'cookie'; }
		public function get_trigger() { return isset( $this->meta['trigger'] ) ? $this->meta['trigger'] : ''; }
		public function set_trigger( $t ) { $this->meta['trigger'] = $t; }
		public function set_scan_provenance( $storage, $trigger ) { $this->provenance = array( $storage, $trigger ); }
		public function __call( $name, $arguments ) { $this->data[ substr( $name, 4 ) ] = isset( $arguments[0] ) ? $arguments[0] : null; }
	}
	class Cookie_Controller {
		public static $rows = array();
		public static $created = array();
		public static $updated = array();
		public static $fail_update_of = '';
		public static $flushes = 0;
		public static function get_instance() { return new self(); }
		public function get_item_from_db() { return self::$rows; }
		public function update_item( $cookie ) {
			if ( '' !== self::$fail_update_of && self::$fail_update_of === $cookie->data['name'] ) {
				return false;
			}
			self::$updated[] = $cookie;
			return 1;
		}
		public function create_item( $cookie ) { self::$created[] = $cookie; }
		public function delete_cache() { ++self::$flushes; }
	}
	class Category_Controller {
		public static function get_instance() { return new self(); }
		public function get_items() { return array( (object) array( 'slug' => 'uncategorized', 'category_id' => 7 ) ); }
		public function delete_cache() {}
	}
}

namespace {
	if ( ! defined( 'ABSPATH' ) ) {
		define( 'ABSPATH', __DIR__ . '/' );
	}
	function faz_default_language() { return 'en'; }
	function sanitize_text_field( $value ) { return trim( strip_tags( (string) $value ) ); }
	function sanitize_title( $value ) { return strtolower( preg_replace( '/[^a-z0-9_-]+/i', '-', (string) $value ) ); }
	function wp_parse_args( $args, $defaults = array() ) { return array_merge( $defaults, (array) $args ); }
	$GLOBALS['opts'] = array();
	function get_option( $k, $d = false ) { return array_key_exists( $k, $GLOBALS['opts'] ) ? $GLOBALS['opts'][ $k ] : $d; }
	function update_option( $k, $v, $a = null ) { $GLOBALS['opts'][ $k ] = $v; return true; }
	function absint( $v ) { return abs( (int) $v ); }
	function do_action( $hook ) {}

	require_once dirname( __DIR__, 2 ) . '/admin/modules/scanner/includes/class-controller.php';

	use FazCookie\Admin\Modules\Cookies\Includes\Cookie_Controller;
	use FazCookie\Admin\Modules\Scanner\Includes\Controller;

	$run  = 0;
	$fail = 0;
	function storage_ok( $condition, $label ) {
		global $run, $fail;
		++$run;
		if ( $condition ) {
			echo "PASS: {$label}\n";
			return;
		}
		++$fail;
		echo "FAIL: {$label}\n";
	}

	echo "== trust boundary for the client's storage list ==\n";
	$has_boundary = method_exists( Controller::class, 'sanitize_storage_observations' );
	storage_ok( $has_boundary, 'the controller has a sanitiser for the storage list' );
	$rows = $has_boundary ? Controller::sanitize_storage_observations(
		array(
			array( 'name' => '_hjSessionUser_1', 'kind' => 'local', 'trigger' => 'load', 'domain' => 'example.test', 'duration' => '99 years' ),
			array( 'name' => 'chat_state', 'kind' => 'session', 'trigger' => 'interaction' ),
			array( 'name' => 'not_storage', 'kind' => 'cookie' ),
			array( 'name' => 'bogus_kind', 'kind' => 'indexedDB' ),
			array( 'name' => 'faz_scan_fingerprint', 'kind' => 'local' ),
			array( 'name' => 'WP_DATA_USER_1', 'kind' => 'local' ),
			array( 'name' => '_hjSessionUser_1', 'kind' => 'local' ),
			array( 'name' => array( 'x' ), 'kind' => 'local' ),
			'not-an-array',
			array( 'name' => 'weird_trigger', 'kind' => 'localStorage', 'trigger' => 'click' ),
		)
	) : array();
	$names = array_map(
		static function ( $r ) {
			return $r['name'];
		},
		$rows
	);
	storage_ok( array( '_hjSessionUser_1', 'chat_state', 'weird_trigger' ) === $names, 'only local/session keys survive, own and wp-admin keys are dropped, duplicates collapse' );
	storage_ok( isset( $rows[0] ) && 'local' === $rows[0]['storage'] && 'persistent' === $rows[0]['duration'], 'a localStorage key is stored as local with a persistent lifetime, whatever the client said' );
	storage_ok( isset( $rows[1] ) && 'session' === $rows[1]['storage'] && 'session' === $rows[1]['duration'] && 'interaction' === $rows[1]['trigger'], 'a sessionStorage key keeps its interaction trigger and a session lifetime' );
	storage_ok( isset( $rows[2] ) && 'local' === $rows[2]['storage'] && '' === $rows[2]['trigger'], 'an unknown trigger is dropped rather than stored' );
	$many = array();
	for ( $i = 0; $i < 700; $i++ ) {
		$many[] = array( 'name' => 'k' . $i, 'kind' => 'local' );
	}
	storage_ok( $has_boundary && 500 === count( Controller::sanitize_storage_observations( $many ) ), 'the list is bounded at 500 keys' );
	storage_ok( $has_boundary && array() === Controller::sanitize_storage_observations( 'nope' ), 'a non-list is ignored' );

	echo "\n== new rows carry kind and trigger ==\n";
	$controller = new Controller();
	Cookie_Controller::$rows    = array();
	Cookie_Controller::$created = array();
	$controller->save_cookies(
		array_merge(
			array(
				array( 'name' => '_ga_live', 'trigger' => 'load' ),
				array( 'name' => 'plain_cookie' ),
			),
			$rows
		)
	);
	$by_name = array();
	foreach ( Cookie_Controller::$created as $created ) {
		$by_name[ $created->data['name'] ] = $created;
	}
	storage_ok( isset( $by_name['_hjSessionUser_1'] ) && array( 'local', 'load' ) === $by_name['_hjSessionUser_1']->provenance, 'a storage key is saved with kind=local and its load trigger' );
	storage_ok( isset( $by_name['chat_state'] ) && array( 'session', 'interaction' ) === $by_name['chat_state']->provenance, 'a sessionStorage key is saved with kind=session and the interaction trigger' );
	storage_ok( isset( $by_name['_ga_live'] ) && array( 'cookie', 'load' ) === $by_name['_ga_live']->provenance, 'a cookie with a trigger records the trigger and stays a cookie' );
	storage_ok( isset( $by_name['plain_cookie'] ) && null === $by_name['plain_cookie']->provenance, 'a row with neither writes no provenance at all' );

	echo "\n== existing rows: the trigger only moves towards load ==\n";
	$existing = static function ( $id, $name, $meta ) {
		return (object) array( 'cookie_id' => $id, 'name' => $name, 'discovered' => 1, 'meta' => json_encode( $meta ) );
	};
	Cookie_Controller::$rows    = array(
		$existing( 1, 'later_seen_on_load', array( 'trigger' => 'interaction' ) ),
		$existing( 2, 'already_load', array( 'trigger' => 'load' ) ),
		$existing( 3, 'no_trigger_yet', array() ),
		$existing( 4, 'cookie_named_like_key', array( 'trigger' => 'interaction' ) ),
	);
	Cookie_Controller::$created = array();
	Cookie_Controller::$updated = array();
	$controller->save_cookies(
		array(
			array( 'name' => 'later_seen_on_load', 'trigger' => 'load' ),
			array( 'name' => 'already_load', 'trigger' => 'interaction' ),
			array( 'name' => 'no_trigger_yet', 'trigger' => 'interaction' ),
			array( 'name' => 'cookie_named_like_key', 'trigger' => 'load', 'storage' => 'local' ),
		)
	);
	$updated = array();
	foreach ( Cookie_Controller::$updated as $row ) {
		$updated[ $row->data['name'] ] = $row->meta;
	}
	storage_ok( isset( $updated['later_seen_on_load'] ) && 'load' === $updated['later_seen_on_load']['trigger'], 'an interaction-time row seen on load becomes a load-time row' );
	storage_ok( ! isset( $updated['already_load'] ), 'a load-time row is never demoted to interaction' );
	storage_ok( isset( $updated['no_trigger_yet'] ) && 'interaction' === $updated['no_trigger_yet']['trigger'], 'a row that predates the field gets its first trigger' );
	storage_ok( ! isset( $updated['cookie_named_like_key'] ), 'a storage observation says nothing about a cookie of the same name' );
	storage_ok( array() === Cookie_Controller::$created, 'existing rows are not duplicated' );

	echo "\n== a trigger that cannot be stored fails the import ==\n";
	Cookie_Controller::$rows           = array(
		$existing( 1, 'refused_by_db', array( 'trigger' => 'interaction' ) ),
	);
	Cookie_Controller::$created        = array();
	Cookie_Controller::$updated        = array();
	Cookie_Controller::$flushes        = 0;
	Cookie_Controller::$fail_update_of = 'refused_by_db';
	$message = '';
	try {
		$controller->save_cookies(
			array(
				array( 'name' => 'written_first', 'trigger' => 'load' ),
				array( 'name' => 'refused_by_db', 'trigger' => 'load' ),
				array( 'name' => 'never_reached', 'trigger' => 'load' ),
			)
		);
	} catch ( \RuntimeException $e ) {
		$message = $e->getMessage();
	}
	Cookie_Controller::$fail_update_of = '';
	storage_ok( false !== strpos( $message, 'refused_by_db' ), 'the failed update is raised, naming the row' );
	storage_ok( 1 === count( Cookie_Controller::$created ) && 'written_first' === Cookie_Controller::$created[0]->data['name'], 'control: one row was written before the failure, none after' );
	storage_ok( false === \FazCookie\Includes\Base_Controller::$suspended, 'cache invalidation is switched back on' );
	storage_ok( 1 === Cookie_Controller::$flushes, 'and the row already written is flushed into view' );

	echo "\n== a silent scan does not make a storage key stale ==\n";
	Cookie_Controller::$rows = array(
		$existing( 1, 'anonymous_id', array( 'storage' => 'local' ) ),
		// prepare_item() hands the meta over already decoded.
		(object) array( 'cookie_id' => 2, 'name' => 'tab_state', 'discovered' => 1, 'meta' => array( 'storage' => 'session' ) ),
		$existing( 3, '_gone_cookie', array( 'trigger' => 'load' ) ),
		$existing( 4, '_no_meta', null ),
	);
	$GLOBALS['opts'] = array();
	for ( $i = 0; $i < Controller::MISSED_SCANS_THRESHOLD + 1; $i++ ) {
		// Complete scans in a browser that already holds both keys unchanged:
		// the engine reports neither.
		$controller->record_scan_observations( array(), true );
	}
	$stale = $controller->deletable_stale_keys();
	storage_ok( array() === preg_grep( '/^(?:anonymous_id|tab_state)/', $stale ), 'a Web Storage key is never offered for deletion by a scan that did not report it' );
	storage_ok( 2 === count( preg_grep( '/^(?:_gone_cookie|_no_meta)/', $stale ) ), 'control: cookies missing from the same scans still are' );

	echo "\n== REST import and PHP scanner wiring ==\n";
	$root = dirname( __DIR__, 2 );
	$api  = (string) file_get_contents( $root . '/admin/modules/scanner/api/class-api.php' );
	$ctrl = (string) file_get_contents( $root . '/admin/modules/scanner/includes/class-controller.php' );
	$cookies_at = strpos( $api, "'trigger'     => isset( \$c['trigger'] )" );
	$storage_at = strpos( $api, "Controller::sanitize_storage_observations( isset( \$body['storage'] )" );
	storage_ok( false !== $cookies_at && false !== $storage_at && $storage_at > $cookies_at, 'the import sanitises the trigger of cookies and appends the storage rows after them' );
	$scan_page = substr( $ctrl, (int) strpos( $ctrl, 'public function scan_page(' ), 9000 );
	storage_ok( 3 === substr_count( substr( $scan_page, 0, (int) strpos( $scan_page, 'public function get_set_cookie_headers(' ) ), "'trigger'     => 'load'" ), 'the PHP scanner marks every Set-Cookie observation as load-time' );

	echo "\nTests: {$run}, failed: {$fail}\n";
	exit( $fail ? 1 : 0 );
}
