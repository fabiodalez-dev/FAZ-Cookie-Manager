<?php
/**
 * Class Controller file.
 *
 * Local DB-backed pageview & banner interaction controller.
 *
 * @package FazCookie
 */

namespace FazCookie\Admin\Modules\Pageviews\Includes;

if ( ! defined( 'ABSPATH' ) ) {
	exit; // Exit if accessed directly.
}

/**
 * Handles Pageview and Banner Interaction tracking using local DB.
 *
 * @class       Controller
 * @version     1.0.0
 * @package     FazCookie
 */
class Controller {

	/**
	 * Instance of the current class
	 *
	 * @var object
	 */
	private static $instance;

	/**
	 * Table name (without prefix)
	 *
	 * @var string
	 */
	private $table_name = 'faz_pageviews';

	/**
	 * DB version option key
	 *
	 * @var string
	 */
	private $db_version = '1.2';

	/**
	 * One-off cron hook that resumes a retention purge stopped at its cap.
	 *
	 * @since 1.39.1
	 */
	const RETENTION_CONTINUE_HOOK = 'faz_pageview_retention_continue';

	/**
	 * Return the current instance of the class
	 *
	 * @return Controller
	 */
	public static function get_instance() {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}
		return self::$instance;
	}

	/**
	 * Constructor - ensure table exists.
	 */
	private function __construct() {
		$this->maybe_create_table();
	}

	/**
	 * Get the full table name with WP prefix.
	 *
	 * @return string
	 */
	private function get_table_name() {
		global $wpdb;
		return $wpdb->prefix . $this->table_name;
	}

	/**
	 * Create the pageviews table if it does not exist.
	 *
	 * @return void
	 */
	public function maybe_create_table() {
		$installed_version = get_option( 'faz_pageviews_db_version', '0' );
		if ( version_compare( $installed_version, $this->db_version, '>=' ) ) {
			return;
		}

		global $wpdb;
		$table_name      = $this->get_table_name();
		$charset_collate = $wpdb->get_charset_collate();

		// db_version 1.2 drops idx_event_type (event_type). It was fully
		// redundant: idx_event_created (event_type,created_at) has event_type as
		// its leftmost column, and a B-tree serves any leftmost prefix of its key,
		// so every lookup the single-column index could answer the composite
		// already answered. The cost was not free — this table takes one INSERT
		// per tracked pageview, the hottest write in the plugin, and each write
		// maintained a third index nothing ever read.
		//
		// dbDelta only ADDS columns and keys; it never drops them. So this change
		// gives new installs the lean schema, while installs created before 1.2
		// keep the redundant key until it is dropped by hand
		// (ALTER TABLE wp_faz_pageviews DROP INDEX idx_event_type). That is the
		// deliberate choice: an automatic DROP INDEX would need a portable way to
		// ask whether the index exists, and the portable-SQL lesson on this table
		// is recent — the retention purge was a permanent silent no-op on SQLite
		// installs because it used a MySQL-only DELETE … LIMIT. A redundant index
		// costs write throughput; a broken migration costs the table.
		$sql = "CREATE TABLE {$table_name} (
			id bigint(20) NOT NULL AUTO_INCREMENT,
			page_url varchar(500) NOT NULL DEFAULT '',
			page_title varchar(255) DEFAULT '',
			event_type varchar(50) NOT NULL DEFAULT 'pageview',
			session_id varchar(64) DEFAULT '',
			created_at datetime NOT NULL,
			PRIMARY KEY  (id),
			KEY idx_created_at (created_at),
			KEY idx_event_created (event_type,created_at)
		) $charset_collate;";

		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		dbDelta( $sql );

		update_option( 'faz_pageviews_db_version', $this->db_version );
	}

	/**
	 * Record a pageview or banner interaction event.
	 *
	 * @param array $data Event data with keys: page_url, page_title, event_type, session_id.
	 * @return array|false The inserted record data or false on failure.
	 */
	public function record_event( $data ) {
		global $wpdb;

		$allowed_events = array( 'pageview', 'banner_view', 'banner_accept', 'banner_reject', 'banner_settings' );

		// Data minimisation: aggregate pageview metrics carry no session id and
		// don't need the query string — which can hold tokens, emails or other
		// PII (?email=…, ?reset_key=…). Keep only scheme://host/path so the
		// stored URL can't leak personal data from the query/fragment.
		$page_url = '';
		if ( isset( $data['page_url'] ) ) {
			$raw_url = esc_url_raw( (string) $data['page_url'] );
			$parts   = $raw_url ? faz_parse_url( $raw_url ) : false;
			if ( is_array( $parts ) && ! empty( $parts['host'] ) ) {
				$scheme   = isset( $parts['scheme'] ) ? $parts['scheme'] . '://' : '//';
				$path     = isset( $parts['path'] ) ? $parts['path'] : '';
				$page_url = esc_url_raw( $scheme . $parts['host'] . $path );
			} else {
				// Relative or unparseable URL — strip everything from the first
				// `?`/`#` defensively.
				$page_url = (string) preg_replace( '/[?#].*$/', '', $raw_url );
			}
		}
		$page_title = isset( $data['page_title'] ) ? sanitize_text_field( $data['page_title'] ) : '';

		// The query string/fragment is already dropped above. The PATH and TITLE
		// can still embed PII on some sites (e.g. /account/reset/<email>, an order
		// number in the <title>). Aggregate metrics carry no identifier, so this
		// is low-risk, but expose filters so privacy-conscious admins can redact
		// or coarsen path/title without losing the rest of the analytics.
		$page_url   = (string) apply_filters( 'faz_pageview_url', $page_url );
		$page_title = (string) apply_filters( 'faz_pageview_title', $page_title );

		$event_type = isset( $data['event_type'] ) ? sanitize_text_field( $data['event_type'] ) : 'pageview';

		if ( ! in_array( $event_type, $allowed_events, true ) ) {
			$event_type = 'pageview';
		}

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery -- pageview writes by design must not be cached; every visitor pageview produces a fresh row.
		$result = $wpdb->insert(
			$this->get_table_name(),
			array(
				'page_url'   => $page_url,
				'page_title' => $page_title,
				'event_type' => $event_type,
				// Always empty by policy: aggregate metrics carry no session
				// identifier (see the data-minimisation note above). The column
				// survives for schema compatibility, but no caller-supplied
				// value can reach it — the old passthrough was a live sink for
				// any future caller that started posting one.
				'session_id' => '',
				'created_at' => current_time( 'mysql' ),
			),
			array( '%s', '%s', '%s', '%s', '%s' )
		);

		if ( false === $result ) {
			return false;
		}

		return array(
			'id'         => $wpdb->insert_id,
			'event_type' => $event_type,
			'created_at' => current_time( 'mysql' ),
		);
	}

	/**
	 * Delete the current site's stored analytics events, in batches.
	 *
	 * Batched for the reason cleanup_old_records() is: one unbounded DELETE
	 * holds a long InnoDB lock on a large table, and every visitor's pageview
	 * write waits behind it. Select-then-delete, not `DELETE … LIMIT`, which
	 * SQLite rejects. One call works for at most the time budget and reports
	 * whether the table is empty; the caller repeats until it is, so a large
	 * table never runs one request into the PHP or proxy timeout.
	 *
	 * @return array{deleted: int, done: bool}|false False on a database error.
	 */
	public function clear_stats() {
		global $wpdb;
		$table = $this->get_table_name();

		// Same batch size, and filter, as the retention purge: the same
		// question about the same host.
		$batch_size = (int) apply_filters( 'faz_retention_batch_size', 1000 );
		$batch_size = max( 100, min( 10000, $batch_size ) );
		/**
		 * Seconds one "clear stats" request may spend deleting before it
		 * answers and lets the admin screen ask again.
		 *
		 * @since 1.42.0
		 * @param float $seconds Default 10.
		 */
		$budget  = max( 0.0, (float) apply_filters( 'faz_clear_stats_time_budget', 10.0 ) );
		$started = microtime( true );
		$deleted = 0;
		// Ids the last DELETE was given and reported none of as removed.
		$unremoved = array();

		do {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,WordPress.DB.PreparedSQL.InterpolatedNotPrepared,PluginCheck.Security.DirectDB.UnescapedDBParameter -- $table is plugin-prefix; the limit is bound via prepare(%d). Delete read — caching irrelevant.
			$ids = $wpdb->get_col( $wpdb->prepare( "SELECT id FROM {$table} LIMIT %d", $batch_size ) );
			if ( '' !== $wpdb->last_error ) {
				return false;
			}
			// Decimal strings, never integers: see cleanup_old_records() on
			// BIGINT ids and 32-bit PHP.
			$ids = array_values( array_filter( array_map( 'strval', (array) $ids ), static function ( $id ) {
				return '' !== $id && ctype_digit( $id ) && '0' !== $id;
			} ) );
			if ( empty( $ids ) ) {
				return array( 'deleted' => $deleted, 'done' => true );
			}
			// Rows that are read but never go. A DELETE that removes nothing
			// is not proof on its own: a concurrent purge or a second admin
			// tab clearing too may have taken those rows first, however many
			// batches in a row. Proof is the same ids read back after a DELETE
			// that reported them unremoved: then the DELETE cannot remove what
			// the SELECT returns, and the caller would ask again for ever.
			if ( array() !== $unremoved && array() !== array_intersect( $ids, $unremoved ) ) {
				return false;
			}
			// The re-read after a DELETE that removed nothing runs even out of
			// time, only to tell stuck from done. Rows that moved are another
			// request's progress, not a reason to keep deleting past the
			// budget: answer "not done" and let the caller ask again.
			if ( array() !== $unremoved && microtime( true ) - $started >= $budget ) {
				return array( 'deleted' => $deleted, 'done' => false );
			}

			$placeholders = implode( ',', array_fill( 0, count( $ids ), '%s' ) );
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,WordPress.DB.PreparedSQL.InterpolatedNotPrepared,PluginCheck.Security.DirectDB.UnescapedDBParameter -- $table is plugin-prefix; ids are bound via prepare(%s) as decimal strings. DELETE write — caching irrelevant.
			$batch = $wpdb->query( $wpdb->prepare( "DELETE FROM {$table} WHERE id IN ({$placeholders})", $ids ) );
			if ( false === $batch ) {
				return false;
			}
			$unremoved = 0 === (int) $batch ? $ids : array();
			$deleted  += (int) $batch;
			// A DELETE that removed nothing always gets its re-read, even out
			// of time: stopping here would answer "not done" and let a stuck
			// table keep the caller asking for ever. Past the budget that
			// re-read ends the call whatever it finds (empty: done; same ids:
			// stuck; other ids: not done), so it never starts another DELETE.
		} while ( array() !== $unremoved || microtime( true ) - $started < $budget );

		return array( 'deleted' => $deleted, 'done' => false );
	}

	/**
	 * Build a date-range WHERE clause and params array.
	 *
	 * @param int         $days Number of days to look back. 0 = all time.
	 * @param string|null $from Start date (Y-m-d).
	 * @param string|null $to   End date (Y-m-d), inclusive.
	 * @return array{string, array<string>} [ $where_sql, $params ]
	 */
	private function build_date_clause( $days, $from = null, $to = null ) {
		if ( $from && $to && strtotime( $from ) && strtotime( $to ) ) {
			$end = gmdate( 'Y-m-d', strtotime( $to . ' +1 day' ) );
			return array( 'AND created_at >= %s AND created_at < %s', array( $from, $end ) );
		}

		$days = absint( $days );
		if ( 0 === $days ) {
			return array( '', array() );
		}

		$cutoff = gmdate( 'Y-m-d', strtotime( "-{$days} days" ) );
		return array( 'AND created_at >= %s', array( $cutoff ) );
	}

	/**
	 * Get pageview chart data grouped by day for the last N days.
	 *
	 * @param int         $days Number of days to look back. Default 7.
	 * @param string|null $from Start date (Y-m-d).
	 * @param string|null $to   End date (Y-m-d), inclusive.
	 * @return array
	 */
	public function get_pageviews( $days = 7, $from = null, $to = null ) {
		global $wpdb;

		$table = $this->get_table_name();
		list( $date_clause, $date_params ) = $this->build_date_clause( $days, $from, $to );

		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,PluginCheck.Security.DirectDB.UnescapedDBParameter -- $table is plugin-prefix; $date_clause is built by build_date_clause() which returns either an empty string or "AND created_at BETWEEN %s AND %s" with $date_params holding the bound values.
		$sql = "SELECT DATE(created_at) as date, COUNT(*) as views
			FROM {$table}
			WHERE event_type = 'pageview' {$date_clause}
			GROUP BY DATE(created_at)
			ORDER BY date ASC";

		if ( ! empty( $date_params ) ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,WordPress.DB.PreparedSQL.NotPrepared,PluginCheck.Security.DirectDB.UnescapedDBParameter -- $sql built above with bind-only placeholders; $date_params holds the values prepare() binds. Live admin analytics — caching would mask near-real-time data.
			$results = $wpdb->get_results( $wpdb->prepare( $sql, $date_params ), ARRAY_A );
		} else {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,WordPress.DB.PreparedSQL.NotPrepared,PluginCheck.Security.DirectDB.UnescapedDBParameter -- $sql produced above with no user input ($date_clause empty in this branch). Live admin analytics.
			$results = $wpdb->get_results( $sql, ARRAY_A );
		}

		$total_views = 0;
		$data        = array();

		if ( is_array( $results ) ) {
			foreach ( $results as $row ) {
				$views        = absint( $row['views'] );
				$total_views += $views;
				// Vue chart parses dates with moment('DD-MM-YYYY') format.
				$formatted_date = gmdate( 'd-m-Y', strtotime( $row['date'] ) );
				$data[]         = array(
					'date'          => $formatted_date,
					'views'         => $views,
					'overage_views' => 0,
				);
			}
		}

		return array(
			'total_views' => $total_views,
			'data'        => $data,
		);
	}

	/**
	 * Get banner interaction statistics for the last N days.
	 *
	 * @param int         $days Number of days to look back. Default 30.
	 * @param string|null $from Start date (Y-m-d).
	 * @param string|null $to   End date (Y-m-d), inclusive.
	 * @return array
	 */
	public function get_banner_stats( $days = 30, $from = null, $to = null ) {
		global $wpdb;

		$table = $this->get_table_name();
		list( $date_clause, $date_params ) = $this->build_date_clause( $days, $from, $to );

		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,PluginCheck.Security.DirectDB.UnescapedDBParameter -- $table is plugin-prefix; $date_clause is built by build_date_clause() with bind-only placeholders.
		$sql = "SELECT event_type, COUNT(*) as count
			FROM {$table}
			WHERE event_type LIKE 'banner%%' {$date_clause}
			GROUP BY event_type";

		if ( ! empty( $date_params ) ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,WordPress.DB.PreparedSQL.NotPrepared,PluginCheck.Security.DirectDB.UnescapedDBParameter -- $sql with bind-only placeholders; $date_params bound by prepare(). Live admin analytics.
			$results = $wpdb->get_results( $wpdb->prepare( $sql, $date_params ), ARRAY_A );
		} else {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,WordPress.DB.PreparedSQL.NotPrepared,PluginCheck.Security.DirectDB.UnescapedDBParameter -- $sql with no user input ($date_clause empty). Live admin analytics.
			$results = $wpdb->get_results( $sql, ARRAY_A );
		}

		$stats = array(
			'banner_view'     => 0,
			'banner_accept'   => 0,
			'banner_reject'   => 0,
			'banner_settings' => 0,
		);

		if ( is_array( $results ) ) {
			foreach ( $results as $row ) {
				$type = sanitize_text_field( $row['event_type'] );
				if ( isset( $stats[ $type ] ) ) {
					$stats[ $type ] = absint( $row['count'] );
				}
			}
		}

		return $stats;
	}

	/**
	 * Get daily banner interaction trend for charts.
	 *
	 * @param int $days Number of days to look back. Default 30.
	 * @return array
	 */
	public function get_banner_daily_trend( $days = 30 ) {
		global $wpdb;

		$table   = $this->get_table_name();
		$days    = absint( $days );
		$cutoff  = gmdate( 'Y-m-d', strtotime( "-{$days} days" ) );

		// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,WordPress.DB.PreparedSQL.InterpolatedNotPrepared,PluginCheck.Security.DirectDB.UnescapedDBParameter -- $table is plugin-prefix; $cutoff is bound via prepare(%s). Live admin analytics — caching would mask near-real-time data.
		$results = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT DATE(created_at) as date, event_type, COUNT(*) as count
				FROM {$table}
				WHERE created_at >= %s
				GROUP BY DATE(created_at), event_type
				ORDER BY date ASC",
				$cutoff
			),
			ARRAY_A
		);
		// phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,WordPress.DB.PreparedSQL.InterpolatedNotPrepared,PluginCheck.Security.DirectDB.UnescapedDBParameter

		$daily = array();
		if ( is_array( $results ) ) {
			foreach ( $results as $row ) {
				$date  = $row['date'];
				$type  = sanitize_text_field( $row['event_type'] );
				$count = absint( $row['count'] );
				if ( ! isset( $daily[ $date ] ) ) {
					$daily[ $date ] = array(
						'date'            => $date,
						'pageview'        => 0,
						'banner_view'     => 0,
						'banner_accept'   => 0,
						'banner_reject'   => 0,
						'banner_settings' => 0,
					);
				}
				if ( isset( $daily[ $date ][ $type ] ) ) {
					$daily[ $date ][ $type ] = $count;
				}
			}
		}

		return array_values( $daily );
	}

	/**
	 * Cleanup old pageview records beyond a given retention period.
	 *
	 * @param int $months Number of months to retain. Default 6.
	 * @return int Number of rows deleted.
	 */
	public function cleanup_old_records( $months = 6 ) {
		global $wpdb;

		$table    = $this->get_table_name();
		$months   = absint( $months );
		// On the clock created_at is on: record_event() writes
		// current_time( 'mysql' ), site time, as cleanup_old_logs() corrects.
		$cutoff   = gmdate( 'Y-m-d H:i:s', strtotime( "-{$months} months", strtotime( current_time( 'mysql' ) ) ) );

		// Batched DELETE — same rationale as ConsentLogs::cleanup_old_logs():
		// the first purge on a long-lived install can match a huge row count,
		// and one unbounded DELETE means a long InnoDB lock.
		// Select-then-delete, for the same reason as ConsentLogs: `DELETE … LIMIT`
		// is a MySQL extension that SQLite rejects, which turned every batch into
		// a failure and retention into a permanent no-op on those installs.
		//
		// Batch size and per-run cap are filterable, and share the filter names
		// with ConsentLogs::cleanup_old_logs() on purpose: they answer the same
		// question about the same host ("how much DB work may one retention cron
		// run do here?"), and splitting them would make an admin tune one purge
		// and silently leave the other on the defaults. See that method for why
		// the clamps are load-bearing rather than decorative.
		$batch_size = (int) apply_filters( 'faz_retention_batch_size', 1000 );
		$batch_size = max( 100, min( 10000, $batch_size ) );
		$max_rows   = (int) apply_filters( 'faz_retention_max_rows', 200000 );
		$max_rows   = max( $batch_size, min( 10000000, $max_rows ) );

		$deleted = 0;
		do {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,WordPress.DB.PreparedSQL.InterpolatedNotPrepared,PluginCheck.Security.DirectDB.UnescapedDBParameter -- $table is plugin-prefix; $cutoff is bound via prepare(%s). Retention read — caching irrelevant.
			// Unordered on purpose. The filter is on created_at and the only index
			// that helps is idx_created_at, which does not cover an ORDER BY on the
			// primary key — so asking for one made the database read and sort the
			// whole expired set before applying LIMIT, on exactly the tables where
			// that set is largest. Deletion needs the ids, not an order, and
			// progress is guaranteed because every id read is then deleted.
			$ids = $wpdb->get_col(
				$wpdb->prepare(
					"SELECT id FROM {$table} WHERE created_at < %s LIMIT %d", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
					$cutoff,
					// The remaining budget, not the batch size. The cap used to be
					// checked only in the loop condition, so the LAST batch always
					// read a full batch and could overshoot by up to batch_size - 1
					// rows — a cap that is exceeded on every run it applies to is
					// not a cap.
					min( $batch_size, max( 0, $max_rows - $deleted ) )
				)
			);
			// An empty result means both "failed" and "nothing matched", so the
			// two are separated explicitly — conflating them is the original bug.
			if ( '' !== $wpdb->last_error ) {
				error_log( 'FAZ: pageview retention SELECT failed: ' . $wpdb->last_error ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log -- silent failure would let the table grow without bound.
				break;
			}
			// Kept as decimal STRINGS, never absint()/%d. On 32-bit PHP both truncate
			// at 2147483647, so a row with a larger id would be rewritten to that
			// value — and if a row with THAT id exists, the DELETE removes somebody
			// else's record. The column is BIGINT precisely because the id can
			// exceed the platform integer, so the id must never travel through one.
			$ids = array_values( array_filter( array_map( 'strval', (array) $ids ), static function ( $id ) {
				return '' !== $id && ctype_digit( $id ) && '0' !== $id;
			} ) );
			if ( empty( $ids ) ) {
				break;
			}

			$placeholders = implode( ',', array_fill( 0, count( $ids ), '%s' ) );
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,WordPress.DB.PreparedSQL.InterpolatedNotPrepared,PluginCheck.Security.DirectDB.UnescapedDBParameter -- $table is plugin-prefix; ids are bound via prepare(%s) as decimal strings. DELETE write — caching irrelevant.
			$batch = $wpdb->query(
				$wpdb->prepare(
					"DELETE FROM {$table} WHERE id IN ({$placeholders})", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
					$ids
				)
			);
			// See ConsentLogs::cleanup_old_logs(): (int) false is 0, so an error
			// is otherwise indistinguishable from "nothing left to purge" and the
			// table keeps growing silently.
			if ( false === $batch ) {
				error_log( 'FAZ: pageview retention DELETE failed: ' . $wpdb->last_error ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log -- silent failure would let the table grow without bound.
				break;
			}
			$deleted += (int) $batch;
			// Loop on what was READ, not on what the DELETE reported: a row
			// removed concurrently makes those differ, and stopping on the
			// smaller number leaves expired rows behind.
		} while ( count( $ids ) === $batch_size && $deleted < $max_rows );

		// Stopped by the cap, not by running out of expired rows. One run a day
		// at the default cap removes 200000 rows, and one address may insert
		// five a second (432000 a day), so a purge that only ever ran daily
		// could fall behind for good. The rest is resumed by a one-off event a
		// few minutes later, each run still bounded by the same cap, until a
		// run ends below it.
		if ( $deleted >= $max_rows ) {
			self::schedule_retention_continuation();
		}

		return (int) $deleted;
	}

	/**
	 * Schedule the next slice of a purge that stopped at its cap.
	 *
	 * @since 1.39.1
	 * @return void
	 */
	private static function schedule_retention_continuation() {
		if ( ! function_exists( 'wp_schedule_single_event' ) || wp_next_scheduled( self::RETENTION_CONTINUE_HOOK ) ) {
			return;
		}
		wp_schedule_single_event( time() + 15 * 60, self::RETENTION_CONTINUE_HOOK );
	}

	/**
	 * Cron callback: resume the pageview retention purge.
	 *
	 * Reads the retention setting again instead of carrying the one the first
	 * slice ran with, so an administrator who turned the purge off (0) or
	 * lengthened the window in the meantime is obeyed by the next slice.
	 *
	 * @since 1.39.1
	 * @return void
	 */
	public static function continue_retention() {
		$settings = get_option( 'faz_settings' );
		$months   = isset( $settings['pageviews']['retention'] ) ? (int) $settings['pageviews']['retention'] : 6;
		$months   = (int) apply_filters( 'faz_pageviews_retention_months', $months );
		if ( $months > 0 ) {
			self::get_instance()->cleanup_old_records( $months );
		}
	}
}
