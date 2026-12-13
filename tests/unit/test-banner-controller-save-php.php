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
 * 3. The default-flag invariant queries (clear the other defaults, promote a
 * fallback default) are part of the save: when the database refuses one,
 * update_item() answers false, rolls back only a transaction it opened, and
 * inside a caller's transaction leaves the rollback to the caller. The table
 * stand-in gives the rows transaction semantics so the tests compare every
 * row with its state before the save, not only the SQL issued.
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
		public function set_default( $v ) { $this->data['default'] = (bool) $v; }
		public function set_priority( $v ) { $this->data['priority'] = (int) $v; }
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
		/** @var string[] Every query() SQL, in order. */
		public $queries = array();
		/** @var string|null A query() whose SQL contains this is refused. */
		public $refuse_query = null;
		/** @var int|null How many matching queries are refused; null for all of them. */
		public $refuse_query_times = null;
		/**
		 * Which fallback-default SELECT ... FOR UPDATE errors (a lock wait
		 * timeout): 'first' (active non-default peers) or 'second' (any peer,
		 * reached only when the first finds none); false for neither.
		 *
		 * @var string|false
		 */
		public $refuse_select = false;
		/** @var bool Whether the UPDATE that promotes a fallback default is refused. */
		public $refuse_promotion = false;
		public $last_error = '';
		private $snapshot  = null;
		public function insert( $table, $data, $format = null ) {
			$this->insert_id                = 7;
			$this->rows[ $this->insert_id ] = $data;
			return 1;
		}
		public function update( $table, $data, $where, $format = null, $where_format = null ) {
			$this->updates[] = array_keys( $data );
			$this->formats[] = $format;
			if ( $this->refuse || ( $this->refuse_promotion && array( 'banner_default' => 1 ) === $data ) ) {
				return false;
			}
			$id = (int) $where['banner_id'];
			if ( ! isset( $this->rows[ $id ] ) ) {
				return 0;
			}
			$this->rows[ $id ] = array_merge( $this->rows[ $id ], $data );
			return 1;
		}
		/** @var bool Whether delete() is refused. */
		public $refuse_delete = false;
		public function delete( $table, $where, $format = null ) {
			if ( $this->refuse_delete ) {
				return false;
			}
			$id = (int) $where['banner_id'];
			if ( ! isset( $this->rows[ $id ] ) ) {
				return 0;
			}
			unset( $this->rows[ $id ] );
			return 1;
		}
		public function prepare( $query, ...$args ) {
			return array( $query, $args );
		}
		public function get_var( $prepared ) {
			if ( false !== strpos( $prepared[0], 'SELECT `banner_default`' ) ) {
				// delete_item(): the row's own flag, locked.
				$id = (int) $prepared[1][0];
				return isset( $this->rows[ $id ] ) ? (string) $this->rows[ $id ]['banner_default'] : null;
			}
			if ( false !== strpos( $prepared[0], 'FOR UPDATE' ) ) {
				// promote_fallback_default(): the first SELECT wants an active,
				// non-default peer; the second takes any peer.
				$first = false !== strpos( $prepared[0], '`status` = %d' );
				if ( ( $first ? 'first' : 'second' ) === $this->refuse_select ) {
					$this->last_error = 'Lock wait timeout exceeded';
					return null;
				}
				$this->last_error = '';
				$exclude          = (int) $prepared[1][ count( $prepared[1] ) - 2 ];
				$ids              = array();
				foreach ( $this->rows as $id => $row ) {
					$active = ! isset( $row['status'] ) || 1 === (int) $row['status'];
					if ( $id !== $exclude && ( ! $first || ( $active && 0 === (int) $row['banner_default'] ) ) ) {
						$ids[] = $id;
					}
				}
				sort( $ids );
				return $ids ? (string) $ids[0] : null;
			}
			$id = (int) $prepared[1][0];
			return isset( $this->rows[ $id ]['slug'] ) ? $this->rows[ $id ]['slug'] : null;
		}
		public function query( $sql ) {
			$args            = is_array( $sql ) ? $sql[1] : array();
			$sql             = is_array( $sql ) ? $sql[0] : $sql;
			$this->queries[] = $sql;
			if ( null !== $this->refuse_query && false !== strpos( $sql, $this->refuse_query )
				&& ( null === $this->refuse_query_times || $this->refuse_query_times-- > 0 ) ) {
				return false;
			}
			if ( false !== strpos( $sql, 'SET `banner_default` = 0' ) ) {
				// clear_default_on_others(): every row but the kept one loses the flag.
				foreach ( $this->rows as $id => $row ) {
					if ( (int) $args[0] !== $id ) {
						$this->rows[ $id ]['banner_default'] = 0;
					}
				}
			}
			// START TRANSACTION snapshots the rows, ROLLBACK restores them.
			if ( 'START TRANSACTION' === $sql ) {
				$this->snapshot = $this->rows;
			} elseif ( 'ROLLBACK' === $sql && null !== $this->snapshot ) {
				$this->rows     = $this->snapshot;
				$this->snapshot = null;
			} elseif ( 'COMMIT' === $sql ) {
				$this->snapshot = null;
			}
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
	function absint( $value ) {
		return abs( (int) $value );
	}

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

	echo "\n== Default-flag invariant queries ==\n";
	/** Banner 3 (not default) and banner 4 (the default), and a clean query log. */
	function bcl_two_banners() {
		$wpdb                   = $GLOBALS['wpdb'];
		$wpdb->rows             = array(
			3 => array( 'name' => 'Three', 'slug' => 'three-3', 'priority' => 1, 'default' => false, 'banner_default' => 0 ),
			4 => array( 'name' => 'Four', 'slug' => 'four-4', 'priority' => 2, 'default' => true, 'banner_default' => 1 ),
		);
		$wpdb->updates          = array();
		$wpdb->queries          = array();
		$wpdb->refuse           = false;
		$wpdb->refuse_query     = null;
		$wpdb->refuse_query_times = null;
		$wpdb->refuse_select    = false;
		$wpdb->refuse_promotion = false;
		$wpdb->refuse_delete    = false;
		$wpdb->last_error       = '';
		$GLOBALS['bcl_hooks']   = array();
		unset( $GLOBALS['faz_external_db_transaction'] );
		return $wpdb->rows;
	}
	/** Banner $id loaded and set to become (or stop being) the default. */
	function bcl_default_change( $id, $default ) {
		$banner = new Banner( $id );
		$banner->set_default( $default );
		$banner->set_update_columns( array( 'banner_default' ) );
		return $banner;
	}

	$before = bcl_two_banners();
	bcl_check(
		3 === bcl_default_change( 3, true )->save()
			&& 0 === $GLOBALS['wpdb']->rows[4]['banner_default']
			&& 'START TRANSACTION' === reset( $GLOBALS['wpdb']->queries )
			&& 'COMMIT' === end( $GLOBALS['wpdb']->queries ),
		'making a banner the default clears the other default and commits'
	);

	$before                         = bcl_two_banners();
	$GLOBALS['wpdb']->refuse_query  = 'SET `banner_default` = 0';
	$result                         = bcl_default_change( 3, true )->save();
	bcl_check(
		false === $result
			&& 'ROLLBACK' === end( $GLOBALS['wpdb']->queries )
			&& ! in_array( 'COMMIT', $GLOBALS['wpdb']->queries, true )
			&& $before === $GLOBALS['wpdb']->rows,
		'a refused clear-other-defaults query fails the save and rolls back the banner\'s own UPDATE'
	);

	$before                        = bcl_two_banners();
	$GLOBALS['wpdb']->refuse_query = 'SET `banner_default` = 0';
	$GLOBALS['faz_external_db_transaction'] = true;
	$result                        = bcl_default_change( 3, true )->save();
	$own_tx_sql                    = array_intersect( $GLOBALS['wpdb']->queries, array( 'START TRANSACTION', 'COMMIT', 'ROLLBACK' ) );
	unset( $GLOBALS['faz_external_db_transaction'] );
	bcl_check(
		false === $result && array() === $own_tx_sql,
		'inside a caller\'s transaction the same failure is reported, and the rollback is left to the caller'
	);

	$before                         = bcl_two_banners();
	$GLOBALS['wpdb']->refuse_select = 'first';
	$result                         = bcl_default_change( 4, false )->save();
	bcl_check(
		false === $result
			&& 'ROLLBACK' === end( $GLOBALS['wpdb']->queries )
			&& $before === $GLOBALS['wpdb']->rows,
		'an error on the fallback-default SELECT ... FOR UPDATE fails the save and rolls back'
	);

	// No active peer: the first SELECT finds nothing, so the any-peer SELECT runs.
	bcl_two_banners();
	$GLOBALS['wpdb']->rows[3]['status'] = 0;
	$before                             = $GLOBALS['wpdb']->rows;
	$GLOBALS['wpdb']->refuse_select     = 'second';
	$result                             = bcl_default_change( 4, false )->save();
	bcl_check(
		false === $result
			&& 'ROLLBACK' === end( $GLOBALS['wpdb']->queries )
			&& $before === $GLOBALS['wpdb']->rows,
		'with no active peer, an error on the any-peer SELECT ... FOR UPDATE fails the save and rolls back'
	);
	bcl_two_banners();
	$GLOBALS['wpdb']->rows[3]['status'] = 0;
	bcl_check(
		4 === bcl_default_change( 4, false )->save() && 1 === $GLOBALS['wpdb']->rows[3]['banner_default'],
		'with no active peer and no error, the inactive peer is promoted'
	);

	$before                            = bcl_two_banners();
	$GLOBALS['wpdb']->refuse_promotion = true;
	$result                            = bcl_default_change( 4, false )->save();
	bcl_check(
		false === $result
			&& 'ROLLBACK' === end( $GLOBALS['wpdb']->queries )
			&& $before === $GLOBALS['wpdb']->rows,
		'a refused fallback-default promotion fails the save and rolls back'
	);

	$before = bcl_two_banners();
	bcl_check(
		4 === bcl_default_change( 4, false )->save()
			&& 1 === $GLOBALS['wpdb']->rows[3]['banner_default']
			&& 'COMMIT' === end( $GLOBALS['wpdb']->queries ),
		'unsetting the only default promotes another banner and commits'
	);

	// A batch in one caller-owned transaction, as POST banners/bulk runs it:
	// the first save succeeds, the second fails on its invariant query.
	$before                                 = bcl_two_banners();
	$GLOBALS['wpdb']->refuse_query          = 'SET `banner_default` = 0';
	$GLOBALS['faz_external_db_transaction'] = true;
	$GLOBALS['wpdb']->query( 'START TRANSACTION' );
	$first = new Banner( 4 );
	$first->set_priority( 9 );
	$first->set_update_columns( array( 'priority' ) );
	$first_result  = $first->save();
	$first_written = 9 === $GLOBALS['wpdb']->rows[4]['priority'];
	$second_result = bcl_default_change( 3, true )->save();
	if ( false === $second_result ) {
		$GLOBALS['wpdb']->query( 'ROLLBACK' );
	}
	unset( $GLOBALS['faz_external_db_transaction'] );
	bcl_check(
		4 === $first_result && $first_written && false === $second_result && $before === $GLOBALS['wpdb']->rows,
		'a batch whose second save fails on an invariant query reports it, so the caller\'s rollback restores every row'
	);

	echo "\n== Create inside a caller's transaction whose save fails ==\n";
	// As POST banners/bulk runs it: the INSERT is not committed yet, and a
	// failed invariant query (a deadlock, say) may have rolled it back.
	$before                                 = bcl_two_banners();
	$GLOBALS['wpdb']->refuse_query          = 'SET `banner_default` = 0';
	$GLOBALS['faz_external_db_transaction'] = true;
	$GLOBALS['wpdb']->query( 'START TRANSACTION' );
	$created = new Banner( 0 );
	$created->set_name( 'Bulk default' );
	$created->set_slug( 'Bulk default' );
	$created->set_default( true );
	$created_result = $created->save();
	$slug_patched   = in_array( array( 'slug' ), $GLOBALS['wpdb']->updates, true );
	if ( 0 === $created_result ) {
		$GLOBALS['wpdb']->query( 'ROLLBACK' );
	}
	unset( $GLOBALS['faz_external_db_transaction'] );
	bcl_check(
		0 === $created_result && 0 === $created->get_id(),
		'the create answers no id, as a failed INSERT does, so the caller sees the failure'
	);
	bcl_check(
		! $slug_patched && 0 === bcl_after_update_hooks() && $before === $GLOBALS['wpdb']->rows,
		'... skips the slug recovery and its hook, and the caller\'s rollback restores every row'
	);
	/** Ids of the rows flagged banner_default=1. */
	function bcl_default_ids() {
		return array_keys( array_filter( $GLOBALS['wpdb']->rows, function ( $row ) {
			return ! empty( $row['banner_default'] );
		} ) );
	}
	// Outside a caller's transaction the INSERT is already committed, so the
	// recovery branch repairs the row: here only the first clear is refused.
	bcl_two_banners();
	$GLOBALS['wpdb']->refuse_query       = 'SET `banner_default` = 0';
	$GLOBALS['wpdb']->refuse_query_times = 1;
	$created                             = new Banner( 0 );
	$created->set_name( 'Own default' );
	$created->set_slug( 'Own default' );
	$created->set_default( true );
	bcl_check(
		7 === $created->save()
			&& in_array( array( 'slug' ), $GLOBALS['wpdb']->updates, true )
			&& 'own-default-7' === $GLOBALS['wpdb']->rows[7]['slug']
			&& array( 7 ) === bcl_default_ids(),
		'outside a caller\'s transaction the slug recovery repairs the row and leaves the new banner the only default'
	);
	// The repair is refused as well: the create must not answer success with
	// two defaults, and the committed row must not stay behind as one.
	$before                        = bcl_two_banners();
	$GLOBALS['wpdb']->refuse_query = 'SET `banner_default` = 0';
	$created                       = new Banner( 0 );
	$created->set_name( 'Own default' );
	$created->set_slug( 'Own default' );
	$created->set_default( true );
	$created_result = $created->save();
	bcl_check(
		0 === $created_result
			&& $before === $GLOBALS['wpdb']->rows
			&& array( 4 ) === bcl_default_ids(),
		'when the recovery\'s clear is refused too, the create fails and removes its row, so one default remains'
	);
	// The removal is refused as well: the row stays, so the create must keep
	// its id rather than report a failure that a retry would turn into a
	// second banner.
	bcl_two_banners();
	$GLOBALS['wpdb']->refuse_query  = 'SET `banner_default` = 0';
	$GLOBALS['wpdb']->refuse_delete = true;
	$created                        = new Banner( 0 );
	$created->set_name( 'Own default' );
	$created->set_slug( 'Own default' );
	$created->set_default( true );
	bcl_check(
		7 === $created->save()
			&& isset( $GLOBALS['wpdb']->rows[7] )
			&& 'own-default-7' === $GLOBALS['wpdb']->rows[7]['slug'],
		'when the removal is refused too, the create keeps the id of the row that exists and finishes the slug recovery'
	);

	echo "\n== Delete of the default banner ==\n";
	$before = bcl_two_banners();
	bcl_check(
		1 === Banner::$controller->delete_item( 4 )
			&& ! isset( $GLOBALS['wpdb']->rows[4] )
			&& 1 === $GLOBALS['wpdb']->rows[3]['banner_default']
			&& 'COMMIT' === end( $GLOBALS['wpdb']->queries ),
		'deleting the default promotes the peer and commits'
	);
	$before                            = bcl_two_banners();
	$GLOBALS['wpdb']->refuse_promotion = true;
	bcl_check(
		false === Banner::$controller->delete_item( 4 )
			&& 'ROLLBACK' === end( $GLOBALS['wpdb']->queries )
			&& $before === $GLOBALS['wpdb']->rows,
		'a refused promotion fails the delete and rolls it back, so the default banner stays'
	);
	$before                         = bcl_two_banners();
	$GLOBALS['wpdb']->refuse_select = 'first';
	bcl_check(
		false === Banner::$controller->delete_item( 4 ) && $before === $GLOBALS['wpdb']->rows,
		'an error on the fallback SELECT fails the delete and rolls it back'
	);
	bcl_two_banners();
	$GLOBALS['wpdb']->rows = array( 4 => $GLOBALS['wpdb']->rows[4] );
	bcl_check(
		1 === Banner::$controller->delete_item( 4 ) && array() === $GLOBALS['wpdb']->rows && 'COMMIT' === end( $GLOBALS['wpdb']->queries ),
		'deleting the last banner, with no peer to promote, still commits'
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
