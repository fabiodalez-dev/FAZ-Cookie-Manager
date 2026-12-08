<?php
/**
 * Issue #291 follow-up: which REST saves take an entry off the
 * necessary-review list.
 *
 * Saving a cookie is the review, so it has to be a save that happened:
 *
 *  - a single update or a bulk update that was written takes the entry off;
 *  - a write the database refused leaves it on. Cookie::save() returns the id
 *    either way, so the API asks Cookie::update_failed();
 *  - a bulk update that stops at a refused script field still reports the
 *    items it had already saved, and not the one it refused.
 *
 * Run: php tests/unit/test-necessary-review-rest-php.php
 *
 * @package FazCookie\Tests\Unit
 */

namespace FazCookie\Admin\Modules\Cookies\Api {
	/** Stand-in for the REST controller ancestry. */
	abstract class API_Controller {
		public function may_be_create( $request, $create = false ) {
			$id = isset( $request['id'] ) ? (int) $request['id'] : 0;
			if ( ! isset( \FazCookie\Admin\Modules\Cookies\Includes\Cookie::$rows[ $id ] ) ) {
				return new \WP_Error( 'fazcookie_rest_invalid_id', 'Invalid ID.' );
			}
			$object = new \FazCookie\Admin\Modules\Cookies\Includes\Cookie( $id );
			$object->save();
			return $object;
		}
		public function update_item( $request ) {
			$object = $this->may_be_create( $request, false );
			return $object instanceof \WP_Error ? $object : $this->prepare_item_for_response( $object, $request );
		}
		public function prepare_item_for_response( $object, $request ) {
			return array( 'id' => $object->get_id() );
		}
		public function prepare_response_for_collection( $response ) {
			return $response;
		}
		public function add_additional_fields_schema( $schema ) {
			return $schema;
		}
	}
}

namespace FazCookie\Admin\Modules\Cookies\Includes {
	/** Stand-in for the Cookie model: a save that can be made to fail. */
	class Cookie {
		/** @var array<int,array> Rows the stub pretends the database holds. */
		public static $rows = array();
		/** @var int[] Ids whose write the database refuses. */
		public static $fail = array();
		/** @var int[] Ids save() was called for, in order. */
		public static $saved = array();

		private $id;
		private $failed = false;

		public function __construct( $id = 0 ) {
			$this->id = (int) $id;
		}
		public function get_id() {
			return $this->id;
		}
		public function get_loaded() {
			return isset( self::$rows[ $this->id ] );
		}
		public function __call( $name, $args ) {
			return null;
		}
		public function save() {
			self::$saved[] = $this->id;
			$this->failed  = in_array( $this->id, self::$fail, true );
			// The real model returns the id whether or not the row was written.
			return $this->id;
		}
		public function update_failed() {
			return $this->failed;
		}
	}
	class Cookie_Controller {}
}

namespace FazCookie\Admin\Modules\Scanner\Includes {
	class Controller {}
}

namespace {
	define( 'ABSPATH', __DIR__ . '/' );

	class WP_REST_Server {
		const READABLE  = 'GET';
		const CREATABLE = 'POST';
		const EDITABLE  = 'PUT';
		const DELETABLE = 'DELETE';
	}
	class WP_REST_Response {}
	class WP_Error {
		public $code;
		public function __construct( $code = '', $message = '', $data = array() ) {
			$this->code = $code;
		}
	}
	/** Request readable both ways the API reads one. */
	class Nrr_Request implements ArrayAccess {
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

	$GLOBALS['nrr_options']    = array();
	$GLOBALS['nrr_unfiltered'] = true;

	function get_option( $name, $default = false ) {
		return array_key_exists( $name, $GLOBALS['nrr_options'] ) ? $GLOBALS['nrr_options'][ $name ] : $default;
	}
	function update_option( $name, $value, $autoload = null ) {
		$GLOBALS['nrr_options'][ $name ] = $value;
		return true;
	}
	function delete_option( $name ) {
		unset( $GLOBALS['nrr_options'][ $name ] );
		return true;
	}
	function absint( $value ) {
		return abs( (int) $value );
	}
	function current_user_can( $capability ) {
		return 'unfiltered_html' === $capability ? $GLOBALS['nrr_unfiltered'] : true;
	}
	function is_wp_error( $thing ) {
		return $thing instanceof WP_Error;
	}
	function add_action( $hook, $callback = null, $priority = 10, $args = 1 ) {}
	function do_action( $hook ) {}
	function rest_ensure_response( $response ) {
		return $response;
	}
	function __( $text, $domain = null ) {
		return $text;
	}

	$root = dirname( __DIR__, 2 );
	require_once $root . '/admin/modules/cookies/api/class-cookies-api.php';
	if ( is_readable( $root . '/includes/class-necessary-review.php' ) ) {
		require_once $root . '/includes/class-necessary-review.php';
	}

	use FazCookie\Admin\Modules\Cookies\Api\Cookies_API;
	use FazCookie\Admin\Modules\Cookies\Includes\Cookie;

	$passed = 0;
	$failed = 0;
	function nrr_check( $check, $label ) {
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
	function nrr_api() {
		return ( new ReflectionClass( Cookies_API::class ) )->newInstanceWithoutConstructor();
	}
	/** Arm a list holding cookies 1 to 4, none of them refused. */
	function nrr_reset() {
		Cookie::$rows  = array( 1 => array(), 2 => array(), 3 => array(), 4 => array() );
		Cookie::$fail  = array();
		Cookie::$saved = array();
		$GLOBALS['nrr_unfiltered']                      = true;
		$GLOBALS['nrr_options']                         = array();
		$GLOBALS['nrr_options']['faz_necessary_review'] = array(
			'items'   => array(
				array( 'id' => 1, 'name' => 'one' ),
				array( 'id' => 2, 'name' => 'two' ),
				array( 'id' => 3, 'name' => 'three' ),
				array( 'id' => 4, 'name' => 'four' ),
			),
			'more'    => 0,
			'cursor'  => 4,
			'ceiling' => 4,
		);
	}
	function nrr_listed() {
		if ( ! isset( $GLOBALS['nrr_options']['faz_necessary_review']['items'] ) ) {
			return array();
		}
		return array_map( function ( $item ) { return $item['id']; }, $GLOBALS['nrr_options']['faz_necessary_review']['items'] );
	}

	echo "\n== Single update ==\n";
	nrr_reset();
	nrr_check(
		function () {
			$response = nrr_api()->update_item( new Nrr_Request( array( 'id' => 2 ) ) );
			return array( 'id' => 2 ) === $response && array( 1, 3, 4 ) === nrr_listed();
		},
		'a saved entry leaves the list'
	);
	nrr_check(
		function () {
			Cookie::$fail = array( 3 );
			nrr_api()->update_item( new Nrr_Request( array( 'id' => 3 ) ) );
			return array( 3 ) === array_slice( Cookie::$saved, -1 ) && array( 1, 3, 4 ) === nrr_listed();
		},
		'an entry whose write the database refused stays on the list'
	);
	nrr_check(
		function () {
			$response = nrr_api()->update_item( new Nrr_Request( array( 'id' => 99 ) ) );
			return $response instanceof WP_Error && array( 1, 3, 4 ) === nrr_listed();
		},
		'a request that was rejected changes nothing'
	);

	echo "\n== Bulk update ==\n";
	nrr_reset();
	nrr_check(
		function () {
			$response = nrr_api()->bulk_update( new Nrr_Request( array( 'cookies' => array( array( 'id' => 1, 'category' => 3 ), array( 'id' => 4, 'category' => 3 ) ) ) ) );
			return 2 === $response['updated'] && array( 2, 3 ) === nrr_listed();
		},
		'every saved entry leaves the list'
	);
	nrr_reset();
	nrr_check(
		function () {
			Cookie::$fail = array( 2 );
			nrr_api()->bulk_update( new Nrr_Request( array( 'cookies' => array( array( 'id' => 1 ), array( 'id' => 2 ), array( 'id' => 3 ) ) ) ) );
			return array( 1, 2, 3 ) === Cookie::$saved && array( 2, 4 ) === nrr_listed();
		},
		'an entry whose write the database refused stays on the list'
	);
	nrr_reset();
	nrr_check(
		function () {
			$GLOBALS['nrr_unfiltered'] = false;
			$response                  = nrr_api()->bulk_update(
				new Nrr_Request(
					array(
						'cookies' => array(
							array( 'id' => 1, 'category' => 3 ),
							array( 'id' => 2, 'opt_in_script' => 'alert(1)' ),
							array( 'id' => 3, 'category' => 3 ),
						),
					)
				)
			);
			return $response instanceof WP_Error && array( 1 ) === Cookie::$saved && array( 2, 3, 4 ) === nrr_listed();
		},
		'a bulk update stopped by a refused script field still reports what it had saved, and nothing else'
	);

	echo "\n$passed passed, $failed failed\n";
	exit( $failed > 0 ? 1 : 0 );
}
