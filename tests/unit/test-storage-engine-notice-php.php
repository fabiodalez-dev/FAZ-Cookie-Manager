<?php
/**
 * Standalone unit tests — a table the upgrade could not convert to InnoDB is
 * said out loud in the admin.
 *
 * Subsystem: storage-engine-notice-php
 *
 * Banner creates, bulk saves, the setup wizard and the settings import rely
 * on transactions. On a table that stayed on MyISAM a ROLLBACK undoes
 * nothing, and the plugin keeps writing there on purpose. The activator
 * recorded the failed conversion in `faz_innodb_migration_pending`, but only
 * the PHP error log said it. Admin::storage_engine_notice() now shows it on
 * the plugin's screens. It reads the engine of all three tables each time,
 * record or no record (a table moved to MyISAM later, or one the activator
 * could not read, has no record), and clears the record once the tables are
 * converted.
 *
 * Run from project root:
 *   php tests/unit/test-storage-engine-notice-php.php
 *
 * @package FazCookie\Tests\Unit
 */

namespace FazCookie\Includes {
	class Store {}
}

namespace {
	if ( ! defined( 'ABSPATH' ) ) {
		define( 'ABSPATH', __DIR__ . '/' );
	}
	$GLOBALS['sen_options'] = array();
	$GLOBALS['sen_is_faz']  = true;
	$GLOBALS['sen_can']     = true;

	function get_option( $name, $default = false ) {
		return array_key_exists( $name, $GLOBALS['sen_options'] ) ? $GLOBALS['sen_options'][ $name ] : $default;
	}
	function update_option( $name, $value, $autoload = null ) {
		$GLOBALS['sen_options'][ $name ] = $value;
		return true;
	}
	function delete_option( $name ) {
		unset( $GLOBALS['sen_options'][ $name ] );
		return true;
	}
	function faz_is_admin_page() {
		return $GLOBALS['sen_is_faz'];
	}
	function current_user_can( $capability ) {
		return $GLOBALS['sen_can'] && 'manage_options' === $capability;
	}
	function esc_html( $text ) {
		return htmlspecialchars( (string) $text, ENT_QUOTES, 'UTF-8' );
	}
	function esc_html__( $text, $domain = 'default' ) {
		return htmlspecialchars( $text, ENT_QUOTES, 'UTF-8' );
	}
	function __( $text, $domain = 'default' ) {
		return $text;
	}
	function apply_filters( $tag, $value ) {
		return $value;
	}

	/** Answers the engine of each table and counts the questions. */
	class Sen_Wpdb {
		public $prefix  = 'wp_';
		public $engines = array();
		public $asked   = array();
		public function prepare( $query, ...$args ) {
			return array( $query, $args );
		}
		public $queries = 0;
		public $fail    = false;
		public function get_results( $prepared ) {
			$this->queries++;
			if ( $this->fail ) {
				return null;
			}
			$rows = array();
			foreach ( $prepared[1] as $table ) {
				$this->asked[] = $table;
				if ( array_key_exists( $table, $this->engines ) ) {
					$rows[] = (object) array(
						'table_name'   => $table,
						'table_engine' => $this->engines[ $table ],
					);
				}
			}
			return $rows;
		}
	}
	$GLOBALS['wpdb'] = new Sen_Wpdb();

	require_once dirname( __DIR__, 2 ) . '/includes/class-formatting.php';
	require_once dirname( __DIR__, 2 ) . '/admin/modules/settings/includes/class-settings.php';
	require_once dirname( __DIR__, 2 ) . '/frontend/class-frontend.php';
	require_once dirname( __DIR__, 2 ) . '/admin/class-admin.php';

	use FazCookie\Admin\Admin;

	$tests_run = $tests_failed = 0;
	function sen_ok( $cond, $label ) {
		global $tests_run, $tests_failed;
		$tests_run++;
		if ( $cond ) {
			echo "  \033[32m✓\033[0m $label\n";
		} else {
			$tests_failed++;
			echo "  \033[31m✗\033[0m $label\n";
		}
	}

	$admin = ( new ReflectionClass( Admin::class ) )->newInstanceWithoutConstructor();
	function sen_render( $admin, $pending, array $engines ) {
		if ( null === $pending ) {
			unset( $GLOBALS['sen_options']['faz_innodb_migration_pending'] );
		} else {
			$GLOBALS['sen_options']['faz_innodb_migration_pending'] = $pending;
		}
		$GLOBALS['wpdb']->engines = $engines;
		$GLOBALS['wpdb']->asked   = array();
		$GLOBALS['wpdb']->queries = 0;
		ob_start();
		$admin->storage_engine_notice();
		return (string) ob_get_clean();
	}
	function sen_pending() {
		return array_key_exists( 'faz_innodb_migration_pending', $GLOBALS['sen_options'] )
			? $GLOBALS['sen_options']['faz_innodb_migration_pending'] : null;
	}

	echo "\n\033[1mA table that is not on InnoDB: admin notice\033[0m\n\n";

	$all_innodb = array( 'wp_faz_banners' => 'InnoDB', 'wp_faz_cookies' => 'InnoDB', 'wp_faz_cookie_categories' => 'InnoDB' );
	$three      = array( 'wp_faz_banners', 'wp_faz_cookies', 'wp_faz_cookie_categories' );

	$html = sen_render( $admin, null, $all_innodb );
	sen_ok( '' === $html, 'no record and every table on InnoDB: no notice' );
	sen_ok( $three === $GLOBALS['wpdb']->asked && 1 === $GLOBALS['wpdb']->queries, '... after one query that asks for the three tables' );
	sen_ok( null === sen_pending(), '... and no record is written' );

	// The case the record alone missed: nothing recorded, table not on InnoDB.
	$html = sen_render( $admin, null, array( 'wp_faz_cookies' => 'MyISAM' ) + $all_innodb );
	sen_ok(
		false !== strpos( $html, 'are not on InnoDB: wp_faz_cookies.' ) && false !== strpos( $html, '<code>ALTER TABLE `wp_faz_cookies` ENGINE=InnoDB;</code>' ),
		'no record, a table moved to MyISAM after the upgrade: the notice names it'
	);
	sen_ok( false === strpos( $html, 'wp_faz_banners' ), '... and only it' );
	sen_ok( null === sen_pending(), '... and the record is left alone (it only ever shrinks)' );

	$html = sen_render( $admin, array(), array( 'wp_faz_banners' => 'Aria' ) + $all_innodb );
	sen_ok( false !== strpos( $html, 'wp_faz_banners' ), 'an empty record does not hide a table on another engine' );

	$html = sen_render( $admin, null, array() );
	sen_ok( '' === $html, 'no record and an engine the server does not report: no notice (no evidence of MyISAM)' );

	$GLOBALS['wpdb']->fail = true;
	$html                  = sen_render( $admin, null, $all_innodb );
	sen_ok( '' === $html, 'no record and the metadata query fails: no notice' );
	$html = sen_render( $admin, array( 'wp_faz_banners' ), $all_innodb );
	sen_ok(
		false !== strpos( $html, 'wp_faz_banners' ) && array( 'wp_faz_banners' ) === sen_pending(),
		'a table on record and the metadata query fails: the notice and the record stay'
	);
	$GLOBALS['wpdb']->fail = false;

	$html = sen_render( $admin, array( 'wp_faz_banners' ), array( 'wp_faz_banners' => 'MyISAM' ) );
	sen_ok( false !== strpos( $html, 'id="faz-storage-engine-notice"' ), 'a banners table still on MyISAM: the notice is shown' );
	sen_ok( false !== strpos( $html, 'are not on InnoDB: wp_faz_banners.' ), '... names the table' );
	sen_ok( false !== strpos( $html, '<code>ALTER TABLE `wp_faz_banners` ENGINE=InnoDB;</code>' ), '... and gives the statement that converts it' );
	sen_ok( false === strpos( $html, 'is-dismissible' ), '... and cannot be dismissed' );
	sen_ok( array( 'wp_faz_banners' ) === sen_pending(), '... and the record stays' );

	$html = sen_render( $admin, array( 'wp_faz_banners' ), array( 'wp_faz_banners' => 'InnoDB' ) );
	sen_ok( '' === $html, 'the table has been converted since: no notice' );
	sen_ok( null === sen_pending(), '... and the record is cleared' );

	$html = sen_render( $admin, array( 'wp_faz_banners' ), array( 'wp_faz_banners' => 'innodb' ) );
	sen_ok( '' === $html, 'the engine name compares without case' );

	$html = sen_render(
		$admin,
		array( 'wp_faz_banners', 'wp_faz_cookies' ),
		array( 'wp_faz_banners' => 'InnoDB', 'wp_faz_cookies' => 'MyISAM' )
	);
	sen_ok(
		false !== strpos( $html, 'wp_faz_cookies' ) && false === strpos( $html, 'wp_faz_banners' ),
		'two on record, one converted: only the other is named'
	);
	sen_ok( array( 'wp_faz_cookies' ) === sen_pending(), '... and the record keeps only that one' );

	// On record and found are two different lists once the record is not empty.
	$html = sen_render(
		$admin,
		array( 'wp_faz_banners' ),
		array( 'wp_faz_banners' => 'MyISAM', 'wp_faz_cookies' => 'MyISAM', 'wp_faz_cookie_categories' => 'InnoDB' )
	);
	sen_ok(
		false !== strpos( $html, 'are not on InnoDB: wp_faz_banners, wp_faz_cookies.' ),
		'one on record, a second found on MyISAM: the notice names both'
	);
	sen_ok( array( 'wp_faz_banners' ) === sen_pending(), '... and the record keeps only the one it had' );

	$html = sen_render( $admin, array( 'wp_faz_banners' ), array() );
	sen_ok(
		false !== strpos( $html, 'wp_faz_banners' ) && array( 'wp_faz_banners' ) === sen_pending(),
		'an engine the server does not report is not proof of a conversion: the notice stays'
	);

	$html = sen_render( $admin, array( 'wp_posts`; DROP TABLE x; --', '<script>' ), array( 'wp_posts`; DROP TABLE x; --' => 'MyISAM' ) );
	sen_ok( '' === $html && $three === $GLOBALS['wpdb']->asked, 'a record naming anything but the plugin\'s own tables is ignored, unasked and unprinted' );
	sen_ok( null === sen_pending(), '... and cleared' );

	sen_ok( '' === sen_render( $admin, 'corrupt', $all_innodb ), 'a record that is not a list: no notice' );
	sen_ok( null === sen_pending(), '... and it is cleared' );

	$GLOBALS['sen_is_faz'] = false;
	$html                  = sen_render( $admin, array( 'wp_faz_banners' ), array( 'wp_faz_banners' => 'MyISAM' ) );
	sen_ok( '' === $html && array() === $GLOBALS['wpdb']->asked, 'an unrelated admin screen: no notice and no query' );
	$GLOBALS['sen_is_faz'] = true;

	$GLOBALS['sen_can'] = false;
	$html               = sen_render( $admin, array( 'wp_faz_banners' ), array( 'wp_faz_banners' => 'MyISAM' ) );
	sen_ok( '' === $html && array() === $GLOBALS['wpdb']->asked, 'a user who cannot manage options: no notice and no query' );
	$GLOBALS['sen_can'] = true;

	$source = file_get_contents( dirname( __DIR__, 2 ) . '/admin/class-admin.php' );
	sen_ok(
		false !== strpos( $source, "add_action( 'admin_notices', array( \$this, 'storage_engine_notice' ) );" ),
		'the notice is hooked on admin_notices'
	);

	echo "\n" . ( $tests_failed > 0 ? "\033[31m" : "\033[32m" ) . ( $tests_run - $tests_failed ) . "/{$tests_run} passed\033[0m\n";
	exit( $tests_failed > 0 ? 1 : 0 );
}
