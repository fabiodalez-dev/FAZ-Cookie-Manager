<?php
/**
 * "Clear pageview and interaction stats" (#427): Controller::clear_stats().
 *
 * The delete is batched (select-then-delete, as the retention purge) so a
 * large table is never held under one long lock while visitors keep writing
 * pageviews, and each call stops at a time budget and says whether the table
 * is empty, so the admin screen can ask again instead of running one request
 * into a timeout.
 *
 * Drives the real Controller against a $wpdb double.
 *
 * Run: php tests/unit/test-pageview-clear-stats-php.php
 */

namespace FazCookie\Admin\Modules\Pageviews\Includes {
	// A clock the test controls: clear_stats() calls microtime() unqualified
	// from this namespace, so this function is the one it reaches.
	function microtime( $as_float = false ) {
		return isset( $GLOBALS['pv_clock'] ) ? $GLOBALS['pv_clock'] : \microtime( $as_float );
	}
}

namespace {
	if ( ! defined( 'ABSPATH' ) ) {
		define( 'ABSPATH', __DIR__ . '/' );
	}
	if ( ! defined( 'ARRAY_A' ) ) {
		define( 'ARRAY_A', 'ARRAY_A' );
	}

	$GLOBALS['pv_filters'] = array();
	$GLOBALS['pv_options'] = array( 'faz_pageviews_db_version' => '9.9' );

	function apply_filters( $tag, $value ) { return array_key_exists( $tag, $GLOBALS['pv_filters'] ) ? $GLOBALS['pv_filters'][ $tag ] : $value; }
	function get_option( $key, $default = false ) { return array_key_exists( $key, $GLOBALS['pv_options'] ) ? $GLOBALS['pv_options'][ $key ] : $default; }
	function update_option( $key, $value, $autoload = null ) { $GLOBALS['pv_options'][ $key ] = $value; return true; }
	function current_time( $type, $gmt = 0 ) { return '2026-12-12 12:00:00'; }
	function sanitize_text_field( $v ) { return trim( (string) $v ); }
	function absint( $v ) { return abs( (int) $v ); }

	class PV_Clear_WPDB {
		public $prefix     = 'wp_';
		public $last_error = '';
		public $rows       = array();
		public $queries    = array();
		/** When set, DELETE removes nothing (rows that cannot go). */
		public $stuck      = false;
		/** 'select' or 'delete': fail that statement. */
		public $fail       = '';
		/** Fail it from its Nth run on, so earlier batches succeed. */
		public $fail_from  = 1;
		/** When set, DELETE finds its rows already gone (another request took them) and reports 0. */
		public $raced      = false;
		public $runs       = array( 'select' => 0, 'delete' => 0 );
		public function prepare( $query, ...$args ) {
			if ( 1 === count( $args ) && is_array( $args[0] ) ) {
				$args = $args[0];
			}
			return array( $query, $args );
		}
		public function get_col( $prepared ) {
			list( $query, $args ) = $prepared;
			$this->queries[]      = $query;
			if ( 'select' === $this->fail && ++$this->runs['select'] >= $this->fail_from ) {
				$this->last_error = 'select failed';
				return array();
			}
			return array_map( 'strval', array_slice( array_keys( $this->rows ), 0, (int) $args[0] ) );
		}
		public function query( $prepared ) {
			list( $query, $args ) = is_array( $prepared ) ? $prepared : array( $prepared, array() );
			$this->queries[]      = $query;
			if ( 'delete' === $this->fail && ++$this->runs['delete'] >= $this->fail_from ) {
				$this->last_error = 'delete failed';
				return false;
			}
			if ( isset( $GLOBALS['pv_clock'] ) ) {
				$GLOBALS['pv_clock'] += 1.0; // every batch takes one second
			}
			if ( $this->stuck ) {
				return 0;
			}
			$n = 0;
			foreach ( $args as $id ) {
				if ( isset( $this->rows[ $id ] ) ) {
					unset( $this->rows[ $id ] );
					++$n;
				}
			}
			return $this->raced ? 0 : $n;
		}
		public function get_charset_collate() { return ''; }
	}

	require_once dirname( __DIR__, 2 ) . '/admin/modules/pageviews/includes/class-controller.php';
	use FazCookie\Admin\Modules\Pageviews\Includes\Controller;

	$passed = 0;
	$failed = 0;
	function pv_check( $ok, $label ) {
		global $passed, $failed;
		if ( $ok ) { ++$passed; echo "  [PASS] {$label}\n"; }
		else { ++$failed; echo "  [FAIL] {$label}\n"; }
	}
	function pv_fresh( $rows ) {
		$GLOBALS['wpdb'] = new PV_Clear_WPDB();
		for ( $i = 1; $i <= $rows; $i++ ) {
			$GLOBALS['wpdb']->rows[ $i ] = 'pageview';
		}
		return $GLOBALS['wpdb'];
	}

	$ctor = new \ReflectionClass( Controller::class );
	$ctrl = $ctor->newInstanceWithoutConstructor();

	// The whole table, in batches of 100, within one call.
	$GLOBALS['pv_filters'] = array( 'faz_retention_batch_size' => 100 );
	$db     = pv_fresh( 250 );
	$result = $ctrl->clear_stats();
	pv_check( is_array( $result ) && true === $result['done'] && 250 === $result['deleted'] && array() === $db->rows,
		'every row is deleted and the call reports the table empty' );
	$deletes = array_values( array_filter( $db->queries, static function ( $q ) { return 0 === stripos( ltrim( $q ), 'DELETE' ); } ) );
	pv_check( 3 === count( $deletes ), 'in three batches of at most 100 rows' );
	pv_check( array() === array_filter( $deletes, static function ( $q ) { return false === strpos( $q, 'WHERE id IN (' ); } ),
		'never one unbounded DELETE: every DELETE names its rows' );

	// A zero time budget: one batch, then the caller is told to ask again.
	$GLOBALS['pv_filters'] = array( 'faz_retention_batch_size' => 100, 'faz_clear_stats_time_budget' => 0 );
	$db     = pv_fresh( 250 );
	$first  = $ctrl->clear_stats();
	pv_check( is_array( $first ) && false === $first['done'] && 100 === $first['deleted'] && 150 === count( $db->rows ),
		'a call that ran out of time deletes one batch and says the table is not empty yet' );
	$calls = 1;
	while ( is_array( $first ) && ! $first['done'] && $calls < 10 ) {
		$first = $ctrl->clear_stats();
		++$calls;
	}
	pv_check( is_array( $first ) && $first['done'] && array() === $db->rows && 4 === $calls,
		'asking again until done empties the table (three slices and a final empty read)' );

	// A positive budget is cumulative over the whole call: with one second per
	// batch and 2.5 s allowed, the call stops after the third batch, rows
	// left. (A budget restarted on every batch would never stop.)
	$GLOBALS['pv_filters'] = array( 'faz_retention_batch_size' => 100, 'faz_clear_stats_time_budget' => 2.5 );
	$GLOBALS['pv_clock']   = 1000.0;
	$db     = pv_fresh( 1000 );
	$result = $ctrl->clear_stats();
	unset( $GLOBALS['pv_clock'] );
	pv_check( is_array( $result ) && false === $result['done'] && 300 === $result['deleted'] && 700 === count( $db->rows ),
		'a positive budget is counted from the start of the call, not per batch' );

	// An empty table is done at once.
	$db     = pv_fresh( 0 );
	$result = $ctrl->clear_stats();
	pv_check( is_array( $result ) && $result['done'] && 0 === $result['deleted'], 'an empty table is reported done' );

	// Errors are errors, not "nothing left".
	$GLOBALS['pv_filters'] = array( 'faz_retention_batch_size' => 100 );
	$db       = pv_fresh( 50 );
	$db->fail = 'select';
	pv_check( false === $ctrl->clear_stats(), 'a failed SELECT is reported as a failure' );
	$db       = pv_fresh( 50 );
	$db->fail = 'delete';
	pv_check( false === $ctrl->clear_stats() && 50 === count( $db->rows ), 'a failed DELETE is reported as a failure' );

	// Rows that are read but never go must not make the caller loop for ever.
	$db        = pv_fresh( 50 );
	$db->stuck = true;
	pv_check( false === $ctrl->clear_stats(), 'rows a DELETE cannot remove, read back again, stop with a failure' );

	// The same, out of time: the stalled DELETE still gets its re-read and
	// fails, rather than answering "not done" and being asked again for ever.
	$GLOBALS['pv_filters'] = array( 'faz_retention_batch_size' => 100, 'faz_clear_stats_time_budget' => 0.5 );
	$GLOBALS['pv_clock']   = 1000.0;
	$db        = pv_fresh( 50 );
	$db->stuck = true;
	$result    = $ctrl->clear_stats();
	unset( $GLOBALS['pv_clock'] );
	pv_check( false === $result, 'a stalled DELETE that uses up the time budget still stops with a failure' );
	$GLOBALS['pv_filters'] = array( 'faz_retention_batch_size' => 100 );

	// Another request (a second admin tab) deleting the same batches first:
	// every DELETE here reports 0, but the table did empty, so that is done,
	// not a failure.
	$db        = pv_fresh( 150 );
	$db->raced = true;
	$result    = $ctrl->clear_stats();
	pv_check( is_array( $result ) && true === $result['done'] && array() === $db->rows,
		'batches emptied by a concurrent clear end as done, not as a stall' );
	// Two such batches in a row with rows still left: the table is shrinking,
	// so that is progress, not a stall (250 rows: 1-100 and 101-200 taken by
	// the other request, 201-250 still to go on the third read).
	$db        = pv_fresh( 250 );
	$db->raced = true;
	$result    = $ctrl->clear_stats();
	pv_check( is_array( $result ) && true === $result['done'] && array() === $db->rows,
		'two batches in a row emptied by a concurrent clear, rows still left, are not a stall' );

	// The same race out of time: the re-read past the budget finds other ids
	// (the table moved, nothing is stuck), and the call stops there with
	// "not done" instead of starting another DELETE on the clock it no
	// longer has. Asking again finishes, and nothing reports a failure.
	$GLOBALS['pv_filters'] = array( 'faz_retention_batch_size' => 100, 'faz_clear_stats_time_budget' => 0 );
	$GLOBALS['pv_clock']   = 1000.0;
	$db        = pv_fresh( 250 );
	$db->raced = true;
	$result    = $ctrl->clear_stats();
	$deletes   = count( array_filter( $db->queries, static function ( $q ) { return 0 === stripos( ltrim( $q ), 'DELETE' ); } ) );
	pv_check( is_array( $result ) && false === $result['done'] && 1 === $deletes && 150 === count( $db->rows ),
		'out of time, a re-read that finds other ids answers "not done" and starts no further DELETE' );
	$calls = 1;
	while ( is_array( $result ) && ! $result['done'] && $calls < 10 ) {
		$result = $ctrl->clear_stats();
		++$calls;
	}
	unset( $GLOBALS['pv_clock'] );
	pv_check( is_array( $result ) && true === $result['done'] && array() === $db->rows,
		'asking again through the race empties the table, with no call reported as a failure' );
	$GLOBALS['pv_filters'] = array( 'faz_retention_batch_size' => 100 );

	// With no time budget at all a stuck table still fails within one call,
	// instead of answering "not done" to every call.
	$GLOBALS['pv_filters'] = array( 'faz_retention_batch_size' => 100, 'faz_clear_stats_time_budget' => 0 );
	$db        = pv_fresh( 50 );
	$db->stuck = true;
	pv_check( false === $ctrl->clear_stats(), 'a stuck table fails within one call even with a zero time budget' );
	$GLOBALS['pv_filters'] = array( 'faz_retention_batch_size' => 100 );

	// An error after a batch that went through is still an error: the rows
	// left are not reported as cleared, and asking again finishes the job.
	foreach ( array( 'select', 'delete' ) as $stmt ) {
		$db            = pv_fresh( 250 );
		$db->fail      = $stmt;
		$db->fail_from = 2;
		$result        = $ctrl->clear_stats();
		pv_check( false === $result && 150 === count( $db->rows ),
			"a failed {$stmt} on the second batch is a failure, with the rows left in place" );
		$db->fail       = '';
		$db->last_error = '';
		$result         = $ctrl->clear_stats();
		pv_check( is_array( $result ) && true === $result['done'] && array() === $db->rows,
			"after the {$stmt} error clears, asking again empties the table" );
	}

	echo "\npageview-clear-stats: {$passed} passed, {$failed} failed\n";
	exit( $failed > 0 ? 1 : 0 );
}
