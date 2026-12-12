<?php
/**
 * What the banner Controller writes when a banner is saved.
 *
 * 1. A banner Controller::create_item() has just inserted goes through
 * update_item(), not through the recovery branch for failed UPDATEs.
 *
 * Banner::save() refuses to update a banner that was never loaded from the
 * database, so a PUT for an id that does not exist fails instead of writing a
 * row. A banner created a moment earlier was never loaded either: only
 * set_data() marks a banner loaded. create_item() inserts the row, gives the
 * banner its id and calls save() to persist the `name-{id}` slug; without
 * marking the banner loaded that save() returned false, and every create (REST,
 * bulk, onboarding) fell into the recovery branch. That branch writes only the
 * slug and fires faz_after_update_banner even inside a bulk request, once per
 * created banner and inside the open bulk transaction.
 *
 * 2. A partial update writes only the columns the request supplied, each with
 * its own format, and a write the database refuses is reported as false so the
 * REST API can answer with an error instead of a success.
 *
 * The Controller here is the real one, minus its cache epoch bump; the Banner
 * stand-in applies the real save() rule (no id: create; not loaded or a failed update: false).
 *
 * Run: php tests/unit/test-banner-controller-save-php.php
 *
 * @package FazCookie\Tests\Unit
 */

namespace FazCookie\Includes {
	abstract class Base_Controller {
		public $cache_flushes = 0;
		public function delete_cache() {
			++$this->cache_flushes;
		}
	}
}

namespace FazCookie\Admin\Modules\Banners\Includes {
	/** Stand-in for the Banner model with the real save() rule. */
	class Banner {
		/** @var Controller|null Controller the stand-in saves through. */
		public static $controller = null;

		private $id     = 0;
		private $loaded = false;
		private $data   = array(
			'name'             => '',
			'slug'             => '',
			'status'           => true,
			'default'          => false,
			'settings'         => array( 'type' => 'box' ),
			'contents'         => array( 'en' => array( 'title' => 'Hi' ) ),
			'target_countries' => array(),
			'priority'         => 0,
			'date_created'     => '',
			'date_modified'    => '',
		);

		public function __construct( $id = 0 ) {
			$id = (int) $id;
			if ( $id && isset( $GLOBALS['wpdb']->rows[ $id ] ) ) {
				$this->id     = $id;
				$this->loaded = true;
				$this->data   = array_merge( $this->data, $GLOBALS['wpdb']->rows[ $id ] );
			}
		}
		public function get_id() { return $this->id; }
		public function set_id( $id ) { $this->id = (int) $id; }
		public function get_loaded() { return $this->loaded; }
		public function set_loaded( $loaded = true ) { $this->loaded = (bool) $loaded; }
		private $columns = null;
		public function set_update_columns( array $columns ) { $this->columns = $columns; }
		public function get_update_columns() { return $this->columns; }
		public function set_name( $v ) { $this->data['name'] = $v; }
		public function set_slug( $v ) { $this->data['slug'] = strtolower( preg_replace( '/[^A-Za-z0-9]+/', '-', (string) $v ) ); }
		public function set_date_created( $v ) { $this->data['date_created'] = $v; }
		public function set_date_modified( $v ) { $this->data['date_modified'] = $v; }
		public function get_name() { return $this->data['name']; }
		public function get_slug() { return $this->data['slug']; }
		public function get_status() { return $this->data['status']; }
		public function get_default() { return $this->data['default']; }
		public function get_settings() { return $this->data['settings']; }
		public function get_contents() { return $this->data['contents']; }
		public function get_target_countries() { return $this->data['target_countries']; }
		public function get_priority() { return $this->data['priority']; }
		public function get_date_created() { return $this->data['date_created']; }
		public function get_date_modified() { return $this->data['date_modified']; }
		/** Mirrors Banner::save(). */
		public function save() {
			if ( ! $this->id ) {
				self::$controller->create_item( $this );
				return $this->id;
			}
			if ( ! $this->loaded || ! self::$controller->update_item( $this ) ) {
				return false;
			}
			return $this->id;
		}
	}
}

namespace {
	define( 'ABSPATH', __DIR__ . '/' );

	/** In-memory faz_banners table that records every write. */
	class Bcl_Wpdb {
		public $prefix    = 'wp_';
		public $insert_id = 0;
		public $rows      = array();
		public $updates   = array();
		public $formats   = array();
		public $refuse    = false;
		public function insert( $table, $data, $format = null ) {
			$this->insert_id                = 7;
			$this->rows[ $this->insert_id ] = $data;
			return 1;
		}
		public function update( $table, $data, $where, $format = null, $where_format = null ) {
			$this->updates[] = array_keys( $data );
			$this->formats[] = $format;
			if ( $this->refuse ) {
				return false;
			}
			$id = (int) $where['banner_id'];
			if ( ! isset( $this->rows[ $id ] ) ) {
				return 0;
			}
			$this->rows[ $id ] = array_merge( $this->rows[ $id ], $data );
			return 1;
		}
		public function prepare( $query, ...$args ) {
			return array( $query, $args );
		}
		public function get_var( $prepared ) {
			$id = (int) $prepared[1][0];
			return isset( $this->rows[ $id ]['slug'] ) ? $this->rows[ $id ]['slug'] : null;
		}
		public function query( $sql ) {
			return true;
		}
	}
	$GLOBALS['wpdb']    = new Bcl_Wpdb();
	$GLOBALS['bcl_hooks'] = array();

	function current_time( $type ) {
		return '2026-12-12 00:00:00';
	}
	function wp_json_encode( $value ) {
		return json_encode( $value );
	}
	function do_action( $hook ) {
		$GLOBALS['bcl_hooks'][] = $hook;
	}
	function add_action( $hook, $callback = null, $priority = 10, $args = 1 ) {}

	require_once dirname( __DIR__, 2 ) . '/admin/modules/banners/includes/class-controller.php';

	use FazCookie\Admin\Modules\Banners\Includes\Banner;
	use FazCookie\Admin\Modules\Banners\Includes\Controller;

	/** The real controller, with the cache epoch bump (options API) left out. */
	class Bcl_Controller extends Controller {
		public function delete_cache() {}
	}

	$passed = 0;
	$failed = 0;
	function bcl_check( $ok, $label ) {
		global $passed, $failed;
		if ( $ok ) { ++$passed; echo "  PASS: $label\n"; }
		else { ++$failed; echo "  FAIL: $label\n"; }
	}
	function bcl_create( $name ) {
		$GLOBALS['wpdb']->rows    = array();
		$GLOBALS['wpdb']->updates = array();
		$GLOBALS['bcl_hooks']     = array();
		$banner                   = new Banner( 0 );
		$banner->set_name( $name );
		$banner->set_slug( $name );
		return $banner->save();
	}
	function bcl_after_update_hooks() {
		return count( array_keys( $GLOBALS['bcl_hooks'], 'faz_after_update_banner', true ) );
	}

	Banner::$controller = ( new ReflectionClass( Bcl_Controller::class ) )->newInstanceWithoutConstructor();
	$full_row           = array( 'name', 'slug', 'status', 'settings', 'banner_default', 'contents', 'target_countries', 'priority' );

	echo "\n== Single create ==\n";
	$id = bcl_create( 'Holiday banner' );
	bcl_check( 7 === $id, 'the create returns the new id' );
	bcl_check( 'holiday-banner-7' === $GLOBALS['wpdb']->rows[7]['slug'], 'the row carries the name-{id} slug' );
	bcl_check( array( $full_row ) === $GLOBALS['wpdb']->updates, 'the slug is written by update_item(), not by the recovery branch' );
	bcl_check( 1 === bcl_after_update_hooks(), 'faz_after_update_banner fires once' );

	echo "\n== Create inside a bulk request ==\n";
	define( 'FAZ_BULK_REQUEST', true );
	$id = bcl_create( 'Bulk banner' );
	bcl_check( 7 === $id && 'bulk-banner-7' === $GLOBALS['wpdb']->rows[7]['slug'], 'the bulk create stores the name-{id} slug' );
	bcl_check( array( $full_row ) === $GLOBALS['wpdb']->updates, 'the bulk create goes through update_item() as well' );
	bcl_check( 0 === bcl_after_update_hooks(), 'faz_after_update_banner waits for the end of the bulk request' );

	echo "\n== Partial update ==\n";
	function bcl_stored_banner() {
		$GLOBALS['wpdb']->rows    = array( 3 => array( 'name' => 'Stored', 'slug' => 'stored-3', 'priority' => 1 ) );
		$GLOBALS['wpdb']->updates = array();
		$GLOBALS['wpdb']->formats = array();
		$GLOBALS['wpdb']->refuse  = false;
		return new Banner( 3 );
	}
	$banner = bcl_stored_banner();
	$banner->set_update_columns( array( 'priority' ) );
	bcl_check(
		3 === $banner->save()
			&& array( array( 'priority' ) ) === $GLOBALS['wpdb']->updates
			&& array( array( '%d' ) ) === $GLOBALS['wpdb']->formats,
		'a save limited to priority writes priority alone, as an integer'
	);
	$banner = bcl_stored_banner();
	$banner->set_update_columns( array( 'name', 'priority' ) );
	bcl_check(
		3 === $banner->save()
			&& array( array( 'name', 'priority' ) ) === $GLOBALS['wpdb']->updates
			&& array( array( '%s', '%d' ) ) === $GLOBALS['wpdb']->formats,
		'each written column keeps its own format'
	);
	$banner = bcl_stored_banner();
	$banner->set_update_columns( array() );
	bcl_check(
		3 === $banner->save() && array() === $GLOBALS['wpdb']->updates,
		'a save with no supplied column writes nothing and still succeeds'
	);
	$banner = bcl_stored_banner();
	$banner->set_update_columns( array( 'priority' ) );
	$GLOBALS['wpdb']->refuse = true;
	bcl_check(
		false === Banner::$controller->update_item( $banner ) && false === $banner->save(),
		'a write the database refuses is reported as a failure'
	);

	echo "\n== Update of an id that does not exist ==\n";
	$GLOBALS['wpdb']->rows    = array();
	$GLOBALS['wpdb']->updates = array();
	$ghost                    = new Banner( 0 );
	$ghost->set_id( 42 );
	bcl_check( false === $ghost->save() && array() === $GLOBALS['wpdb']->updates, 'a banner that was never loaded still refuses to update' );

	echo "\n{$passed}/" . ( $passed + $failed ) . " passed\n";
	exit( $failed > 0 ? 1 : 0 );
}
