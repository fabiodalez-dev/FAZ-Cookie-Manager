<?php
/**
 * A scan records its trigger on an existing row without undoing an edit made
 * while the import was running (#418 review).
 *
 * save_cookies() reads the whole catalogue once and then works through the
 * observations. The trigger used to be written with update_item(), which puts
 * back every column from that first read: a category, a description or a review
 * saved from the Cookies page in the meantime was lost. Now only the trigger is
 * written, compare-and-set on the meta column.
 *
 * Scanner Controller, Cookie_Controller, Cookie, Store and Base_Controller are
 * the real classes. $wpdb is a one-table double that runs the statements used
 * here and lets a test act as the administrator between any two of them.
 *
 * Run: php tests/unit/test-scan-trigger-concurrency-php.php
 */

namespace FazCookie\Includes {
	class Cookie_Definitions {
		public static function get_instance() { return new self(); }
		public function lookup( $name ) { return false; }
	}
	class Known_Providers {
		public static function get_cookie_map() { return array(); }
		public static function get_all() { return array(); }
	}
}

namespace FazCookie\Admin\Modules\Scanner\Includes {
	class Scanner_Logger {
		public static function get_instance() { return new self(); }
		public function log( $message, $context = null ) {}
	}
	class Cookie_Database {
		public static function lookup( $name ) { return null; }
	}
}

namespace FazCookie\Admin\Modules\Cookies\Includes {
	class Category_Controller {
		public static function get_instance() { return new self(); }
		public function get_items() { return array( (object) array( 'slug' => 'uncategorized', 'category_id' => 7 ) ); }
		public function delete_cache() {}
	}
}

namespace {
	error_reporting( E_ALL & ~E_DEPRECATED );
	define( 'ABSPATH', __DIR__ . '/' );
	define( 'ARRAY_A', 'ARRAY_A' );
	define( 'HOUR_IN_SECONDS', 3600 );
	define( 'MINUTE_IN_SECONDS', 60 );

	$GLOBALS['actions'] = array();
	$GLOBALS['cache']   = array();
	function do_action( $hook, ...$args ) { $GLOBALS['actions'][] = $hook; }
	function apply_filters( $hook, $value, ...$args ) { return $value; }
	function add_action( ...$a ) {}
	function add_filter( ...$a ) {}
	function wp_cache_get( $key, $group = '' ) { return isset( $GLOBALS['cache'][ "$group|$key" ] ) ? $GLOBALS['cache'][ "$group|$key" ] : false; }
	function wp_cache_set( $key, $data, $group = '', $ttl = 0 ) { $GLOBALS['cache'][ "$group|$key" ] = $data; return true; }
	function wp_cache_delete( $key, $group = '' ) { unset( $GLOBALS['cache'][ "$group|$key" ] ); return true; }
	function is_wp_error( $thing ) { return false; }
	function get_transient( $key ) { return false; }
	function set_transient( $key, $value, $ttl = 0 ) { return true; }
	function delete_transient( $key ) { return true; }
	function get_option( $k, $d = false ) { return $d; }
	function update_option( $k, $v, $a = null ) { return true; }
	function delete_option( $k ) { return true; }
	function sanitize_text_field( $v ) { return is_scalar( $v ) ? trim( strip_tags( (string) $v ) ) : ''; }
	function sanitize_textarea_field( $v ) { return is_scalar( $v ) ? trim( strip_tags( (string) $v ) ) : ''; }
	function sanitize_title( $v ) { return strtolower( preg_replace( '/[^a-z0-9_-]+/i', '-', (string) $v ) ); }
	function sanitize_key( $v ) { return preg_replace( '/[^a-z0-9_-]/', '', strtolower( (string) $v ) ); }
	function wp_parse_args( $args, $defaults = array() ) { return array_merge( $defaults, (array) $args ); }
	function absint( $v ) { return abs( (int) $v ); }
	function wp_json_encode( $v ) { return json_encode( $v ); }
	function wp_kses_post( $v ) { return (string) $v; }
	function wp_filter_post_kses( $v ) { return (string) $v; }
	function current_time( $type, $gmt = 0 ) { return '2026-12-08 12:00:00'; }
	function faz_default_language() { return 'en'; }
	function faz_selected_languages( $language = '' ) { return array( 'en' ); }
	function faz_is_admin_request() { return false; }
	function faz_is_admin_page() { return false; }

	/** One table, the statements an import runs on it, and a hook before each. */
	class Trigger_WPDB {
		public $prefix     = 'wp_';
		public $options    = 'wp_options';
		public $last_error = '';
		public $rows       = array();
		/** Called once, after the import has read the catalogue. */
		public $after_catalogue_read = null;
		/** Called before every write, with the number of the write. */
		public $before_write = null;
		public $writes       = 0;
		public $fail         = '';

		public function prepare( $query, ...$args ) { return array( $query, $args ); }
		public function esc_like( $s ) { return $s; }
		public function has_cap( $c ) { return false; }
		public function get_charset_collate() { return ''; }
		public function get_var( $q ) { return $this->prefix . 'faz_cookies'; }
		public function get_col( $q ) { return array(); }
		public function get_results( $q, $output = 'OBJECT' ) {
			if ( ! is_string( $q ) || false === strpos( $q, 'wp_faz_cookies' ) ) {
				return array(); // Cache housekeeping on the options table.
			}
			$snapshot = array();
			foreach ( $this->rows as $row ) {
				$snapshot[] = clone $row;
			}
			$hook = $this->after_catalogue_read;
			$this->after_catalogue_read = null;
			if ( $hook ) {
				$hook( $this );
			}
			return $snapshot;
		}
		public function get_row( $prepared ) {
			$this->last_error = 'read' === $this->fail ? 'Lost connection to MySQL server during query' : '';
			$id = $prepared[1][0];
			return '' === $this->last_error && isset( $this->rows[ $id ] ) ? (object) array( 'meta' => $this->rows[ $id ]->meta ) : null;
		}
		private function about_to_write() {
			++$this->writes;
			if ( $this->before_write ) {
				call_user_func( $this->before_write, $this, $this->writes );
			}
			$this->last_error = 'write' === $this->fail ? 'Lock wait timeout exceeded' : '';
			return '' === $this->last_error;
		}
		public function query( $prepared ) {
			if ( ! $this->about_to_write() ) {
				return false;
			}
			list( $sql, $args ) = $prepared;
			list( $meta, $date, $id ) = $args;
			if ( ! isset( $this->rows[ $id ] ) ) {
				return 0;
			}
			$held = $this->rows[ $id ]->meta;
			if ( false !== strpos( $sql, '`meta` IS NULL' ) ) {
				$matches = null === $held;
			} elseif ( false !== strpos( $sql, 'CAST(`meta` AS BINARY) = CAST(%s AS BINARY)' ) ) {
				$matches = $held === $args[3];
			} elseif ( false !== strpos( $sql, '`meta` = %s AND' ) || false !== strpos( $sql, 'AND `meta` = %s' ) ) {
				// What the column's collation calls equal.
				$matches = null !== $held && strtolower( rtrim( $held, ' ' ) ) === strtolower( rtrim( $args[3], ' ' ) );
			} else {
				$matches = true; // No condition on meta: last writer wins.
			}
			if ( ! $matches ) {
				return 0;
			}
			$this->rows[ $id ]->meta          = $meta;
			$this->rows[ $id ]->date_modified = $date;
			return 1;
		}
		public function update( $table, $data, $where, $format = array() ) {
			if ( ! $this->about_to_write() ) {
				return false;
			}
			$id = $where['cookie_id'];
			if ( ! isset( $this->rows[ $id ] ) ) {
				return 0;
			}
			foreach ( $data as $column => $value ) {
				$this->rows[ $id ]->$column = $value;
			}
			return 1;
		}
	}

	$root = dirname( __DIR__, 2 );
	require_once $root . '/includes/class-cache.php';
	require_once $root . '/includes/class-formatting.php';
	require_once $root . '/includes/class-store.php';
	require_once $root . '/includes/class-base-controller.php';
	require_once $root . '/admin/modules/cookies/includes/class-cookie.php';
	require_once $root . '/admin/modules/cookies/includes/class-cookie-controller.php';
	require_once $root . '/admin/modules/scanner/includes/class-controller.php';

	use FazCookie\Admin\Modules\Scanner\Includes\Controller;

	$run  = 0;
	$fail = 0;
	function tc_ok( $condition, $label ) {
		global $run, $fail;
		++$run;
		if ( $condition ) {
			echo "PASS: {$label}\n";
			return;
		}
		++$fail;
		echo "FAIL: {$label}\n";
	}

	const SCRIPT = "gtag('event', 'x', { v: '100%' }); // a/b \"quoted\" è";

	/** Row 5 of the catalogue as the table stores it, with $meta as raw column value. */
	function tc_start( $meta ) {
		global $wpdb;
		$wpdb       = new Trigger_WPDB();
		$wpdb->rows = array(
			5 => (object) array(
				'cookie_id' => 5, 'name' => '_seen', 'slug' => '_seen', 'description' => '{"en":"Old text"}', 'duration' => '{"en":"session"}',
				'domain' => 'example.test', 'category' => 7, 'type' => 1, 'discovered' => 1, 'url_pattern' => '', 'meta' => $meta,
				'date_created' => '2026-01-01 00:00:00', 'date_modified' => '2026-01-01 00:00:00',
			),
		);
		$GLOBALS['actions'] = array();
		$GLOBALS['cache']   = array();
		return $wpdb;
	}
	/** Import one observation of it; returns the exception message, or ''. */
	function tc_import( $trigger, $extra = array() ) {
		try {
			( new Controller() )->save_cookies( array( array_merge( array( 'name' => '_seen', 'trigger' => $trigger ), $extra ) ) );
		} catch ( \RuntimeException $e ) {
			return $e->getMessage();
		}
		return '';
	}
	function tc_meta( $db ) { return json_decode( (string) $db->rows[5]->meta, true ); }
	/** What the Cookies page saves: a new category and text, and the review stamp. */
	function tc_admin_saves( $db ) {
		$row              = $db->rows[5];
		$meta             = json_decode( (string) $row->meta, true );
		$meta['last_reviewed'] = '2026-12-08 11:59:59';
		$row->category    = 3;
		$row->description = '{"en":"Reviewed text"}';
		$row->meta        = json_encode( $meta );
	}
	function tc_edit_kept( $db ) {
		$meta = tc_meta( $db );
		return 3 === $db->rows[5]->category && '{"en":"Reviewed text"}' === $db->rows[5]->description
			&& isset( $meta['last_reviewed'] ) && '2026-12-08 11:59:59' === $meta['last_reviewed'] && SCRIPT === $meta['opt_in_script'];
	}
	$late = json_encode( array( 'opt_in_script' => SCRIPT, 'trigger' => 'after_load' ) );

	echo "== nothing else is going on ==\n";
	$db     = tc_start( $late );
	$before = clone $db->rows[5];
	tc_ok( '' === tc_import( 'load' ) && 'load' === tc_meta( $db )['trigger'], 'an after_load row seen on load becomes a load row' );
	$same = true;
	foreach ( get_object_vars( $before ) as $column => $value ) {
		$same = $same && ( in_array( $column, array( 'meta', 'date_modified' ), true ) || $value === $db->rows[5]->$column );
	}
	tc_ok( $same && SCRIPT === tc_meta( $db )['opt_in_script'], 'no other column changes and the rest of meta is kept as it was' );
	tc_ok( '2026-12-08 12:00:00' === $db->rows[5]->date_modified, 'date_modified moves, as for any update' );
	tc_ok( array() === $GLOBALS['actions'], 'an import does not announce a trigger: the listeners purge the whole site, once per row of the first scan' );

	$db = tc_start( $late );
	\FazCookie\Admin\Modules\Cookies\Includes\Cookie_Controller::get_instance()->advance_scan_trigger( 5, 'cookie', 'load' );
	tc_ok( 'load' === tc_meta( $db )['trigger'] && array( 'faz_after_update_cookie' ) === $GLOBALS['actions'], 'control: outside an import the same write is announced once' );

	$db = tc_start( json_encode( array( 'trigger' => 'load' ) ) );
	tc_import( 'after_load' );
	tc_ok( 0 === $db->writes && 'load' === tc_meta( $db )['trigger'], 'a load row is not even written' );
	$db = tc_start( $late );
	tc_import( 'load', array( 'storage' => 'local' ) );
	tc_ok( 0 === $db->writes, 'nor is a cookie row by a storage key of the same name' );

	echo "\n== the administrator saves the row during the import ==\n";
	$db = tc_start( $late );
	$db->after_catalogue_read = 'tc_admin_saves';
	tc_ok( '' === tc_import( 'load' ) && tc_edit_kept( $db ), 'an edit made after the import read the catalogue keeps its category, text and review' );
	tc_ok( 'load' === tc_meta( $db )['trigger'], 'and the row still gets its trigger' );

	$db = tc_start( $late );
	$db->before_write = static function ( $db, $n ) {
		if ( 1 === $n ) {
			tc_admin_saves( $db );
		}
	};
	tc_ok( '' === tc_import( 'load' ) && tc_edit_kept( $db ), 'an edit made right before the write is kept too' );
	tc_ok( 2 === $db->writes && 'load' === tc_meta( $db )['trigger'], 'the write is tried again on the new value' );

	$db = tc_start( json_encode( array( 'opt_in_script' => SCRIPT ) ) );
	$db->before_write = static function ( $db, $n ) {
		if ( 1 === $n ) {
			$db->rows[5]->meta = json_encode( array( 'opt_in_script' => SCRIPT, 'trigger' => 'load' ) );
		}
	};
	tc_import( 'after_load' );
	tc_ok( 'load' === tc_meta( $db )['trigger'], 'a load another import records meanwhile is not turned back into after_load' );

	// Equal under the column's collation, different text.
	$noted = json_encode( array( 'note' => 'keep me', 'trigger' => 'after_load' ) );
	foreach ( array( 'letter case' => str_replace( 'keep me', 'Keep ME', $noted ), 'a trailing space' => $noted . ' ' ) as $what => $edited ) {
		$db   = tc_start( $noted );
		$seen = array();
		$db->before_write = static function ( $db, $n ) use ( $edited, &$seen ) {
			if ( 1 === $n ) {
				$db->rows[5]->meta = $edited;
			} else {
				$seen[] = $db->rows[5]->meta;
			}
		};
		tc_import( 'load' );
		tc_ok( array( $edited ) === $seen && 'load' === tc_meta( $db )['trigger'], "an edit that differs only by {$what} is not taken for the value read" );
	}

	$db = tc_start( $late );
	$db->before_write = static function ( $db, $n ) {
		$db->rows[5]->meta = json_encode( array( 'opt_in_script' => SCRIPT, 'trigger' => 'after_load', 'last_reviewed' => 'save ' . $n ) );
	};
	tc_ok( '' === tc_import( 'load' ), 'a row that changes at every attempt does not fail the import' );
	tc_ok( 3 === $db->writes && 'save 3' === tc_meta( $db )['last_reviewed'] && 'after_load' === tc_meta( $db )['trigger'], 'after three attempts it is left as the administrator saved it' );
	tc_ok( array() === $GLOBALS['actions'], 'and no update is announced' );

	$db = tc_start( $late );
	$db->after_catalogue_read = static function ( $db ) { $db->rows = array(); };
	tc_ok( '' === tc_import( 'load' ) && array() === $db->rows, 'a row deleted during the import is neither an error nor brought back' );

	echo "\n== what the meta column can hold ==\n";
	foreach ( array( 'NULL' => null, 'an empty string' => '', 'an empty list' => '[]', 'an empty object' => '{}' ) as $what => $stored ) {
		$db = tc_start( $stored );
		tc_ok( '' === tc_import( 'after_load' ) && '{"trigger":"after_load"}' === $db->rows[5]->meta, "{$what}: the row gets its first trigger" );
	}
	$db = tc_start( null );
	$db->before_write = static function ( $db, $n ) {
		if ( 1 === $n ) {
			$db->rows[5]->meta = '{"last_reviewed":"2026-12-08 11:59:59"}';
		}
	};
	tc_import( 'load' );
	tc_ok( array( 'last_reviewed' => '2026-12-08 11:59:59', 'trigger' => 'load' ) === tc_meta( $db ), 'NULL that is filled meanwhile is not overwritten' );
	$db = tc_start( '{"opt_in_script":"cut off' );
	tc_ok( '' === tc_import( 'load' ) && '{"opt_in_script":"cut off' === $db->rows[5]->meta, 'unreadable JSON is left alone' );

	echo "\n== a database error is still an error ==\n";
	foreach ( array( 'read', 'write' ) as $step ) {
		$db       = tc_start( $late );
		$db->fail = $step;
		tc_ok( false !== strpos( tc_import( 'load' ), 'cookie row 5' ), "a failed {$step} fails the import, naming the row" );
		tc_ok( $late === $db->rows[5]->meta && array() === $GLOBALS['actions'], "the row is untouched after the failed {$step}" );
	}

	echo "\nTests: {$run}, failed: {$fail}\n";
	exit( $fail ? 1 : 0 );
}
