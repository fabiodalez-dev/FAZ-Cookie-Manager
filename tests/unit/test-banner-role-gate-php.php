<?php
/**
 * Hide the banner notice from chosen user roles (#240).
 *
 * Three layers:
 *  1. Banner_Role_Gate — the pure decision (which roles, when it applies).
 *  2. Settings::sanitize() — banner_control.hidden_for_roles is a clean list
 *     of role slugs that exist on the site, and defaults to empty.
 *  3. Frontend — the role render is paired with a page-cache veto, is off
 *     under Cache Compatibility Mode and the jurisdiction bootstrap, and is
 *     wired into banner_html() only: never into faz_disable_banner(), which
 *     would also switch blocking off.
 *
 * The WordPress and collaborator stubs are the ones
 * tests/unit/test-cache-compatibility-php.php uses to load the real Frontend.
 *
 * Run: php tests/unit/test-banner-role-gate-php.php
 */

// Buffer everything: headers_sent() must stay false until the test decides
// otherwise, because the cache veto can only be installed before output.
namespace {
	ob_start();
}

namespace FazCookie\Includes {
	class Store {}
	class Geolocation {
		public static $visitorCountry = '';
		// Whether a country source exists. Read by
		// Cache_Compatibility::is_shared_cache_render() — the same predicate
		// the Frontend routing veto asks.
		public static $hasSource = false;
		public static function get_visitor_country() {
			return self::$visitorCountry;
		}
		public static function has_country_source() {
			return self::$hasSource;
		}
	}
	class Known_Providers {
		public static function get_all() {
			return array();
		}
		public static function get_cookie_map() {
			return array();
		}
		public static function get_pattern_map() {
			return array();
		}
	}
}

namespace FazCookie\Frontend\Includes {
	// Stub so the OFF path (which calls Geo_Runtime::is_enabled()) is reachable.
	class Geo_Runtime {
		public static $enabled = false;
		public static function is_enabled() {
			return self::$enabled;
		}
		public static function resolve_for_country( $country ) {
			return null;
		}
	}
}

namespace FazCookie\Admin\Modules\Banners\Includes {
	// Stub so the OFF path (which calls Controller::get_instance()
	// ->has_country_dependent_banners()) is reachable without a DB.
	class Controller {
		public static $countryDependent = false;
		private static $instance        = null;
		public static function get_instance() {
			if ( null === self::$instance ) {
				self::$instance = new self();
			}
			return self::$instance;
		}
		public function has_country_dependent_banners() {
			return self::$countryDependent;
		}
	}
}

namespace FazCookie\Admin\Modules\Cookies\Includes {
	class Category_Controller {
		public static $items = array();
		private static $instance = null;
		public static function get_instance() {
			if ( null === self::$instance ) {
				self::$instance = new self();
			}
			return self::$instance;
		}
		public function get_items() {
			return self::$items;
		}
	}
	class Cookie_Categories {
		private $data;
		public function __construct( $data ) {
			$this->data = (array) $data;
		}
		public function get_slug() {
			return isset( $this->data['slug'] ) ? $this->data['slug'] : '';
		}
	}
}

namespace {

	if ( ! defined( 'ABSPATH' ) ) {
		define( 'ABSPATH', __DIR__ . '/' );
	}
	if ( ! defined( 'HOUR_IN_SECONDS' ) ) {
		define( 'HOUR_IN_SECONDS', 3600 );
	}

	if ( ! function_exists( 'faz_sanitize_bool' ) ) {
		function faz_sanitize_bool( $value ) {
			return filter_var( $value, FILTER_VALIDATE_BOOLEAN );
		}
	}
	if ( ! function_exists( 'wp_strip_all_tags' ) ) {
		function wp_strip_all_tags( $str ) {
			return trim( preg_replace( '/<[^>]*>/', '', (string) $str ) );
		}
	}
	if ( ! function_exists( 'sanitize_text_field' ) ) {
		function sanitize_text_field( $str ) {
			return trim( wp_strip_all_tags( (string) $str ) );
		}
	}
	if ( ! function_exists( 'sanitize_key' ) ) {
		function sanitize_key( $key ) {
			return preg_replace( '/[^a-z0-9_\-]/', '', strtolower( (string) $key ) );
		}
	}
	if ( ! function_exists( 'faz_sanitize_text' ) ) {
		function faz_sanitize_text( $value ) {
			if ( is_array( $value ) ) {
				return array_map( 'faz_sanitize_text', $value );
			}
			return sanitize_text_field( $value );
		}
	}
	if ( ! function_exists( 'apply_filters' ) ) {
		function apply_filters( $tag, $value ) {
			$args = array_slice( func_get_args(), 2 );
			if ( ! empty( $GLOBALS['faz_test_filters'][ $tag ] ) ) {
				foreach ( $GLOBALS['faz_test_filters'][ $tag ] as $callback ) {
					$value = call_user_func_array( $callback, array_merge( array( $value ), $args ) );
				}
			}
			return $value;
		}
	}
	if ( ! function_exists( 'add_filter' ) ) {
		function add_filter( $tag, $callback ) {
			if ( ! isset( $GLOBALS['faz_test_filters'][ $tag ] ) ) {
				$GLOBALS['faz_test_filters'][ $tag ] = array();
			}
			$GLOBALS['faz_test_filters'][ $tag ][] = $callback;
			return true;
		}
	}
	if ( ! function_exists( 'add_action' ) ) {
		function add_action() {
			return true;
		}
	}
	if ( ! function_exists( 'get_option' ) ) {
		function get_option( $name, $default = false ) {
			return isset( $GLOBALS['faz_test_options'][ $name ] ) ? $GLOBALS['faz_test_options'][ $name ] : $default;
		}
	}

	if ( ! class_exists( 'FazTest_WPDB' ) ) {
		class FazTest_WPDB {
			public $prefix = 'wp_';
			public function get_col( $query ) {
				return array();
			}
		}
	}
	$GLOBALS['wpdb'] = new FazTest_WPDB();

	// The one predicate every cache-compat consumer now shares. Required as the
	// REAL file rather than stubbed: a double here would be a second copy of
	// the logic whose whole point is that there is only one.
	require_once dirname( __DIR__, 2 ) . '/includes/class-banner-role-gate.php';
	require_once dirname( __DIR__, 2 ) . '/includes/class-cache-compatibility.php';
	require_once dirname( __DIR__, 2 ) . '/admin/modules/settings/includes/class-settings.php';
	require_once dirname( __DIR__, 2 ) . '/includes/class-i18n-helpers.php';
	require_once dirname( __DIR__, 2 ) . '/frontend/class-frontend.php';
	require_once dirname( __DIR__, 2 ) . '/frontend/class-amp-consent.php';
	require_once dirname( __DIR__, 2 ) . '/frontend/modules/banner-rest/class-banner-rest.php';
	require_once dirname( __DIR__, 2 ) . '/frontend/class-translation-compat.php';

	use FazCookie\Admin\Modules\Settings\Includes\Settings;
	use FazCookie\Includes\Banner_Role_Gate;
	use FazCookie\Frontend\Frontend;

	// --- seams -------------------------------------------------------------
	$GLOBALS['brg_logged_in'] = false;
	$GLOBALS['brg_roles']     = array();
	$GLOBALS['brg_actions']   = array();
	function is_user_logged_in() {
		return $GLOBALS['brg_logged_in'];
	}
	function wp_get_current_user() {
		return (object) array( 'roles' => $GLOBALS['brg_roles'] );
	}
	function current_user_can( $cap ) {
		return $GLOBALS['brg_logged_in'] && in_array( 'administrator', $GLOBALS['brg_roles'], true );
	}
	function wp_verify_nonce( $nonce, $action ) {
		return 'good' === $nonce;
	}
	function wp_unslash( $value ) {
		return $value;
	}
	function do_action( $hook ) {
		$GLOBALS['brg_actions'][] = $hook;
	}
	function faz_is_bot() {
		return false;
	}
	function is_admin() {
		return false;
	}
	function wp_doing_ajax() {
		return false;
	}
	function wp_doing_cron() {
		return false;
	}
	function faz_disable_banner() {
		return false;
	}
	// The production cookie helpers and the real AMP endpoint class: the AMP
	// role rule must give the endpoint's own answer, not a copy of it.
	function faz_get_consent_cookie_value() {
		return isset( $GLOBALS['brg_consent_cookie'] ) ? (string) $GLOBALS['brg_consent_cookie'] : '';
	}
	if ( ! function_exists( 'sanitize_title' ) ) {
		function sanitize_title( $title ) {
			return trim( preg_replace( '/[^a-z0-9_\-]+/', '-', strtolower( (string) $title ) ), '-' );
		}
	}
	if ( ! function_exists( 'absint' ) ) {
		function absint( $value ) {
			return abs( (int) $value );
		}
	}
	if ( ! defined( 'DAY_IN_SECONDS' ) ) {
		define( 'DAY_IN_SECONDS', 86400 );
	}
	if ( ! function_exists( 'wp_hash' ) ) {
		function wp_hash( $data, $scheme = 'auth' ) {
			return hash_hmac( 'md5', (string) $data, 'brg-' . $scheme );
		}
	}
	require_once __DIR__ . '/helpers/load-consent-scope.php';
	require_once dirname( __DIR__, 2 ) . '/frontend/class-amp-consent-rest.php';
	/** The banner an AMP page renders. */
	class Brg_Banner {
		public function get_slug() {
			return 'gdpr';
		}
		public function get_law() {
			return 'gdpr';
		}
		public function get_settings() {
			return array( 'settings' => array( 'consentExpiry' => array( 'value' => 180 ) ) );
		}
	}
	function faz_is_front_end_request() {
		return true;
	}
	/** Frontend whose Store-backed "banner disabled" answer is a constant. */
	class Brg_Frontend extends Frontend {
		protected function is_banner_disabled_by_settings() {
			return false;
		}
	}
	function wp_roles() {
		return (object) array(
			'roles' => array(
				'administrator' => array(),
				'editor'        => array(),
				'shop_manager'  => array(),
				'subscriber'    => array(),
			),
		);
	}

	$pass = 0;
	$fail = 0;
	$out  = array();
	function brg_check( $ok, $label ) {
		global $pass, $fail, $out;
		if ( $ok ) {
			++$pass;
			$out[] = "  ok: {$label}";
		} else {
			++$fail;
			$out[] = "  FAIL: {$label}";
		}
	}
	function brg_settings( $roles, $cache_compat = false ) {
		return array(
			'banner_control' => array(
				'hidden_for_roles'    => $roles,
				'cache_compatibility' => $cache_compat,
			),
		);
	}
	function brg_frontend( array $settings ) {
		$fe = ( new ReflectionClass( Brg_Frontend::class ) )->newInstanceWithoutConstructor();
		$p  = new ReflectionProperty( Frontend::class, 'settings_option_cache' );
		$p->setAccessible( true );
		$p->setValue( $fe, $settings );
		return $fe;
	}
	function brg_call( $fe, $method, ...$args ) {
		$m = new ReflectionMethod( Frontend::class, $method );
		$m->setAccessible( true );
		return $m->invoke( $fe, ...$args );
	}
	function brg_user( $roles ) {
		$GLOBALS['brg_logged_in'] = null !== $roles;
		$GLOBALS['brg_roles']     = null === $roles ? array() : $roles;
		$GLOBALS['brg_actions']   = array();
		unset( $_GET['faz_banner_test'], $_GET['_faz_test_nonce'] );
	}

	$out[] = '== Banner_Role_Gate: the decision ==';
	brg_check( Banner_Role_Gate::applies( brg_settings( array( 'membership.gold' ) ), array( 'membership.gold' ), false ), 'a registered custom role with a dot matches at runtime' );
	brg_check( true === Banner_Role_Gate::applies( brg_settings( array( 'administrator' ) ), array( 'administrator' ), false ), 'a listed role: the notice is withheld' );
	brg_check( false === Banner_Role_Gate::applies( brg_settings( array( 'administrator' ) ), array( 'editor' ), false ), 'another role: shown' );
	brg_check( true === Banner_Role_Gate::applies( brg_settings( array( 'editor', 'shop_manager' ) ), array( 'subscriber', 'shop_manager' ), false ), 'any one of several roles is enough' );
	brg_check( false === Banner_Role_Gate::applies( brg_settings( array( 'administrator' ) ), array(), false ), 'not logged in (no roles): shown' );
	brg_check( false === Banner_Role_Gate::applies( brg_settings( array() ), array( 'administrator' ), false ), 'empty list (the default): shown to everyone' );
	brg_check( false === Banner_Role_Gate::applies( array(), array( 'administrator' ), false ), 'setting absent (an install from before it existed): shown' );
	brg_check( false === Banner_Role_Gate::applies( 'corrupt', array( 'administrator' ), false ), 'a non-array settings option: shown' );
	brg_check( false === Banner_Role_Gate::applies( brg_settings( 'administrator' ), array( 'administrator' ), false ), 'a list stored as a string: shown' );
	brg_check( false === Banner_Role_Gate::applies( brg_settings( array( 'administrator' ) ), array( 'administrator' ), true ), 'an invariant cache mode is active: shown' );
	brg_check( false === Banner_Role_Gate::applies( brg_settings( array( 'Administrator' ) ), array( 'administrator' ), false ), 'slugs compare exactly, as WordPress role keys do' );
	brg_check( false === Banner_Role_Gate::applies( brg_settings( array( '', null, 7, array( 'administrator' ) ) ), array( 'administrator' ), false ), 'junk entries match nobody' );
	brg_check(
		array( 'editor', 'membership.gold' ) === Banner_Role_Gate::clean_roles( array( 'editor', 'membership.gold', '<b>', 5, 'editor' ), array( 'editor', 'membership.gold' ) ),
		'clean_roles keeps unique slugs in order and drops junk without rewriting it'
	);
	brg_check(
		array( 'editor' ) === Banner_Role_Gate::clean_roles( array( 'editor', 'ghost' ), array( 'administrator', 'editor' ) ),
		'clean_roles drops a role the site does not have'
	);
	brg_check( array() === Banner_Role_Gate::clean_roles( 'editor' ), 'clean_roles of a non-array is empty' );

	$out[]    = '';
	$out[]    = '== Settings: banner_control.hidden_for_roles ==';
	$defaults = ( new ReflectionClass( Settings::class ) )->newInstanceWithoutConstructor()->get_defaults();
	brg_check(
		isset( $defaults['banner_control']['hidden_for_roles'] ) && array() === $defaults['banner_control']['hidden_for_roles'],
		'defaults to an empty list, so an update changes nothing'
	);
	brg_check( in_array( 'hidden_for_roles', Settings::get_excludes(), true ), 'is sanitised as a whole list, not key by key' );
	// Only this key's slice of the defaults: sanitising the whole tree needs
	// half of WordPress, and what is under test is this one list.
	$slice    = array( 'banner_control' => array( 'hidden_for_roles' => $defaults['banner_control']['hidden_for_roles'] ) );
	$sanitize = function ( $value ) use ( $slice ) {
		$clean = Settings::sanitize( array( 'banner_control' => array( 'hidden_for_roles' => $value ) ), $slice );
		return $clean['banner_control']['hidden_for_roles'];
	};
	brg_check( array( 'administrator', 'editor' ) === $sanitize( array( 'administrator', 'editor' ) ), 'existing roles are kept' );
	brg_check( array( 'editor' ) === $sanitize( array( 'ghost_role', 'editor', '<script>' ) ), 'unknown roles and markup are dropped' );
	brg_check( array() === $sanitize( 'administrator' ), 'a scalar becomes an empty list' );
	brg_check( array() === $sanitize( true ), 'a boolean (the generic checkbox serialiser) becomes an empty list' );
	$missing = Settings::sanitize( array( 'banner_control' => array() ), $slice );
	brg_check( array() === $missing['banner_control']['hidden_for_roles'], 'a payload without the key gets the empty default' );

	$out[] = '';
	$out[] = '== Frontend: when the render differs ==';
	brg_user( array( 'administrator' ) );
	brg_check( true === brg_call( brg_frontend( brg_settings( array( 'administrator' ) ) ), 'is_role_hidden_render' ), 'logged-in administrator, role listed: the render drops the notice' );
	brg_user( array( 'subscriber' ) );
	brg_check( false === brg_call( brg_frontend( brg_settings( array( 'administrator' ) ) ), 'is_role_hidden_render' ), 'logged-in subscriber: normal render' );
	brg_user( null );
	brg_check( false === brg_call( brg_frontend( brg_settings( array( 'administrator' ) ) ), 'is_role_hidden_render' ), 'anonymous visitor: normal render' );
	brg_user( array( 'administrator' ) );
	brg_check( false === brg_call( brg_frontend( brg_settings( array() ) ), 'is_role_hidden_render' ), 'empty list: normal render' );
	brg_check( false === brg_call( brg_frontend( brg_settings( array( 'administrator' ), true ) ), 'is_role_hidden_render' ), 'Cache Compatibility Mode: normal render for everyone' );
	$_GET['faz_banner_test'] = '1';
	$_GET['_faz_test_nonce'] = 'good';
	brg_check( false === brg_call( brg_frontend( brg_settings( array( 'administrator' ) ) ), 'is_role_hidden_render' ), 'the admin banner test still shows the banner' );
	brg_user( array( 'administrator' ) );

	$out[] = '';
	$out[] = '== Frontend: the role render and the cache veto are one decision ==';
	$fe = brg_frontend( brg_settings( array( 'administrator' ) ) );
	brg_check( false === headers_sent(), '(precondition) nothing has been sent yet' );
	brg_check( true === brg_call( $fe, 'role_suppression_applies' ), 'before output: the notice is withheld' );
	brg_check( in_array( 'litespeed_control_set_nocache', $GLOBALS['brg_actions'], true ), '... and LiteSpeed is told not to cache the page' );
	brg_check( defined( 'DONOTCACHEPAGE' ) && DONOTCACHEPAGE, '... and DONOTCACHEPAGE is defined' );
	$GLOBALS['brg_actions'] = array();
	brg_check( true === brg_call( $fe, 'role_suppression_applies' ) && array() === $GLOBALS['brg_actions'], 'asking again does not send the veto twice' );
	brg_check( false === $fe->flying_press_is_cacheable( true ), 'FlyingPress is told the page is not cacheable' );
	brg_check( false === $fe->flying_press_is_cacheable( false ), 'an exclusion someone else decided stays' );
	brg_user( array( 'subscriber' ) );
	$other = brg_frontend( brg_settings( array( 'administrator' ) ) );
	brg_check( false === brg_call( $other, 'role_suppression_applies' ) && array() === $GLOBALS['brg_actions'], 'a role that is not listed: no veto, the page stays cacheable' );
	brg_user( null );
	$anon = brg_frontend( brg_settings( array( 'administrator' ) ) );
	brg_check( false === brg_call( $anon, 'role_suppression_applies' ) && array() === $GLOBALS['brg_actions'], 'an anonymous visitor: no veto' );

	$out[] = '';
	$out[] = '== AMP: the prompt is withheld until the check endpoint would report a choice ==';
	brg_user( array( 'administrator' ) );
	$amp_fe     = brg_frontend( brg_settings( array( 'administrator' ) ) );
	$amp_banner = new Brg_Banner();
	$amp_scope  = '__scope.banner:gdpr,__scope.law:gdpr,__scope.fp:' . faz_scope_fingerprint( 'gdpr', 'gdpr' );
	$amp_rev    = 'rev:' . faz_get_consent_revision();
	$amp_choice = "consentid:abc,consent:no,action:yes,{$amp_scope},necessary:yes,analytics:no,{$amp_rev}";
	$GLOBALS['brg_consent_cookie'] = '';
	brg_check( true === brg_call( $amp_fe, 'amp_notice_hidden_for_role', $amp_banner ), 'listed role, no stored choice: the AMP prompt is withheld' );
	$GLOBALS['brg_consent_cookie'] = $amp_choice;
	brg_check(
		false !== \FazCookie\Frontend\AMP_Consent_Rest::state_from_cookie( $amp_choice, \FazCookie\Frontend\AMP_Consent_Rest::context_for_banner( $amp_banner ) ),
		'(precondition) the check endpoint reads this record as a choice'
	);
	brg_check( false === brg_call( $amp_fe, 'amp_notice_hidden_for_role', $amp_banner ), 'listed role with a stored choice: the normal AMP markup renders, revisit control included' );
	// What script.js writes when GPC or Do Not Sell acts before anyone answers.
	$GLOBALS['brg_consent_cookie'] = "consentid:abc,consent:no,action:yes,undecided:1,gpc:1,{$amp_scope},necessary:yes,analytics:no,{$amp_rev}";
	brg_check( true === brg_call( $amp_fe, 'amp_notice_hidden_for_role', $amp_banner ), 'a record a signal wrote before anyone answered (action:yes, undecided:1) keeps the prompt withheld' );
	$GLOBALS['brg_consent_cookie'] = str_replace( '__scope.banner:gdpr', '__scope.banner:other', $amp_choice );
	brg_check( true === brg_call( $amp_fe, 'amp_notice_hidden_for_role', $amp_banner ), 'a choice stored for another banner keeps the prompt withheld' );
	$GLOBALS['brg_consent_cookie'] = str_replace( '__scope.law:gdpr', '__scope.law:ccpa', $amp_choice );
	brg_check( true === brg_call( $amp_fe, 'amp_notice_hidden_for_role', $amp_banner ), 'a choice stored under another law keeps the prompt withheld' );
	$GLOBALS['brg_consent_cookie'] = 'consentid:abc,consent:no,action:yes,necessary:yes,analytics:no,' . $amp_rev;
	brg_check( true === brg_call( $amp_fe, 'amp_notice_hidden_for_role', $amp_banner ), 'a record with no scope keys keeps the prompt withheld' );
	$GLOBALS['brg_consent_cookie'] = $amp_choice . ',exp:' . ( time() - 60 );
	brg_check( true === brg_call( $amp_fe, 'amp_notice_hidden_for_role', $amp_banner ), 'an expired choice keeps the prompt withheld' );
	$GLOBALS['brg_consent_cookie'] = $amp_choice;
	brg_check( true === brg_call( $amp_fe, 'amp_notice_hidden_for_role' ), 'without the banner the page renders there is no choice to honour: withheld' );
	brg_user( array( 'subscriber' ) );
	$GLOBALS['brg_consent_cookie'] = '';
	brg_check( false === brg_call( brg_frontend( brg_settings( array( 'administrator' ) ) ), 'amp_notice_hidden_for_role', $amp_banner ), 'a role that is not listed: the AMP prompt renders' );
	brg_user( array( 'administrator' ) );

	// From here output has started: the veto can no longer go out.
	ob_end_flush();
	echo "\n";
	flush();
	brg_user( array( 'administrator' ) );
	$late = brg_frontend( brg_settings( array( 'administrator' ) ) );
	brg_check( true === headers_sent(), '(precondition) output has started' );
	brg_check( false === brg_call( $late, 'role_suppression_applies' ), 'after output has started the veto is impossible, so the banner renders' );

	$out[]  = '';
	$out[]  = '== Wiring ==';
	$source = file_get_contents( dirname( __DIR__, 2 ) . '/frontend/class-frontend.php' );
	$utils  = file_get_contents( dirname( __DIR__, 2 ) . '/includes/class-utils.php' );
	brg_check(
		false !== strpos( file_get_contents( dirname( __DIR__, 2 ) . '/frontend/class-amp-consent.php' ), 'call_user_func( $this->hide_notice_for_role, $banner )' )
			&& false !== strpos( $source, 'return $this->amp_notice_hidden_for_role( $banner );' ),
		'the AMP render hands the banner it renders to the role rule'
	);
	preg_match( '/public function banner_html\(\) \{(.*?)\n\t\}\n/s', $source, $banner_html );
	brg_check(
		isset( $banner_html[1] ) && false === strpos( $banner_html[1], 'role_suppression_applies' ) && false === strpos( $banner_html[1], 'is_role_hidden_render' ),
		'banner_html() keeps the template for a listed role: the preference center and the revisit control are in it'
	);
	brg_check(
		false !== strpos( $source, "'_noticeHiddenForRole' => \$this->role_suppression_applies()," ),
		'the runtime is told to keep the notice closed, by the same decision that installs the cache veto'
	);
	brg_check(
		1 === preg_match( '/const STATIC_CONFIG_KEYS = array\((.*?)\);/s', $source, $static_keys )
			&& false === strpos( $static_keys[1], '_noticeHiddenForRole' ),
		'... and the flag is never written to the shared static config file'
	);
	preg_match( '/public function send_geo_cache_headers\(\) \{(.*?)\n\t\}\n/s', $source, $send_headers );
	brg_check( isset( $send_headers[1] ) && false !== strpos( $send_headers[1], '$this->role_suppression_applies()' ), 'the veto is installed on send_headers, before output' );
	preg_match( '/function faz_disable_banner\(\) \{(.*?)\n\}\n/s', $utils, $disable );
	brg_check(
		isset( $disable[1] ) && false === stripos( $disable[1], 'role' ) && false === strpos( $utils, 'Banner_Role_Gate' ) && false === strpos( $utils, 'hidden_for_roles' ),
		'faz_disable_banner() knows nothing about roles: blocking is never switched off by this setting'
	);
	brg_check( 3 === substr_count( $source, '$this->role_suppression_applies()' ), 'the role gate is shared by the AMP prompt, the runtime flag and the cache headers' );
	preg_match( '/protected function is_banner_ui_suppressed\(\) \{(.*?)\n\t\}\n/s', $source, $ui );
	brg_check( isset( $ui[1] ) && false === strpos( $ui[1], 'role_' ), 'is_banner_ui_suppressed() is untouched, so placeholder CSS for blocked embeds still loads' );

	// The admin page.
	$root    = dirname( __DIR__, 2 );
	$view    = file_get_contents( $root . '/admin/views/settings.php' );
	$page_js = file_get_contents( $root . '/admin/assets/js/pages/settings.js' );
	brg_check(
		false !== strpos( $view, 'They can still make or change a choice from the cookie settings button' )
			&& false === strpos( $view, 'they cannot open the banner or the cookie settings from the page' ),
		'the help text says a listed person can still make or change a choice'
	);
	brg_check(
		false === strpos( $view, 'necessary cookies only' ) && false === strpos( file_get_contents( $root . '/readme.txt' ), 'they browse with necessary cookies only' ),
		'neither the help text nor the readme promises "necessary cookies only" (an opt-out law allows more by default)'
	);
	brg_check(
		1 === preg_match( '/function populateHiddenRoles\(data\) \{.*?hiddenRolesReady = true;\n\t\}/s', $page_js )
			&& false !== strpos( $page_js, "if (document.getElementById('faz-hidden-roles') && hiddenRolesReady) {" ),
		'the role list is sent only after the stored roles were drawn, so a failed first load cannot empty it'
	);

	echo implode( "\n", $out ) . "\n\n{$pass}/" . ( $pass + $fail ) . " passed\n";
	exit( $fail ? 1 : 0 );
}
