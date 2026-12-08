<?php
/**
 * Scanner import: Web Storage keys and the scan trigger reach the catalogue.
 *
 * The browser engine now reports localStorage / sessionStorage keys the
 * scanned pages wrote (in a separate `storage` list) and, for every
 * observation, whether it was there when the page had loaded or appeared only
 * afterwards. This suite drives the real Controller with stubbed models:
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
		public function lookup( $name ) { return 0 === strpos( $name, 'ocd_' ) || 0 === strpos( $name, 'kp_' ) ? array( 'category' => 'uncategorized', 'duration' => '1 year', 'description' => 'From the Open Cookie Database' ) : false; }
	}
	class Known_Providers {
		public static function get_all() { return array(); }
		public static function get_cookie_map() { return array( 'kp_cookie' => 'uncategorized', 'kp_key' => 'uncategorized' ); }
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
		public static function lookup( $name ) { return 0 === strpos( $name, 'db_' ) ? array( 'category' => 'uncategorized', 'duration' => '2 years', 'description' => 'From the built-in database' ) : null; }
		public static function lookup_scripts( $urls, $domain = '' ) { return array( array( 'name' => 'inferred_or_stored', 'category' => 'uncategorized' ) ); }
	}
}

namespace FazCookie\Admin\Modules\Cookies\Includes {
	class Cookie {
		public $data = array();
		public $provenance = null;
		/** Kind the row had when it was named: set_name() cleans a name by it. */
		public $named_as = '';
		public function __construct( $row = null ) { $this->data = (array) $row; }
		public function set_scan_provenance( $storage, $trigger ) { $this->provenance = array( $storage, $trigger ); }
		public function set_name( $name ) {
			$this->data['name'] = $name;
			$this->named_as     = null === $this->provenance ? 'cookie' : $this->provenance[0];
		}
		public function __call( $name, $arguments ) { $this->data[ substr( $name, 4 ) ] = isset( $arguments[0] ) ? $arguments[0] : null; }
	}
	class Cookie_Controller {
		public static $rows = array();
		public static $created = array();
		/** Trigger writes asked for: row id => array( kind, trigger ). */
		public static $advanced = array();
		public static $fail_trigger_of = 0;
		public static $flushes = 0;
		public static function get_instance() { return new self(); }
		public function get_item_from_db() { return self::$rows; }
		// What it does with the row is covered by test-scan-trigger-concurrency-php.php.
		public function advance_scan_trigger( $id, $kind, $trigger ) {
			if ( self::$fail_trigger_of === $id ) {
				return false;
			}
			self::$advanced[ $id ] = array( $kind, $trigger );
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
	// Like core, which also takes percent-encoded characters out.
	function sanitize_text_field( $value ) { return trim( preg_replace( '/%[a-f0-9]{2}/i', '', strip_tags( (string) $value ) ) ); }
	function wp_parse_url( $url, $component = -1 ) { return parse_url( $url, $component ); }
	function current_time( $type ) { return '2026-12-09 10:00:00'; }
	// WordPress supplies it where the mbstring extension is missing; this file runs without WordPress.
	if ( ! function_exists( 'mb_substr' ) ) {
		function mb_substr( $string, $start, $length = null, $encoding = null ) {
			preg_match_all( '/./us', (string) $string, $characters );
			return implode( '', array_slice( $characters[0], $start, $length ) );
		}
	}
	function sanitize_title( $value ) { return strtolower( preg_replace( '/[^a-z0-9_-]+/i', '-', (string) $value ) ); }
	function wp_parse_args( $args, $defaults = array() ) { return array_merge( $defaults, (array) $args ); }
	$GLOBALS['opts'] = array();
	function get_option( $k, $d = false ) { return array_key_exists( $k, $GLOBALS['opts'] ) ? $GLOBALS['opts'][ $k ] : $d; }
	function update_option( $k, $v, $a = null ) { $GLOBALS['opts'][ $k ] = $v; return true; }
	function absint( $v ) { return abs( (int) $v ); }
	function do_action( $hook ) {}

	require_once dirname( __DIR__, 2 ) . '/includes/class-formatting.php';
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
			array( 'name' => 'chat_state', 'kind' => 'session', 'trigger' => 'after_load' ),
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
	storage_ok( isset( $rows[1] ) && 'session' === $rows[1]['storage'] && 'session' === $rows[1]['duration'] && 'after_load' === $rows[1]['trigger'], 'a sessionStorage key keeps its after_load trigger and a session lifetime' );
	storage_ok( isset( $rows[2] ) && 'local' === $rows[2]['storage'] && '' === $rows[2]['trigger'], 'an unknown trigger is dropped rather than stored' );
	$many = array();
	for ( $i = 0; $i < 700; $i++ ) {
		$many[] = array( 'name' => 'k' . $i, 'kind' => 'local' );
	}
	storage_ok( $has_boundary && 500 === count( Controller::sanitize_storage_observations( $many ) ), 'the list is bounded at 500 keys' );
	storage_ok( $has_boundary && array() === Controller::sanitize_storage_observations( 'nope' ), 'a non-list is ignored' );
	$cut = static function ( $name ) {
		$rows = Controller::sanitize_storage_observations( array( array( 'name' => $name, 'kind' => 'local' ) ) );
		return isset( $rows[0]['name'] ) ? $rows[0]['name'] : '';
	};
	storage_ok( str_repeat( 'é', 100 ) === $cut( str_repeat( 'é', 100 ) ) && str_repeat( '€', 64 ) === $cut( str_repeat( '€', 64 ) ), 'a name of up to 190 characters is kept whole, however many bytes it takes' );
	storage_ok( str_repeat( '€', 190 ) === $cut( str_repeat( '€', 300 ) ), 'a longer one is cut between characters, so it is still valid UTF-8' );

	$kept = array_column(
		Controller::sanitize_storage_observations(
			array(
				array( 'name' => '_foo', 'kind' => 'local' ),
				array( 'name' => '_foo%41', 'kind' => 'local' ),
				array( 'name' => 'a%_b%', 'kind' => 'local' ),
				array( 'name' => '<b>x</b>%20y', 'kind' => 'local' ),
			)
		),
		'name'
	);
	storage_ok( array( '_foo', '_foo%41', 'a%_b%', 'x%20y' ) === $kept, 'percent signs are part of a key and stay, so "_foo" and "_foo%41" are two keys; tags still go' );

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
	storage_ok( isset( $by_name['chat_state'] ) && array( 'session', 'after_load' ) === $by_name['chat_state']->provenance, 'a sessionStorage key is saved with kind=session and the after_load trigger' );
	storage_ok( isset( $by_name['_ga_live'] ) && array( 'cookie', 'load' ) === $by_name['_ga_live']->provenance, 'a cookie with a trigger records the trigger and stays a cookie' );
	storage_ok( isset( $by_name['plain_cookie'] ) && null === $by_name['plain_cookie']->provenance, 'a row with neither writes no provenance at all' );

	echo "\n== one row per kind of storage, and the cookie wins over both ==\n";
	$controller_rows = static function () {
		return array_map(
			static function ( $created ) {
				return array( $created->data['name'], null === $created->provenance ? 'cookie' : $created->provenance[0], $created->data['duration']['en'] );
			},
			Cookie_Controller::$created
		);
	};
	$both = static function ( $name, $trigger = '' ) {
		return Controller::sanitize_storage_observations(
			array(
				array( 'name' => $name, 'kind' => 'local', 'trigger' => $trigger ),
				array( 'name' => $name, 'kind' => 'session', 'trigger' => $trigger ),
			)
		);
	};
	Cookie_Controller::$rows    = array();
	Cookie_Controller::$created = array();
	$result = $controller->save_scan_result( $both( 'shared_key' ), 1 );
	storage_ok( array( array( 'shared_key', 'local', 'persistent' ), array( 'shared_key', 'session', 'session' ) ) === $controller_rows(), 'a key in both localStorage and sessionStorage is declared twice, each with its own lifetime' );
	storage_ok( 2 === $result['total_cookies'] && array( 'shared_key' ) === $result['cookie_names'], 'and counted twice under one name' );
	Cookie_Controller::$created = array();
	$controller->save_scan_result( array_merge( array( array( 'name' => 'shared_key' ) ), $both( 'shared_key' ) ), 1 );
	storage_ok( array( array( 'shared_key', 'cookie', 'session' ) ) === $controller_rows(), 'a cookie of the same name is still the only row' );
	Cookie_Controller::$created = array();
	$controller->save_scan_result( $both( '_foo%41' ), 1 );
	storage_ok( array( array( '_foo%41', 'local', 'persistent' ), array( '_foo%41', 'session', 'session' ) ) === $controller_rows(), 'the key reaches the catalogue as the browser spells it' );
	storage_ok( array( 'local', 'session' ) === array_column( Cookie_Controller::$created, 'named_as' ), 'and the row knows its kind before it is named' );
	Cookie_Controller::$created = array();
	$controller->save_scan_result( $both( 'inferred_or_stored' ), 1, array( 'https://cdn.example.test/a.js' ) );
	storage_ok( 2 === count( Cookie_Controller::$created ), 'a cookie guessed from a script adds nothing to a key that was seen' );

	$stored_row = static function ( $id, $name, $meta ) {
		return (object) array( 'cookie_id' => $id, 'name' => $name, 'discovered' => 1, 'meta' => $meta );
	};
	Cookie_Controller::$rows     = array( $stored_row( 1, 'shared_key', array( 'storage' => 'local', 'trigger' => 'after_load' ) ) );
	Cookie_Controller::$created  = array();
	Cookie_Controller::$advanced = array();
	$controller->save_cookies( $both( 'shared_key', 'load' ) );
	storage_ok( array( array( 'shared_key', 'session', 'session' ) ) === $controller_rows(), 'a later scan adds the kind the catalogue does not have yet' );
	storage_ok( array( 1 => array( 'local', 'load' ) ) === Cookie_Controller::$advanced, 'and refreshes the one it has' );
	Cookie_Controller::$rows     = array(
		$stored_row( 1, 'shared_key', array( 'storage' => 'local', 'trigger' => 'after_load' ) ),
		$stored_row( 2, 'shared_key', array( 'storage' => 'session', 'trigger' => 'after_load' ) ),
	);
	Cookie_Controller::$created  = array();
	Cookie_Controller::$advanced = array();
	$controller->save_cookies( $both( 'shared_key', 'load' ) );
	storage_ok( array() === Cookie_Controller::$created && array( 1 => array( 'local', 'load' ), 2 => array( 'session', 'load' ) ) === Cookie_Controller::$advanced, 'with both rows there, each observation finds its own and adds none' );
	$controller->save_cookies( array( array( 'name' => 'shared_key' ) ) );
	storage_ok( array() === Cookie_Controller::$created, 'a name the catalogue has only as storage gets no cookie row, as before' );

	echo "\n== a storage key keeps the lifetime of its storage ==\n";
	Cookie_Controller::$rows    = array();
	Cookie_Controller::$created = array();
	$observed = array();
	foreach ( array( 'db', 'kp', 'ocd' ) as $source ) {
		$observed[] = array( 'name' => $source . '_cookie', 'duration' => 'session' );
	}
	$controller->save_cookies(
		array_merge(
			$observed,
			Controller::sanitize_storage_observations(
				array(
					array( 'name' => 'db_key', 'kind' => 'session' ),
					array( 'name' => 'kp_key', 'kind' => 'session' ),
					array( 'name' => 'ocd_key', 'kind' => 'session' ),
					array( 'name' => 'db_local', 'kind' => 'local' ),
				)
			)
		)
	);
	$saved = array();
	foreach ( Cookie_Controller::$created as $created ) {
		$saved[ $created->data['name'] ] = array( $created->data['duration']['en'], $created->data['description']['en'] );
	}
	foreach ( array( 'db' => array( '2 years', 'From the built-in database' ), 'kp' => array( '1 year', 'From the Open Cookie Database' ), 'ocd' => array( '1 year', 'From the Open Cookie Database' ) ) as $source => $known ) {
		storage_ok( $known === $saved[ $source . '_cookie' ], "a session cookie still gets the known lifetime ({$source})" );
		storage_ok( array( 'session', $known[1] ) === $saved[ $source . '_key' ], "a sessionStorage key of a known name stays \"session\" and still gets the description ({$source})" );
	}
	storage_ok( 'persistent' === $saved['db_local'][0], 'a localStorage key stays persistent' );

	echo "\n== existing rows: the trigger only moves towards load ==\n";
	// As Cookie_Controller::get_item_from_db() returns a row: prepare_item() has
	// already decoded the meta (to null when the column holds no JSON).
	$existing = static function ( $id, $name, $meta ) {
		return (object) array( 'cookie_id' => $id, 'name' => $name, 'discovered' => 1, 'meta' => $meta );
	};
	Cookie_Controller::$rows    = array(
		$existing( 1, 'later_seen_on_load', array( 'trigger' => 'after_load' ) ),
		$existing( 2, 'already_load', array( 'trigger' => 'load' ) ),
		$existing( 3, 'no_trigger_yet', array() ),
		$existing( 4, 'cookie_named_like_key', array( 'trigger' => 'after_load' ) ),
		$existing( 5, 'stored_key', array( 'storage' => 'local', 'trigger' => 'after_load' ) ),
		$existing( 6, 'unreadable_meta', null ),
		$existing( 7, 'meta_still_json', '{"trigger":"load"}' ),
	);
	Cookie_Controller::$created  = array();
	Cookie_Controller::$advanced = array();
	$controller->save_cookies(
		array(
			array( 'name' => 'later_seen_on_load', 'trigger' => 'load' ),
			array( 'name' => 'already_load', 'trigger' => 'after_load' ),
			array( 'name' => 'no_trigger_yet', 'trigger' => 'after_load' ),
			array( 'name' => 'cookie_named_like_key', 'trigger' => 'load', 'storage' => 'local' ),
			array( 'name' => 'stored_key', 'trigger' => 'load', 'storage' => 'local' ),
			array( 'name' => 'unreadable_meta', 'trigger' => 'load' ),
			array( 'name' => 'meta_still_json', 'trigger' => 'after_load' ),
		)
	);
	$advanced = Cookie_Controller::$advanced;
	storage_ok( isset( $advanced[1] ) && array( 'cookie', 'load' ) === $advanced[1], 'an after_load row seen on load becomes a load-time row' );
	storage_ok( ! isset( $advanced[2] ), 'a load-time row is never demoted to after_load' );
	storage_ok( isset( $advanced[3] ) && array( 'cookie', 'after_load' ) === $advanced[3], 'a row that predates the field gets its first trigger' );
	storage_ok( ! isset( $advanced[4] ), 'a storage observation says nothing about a cookie of the same name' );
	storage_ok( isset( $advanced[5] ) && array( 'local', 'load' ) === $advanced[5], 'it does say something about a key of its own kind' );
	storage_ok( isset( $advanced[6] ) && ! isset( $advanced[7] ), 'a row without meta counts as a cookie with no trigger, and JSON meta reads like decoded meta' );
	storage_ok( array() === Cookie_Controller::$created, 'existing rows are not duplicated' );

	echo "\n== a trigger that cannot be stored fails the import ==\n";
	Cookie_Controller::$rows            = array(
		$existing( 1, 'refused_by_db', array( 'trigger' => 'after_load' ) ),
	);
	Cookie_Controller::$created         = array();
	Cookie_Controller::$advanced        = array();
	Cookie_Controller::$flushes         = 0;
	Cookie_Controller::$fail_trigger_of = 1;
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
	Cookie_Controller::$fail_trigger_of = 0;
	storage_ok( false !== strpos( $message, 'cookie row 1.' ), 'the failed update is raised, naming the row by its id' );
	storage_ok( 1 === count( Cookie_Controller::$created ) && 'written_first' === Cookie_Controller::$created[0]->data['name'], 'control: one row was written before the failure, none after' );
	storage_ok( false === \FazCookie\Includes\Base_Controller::$suspended, 'cache invalidation is switched back on' );
	storage_ok( 1 === Cookie_Controller::$flushes, 'and the row already written is flushed into view' );

	echo "\n== a silent scan does not make a storage key stale ==\n";
	Cookie_Controller::$rows = array(
		$existing( 1, 'anonymous_id', array( 'storage' => 'local' ) ),
		$existing( 2, 'tab_state', array( 'storage' => 'session' ) ),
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
