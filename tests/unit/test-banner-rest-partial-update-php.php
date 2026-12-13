<?php
/**
 * A banner PUT changes the fields it carries and keeps every field it omits.
 *
 * Found during the 1.41.0 release: coderabbit-fixes-omnibus.spec.ts sent
 * `PUT faz/v1/banners/1` with a body that carried no name, and the default
 * banner was left without a name (and without its settings and contents)
 * until another spec recreated the table. prepare_item_for_database() called
 * every setter with whatever the request held, so an omitted field became
 * null and null became '' / an empty array / false on save.
 *
 * The model below is a stand-in that loads its row from an in-memory table
 * and coerces null the way the real setters do (set_name() runs
 * sanitize_text_field(), set_contents() keeps one entry per selected language
 * and empties the ones the request lacks, set_status()/set_default() cast to
 * bool). What is under test is the API's choice of which setters to call.
 *
 * Run: php tests/unit/test-banner-rest-partial-update-php.php
 *
 * @package FazCookie\Tests\Unit
 */

namespace FazCookie\Includes {
	/** Stand-in for the REST controller ancestry: only what the banner API calls. */
	abstract class Rest_Controller {
		public function get_context_param( $args = array() ) {
			return $args;
		}
		public function add_additional_fields_to_object( $data, $request ) {
			return $data;
		}
		public function filter_response_by_context( $data, $context ) {
			return $data;
		}
		public function prepare_response_for_collection( $response ) {
			return $response;
		}
		public function add_additional_fields_schema( $schema ) {
			return $schema;
		}
	}
}

namespace FazCookie\Admin\Modules\Banners\Includes {
	class Controller {
		public static function get_instance() {
			return new self();
		}
	}
	class Template {
		public static function banner_image_warnings( $settings ) {
			return array();
		}
	}
	/** Stand-in for the Banner model, backed by Banner::$rows. */
	class Banner {
		/** @var array<int,array> Rows the stub pretends the database holds. */
		public static $rows = array();
		/** @var int Next id handed out on create. */
		public static $next_id = 10;
		/** @var int[] Ids whose save the database refuses. */
		public static $fail_ids = array();
		/** Ids whose save() throws, as a database layer can. */
		public static $throw_ids = array();
		/** @var bool[] Whether a caller owned the transaction at each save(). */
		public static $tx_owned = array();
		/** @var bool Whether a create's INSERT fails: the real save() then answers 0, not false. */
		public static $fail_create = false;

		private $id   = 0;
		private $columns = null;
		public function set_update_columns( array $columns ) { $this->columns = $columns; }
		private $data = array(
			'name'             => '',
			'slug'             => '',
			'status'           => false,
			'default'          => false,
			// Set in the constructor: a property default cannot call bpu_settings().
			'settings'         => array(),
			'contents'         => array(), // Set in the constructor, like settings.
			'target_countries' => array(),
			'priority'         => 0,
		);

		public function __construct( $id = 0 ) {
			$this->data['settings'] = \bpu_settings( array( 'type' => 'box', 'theme' => 'light' ) );
			$this->data['contents'] = \bpu_contents( 'en', array( 'title' => 'We value your privacy' ) );
			$this->id = (int) $id;
			if ( $this->id && isset( self::$rows[ $this->id ] ) ) {
				$this->data = array_merge( $this->data, self::$rows[ $this->id ] );
			}
		}
		public function get_id() { return $this->id; }
		public function get_loaded() { return isset( self::$rows[ $this->id ] ); }
		public function set_name( $v ) { $this->data['name'] = trim( (string) $v ); }
		public function set_status( $v = false ) { $this->data['status'] = (bool) $v; }
		public function set_default( $v = false ) { $this->data['default'] = (bool) $v; }
		public function set_settings( $v ) { $this->data['settings'] = is_array( $v ) ? $v : array(); }
		public function set_contents( $v ) {
			$this->data['contents'] = array( 'en' => isset( $v['en'] ) ? $v['en'] : array() );
		}
		public function set_target_countries( $v ) { $this->data['target_countries'] = (array) $v; }
		public function set_priority( $v = 0 ) { $this->data['priority'] = (int) $v; }
		public function set_language( $v ) {}
		public function get_name() { return $this->data['name']; }
		public function get_slug() { return $this->data['slug']; }
		public function get_status() { return $this->data['status']; }
		public function get_default() { return $this->data['default']; }
		public function get_settings() { return $this->data['settings']; }
		public function get_contents() { return $this->data['contents']; }
		public function get_target_countries() { return $this->data['target_countries']; }
		public function get_priority() { return $this->data['priority']; }
		public function save() {
			self::$tx_owned[] = ! empty( $GLOBALS['faz_external_db_transaction'] );
			if ( in_array( $this->id, self::$fail_ids, true ) ) {
				return false;
			}
			if ( in_array( $this->id, self::$throw_ids, true ) ) {
				throw new \Exception( 'Simulated save failure', 500 );
			}
			if ( ! $this->id ) {
				if ( self::$fail_create ) {
					return 0;
				}
				$this->id = self::$next_id++;
			}
			if ( null === $this->columns ) {
				self::$rows[ $this->id ] = $this->data;
			} else {
				$fields = array_map( static function ( $column ) {
					return 'banner_default' === $column ? 'default' : $column;
				}, $this->columns );
				self::$rows[ $this->id ] = array_replace(
					self::$rows[ $this->id ],
					array_intersect_key( $this->data, array_flip( $fields ) )
				);
			}
			return $this->id;
		}
	}
}

namespace {
	define( 'ABSPATH', __DIR__ . '/' );

	class WP_REST_Server {
		const READABLE  = 'GET';
		const CREATABLE = 'POST';
		const EDITABLE  = 'PUT';
		const DELETABLE = 'DELETE';
	}
	class WP_Error {
		public $code;
		public $data;
		public function __construct( $code = '', $message = '', $data = array() ) {
			$this->code = $code;
			$this->data = $data;
		}
	}
	/** Request readable the ways the API reads one (ArrayAccess and get_param). */
	class Bpu_Request implements ArrayAccess {
		private $params;
		public function __construct( $params = array() ) {
			$this->params = $params;
		}
		public function get_param( $key ) {
			return array_key_exists( $key, $this->params ) ? $this->params[ $key ] : null;
		}
		#[\ReturnTypeWillChange]
		public function offsetExists( $key ) {
			return isset( $this->params[ $key ] );
		}
		#[\ReturnTypeWillChange]
		public function offsetGet( $key ) {
			return $this->params[ $key ] ?? null;
		}
		#[\ReturnTypeWillChange]
		public function offsetSet( $key, $value ) {
			$this->params[ $key ] = $value;
		}
		#[\ReturnTypeWillChange]
		public function offsetUnset( $key ) {
			unset( $this->params[ $key ] );
		}
	}
	/**
	 * Records every query and gives Banner::$rows transaction semantics, so a
	 * test can check the rows themselves after a rollback, not only the SQL.
	 * START TRANSACTION snapshots the rows (as in MySQL it first commits any
	 * open transaction), ROLLBACK puts the snapshot back, COMMIT drops it.
	 */
	class Bpu_Wpdb {
		public $prefix   = 'wp_';
		public $queries  = array();
		public $snapshot = null;
		public function query( $sql ) {
			$this->queries[] = $sql;
			if ( 'START TRANSACTION' === $sql ) {
				$this->snapshot = \FazCookie\Admin\Modules\Banners\Includes\Banner::$rows;
			} elseif ( 'ROLLBACK' === $sql && null !== $this->snapshot ) {
				\FazCookie\Admin\Modules\Banners\Includes\Banner::$rows = $this->snapshot;
				$this->snapshot = null;
			} elseif ( 'COMMIT' === $sql ) {
				$this->snapshot = null;
			}
			return true;
		}
	}
	$GLOBALS['wpdb'] = new Bpu_Wpdb();

	function add_action( $hook, $callback = null, $priority = 10, $args = 1 ) {}
	$GLOBALS['bpu_hooks'] = array();
	function do_action( $hook ) {
		$GLOBALS['bpu_hooks'][] = $hook;
	}
	function absint( $value ) {
		return abs( (int) $value );
	}
	function sanitize_text_field( $value ) {
		return trim( (string) $value );
	}
	function rest_ensure_response( $response ) {
		return $response;
	}
	function __( $text, $domain = null ) {
		return $text;
	}

	require_once dirname( __DIR__, 2 ) . '/admin/modules/banners/api/class-api.php';

	use FazCookie\Admin\Modules\Banners\Api\Api;
	use FazCookie\Admin\Modules\Banners\Includes\Banner;

	$passed = 0;
	$failed = 0;
	function bpu_check( $check, $label ) {
		global $passed, $failed;
		try {
			$ok = (bool) $check();
		} catch ( \Throwable $e ) {
			$ok     = false;
			$label .= ' [' . get_class( $e ) . ': ' . $e->getMessage() . ']';
		}
		if ( $ok ) { ++$passed; echo "  PASS: $label\n"; }
		else { ++$failed; echo "  FAIL: $label\n"; }
	}
	function bpu_api() {
		return ( new ReflectionClass( Api::class ) )->newInstanceWithoutConstructor();
	}
	/**
	 * A settings value shaped like the stored one: the four top-level groups
	 * of configs/gdpr.json, with type and theme inside the inner "settings".
	 */
	function bpu_settings( array $inner ) {
		return array(
			'settings'   => $inner,
			'behaviours' => array( 'reloadBannerOnAccept' => array( 'status' => false ) ),
			'config'     => array( 'notice' => array( 'status' => true ) ),
			'meta'       => array( 'customCSS' => '' ),
		);
	}
	/**
	 * A contents value shaped like contents/en.json: per language, the notice
	 * block with its text under elements.
	 */
	function bpu_contents( $lang, array $elements ) {
		return array( $lang => array( 'notice' => array( 'elements' => $elements ) ) );
	}
	/** The stored default banner every case starts from. */
	function bpu_stored() {
		return array(
			'name'             => 'GDPR',
			'slug'             => 'gdpr',
			'status'           => true,
			'default'          => true,
			'settings'         => bpu_settings( array( 'type' => 'banner', 'theme' => 'dark', 'position' => 'bottom' ) ),
			'contents'         => bpu_contents( 'en', array( 'title' => 'Cookies on this site', 'description' => 'Custom text' ) ),
			'target_countries' => array( 'IT' ),
			'priority'         => 5,
		);
	}
	function bpu_reset() {
		Banner::$rows             = array( 1 => bpu_stored() );
		Banner::$next_id          = 10;
		Banner::$fail_ids         = array();
		Banner::$throw_ids        = array();
		Banner::$tx_owned         = array();
		Banner::$fail_create      = false;
		$GLOBALS['wpdb']->queries  = array();
		$GLOBALS['wpdb']->snapshot = null;
		$GLOBALS['bpu_hooks']     = array();
	}
	/** Every stored field except the ones named, compared with the seed. */
	function bpu_unchanged_except( array $changed ) {
		$before = bpu_stored();
		$after  = Banner::$rows[1];
		foreach ( $changed as $key ) {
			unset( $before[ $key ], $after[ $key ] );
		}
		return $before === $after;
	}

	echo "\n== PUT banners/{id} with one field ==\n";
	bpu_reset();
	bpu_check(
		function () {
			$response = bpu_api()->update_item( new Bpu_Request( array( 'id' => 1, 'status' => false ) ) );
			return is_array( $response ) && false === Banner::$rows[1]['status'];
		},
		'a PUT carrying only status writes the new status'
	);
	bpu_check(
		function () {
			return 'GDPR' === Banner::$rows[1]['name'];
		},
		'... and keeps the stored name'
	);
	bpu_check(
		function () {
			return bpu_stored()['settings'] === Banner::$rows[1]['settings'];
		},
		'... and keeps the stored settings'
	);
	bpu_check(
		function () {
			return bpu_stored()['contents'] === Banner::$rows[1]['contents'];
		},
		'... and keeps the stored contents'
	);
	bpu_check(
		function () {
			return true === Banner::$rows[1]['default'];
		},
		'... and keeps the banner the default'
	);
	bpu_check(
		function () {
			return bpu_unchanged_except( array( 'status' ) );
		},
		'... and leaves every other stored field as it was'
	);

	bpu_reset();
	bpu_check(
		function () {
			bpu_api()->update_item( new Bpu_Request( array( 'id' => 1, 'ping' => 'omnibus-helper' ) ) );
			return bpu_unchanged_except( array() );
		},
		'a PUT carrying no banner field changes nothing (the 1.41.0 omnibus request)'
	);

	bpu_reset();
	bpu_check(
		function () {
			bpu_api()->update_item( new Bpu_Request( array( 'id' => 1, 'name' => 'Renamed' ) ) );
			return 'Renamed' === Banner::$rows[1]['name'] && bpu_unchanged_except( array( 'name' ) );
		},
		'a PUT carrying only name renames the banner and keeps the rest'
	);

	echo "\n== PUT banners/{id} with every field ==\n";
	bpu_reset();
	bpu_check(
		function () {
			bpu_api()->update_item(
				new Bpu_Request(
					array(
						'id'               => 1,
						'name'             => 'Everything',
						'status'           => false,
						'default'          => false,
						'properties'       => bpu_settings( array( 'type' => 'box' ) ),
						'contents'         => bpu_contents( 'en', array( 'title' => 'New' ) ),
						'target_countries' => array( 'DE' ),
						'priority'         => 1,
					)
				)
			);
			$row = Banner::$rows[1];
			return 'Everything' === $row['name']
				&& false === $row['status']
				&& false === $row['default']
				&& bpu_settings( array( 'type' => 'box' ) ) === $row['settings']
				&& bpu_contents( 'en', array( 'title' => 'New' ) ) === $row['contents']
				&& array( 'DE' ) === $row['target_countries']
				&& 1 === $row['priority'];
		},
		'a PUT carrying every field writes every field, false and empty values included'
	);
	bpu_reset();
	bpu_check(
		function () {
			bpu_api()->update_item( new Bpu_Request( array( 'id' => 1, 'name' => '' ) ) );
			return '' === Banner::$rows[1]['name'];
		},
		'an explicit empty name is a value the client sent, not an omission'
	);

	echo "\n== POST banners/bulk with partial items ==\n";
	bpu_reset();
	bpu_check(
		function () {
			$response = bpu_api()->bulk( new Bpu_Request( array( 'banners' => array( array( 'id' => 1, 'priority' => 9 ) ) ) ) );
			return is_array( $response ) && 9 === Banner::$rows[1]['priority'] && bpu_unchanged_except( array( 'priority' ) );
		},
		'a bulk item carrying only priority keeps the rest of the stored banner'
	);

	bpu_reset();
	bpu_check(
		function () {
			$object = bpu_api()->prepare_item_for_database( array( 'id' => 1, 'priority' => 9 ) );
			Banner::$rows[1]['contents'] += bpu_contents( 'it', array( 'title' => 'Lingua inattiva' ) );
			$object->save();
			return 9 === Banner::$rows[1]['priority'] && isset( Banner::$rows[1]['contents']['it'] );
		},
		'an omitted column keeps changes made after the banner was read'
	);

	bpu_reset();
	bpu_check(
		function () {
			$response = bpu_api()->update_item( new Bpu_Request( array( 'id' => 999, 'status' => false ) ) );
			return $response instanceof WP_Error
				&& 'fazcookie_rest_invalid_id' === $response->code
				&& ! isset( Banner::$rows[999] );
		},
		'a PUT for an absent banner answers with a not-found error'
	);

	bpu_reset();
	bpu_check(
		function () {
			Banner::$fail_ids = array( 1 );
			$response         = bpu_api()->update_item( new Bpu_Request( array( 'id' => 1, 'status' => false ) ) );
			return $response instanceof WP_Error && 'fazcookie_rest_db_error' === $response->code;
		},
		'a PUT whose write the database refuses answers with an error'
	);

	echo "\n== POST banners/bulk transaction ==\n";
	bpu_reset();
	Banner::$rows[2] = bpu_stored();
	bpu_check(
		function () {
			Banner::$fail_ids = array( 2 );
			$response         = bpu_api()->bulk( new Bpu_Request( array( 'banners' => array( array( 'id' => 1, 'priority' => 9 ), array( 'id' => 2, 'priority' => 9 ) ) ) ) );
			return $response instanceof WP_Error
				&& array( 'START TRANSACTION', 'ROLLBACK' ) === $GLOBALS['wpdb']->queries
				&& array( true, true ) === Banner::$tx_owned;
		},
		'a bulk save that fails on its second banner rolls back a transaction that every save ran inside'
	);
	bpu_check(
		function () {
			return ! array_key_exists( 'faz_external_db_transaction', $GLOBALS ) && array() === $GLOBALS['bpu_hooks'];
		},
		'... leaves no transaction flag behind and fires no hook, since nothing was written'
	);
	bpu_check(
		function () {
			return array( 1 => bpu_stored(), 2 => bpu_stored() ) === Banner::$rows;
		},
		'... and every banner of the batch, the one saved before the failure included, holds its stored data'
	);
	bpu_reset();
	$bpu_before = Banner::$rows;
	bpu_check(
		function () {
			Banner::$fail_create = true;
			$response            = bpu_api()->bulk( new Bpu_Request( array( 'banners' => array( array( 'id' => 1, 'priority' => 9 ), array( 'name' => 'New banner' ) ) ) ) );
			return $response instanceof WP_Error
				&& 'fazcookie_rest_db_error' === $response->code
				&& array( 'START TRANSACTION', 'ROLLBACK' ) === $GLOBALS['wpdb']->queries
				&& array() === $GLOBALS['bpu_hooks'];
		},
		'a bulk whose create fails (save() answers 0, not false) rolls the batch back and fires no hook'
	);
	bpu_check(
		function () use ( $bpu_before ) {
			return $bpu_before === Banner::$rows && ! array_key_exists( 'faz_external_db_transaction', $GLOBALS );
		},
		'... and the update saved before it is undone with the rest of the batch'
	);
	bpu_reset();
	bpu_check(
		function () {
			$response = bpu_api()->bulk( new Bpu_Request( array( 'banners' => array( array( 'id' => 1, 'priority' => 9 ) ) ) ) );
			return is_array( $response )
				&& array( 'START TRANSACTION', 'COMMIT' ) === $GLOBALS['wpdb']->queries
				&& array( true ) === Banner::$tx_owned
				&& ! array_key_exists( 'faz_external_db_transaction', $GLOBALS )
				&& array( 'faz_after_update_banner' ) === $GLOBALS['bpu_hooks'];
		},
		'a bulk save that succeeds commits once, then fires the hook once'
	);
	bpu_reset();
	bpu_check(
		function () {
			$GLOBALS['faz_external_db_transaction'] = 'outer';
			bpu_api()->bulk( new Bpu_Request( array( 'banners' => array( array( 'id' => 1, 'priority' => 9 ) ) ) ) );
			$kept = isset( $GLOBALS['faz_external_db_transaction'] ) && 'outer' === $GLOBALS['faz_external_db_transaction'];
			unset( $GLOBALS['faz_external_db_transaction'] );
			return $kept;
		},
		'a bulk save puts back a transaction flag a caller had already set'
	);
	foreach ( array( 'absent' => null, 'set by a caller' => 'outer' ) as $flag_label => $flag_before ) {
		bpu_reset();
		Banner::$rows[2] = bpu_stored();
		bpu_check(
			function () use ( $flag_before ) {
				if ( null !== $flag_before ) {
					$GLOBALS['faz_external_db_transaction'] = $flag_before;
				}
				Banner::$throw_ids = array( 2 );
				$response          = bpu_api()->bulk( new Bpu_Request( array( 'banners' => array( array( 'id' => 1, 'priority' => 9 ), array( 'id' => 2, 'priority' => 9 ) ) ) ) );
				$restored          = null === $flag_before
					? ! array_key_exists( 'faz_external_db_transaction', $GLOBALS )
					: ( isset( $GLOBALS['faz_external_db_transaction'] ) && $flag_before === $GLOBALS['faz_external_db_transaction'] );
				unset( $GLOBALS['faz_external_db_transaction'] );
				return $response instanceof WP_Error
					&& array( 'START TRANSACTION', 'ROLLBACK' ) === $GLOBALS['wpdb']->queries
					&& array( true, true ) === Banner::$tx_owned
					&& array() === $GLOBALS['bpu_hooks']
					&& array( 1 => bpu_stored(), 2 => bpu_stored() ) === Banner::$rows
					&& $restored;
			},
			'a save that throws on the second banner rolls back every row, fires no hook and restores a flag that was ' . $flag_label
		);
	}
	bpu_reset();
	bpu_check(
		function () {
			$response = bpu_api()->bulk( new Bpu_Request( array( 'banners' => array( array( 'id' => 1, 'priority' => 9 ), 'oops' ) ) ) );
			return $response instanceof WP_Error
				&& 'fazcookie_rest_invalid_data' === $response->code
				&& array( 'status' => 400 ) === $response->data
				&& array() === $GLOBALS['wpdb']->queries
				&& array() === Banner::$tx_owned
				&& bpu_unchanged_except( array() );
		},
		'a bulk item that is not an object is refused with 400 before any transaction or save'
	);

	echo "\n== POST banners (create) ==\n";
	bpu_reset();
	bpu_check(
		function () {
			bpu_api()->create_item( new Bpu_Request( array( 'name' => 'New banner' ) ) );
			$row = Banner::$rows[10];
			return 'New banner' === $row['name']
				&& bpu_settings( array( 'type' => 'box', 'theme' => 'light' ) ) === $row['settings']
				&& bpu_contents( 'en', array( 'title' => 'We value your privacy' ) ) === $row['contents'];
		},
		'a create that omits settings and contents keeps the model defaults'
	);
	bpu_reset();
	bpu_check(
		function () {
			Banner::$fail_create = true;
			$response            = bpu_api()->create_item( new Bpu_Request( array( 'name' => 'New banner' ) ) );
			return $response instanceof WP_Error
				&& 'fazcookie_rest_db_error' === $response->code
				&& array( 1 ) === array_keys( Banner::$rows );
		},
		'a create whose INSERT fails (save() answers 0) answers with an error, not a banner with id 0'
	);

	echo "\n{$passed}/" . ( $passed + $failed ) . " passed\n";
	exit( $failed > 0 ? 1 : 0 );
}
