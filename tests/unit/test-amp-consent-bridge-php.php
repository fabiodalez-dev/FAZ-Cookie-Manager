<?php
/**
 * Production-path tests for the AMP consent REST/rendering bridge.
 *
 * Run: php tests/unit/test-amp-consent-bridge-php.php
 */

namespace {
	define( 'ABSPATH', __DIR__ . '/' );
	define( 'DAY_IN_SECONDS', 86400 );

	$GLOBALS['faz_test_actions'] = array();
	$GLOBALS['faz_test_filters'] = array();
	$GLOBALS['faz_test_routes']  = array();
	$GLOBALS['faz_test_cookie']  = '';
	$GLOBALS['faz_test_set_cookie'] = array();
	$GLOBALS['faz_test_options'] = array(
		'faz_settings' => array(
			'banner_control' => array( 'status' => true ),
			'general'        => array( 'consent_revision' => 2 ),
			'consent_logs'   => array( 'status' => true ),
		),
		'faz_gcm_settings' => array( 'status' => false ),
	);

	class WP_Error {
		private $code;
		private $message;
		private $data;
		public function __construct( $code, $message = '', $data = array() ) { $this->code = $code; $this->message = $message; $this->data = $data; }
		public function get_error_code() { return $this->code; }
		public function get_error_data() { return $this->data; }
		public function get_error_message() { return $this->message; }
	}
	class WP_REST_Response {
		private $data;
		private $headers = array();
		public function __construct( $data ) { $this->data = $data; }
		public function get_data() { return $this->data; }
		public function header( $name, $value ) { $this->headers[ $name ] = $value; }
		public function get_headers() { return $this->headers; }
	}
	/**
	 * Request double.
	 *
	 * The original version handed $params straight to get_param(), which meant
	 * it bypassed the exact WordPress layer the bridge was breaking on: the AMP
	 * runtime sends its JSON body as text/plain, WordPress never parses that
	 * into params, and every real request arrived empty. The suite was green
	 * because it validated the author's model of AMP rather than AMP.
	 *
	 * It can now carry a raw body and a content type, so a test can post the way
	 * the runtime actually does and watch hydrate_amp_body() do its work.
	 */
	class Faz_AMP_Test_Request {
		private $params;
		private $route;
		private $body;
		private $content_type;
		private $method;
		public function __construct( $params, $route = '/faz/v1/amp-consent/check', $body = '', $content_type = '', $method = 'POST' ) {
			$this->params       = $params;
			$this->route        = $route;
			$this->body         = $body;
			$this->content_type = $content_type;
			$this->method       = $method;
		}
		public function get_param( $key ) { return array_key_exists( $key, $this->params ) ? $this->params[ $key ] : null; }
		public function set_param( $key, $value ) { $this->params[ $key ] = $value; }
		public function get_route() { return $this->route; }
		public function get_method() { return $this->method; }
		public function get_body() { return $this->body; }
		public function get_content_type() {
			return '' === $this->content_type ? null : array( 'value' => $this->content_type );
		}
	}
	class Faz_AMP_Test_Banner {
		public $slug = 'main-banner';
		public $law = 'gdpr';
		public $expiry = 90;
		public $properties = null;
		public function get_slug() { return $this->slug; }
		public function get_law() { return $this->law; }
		public function get_settings() {
			if ( null !== $this->properties ) { return $this->properties; }
			return array(
				'settings' => array( 'applicableLaw' => $this->law, 'consentExpiry' => array( 'value' => $this->expiry ), 'ruleSet' => array() ),
				'config'   => array(),
			);
		}
		public function set_settings( $settings ) { $this->properties = $settings; }
		// Banner's full conversion is exercised in test-missing-law-banner-php;
		// this bridge fixture supplies its observable law and lifetime changes.
		public function apply_runtime_law_rendition( $law ) {
			if ( 'gdpr' !== $law || 'ccpa' !== $this->law ) { return false; }
			$settings = $this->get_settings();
			$this->law = 'gdpr';
			$settings['settings']['applicableLaw'] = 'gdpr';
			$settings['settings']['consentExpiry']['value'] = min( 180, max( 1, $this->expiry ) );
			$this->set_settings( $settings );
			return true;
		}
		public function get_contents() {
			return array(
				'en' => array(
					'notice' => array( 'elements' => array(
						'title' => 'Privacy choices',
						'description' => '<p>Choose optional cookies.</p>',
						'privacyLink' => '/privacy/',
						'buttons' => array( 'elements' => array( 'accept' => 'Accept all', 'reject' => 'Reject all', 'readMore' => 'Cookie policy' ) ),
					) ),
					'preferenceCenter' => array( 'elements' => array( 'buttons' => array( 'elements' => array( 'save' => 'Save choices' ) ) ) ),
				),
			);
		}
	}

	function add_action( $hook, $callback, $priority = 10, $args = 1 ) { $GLOBALS['faz_test_actions'][] = compact( 'hook', 'callback', 'priority', 'args' ); }
	function add_filter( $hook, $callback, $priority = 10, $args = 1 ) { $GLOBALS['faz_test_filters'][] = compact( 'hook', 'callback', 'priority', 'args' ); }
	function apply_filters( $hook, $value ) {
		if ( 'faz_amp_component_purpose_map' === $hook && ! empty( $GLOBALS['faz_test_amp_map'] ) ) {
			return array_merge( (array) $value, $GLOBALS['faz_test_amp_map'] );
		}
		if ( isset( $GLOBALS['faz_test_service_filters'][ $hook ] ) ) {
			return $GLOBALS['faz_test_service_filters'][ $hook ]( $value );
		}
		return $value;
	}
	function do_action() {}
	function get_transient( $key ) { return $GLOBALS['faz_test_transients'][ $key ] ?? array(); }
	function register_rest_route( $namespace, $route, $args ) { $GLOBALS['faz_test_routes'][] = compact( 'namespace', 'route', 'args' ); return true; }
	function rest_ensure_response( $data ) { return new WP_REST_Response( $data ); }
	function is_wp_error( $value ) { return $value instanceof WP_Error; }
	function sanitize_text_field( $value ) { return trim( preg_replace( '/[\x00-\x1F<>]/', '', (string) $value ) ); }
	function sanitize_key( $value ) { return strtolower( preg_replace( '/[^a-z0-9_-]/i', '', (string) $value ) ); }
	function sanitize_title( $value ) { return trim( preg_replace( '/[^a-z0-9_-]+/i', '-', strtolower( (string) $value ) ), '-' ); }
	function absint( $value ) { return abs( (int) $value ); }
	function wp_unslash( $value ) { return is_string( $value ) ? stripslashes( $value ) : $value; }
	// WordPress's wp_parse_url() takes a $component argument, and site_scope_id()
	// passes PHP_URL_HOST. A one-argument double silently returned the whole array
	// there, so the cast to string raised "Array to string conversion" on every
	// run and the site binding was compared as the literal "Array".
	function wp_parse_url( $value, $component = -1 ) {
		return -1 === $component ? parse_url( (string) $value ) : parse_url( (string) $value, $component );
	}
	function wp_strip_all_tags( $value ) { return trim( strip_tags( (string) $value ) ); }
	function wp_json_encode( $value ) { return json_encode( $value ); }
	function wp_salt( $scheme = 'auth' ) { return 'amp-test-salt-' . $scheme; }
	require_once __DIR__ . '/helpers/load-consent-scope.php';
	function wp_hash( $value, $scheme = 'auth' ) { return hash_hmac( 'sha256', (string) $value, wp_salt( $scheme ) ); }
	function wp_generate_password( $length = 12, $special = true, $extra = false ) { return substr( str_repeat( 'RANDOM-CONSENT-ID-', 4 ), 0, $length ); }
	function get_option( $key, $default = false ) { return array_key_exists( $key, $GLOBALS['faz_test_options'] ) ? $GLOBALS['faz_test_options'][ $key ] : $default; }
	function home_url( $path = '' ) { return 'https://publisher.example' . $path; }
	function get_site_url() { return 'https://publisher.example'; }
	function rest_url( $path = '' ) { return 'https://publisher.example/wp-json/' . ltrim( $path, '/' ); }
	function set_url_scheme( $url, $scheme = null ) { return preg_replace( '#^https?://#', ( $scheme ? $scheme : 'https' ) . '://', $url ); }
	function add_query_arg( $args, $url ) { return $url . ( false === strpos( $url, '?' ) ? '?' : '&' ) . http_build_query( $args ); }
	function __( $text ) { return $text; }
	function esc_attr( $text ) { return htmlspecialchars( (string) $text, ENT_QUOTES, 'UTF-8' ); }
	function esc_html( $text ) { return htmlspecialchars( (string) $text, ENT_QUOTES, 'UTF-8' ); }
	function esc_url( $text ) { return (string) $text; }
	function esc_url_raw( $text ) { return (string) $text; }
	function esc_attr_e( $text ) { echo esc_attr( $text ); }
	function esc_html_e( $text ) { echo esc_html( $text ); }
	function faz_current_language() { return 'en'; }
	function faz_throttle_request() { return false; }
	function is_multisite() { return ! empty( $GLOBALS['amp_multisite'] ); }
	function get_current_blog_id() { return $GLOBALS['amp_blog'] ?? 1; }
	function get_current_network_id() { return $GLOBALS['amp_network'] ?? 1; }
	function faz_get_consent_cookie_value() { return rawurldecode( $GLOBALS['faz_test_cookie'] ); }
	function faz_set_browser_cookie( $name, $value, $expires, $domain = null, $same_site = 'Lax', $secure = null ) {
		$GLOBALS['faz_test_cookie'] = $value;
		$GLOBALS['faz_test_set_cookie'] = compact( 'name', 'value', 'expires', 'domain', 'same_site', 'secure' );
	}
	function amp_is_request() { return true; }
	function is_ssl() { return true; }
	function wp_dequeue_script() {}
	function wp_deregister_script() {}
}

namespace FazCookie\Frontend {
	/**
	 * Double for the production expiry rule.
	 *
	 * It has to reproduce frontend/class-frontend.php::normalize_consent_expiry()
	 * exactly, because every AMP lifetime assertion is really an assertion about
	 * that method. The previous version imposed a 180-day floor on the GDPR family
	 * and omitted the CCPA ceiling, neither of which production does — so the
	 * 90-day banner fixture "passed" a >= 180-day assertion that the real code
	 * would have failed. The suite was measuring its own stand-in.
	 *
	 * The real rule: the six-month GDPR-family limit is a maximum and has no
	 * floor; an absent value becomes 182. CCPA carries a 365-day floor so an
	 * opt-out cannot expire before the statutory re-ask interval, plus the
	 * 3650-day ceiling advertised by the banner UI.
	 */
	class Frontend {
		public static function normalize_consent_expiry( $law, $configured_days ) {
			$law  = strtolower( (string) $law );
			$days = abs( (int) $configured_days );

			if ( 'ccpa' === $law ) {
				return min( 3650, max( 365, $days ) );
			}
			if ( $days < 1 ) {
				return 182;
			}
			return min( 182, $days );
		}
	}
}

namespace FazCookie\Includes {
	class Geolocation {
		public static $eu_countries = array();
		public static function get_visitor_country() { return ''; }
	}
}

namespace FazCookie\Admin\Modules\Geo_Routing {
	class Geo_Routing {
		public static function get_instance() { return new self(); }
		public function get_visitor_context( $unused, $country, $region ) {
			return array( 'ruleset' => array( 'model' => 'opt-in', 'ui' => array( 'revisit_widget_required' => true ) ) );
		}
	}
}

namespace FazCookie\Admin\Modules\Banners\Includes {
	class Controller {
		public static $banner;
		// Separate from $banner on purpose: "the slug in this cached AMP
		// document no longer resolves" and "this site has stopped asking for
		// consent altogether" are different situations, and the bridge has to
		// answer them differently. A single flag could not express the case
		// that matters — a banner renamed or replaced while another stays live.
		public static $any_active = null;
		public static function get_instance() { return new self(); }
		public function get_active_banner_by_slug( $slug ) { return self::$banner && self::$banner->get_slug() === $slug ? self::$banner : false; }
		public function get_active_banner() { return null === self::$any_active ? self::$banner : self::$any_active; }
		public function get_active_banner_for_country() { return self::$banner; }
		// The law-matching lookup the geo runtime makes when the resolved
		// ruleset's model disagrees with the country-selected banner's law.
		// false is the "no banner for that law exists" answer of the real
		// controller, and it is the state this suite needs most: a wizard
		// "US only" install has a single CCPA row and nothing for 'gdpr'.
		public static $law_banner = false;
		public function get_active_banner_for_law( $law, $country = '' ) { return self::$law_banner; }
		public function has_country_dependent_banners() { return false; }
	}
}

namespace FazCookie\Admin\Modules\Cookies\Includes {
	class Category_Controller {
		public static $items = array();
		public static function get_instance() { return new self(); }
		public function get_items() { return self::$items; }
	}
	class Cookie_Controller {
		public static function get_instance() { return new self(); }
		public function get_declared_service_map() { return array( 'services' => array( 'booking' => array( 'category' => 'marketing' ) ), 'by_cookie' => array() ); }
	}
	class Cookie_Categories {
		private $item;
		public function __construct( $item ) { $this->item = (object) $item; }
		public function get_slug() { return $this->item->slug; }
		public function get_visibility() { return ! empty( $this->item->visibility ); }
		public function get_name() { return $this->item->name; }
		public function get_prior_consent() { return ! empty( $this->item->prior_consent ); }
		public function get_sell_personal_data() { return ! empty( $this->item->sell_personal_data ); }
		public function get_share_personal_data() { return ! empty( $this->item->share_personal_data ); }
	}
}

namespace FazCookie\Admin\Modules\Consentlogs\Includes {
	class Controller {
		public static $rows = array();
		public static function get_instance() { return new self(); }
		public function log_consent( $data ) { self::$rows[] = $data; return $data; }
	}
}

namespace {
	// The bridge delegates its scope judgement to the bootstrap predicate every
	// server surface shares (faz_consent_cookie_scope_changed). The SHIPPED
	// function, not a transcription of it, is already loaded by
	// helpers/load-consent-scope.php above, with faz_read_scoped_cookie_value().
	require_once dirname( __DIR__, 2 ) . '/frontend/class-amp-consent-rest.php';
	// Shared with Frontend, Amp_Consent, Banner_Rest and the language seams: the
	// one predicate that decides whether Cache Compatibility Mode applies. The
	// real file, not a double — a copy per suite is the thing it replaced.
	require_once dirname( __DIR__, 2 ) . '/includes/class-cache-compatibility.php';
	// Which category a service belongs to: the shipped database.
	require_once dirname( __DIR__, 2 ) . '/includes/class-known-providers.php';
	require_once dirname( __DIR__, 2 ) . '/includes/class-per-service-hint.php';
	// Asked by the jurisdiction overlay to know whether a verified withdrawal
	// route other than the floating widget is in place.
	require_once dirname( __DIR__, 2 ) . '/includes/class-withdrawal-path.php';
	require_once dirname( __DIR__, 2 ) . '/frontend/includes/class-geo-runtime.php';
	require_once dirname( __DIR__, 2 ) . '/frontend/class-amp-consent.php';

	use FazCookie\Frontend\AMP_Consent;
	use FazCookie\Frontend\AMP_Consent_Rest;
	use FazCookie\Admin\Modules\Banners\Includes\Controller as Banner_Controller;
	use FazCookie\Admin\Modules\Cookies\Includes\Category_Controller;
	use FazCookie\Admin\Modules\Consentlogs\Includes\Controller as Log_Controller;

	$passed = 0;
	$failed = 0;
	function amp_ok( $condition, $label ) {
		global $passed, $failed;
		if ( $condition ) { $passed++; echo "  [PASS] $label\n"; }
		else { $failed++; echo "  [FAIL] $label\n"; }
	}
	function amp_same( $actual, $expected, $label ) {
		amp_ok( $actual === $expected, $label . ( $actual === $expected ? '' : ' expected=' . var_export( $expected, true ) . ' actual=' . var_export( $actual, true ) ) );
	}

	echo "== AMP consent bridge ==\n";
	$banner = new Faz_AMP_Test_Banner();
	Banner_Controller::$banner = $banner;
	Category_Controller::$items = array(
		array( 'slug' => 'necessary', 'name' => 'Necessary', 'visibility' => 1 ),
		array( 'slug' => 'analytics', 'name' => 'Analytics', 'visibility' => 1 ),
		array( 'slug' => 'marketing', 'name' => 'Marketing', 'visibility' => 1, 'sell_personal_data' => 1 ),
		array( 'slug' => 'hidden', 'name' => 'Hidden', 'visibility' => 0 ),
	);

	// Route contract.
	$bridge = new AMP_Consent_Rest();
	$bridge->register_routes();
	// Two routes, not four. The OPTIONS pair used to be registered and could
	// never run: core answers OPTIONS at rest_pre_dispatch, before route
	// callbacks, so authorize_request() never executed and serve_cors_headers()
	// then stripped the allow-origin header core had emitted. Registering them
	// only made preflight look handled while it failed outright.
	amp_same( count( $GLOBALS['faz_test_routes'] ), 2, 'only the two POST routes are registered' );
	amp_same( $GLOBALS['faz_test_routes'][0]['route'], '/amp-consent/check', 'check route path is stable' );
	amp_same( $GLOBALS['faz_test_routes'][1]['route'], '/amp-consent/update', 'update route path is stable' );
	$rendered_endpoints = AMP_Consent_Rest::endpoint_urls( $banner );
	amp_ok( false !== strpos( $rendered_endpoints['update'], '__amp_source_origin=https%3A%2F%2Fpublisher.example' ), 'onUpdateHref carries publisher source because AMP runtime disables automatic AMP CORS query injection' );

	// AMP CORS security.
	$same = AMP_Consent_Rest::validate_cors_environment( array( 'HTTP_AMP_SAME_ORIGIN' => 'true' ), '', 'https://publisher.example/' );
	amp_same( $same['origin'], 'https://publisher.example', 'AMP-Same-Origin request is accepted without Origin' );
	$cache = AMP_Consent_Rest::validate_cors_environment(
		array( 'HTTP_ORIGIN' => 'https://publisher-example.cdn.ampproject.org' ),
		'https://publisher.example',
		'https://publisher.example/'
	);
	amp_same( $cache['origin'], 'https://publisher-example.cdn.ampproject.org', 'HTTPS AMP Cache origin with exact source origin is accepted' );
	amp_ok( is_wp_error( AMP_Consent_Rest::validate_cors_environment( array(), '', 'https://publisher.example/' ) ), 'missing AMP provenance fails closed' );
	amp_ok( is_wp_error( AMP_Consent_Rest::validate_cors_environment( array( 'HTTP_ORIGIN' => 'https://evil.example' ), 'https://publisher.example', 'https://publisher.example/' ) ), 'foreign Origin is denied' );
	amp_ok( is_wp_error( AMP_Consent_Rest::validate_cors_environment( array( 'HTTP_ORIGIN' => 'https://publisher-example.cdn.ampproject.org.evil.test' ), 'https://publisher.example', 'https://publisher.example/' ) ), 'AMP Cache lookalike suffix is denied' );
	amp_ok( is_wp_error( AMP_Consent_Rest::validate_cors_environment( array( 'HTTP_ORIGIN' => 'https://other-publisher-example.cdn.ampproject.org' ), 'https://publisher.example', 'https://publisher.example/' ) ), 'another publisher AMP Cache origin is denied even with a copied source parameter' );
	$hyphen_cache = AMP_Consent_Rest::validate_cors_environment( array( 'HTTP_ORIGIN' => 'https://news--site-example.cdn.ampproject.org' ), 'https://news-site.example', 'https://news-site.example/' );
	amp_same( $hyphen_cache['origin'], 'https://news--site-example.cdn.ampproject.org', 'publisher hyphens use the Google AMP Cache double-hyphen encoding' );
	amp_ok( is_wp_error( AMP_Consent_Rest::validate_cors_environment( array( 'HTTP_ORIGIN' => 'http://publisher-example.cdn.ampproject.org' ), 'https://publisher.example', 'https://publisher.example/' ) ), 'non-HTTPS cache origin is denied' );
	amp_ok( is_wp_error( AMP_Consent_Rest::validate_cors_environment( array( 'HTTP_ORIGIN' => 'https://publisher-example.cdn.ampproject.org' ), 'https://other.example', 'https://publisher.example/' ) ), 'mismatched __amp_source_origin is denied' );

	$scope    = AMP_Consent_Rest::scope_token( 'main-banner' );
	$instance = AMP_Consent_Rest::instance_id( 'main-banner' );
	$base     = array( 'banner' => 'main-banner', 'scope' => $scope, 'consentInstanceId' => $instance );
	$_SERVER  = array( 'HTTP_AMP_SAME_ORIGIN' => 'true' );

	// Missing server state invalidates an accepted AMP cache decision.
	$GLOBALS['faz_test_cookie'] = '';
	$check = $bridge->handle_check( new Faz_AMP_Test_Request( $base + array( 'consentStateValue' => 'accepted' ) ) );
	amp_same( $check->get_data()['consentStateValue'], 'unknown', 'missing server state returns unknown' );
	amp_same( $check->get_data()['expireCache'], true, 'missing server state expires an accepted AMP cache entry' );
	amp_same( $check->get_data()['purposeConsents'], array( 'analytics' => false, 'marketing' => false ), 'unknown state denies all optional purposes using AMP runtime plural key' );
	amp_same( $check->get_headers()['Access-Control-Allow-Origin'], 'https://publisher.example', 'response carries exact non-wildcard CORS origin' );
	amp_same( $check->get_headers()['Cache-Control'], 'private, no-store, no-cache, max-age=0', 'personalized check response is never cached' );

	// Update path: incomplete purpose payload denies missing keys.
	$update = $bridge->handle_update( new Faz_AMP_Test_Request(
		$base + array(
			'consentStateValue' => 'accepted',
			'ampUserId' => 'stable-amp-user-id-must-not-be-reused',
			// AMP runtime persists/sends purpose state as 1=accepted, 2=rejected.
			'purposeConsents' => array( 'analytics' => 1 ),
		),
		'/faz/v1/amp-consent/update'
	) );
	amp_same( $update->get_data()['purposeConsents'], array( 'analytics' => true, 'marketing' => false ), 'accepted update reads AMP runtime purposeConsents and fills missing purpose as denied' );
	// A current GPC signal overrides both an earlier category grant and a new
	// Accept-All-style update. It must also leave an auditable marker in the
	// canonical cookie and clear opaque granular grants that could bypass the
	// denied category when the visitor returns to a classic page.
	$GLOBALS['faz_test_cookie'] = str_replace( 'marketing:no', 'marketing:yes', $GLOBALS['faz_test_cookie'] ) . ',svc.ads:yes,svc.maps:yes';
	$_COOKIE['fazcookie-consent'] = $GLOBALS['faz_test_cookie'];
	$_SERVER = array( 'HTTP_AMP_SAME_ORIGIN' => 'true', 'HTTP_SEC_GPC' => '1' );
	$gpc_check = $bridge->handle_check( new Faz_AMP_Test_Request( $base + array( 'consentStateValue' => 'accepted' ) ) );
	amp_same( $gpc_check->get_data()['purposeConsents'], array( 'analytics' => true, 'marketing' => false ), 'GPC overrides a prior AMP sale/share grant while preserving analytics' );
	$gpc_update = $bridge->handle_update( new Faz_AMP_Test_Request(
		$base + array(
			'consentStateValue' => 'accepted',
			'purposeConsents'   => array( 'analytics' => 1, 'marketing' => 1 ),
		),
		'/faz/v1/amp-consent/update'
	) );
	amp_same( $gpc_update->get_data()['purposeConsents'], array( 'analytics' => true, 'marketing' => false ), 'GPC also overrides a new AMP grant on the same request' );
	$gpc_cookie = faz_parse_consent_cookie( $GLOBALS['faz_test_cookie'] );
	amp_same( isset( $gpc_cookie['gpc'] ) ? $gpc_cookie['gpc'] : '', '1', 'AMP persists the GPC audit marker' );
	amp_same( isset( $gpc_cookie['marketing'] ) ? $gpc_cookie['marketing'] : '', 'no', 'AMP persists the sale/share category as denied under GPC' );
	amp_ok( ! isset( $gpc_cookie['svc.ads'] ) && ! isset( $gpc_cookie['svc.maps'] ), 'AMP clears granular overrides that could bypass a GPC denial' );
	unset( $_COOKIE['fazcookie-consent'] );
	$_SERVER = array( 'HTTP_AMP_SAME_ORIGIN' => 'true' );

	// ── A standing Do Not Sell request binds the AMP endpoints too ──────────
	// The update path enforced only Sec-GPC. The classic runtime forces every
	// sale/share category to "no" whenever the fazcookie-dnsmpi cookie stands,
	// including on Accept All, so an AMP accept could re-grant precisely what
	// that request opted out of. It became reachable once a signal-created
	// record started reporting as "no decision" (undecided:1) and the AMP page
	// began asking again.
	// Reuse the scope/revision the block above already wrote, drop the GPC
	// marker, and put the record in the shape script.js leaves after a Do Not
	// Sell request: the opt-out recorded, the banner still unanswered.
	$dns_cookie_in = str_replace( array( ',gpc:1', 'marketing:no' ), array( '', 'marketing:yes' ), $GLOBALS['faz_test_cookie'] ) . ',dnsmpi:1,undecided:1';
	$GLOBALS['faz_test_cookie'] = $dns_cookie_in;
	$_COOKIE['fazcookie-consent'] = $GLOBALS['faz_test_cookie'];
	$_COOKIE['fazcookie-dnsmpi']  = '1';
	$dns_update = $bridge->handle_update( new Faz_AMP_Test_Request(
		$base + array(
			'consentStateValue' => 'accepted',
			'purposeConsents'   => array( 'analytics' => 1, 'marketing' => 1 ),
		),
		'/faz/v1/amp-consent/update'
	) );
	amp_same( $dns_update->get_data()['purposeConsents'], array( 'analytics' => true, 'marketing' => false ), 'a standing Do Not Sell request survives an AMP Accept' );
	$dns_cookie = faz_parse_consent_cookie( $GLOBALS['faz_test_cookie'] );
	amp_same( isset( $dns_cookie['marketing'] ) ? $dns_cookie['marketing'] : '', 'no', 'and the cookie it writes keeps the sale/share category denied' );
	unset( $_COOKIE['fazcookie-dnsmpi'], $_COOKIE['fazcookie-consent'] );
	amp_same(
		AMP_Consent_Rest::normalize_purpose_consent( array( 'analytics' => 2, 'marketing' => 1 ), AMP_Consent_Rest::get_purposes(), 'accepted' ),
		array( 'analytics' => false, 'marketing' => true ),
		'an unrecognized numeric purpose value fails closed while 1 is granted'
	);
	amp_same(
		AMP_Consent_Rest::normalize_purpose_consent( array( 'analytics' => 'maybe', 'marketing' => 1 ), AMP_Consent_Rest::get_purposes(), 'accepted' ),
		array( 'analytics' => false, 'marketing' => true ),
		'an arbitrary unrecognized purpose value also fails closed'
	);
	$cookie = faz_parse_consent_cookie( $GLOBALS['faz_test_cookie'] );
	amp_same( $cookie['analytics'], 'yes', 'accepted purpose is synchronized to standard cookie' );
	amp_same( $cookie['marketing'], 'no', 'missing purpose fails closed in standard cookie' );
	amp_same( $cookie['rev'], '2', 'cookie carries current policy revision' );
	amp_same( $cookie['__scope.banner'], 'main-banner', 'cookie carries banner scope' );
	amp_same( $cookie['__scope.fp'], substr( wp_hash( 'main-banner|gdpr', 'auth' ), 0, 32 ), 'cookie carries unforgeable scope fingerprint' );
	amp_ok( false === strpos( $cookie['consentid'], 'stable-amp-user-id' ), 'consent id is not derived from AMP user id' );
	amp_same( $GLOBALS['faz_test_set_cookie']['same_site'], 'Lax', 'same-origin AMP update keeps the standard SameSite=Lax policy' );
	amp_same( $GLOBALS['faz_test_set_cookie']['secure'], null, 'same-origin AMP update does not force a cookie security override' );
	// The banner fixture is configured for 90 days, and 90 is what it must get:
	// the six-month rule is a ceiling, so a publisher who re-asks sooner is being
	// more protective and nothing may lengthen that. An assertion of ">= 180 days"
	// stood here and passed only because the harness double invented a floor.
	amp_ok(
		abs( $GLOBALS['faz_test_set_cookie']['expires'] - ( time() + ( 90 * DAY_IN_SECONDS ) ) ) <= 2,
		'a 90-day GDPR configuration is written to the cookie unchanged'
	);
	amp_same( Log_Controller::$rows[0]['status'], 'partial', 'mixed AMP purposes use existing consent logger as partial' );

	// A cached AMP document needs None+Secure for browsers that permit
	// credentialed third-party cookies. The publisher source must still match.
	$_SERVER = array( 'HTTP_ORIGIN' => 'https://publisher-example.cdn.ampproject.org' );
	$cache_update = $bridge->handle_update( new Faz_AMP_Test_Request(
		$base + array(
			'__amp_source_origin' => 'https://publisher.example',
			'consentStateValue'   => 'accepted',
			'purposeConsents'     => array( 'analytics' => 1, 'marketing' => 2 ),
		),
		'/faz/v1/amp-consent/update'
	) );
	amp_ok( ! is_wp_error( $cache_update ), 'HTTPS AMP Cache update is accepted with exact publisher source' );
	amp_same( $GLOBALS['faz_test_set_cookie']['same_site'], 'None', 'AMP Cache update requests SameSite=None' );
	amp_same( $GLOBALS['faz_test_set_cookie']['secure'], true, 'AMP Cache update forces Secure' );
	$_SERVER = array( 'HTTP_AMP_SAME_ORIGIN' => 'true' );

	// Server cookie now reconciles back into AMP.
	$check2 = $bridge->handle_check( new Faz_AMP_Test_Request( $base + array( 'consentStateValue' => 'unknown' ) ) );
	amp_same( $check2->get_data()['consentStateValue'], 'accepted', 'check reconciles standard cookie into AMP state' );
	amp_same( $check2->get_data()['purposeConsents']['marketing'], false, 'check preserves granular denial in AMP runtime response key' );
	amp_ok( is_string( $check2->get_data()['consentString'] ) && false !== strpos( $check2->get_data()['consentString'], '.' ), 'check returns signed consentString with server lifetime' );
	$bridge_cookie = $GLOBALS['faz_test_cookie'];
	$GLOBALS['faz_test_cookie'] = preg_replace( '/,(?:ts|exp):[0-9]+/', '', $bridge_cookie );
	$legacy_check = $bridge->handle_check( new Faz_AMP_Test_Request( $base + array( 'consentStateValue' => 'accepted' ) ) );
	amp_same( $legacy_check->get_data()['consentStateValue'], 'accepted', 'classic cookie without embedded expiry still reconciles while the browser sends it' );
	amp_ok( ! isset( $legacy_check->get_data()['consentString'] ), 'classic cookie does not receive an invented sliding AMP expiry' );
	$GLOBALS['faz_test_cookie'] = $bridge_cookie;

	// Signed state enforces tamper, expiry and revision.
	$context = array(
		'slug' => 'main-banner', 'law' => 'gdpr', 'revision' => 2, 'expiry_days' => 180,
		'scope_fingerprint' => substr( wp_hash( 'main-banner|gdpr', 'auth' ), 0, 32 ),
		'purposes' => AMP_Consent_Rest::get_purposes(),
	);
	$signed_state = $check2->get_data()['consentString'];
	amp_same( AMP_Consent_Rest::decode_state_string( $signed_state, $context )['state'], 'accepted', 'valid signed AMP state round-trips' );
	amp_same( AMP_Consent_Rest::decode_state_string( $signed_state . 'tamper', $context ), false, 'tampered signed state is rejected' );
	$context_new_revision = $context; $context_new_revision['revision'] = 3;
	amp_same( AMP_Consent_Rest::decode_state_string( $signed_state, $context_new_revision ), false, 'revision bump invalidates signed AMP state' );
	$expired = AMP_Consent_Rest::encode_state_string( array( 'state' => 'accepted', 'purposes' => array( 'analytics' => true, 'marketing' => true ), 'expires' => time() - 1 ), $context );
	amp_same( AMP_Consent_Rest::decode_state_string( $expired, $context ), false, 'expired signed AMP state is rejected' );
	// The cookie reader refuses a record with more life left than the
	// context's expiry permits (+1 day of slack); the signed-state reader
	// must agree, or a state minted before the admin shortened the expiry is
	// honoured on cache-origin checks until its original exp.
	$too_long = AMP_Consent_Rest::encode_state_string( array( 'state' => 'accepted', 'purposes' => array( 'analytics' => true, 'marketing' => true ), 'expires' => time() + 300 * DAY_IN_SECONDS ), $context );
	amp_same( AMP_Consent_Rest::decode_state_string( $too_long, $context ), false, 'signed AMP state with more lifetime left than expiry_days is rejected' );
	$within = AMP_Consent_Rest::encode_state_string( array( 'state' => 'accepted', 'purposes' => array( 'analytics' => true, 'marketing' => true ), 'expires' => time() + 180 * DAY_IN_SECONDS ), $context );
	amp_same( AMP_Consent_Rest::decode_state_string( $within, $context )['state'], 'accepted', 'control: a state at exactly expiry_days is honoured' );
	amp_same( AMP_Consent_Rest::state_from_cookie( $GLOBALS['faz_test_cookie'], $context_new_revision ), false, 'revision bump invalidates synchronized cookie state' );

	// ── The AMP cookie must not destroy what it does not own ────────────────
	// build_cookie_value() used to build a fresh array and implode it, so an AMP
	// decision wiped every key the bridge is unaware of. Two of those carry real
	// weight: svc.* per-service grants, and gpc — the recorded Global Privacy
	// Control opt-out. A GPC opt-out silently becoming an AMP "accepted" is the
	// worst outcome this plugin can produce, so it gets an explicit test.
	$existing = 'consentid:old-id,consent:no,action:yes,necessary:yes,gpc:yes,svc.youtube:no,svc.maps:yes,rev:2';
	$merged   = AMP_Consent_Rest::build_cookie_value(
		'accepted',
		array( 'analytics' => true, 'marketing' => true ),
		$context,
		'new-id',
		time() + 3600,
		$existing
	);
	amp_ok( false !== strpos( $merged, 'gpc:yes' ), 'an AMP accept preserves a recorded GPC opt-out signal' );
	amp_ok( false !== strpos( $merged, 'svc.youtube:no' ), 'an AMP accept preserves a denied per-service grant' );
	amp_ok( false !== strpos( $merged, 'svc.maps:yes' ), 'an AMP accept preserves an allowed per-service grant' );
	amp_ok( false !== strpos( $merged, 'consent:yes' ), 'the AMP decision itself still wins over the stored one' );
	amp_ok( false !== strpos( $merged, 'consentid:new-id' ), 'the AMP consent id replaces the stored one' );

	// ── A withdrawal must withdraw everything, not just what AMP names ─────
	//
	// The accept case above pins that grants SURVIVE an acceptance. The
	// rejection is the opposite obligation, and it was unasserted: carrying
	// `yes` forward unchanged meant an AMP "Reject All" wrote consent:no with
	// every category denied while still saying svc.<id>:yes. is_cookie_allowed()
	// returns true on a matching service decision BEFORE it consults the
	// category, so the shredder spared those cookies, the outgoing guard passed
	// their Set-Cookie headers, and script.js unblocked the provider on the next
	// classic page — an explicit withdrawal that left the service running.
	$rejected = AMP_Consent_Rest::build_cookie_value(
		'rejected',
		array( 'analytics' => false, 'marketing' => false ),
		$context,
		'new-id',
		time() + 3600,
		'consentid:old-id,consent:yes,action:yes,necessary:yes,gpc:yes,svc.maps:yes,svc.youtube:no,ck.maps._gid:yes,rev:2'
	);
	amp_ok( false === strpos( $rejected, 'svc.maps:yes' ), 'an AMP reject withdraws a granted per-service consent' );
	amp_ok( false === strpos( $rejected, 'ck.maps._gid:yes' ), 'an AMP reject withdraws a granted per-cookie consent' );
	amp_ok( false !== strpos( $rejected, 'svc.youtube:no' ), 'an AMP reject preserves an existing DENIAL — only grants are refused' );
	amp_ok( false !== strpos( $rejected, 'gpc:yes' ), 'an AMP reject still preserves the GPC opt-out signal' );

	// ── A GPC exception survives an AMP accept, and nothing else does ───────
	//
	// script.js grants a service the visitor accepted on its own blocked embed
	// while GPC was asserted, and marks it gpcx.<id>:1. The bridge used to drop
	// every svc.* under GPC, so an Accept on an AMP page re-blocked a map the
	// visitor had opened on a classic one. The marker is what separates that
	// consent from a bypass, so the unmarked grant beside it must still go.
	$gpcx_existing = 'consentid:old,consent:yes,action:yes,necessary:yes,gpc:1,svc.maps:yes,gpcx.maps:1,ck.maps._gid:no,svc.ads:yes,ck.ads._x:yes,gpcx.ghost:1,rev:2';
	$gpcx_pairs    = faz_parse_consent_cookie( AMP_Consent_Rest::build_cookie_value(
		'accepted', array( 'analytics' => true, 'marketing' => false ), $context, 'cid', time() + 3600, $gpcx_existing, true
	) );
	amp_same( isset( $gpcx_pairs['svc.maps'] ) ? $gpcx_pairs['svc.maps'] : '', 'yes', 'GPC + AMP accept keeps a service the visitor accepted on its embed' );
	amp_same( isset( $gpcx_pairs['gpcx.maps'] ) ? $gpcx_pairs['gpcx.maps'] : '', '1', 'and keeps its exception marker' );
	amp_ok( ! isset( $gpcx_pairs['svc.ads'] ), 'GPC + AMP accept still drops an UNMARKED sale/share grant' );
	amp_ok( ! isset( $gpcx_pairs['gpcx.ghost'] ), 'a marker without its grant is not carried' );

	amp_same( isset( $gpcx_pairs['ck.maps._gid'] ) ? $gpcx_pairs['ck.maps._gid'] : '', 'no', 'a per-cookie refusal inside the exception survives as a refusal' );
	amp_ok( ! isset( $gpcx_pairs['ck.ads._x'] ), 'while per-cookie keys of an unmarked service are still dropped' );

	$_COOKIE['fazcookie-dnsmpi'] = '1';
	$gpcx_dns_granular = faz_parse_consent_cookie( AMP_Consent_Rest::build_cookie_value(
		'accepted', array( 'analytics' => true, 'marketing' => true ), $context, 'cid', time() + 3600, $gpcx_existing, false
	) );
	unset( $_COOKIE['fazcookie-dnsmpi'] );
	amp_ok( ! isset( $gpcx_dns_granular['svc.maps'] ) && ! isset( $gpcx_dns_granular['svc.ads'] ), 'a Do Not Sell request drops carried service grants even without GPC' );

	$gpcx_rejected = faz_parse_consent_cookie( AMP_Consent_Rest::build_cookie_value(
		'rejected', array( 'analytics' => false, 'marketing' => false ), $context, 'cid', time() + 3600, $gpcx_existing, true
	) );
	amp_ok( ! isset( $gpcx_rejected['svc.maps'] ) && ! isset( $gpcx_rejected['gpcx.maps'] ), 'an AMP reject withdraws the exception and its marker' );

	$_COOKIE['fazcookie-dnsmpi'] = '1';
	$gpcx_dnsmpi = faz_parse_consent_cookie( AMP_Consent_Rest::build_cookie_value(
		'accepted', array( 'analytics' => true, 'marketing' => false ), $context, 'cid', time() + 3600, $gpcx_existing, true
	) );
	unset( $_COOKIE['fazcookie-dnsmpi'] );
	amp_ok( ! isset( $gpcx_dnsmpi['svc.maps'] ) && ! isset( $gpcx_dnsmpi['gpcx.maps'] ), 'a standing Do Not Sell request voids the exception' );

	$gpcx_no_signal = faz_parse_consent_cookie( AMP_Consent_Rest::build_cookie_value(
		'accepted', array( 'analytics' => true, 'marketing' => true ), $context, 'cid', time() + 3600, $gpcx_existing, false
	) );
	amp_same( isset( $gpcx_no_signal['svc.maps'] ) ? $gpcx_no_signal['svc.maps'] : '', 'yes', 'without GPC the grant is an ordinary one and is carried' );
	amp_ok( ! isset( $gpcx_no_signal['gpcx.maps'] ), 'without GPC the marker is pruned, as script.js does' );

	// A category hidden AFTER the visitor consented never reaches get_purposes(),
	// so the purpose loop cannot write it and its old grant would ride through a
	// total withdrawal untouched. Same rule, same guarantee.
	$hidden = AMP_Consent_Rest::build_cookie_value(
		'rejected',
		array( 'marketing' => false ),
		$context,
		'cid',
		time() + 3600,
		'consent:yes,action:yes,necessary:yes,analytics:yes,rev:2'
	);
	amp_ok( false === strpos( $hidden, 'analytics:yes' ), 'a hidden category cannot keep a stale grant through an AMP reject' );

	// A category slug is admin-editable, so one can collide with a control key.
	// It must be dropped, never allowed to overwrite the field state_from_cookie()
	// hard-gates on — otherwise every later read behaves as if no decision existed.
	$collision = AMP_Consent_Rest::build_cookie_value(
		'accepted',
		array( 'action' => false, 'consent' => false, 'analytics' => true ),
		$context,
		'cid',
		time() + 3600,
		''
	);
	amp_ok( false !== strpos( $collision, 'action:yes' ), 'a category slug named "action" cannot overwrite the control field' );
	amp_ok( false !== strpos( $collision, 'consent:yes' ), 'a category slug named "consent" cannot overwrite the decision' );
	amp_ok( false !== strpos( $collision, 'analytics:yes' ), 'a non-colliding category is still written' );

	// ── AMP and the classic page must agree on the scope fingerprint ────────
	// resolve_context() folded any non-ccpa law to "gdpr" while class-frontend
	// hashes $banner->get_law() verbatim. The banner UI offers "gdpr_ccpa" and
	// the setup wizard writes "both"/"popia"/"kvkk", so on those the two
	// fingerprints diverged and each surface permanently rejected the other's
	// cookie.
	foreach ( array( 'gdpr', 'ccpa', 'gdpr_ccpa', 'both', 'popia', 'kvkk' ) as $raw_law ) {
		$classic_fp = substr( wp_hash( 'main-banner|' . $raw_law, 'auth' ), 0, 32 );
		$amp_context = array(
			'slug'              => 'main-banner',
			'law'               => $raw_law,
			'revision'          => 2,
			'expiry_days'       => 180,
			'scope_fingerprint' => $classic_fp,
			'purposes'          => AMP_Consent_Rest::get_purposes(),
		);
		$cookie = AMP_Consent_Rest::build_cookie_value( 'accepted', array( 'analytics' => true ), $amp_context, 'cid', time() + 3600, '' );
		amp_ok(
			// The pair delimiter closes the match: without it '__scope.law:gdpr'
			// also matches the gdpr_ccpa cookie, and the assertion passes for the
			// wrong banner.
			false !== strpos( $cookie . ',', '__scope.law:' . $raw_law . ',' ),
			"the AMP cookie records the raw law '{$raw_law}' exactly as the classic page does"
		);
		amp_ok(
			false !== AMP_Consent_Rest::state_from_cookie( $cookie, $amp_context ),
			"an AMP cookie written under '{$raw_law}' is readable back under the same scope"
		);
	}

	// The loop above builds the context it writes with, so a bug inside
	// resolve_context() that folded "kvkk" into "gdpr" would still pass. Drive
	// the real update/check path with the banner's own law and compare the
	// fingerprint the bridge writes with the one the classic page hashes.
	$GLOBALS['faz_test_cookie'] = '';
	unset( $_COOKIE['fazcookie-consent'] );
	$banner->law        = 'kvkk';
	$banner->properties = null;
	$kvkk_update        = $bridge->handle_update( new Faz_AMP_Test_Request(
		$base + array( 'consentStateValue' => 'accepted', 'purposeConsents' => array( 'analytics' => 1 ) ),
		'/faz/v1/amp-consent/update'
	) );
	amp_ok( ! is_wp_error( $kvkk_update ), 'an update under a KVKK banner is accepted' );
	amp_ok(
		false !== strpos( $GLOBALS['faz_test_cookie'] . ',', '__scope.fp:' . faz_scope_fingerprint( 'main-banner', 'kvkk' ) . ',' ),
		'the bridge writes the classic fingerprint for the banner\'s KVKK law'
	);
	$kvkk_check = $bridge->handle_check( new Faz_AMP_Test_Request( $base + array( 'consentStateValue' => 'accepted' ) ) );
	amp_same( $kvkk_check->get_data()['consentStateValue'], 'accepted', 'a KVKK cookie written by handle_update() is accepted by handle_check()' );
	$banner->law = 'gdpr';

	// ── One scope predicate, strict on AMP ──────────────────────────────────
	// The classic blocker and this bridge now share faz_consent_cookie_scope_changed();
	// the bridge keeps its strict reading: a record from another banner is no
	// decision here, and neither is one that carries no scope at all.
	$other_context = $amp_context;
	$other_context['slug']              = 'other-banner';
	$other_context['scope_fingerprint'] = substr( wp_hash( 'other-banner|' . $amp_context['law'], 'auth' ), 0, 32 );
	$other_cookie = AMP_Consent_Rest::build_cookie_value( 'accepted', array( 'analytics' => true ), $other_context, 'cid', time() + 3600, '' );
	amp_same( AMP_Consent_Rest::state_from_cookie( $other_cookie, $amp_context ), false, 'a cookie recorded under another banner is not read as a decision for this one' );
	amp_same( AMP_Consent_Rest::state_from_cookie( 'action:yes,consent:yes,rev:2,necessary:yes,analytics:yes', $amp_context ), false, 'a cookie with no scope keys is not a decision on AMP (strict: no upgrade tolerance)' );

	// ── A record a privacy signal created is not a decision ─────────────────
	// script.js marks the record GPC or a Do Not Sell request creates before
	// the visitor answers the banner as undecided:1, and keeps offering the
	// banner. The AMP page must ask too, and an AMP answer ends that state.
	$undecided_cookie = $cookie . ',undecided:1';
	amp_same( AMP_Consent_Rest::state_from_cookie( $undecided_cookie, $amp_context ), false, 'an undecided (signal-created) record is not read as an AMP decision' );
	$answered = faz_parse_consent_cookie( AMP_Consent_Rest::build_cookie_value( 'rejected', array( 'analytics' => false ), $amp_context, 'cid', time() + 3600, $undecided_cookie, true ) );
	amp_ok( ! isset( $answered['undecided'] ), 'an AMP answer does not carry the undecided flag forward' );
	amp_ok( false !== AMP_Consent_Rest::state_from_cookie( AMP_Consent_Rest::build_cookie_value( 'rejected', array( 'analytics' => false ), $amp_context, 'cid', time() + 3600, $undecided_cookie, true ), $amp_context ), 'and the record it writes reads back as a decision' );

	// ── Clearing cookies must reach AMP as a withdrawal ─────────────────────
	// The signed consentString exists for a browser that REFUSES the publisher
	// cookie in a third-party context. On a same-origin request the cookie is
	// first-party, so its absence means it was deleted — and clearing cookies is
	// a recognised way of withdrawing consent. Falling back to the signed state
	// there answered "accepted" for the rest of the lifetime (up to 180/365
	// days) while the canonical page had already gone back to prompting.
	// decode_state_string() could not catch it: a plain deletion changes neither
	// banner, nor law, nor revision.
	$live_signed = AMP_Consent_Rest::encode_state_string(
		array( 'state' => 'accepted', 'purposes' => array( 'analytics' => true, 'marketing' => true ), 'expires' => time() + 86400 ),
		$context
	);
	$GLOBALS['faz_test_cookie'] = '';

	$_SERVER    = array( 'HTTP_AMP_SAME_ORIGIN' => 'true' );
	$withdrawn  = $bridge->handle_check( new Faz_AMP_Test_Request( $base + array( 'consentStateValue' => 'accepted', 'consentString' => $live_signed ) ) );
	amp_same( $withdrawn->get_data()['consentStateValue'], 'unknown', 'a deleted first-party cookie reaches AMP as a withdrawal, not a stale accept' );
	amp_same( $withdrawn->get_data()['expireCache'], true, 'the withdrawal also expires AMP local storage' );
	amp_same( $withdrawn->get_data()['purposeConsents'], array( 'analytics' => false, 'marketing' => false ), 'every optional purpose is denied after the withdrawal' );

	// From an AMP cache the same missing cookie proves nothing — the browser may
	// simply have refused a third-party Set-Cookie — so the signed state is still
	// the only evidence available and remains authoritative.
	$_SERVER    = array( 'HTTP_ORIGIN' => 'https://publisher-example.cdn.ampproject.org' );
	$from_cache = $bridge->handle_check( new Faz_AMP_Test_Request(
		$base + array(
			'consentStateValue'    => 'accepted',
			'consentString'        => $live_signed,
			'__amp_source_origin'  => 'https://publisher.example',
		)
	) );
	amp_ok( ! is_wp_error( $from_cache ), 'a genuine AMP Cache request is authorized' );
	amp_same( $from_cache->get_data()['consentStateValue'], 'accepted', 'a cached request with no cookie still honours the signed state' );
	$_SERVER    = array( 'HTTP_AMP_SAME_ORIGIN' => 'true' );

	// Failure paths cannot mutate state.
	$before_cookie = $GLOBALS['faz_test_cookie'];
	$bad_scope = $bridge->handle_update( new Faz_AMP_Test_Request( array_merge( $base, array( 'scope' => 'tampered', 'consentStateValue' => 'accepted' ) ), '/faz/v1/amp-consent/update' ) );
	amp_same( $bad_scope->get_error_code(), 'faz_amp_invalid_scope', 'tampered banner scope is rejected' );
	amp_same( $GLOBALS['faz_test_cookie'], $before_cookie, 'invalid scope does not mutate cookie' );
	$bad_instance = $bridge->handle_update( new Faz_AMP_Test_Request( array_merge( $base, array( 'consentInstanceId' => 'other', 'consentStateValue' => 'accepted' ) ), '/faz/v1/amp-consent/update' ) );
	amp_same( $bad_instance->get_error_code(), 'faz_amp_invalid_instance', 'wrong consent instance is rejected' );
	$bad_state = $bridge->handle_update( new Faz_AMP_Test_Request( $base + array( 'consentStateValue' => 'unknown' ), '/faz/v1/amp-consent/update' ) );
	amp_same( $bad_state->get_error_code(), 'faz_amp_invalid_state', 'unknown update state cannot clear or grant consent' );

	// ── Lifetime bounds, at the values where the two rules actually differ ──
	// One update per configuration, reading back the absolute expiry the browser
	// cookie was given. Asserting the exact day count is what makes these able to
	// fail: a floor, a missing ceiling or a swapped law all move the number.
	$faz_expiry_for = function ( $law, $configured ) use ( $bridge, $banner, $base ) {
		$banner->law                = $law;
		$banner->expiry             = $configured;
		$GLOBALS['faz_test_cookie'] = '';
		$response = $bridge->handle_update( new Faz_AMP_Test_Request(
			$base + array( 'consentStateValue' => 'rejected', 'purposeConsent' => array() ),
			'/faz/v1/amp-consent/update'
		) );
		if ( is_wp_error( $response ) ) {
			return -1;
		}
		return (int) round( ( $GLOBALS['faz_test_set_cookie']['expires'] - time() ) / DAY_IN_SECONDS );
	};

	amp_same( $faz_expiry_for( 'ccpa', 2 ), 365, 'CCPA raises an undersized lifetime to its 12-month floor' );
	amp_same( $faz_expiry_for( 'ccpa', 9999 ), 3650, 'CCPA stops at the 3650-day ceiling the banner UI advertises' );
	amp_same( $faz_expiry_for( 'ccpa', 730 ), 730, 'CCPA leaves a configured lifetime below the ceiling alone' );
	amp_same( $faz_expiry_for( 'gdpr', 365 ), 182, 'the GDPR family caps an oversized lifetime at six months' );
	amp_same( $faz_expiry_for( 'gdpr', 30 ), 30, 'a 30-day GDPR re-prompt is stricter than the cap and is kept' );
	amp_same( $faz_expiry_for( 'gdpr', 0 ), 182, 'an absent GDPR configuration still yields a usable lifetime' );
	// "gdpr_ccpa" is a GDPR-family banner for lifetime purposes: resolve_context()
	// folds it to gdpr precisely so it cannot inherit the CCPA floor.
	amp_same( $faz_expiry_for( 'gdpr_ccpa', 90 ), 90, 'a combined GDPR/CCPA banner keeps the stricter GDPR-family rule' );
	$banner->law = 'gdpr'; $banner->expiry = 90;

	// Rendering config and controls.
	$GLOBALS['faz_test_cookie'] = '';
	$amp = ( new ReflectionClass( AMP_Consent::class ) )->newInstanceWithoutConstructor();
	ob_start();
	$amp->output_amp_consent();
	$html = ob_get_clean();
	amp_ok( preg_match( '#<script type="application/json">(.*?)</script>#s', $html, $json_match ) === 1, 'AMP renderer emits JSON configuration' );
	$config = json_decode( $json_match[1], true );
	amp_same( $config['consentRequired'], 'remote', 'render uses remote consent requirement' );
	amp_ok( isset( $config['checkConsentHref'], $config['onUpdateHref'] ), 'render wires checkConsentHref and onUpdateHref' );
	amp_same( $config['purposeConsentRequired'], array( 'analytics', 'marketing' ), 'render requires every optional purpose' );
	amp_same( $config['policy']['default']['timeout']['fallbackAction'], 'reject', 'endpoint timeout fails closed' );
	amp_ok( ! isset( $config['consents'] ), 'render uses current direct amp-consent config, not legacy wrapper' );
	amp_ok( false !== strpos( $html, 'change:faz-amp-consent.setPurpose(analytics=event.checked)' ), 'category checkbox stores explicit true/false using event.checked' );
	amp_ok( false !== strpos( $html, 'accept(purposeConsentDefault=false)' ), 'Save fills every untouched purpose as denied' );
	amp_ok( false !== strpos( $html, 'accept(purposeConsentDefault=true)' ) && false !== strpos( $html, 'reject(purposeConsentDefault=false)' ), 'Accept-all and reject-all persist complete purpose maps' );
	amp_ok( false !== strpos( $html, 'tap:faz-amp-consent.prompt' ), 'post-prompt revisit control remains available' );

	$role_callback = new ReflectionProperty( AMP_Consent::class, 'hide_notice_for_role' );
	$role_callback->setAccessible( true );
	$role_callback->setValue( $amp, static function () { return true; } );
	$render_guard = new ReflectionProperty( AMP_Consent::class, 'consent_output' );
	$render_guard->setAccessible( true );
	$render_guard->setValue( null, false );
	ob_start();
	$amp->output_amp_consent();
	$role_html = ob_get_clean();
	amp_ok( false !== strpos( $role_html, '<amp-consent ' ) && false !== strpos( $role_html, 'checkConsentHref' ), 'a hidden notice keeps AMP remote consent active' );
	amp_ok( false === strpos( $role_html, 'faz-amp-consent-ui' ) && false === strpos( $role_html, 'faz-amp-post-consent' ), 'role suppression omits the AMP prompt and revisit UI' );
	$role_callback->setValue( $amp, null );

	// Markup blocking is narrow, granular and preserves publisher policies.
	//
	// Note the fixture categories: analytics and marketing exist, "functional"
	// does NOT — the state a publisher reaches by hiding or deleting that default
	// category, while amp-iframe/amp-youtube still map to it. That case has its
	// own assertions below.
	$GLOBALS['faz_test_amp_map'] = array(
		'amp-owner-widget'       => 'marketing',
		'amp-owner-filter-multi' => array( 'analytics', 'marketing' ),
		// One configured purpose and one the site does not offer.
		'amp-owner-partial'      => array( 'analytics', 'functional' ),
	);
	$markup = '<amp-analytics type="x"></amp-analytics><amp-ad width="1"></amp-ad><amp-iframe src="x"></amp-iframe><amp-youtube data-videoid="x"></amp-youtube><amp-video src="local.mp4"></amp-video><amp-pixel data-block-on-consent="_auto_reject"></amp-pixel><amp-owner-explicit data-faz-category="analytics"></amp-owner-explicit><amp-owner-purpose data-faz-purpose="marketing"></amp-owner-purpose><amp-owner-multi data-faz-purpose="analytics,marketing"></amp-owner-multi><amp-owner-widget></amp-owner-widget><amp-owner-filter-multi></amp-owner-filter-multi><amp-owner-partial></amp-owner-partial><amp-unknown-widget></amp-unknown-widget>';
	$blocked = $amp->apply_component_blocking( $markup );
	amp_ok( false !== strpos( $blocked, '<amp-analytics data-block-on-consent-purposes="analytics"' ), 'amp-analytics is blocked on analytics purpose' );
	amp_ok( false !== strpos( $blocked, '<amp-ad data-block-on-consent-purposes="marketing"' ), 'amp-ad is blocked on marketing purpose' );

	// ── A mapped purpose the site does not configure ────────────────────────
	// "functional" is a default category, but an admin may hide or delete it, and
	// get_purposes() then omits it. Gating on every configured purpose is clumsy:
	// a YouTube embed ends up waiting on marketing AND analytics, categories that
	// have nothing to do with it. An earlier revision replaced that with
	// data-block-on-consent="_till_accepted" for exactly that reason.
	//
	// It was reverted, and the direction of the trade is why. _till_accepted
	// unblocks on ACCEPTED, and Save sends accept(purposeConsentDefault=false) —
	// so ticking nothing and saving would have loaded the component on a decision
	// that granted no category. Over-blocking is a usability complaint with an
	// obvious remedy; under-blocking is a tracker running without consent.
	amp_ok(
		1 === preg_match( '/<amp-iframe data-block-on-consent-purposes="[^"]*analytics[^"]*"/', $blocked ),
		'a component mapped to an absent purpose stays gated on the purposes that exist'
	);
	amp_ok(
		false === strpos( $blocked, '<amp-youtube data-block-on-consent="_till_accepted"' ),
		'it never unblocks on a bare accept, which Save sends with zero categories granted'
	);
	amp_ok(
		1 === preg_match( '/<amp-youtube data-block-on-consent-purposes="[^"]+"/', $blocked ),
		'the YouTube embed keeps a purpose gate rather than the global decision'
	);
	amp_ok( false !== strpos( $blocked, '<amp-owner-partial data-block-on-consent-purposes="analytics">' ), 'a partly configurable mapping gates on the purposes the site does offer' );
	amp_ok( false !== strpos( $blocked, '<amp-video src="local.mp4">' ), 'unclassified first-party AMP video is not claimed or rewritten' );
	amp_ok( false !== strpos( $blocked, '<amp-pixel data-block-on-consent="_auto_reject">' ), 'publisher-provided consent policy is preserved exactly' );
	amp_ok( false !== strpos( $blocked, '<amp-owner-explicit data-block-on-consent-purposes="analytics" data-faz-category="analytics">' ), 'custom component data-faz-category maps to native AMP purpose blocking' );
	amp_ok( false !== strpos( $blocked, '<amp-owner-purpose data-block-on-consent-purposes="marketing" data-faz-purpose="marketing">' ), 'custom component data-faz-purpose maps to native AMP purpose blocking' );
	amp_ok( false !== strpos( $blocked, '<amp-owner-multi data-block-on-consent-purposes="analytics,marketing" data-faz-purpose="analytics,marketing">' ), 'custom component marker supports multiple required purposes' );
	amp_ok( false !== strpos( $blocked, '<amp-owner-widget data-block-on-consent-purposes="marketing">' ), 'custom component mapping filter is applied' );
	amp_ok( false !== strpos( $blocked, '<amp-owner-filter-multi data-block-on-consent-purposes="analytics,marketing">' ), 'custom component mapping filter supports multiple required purposes' );
	amp_ok( false !== strpos( $blocked, '<amp-unknown-widget></amp-unknown-widget>' ), 'unknown AMP component without declaration remains unchanged' );

	$json_payload = '{"html":"<amp-ad type=\\"serialized\\"></amp-ad>","nested":{"component":"<amp-analytics></amp-analytics>"}}';
	$raw_markup   = '<script type="application/json">' . $json_payload . '</script>'
		. '<style>.fixture::before{content:"<amp-ad></amp-ad>"}</style>'
		. '<textarea><amp-analytics></amp-analytics></textarea>'
		. '<!-- <amp-ad width="99"></amp-ad> -->'
		. '<amp-ad width="1"></amp-ad>';
	$raw_blocked = $amp->apply_component_blocking( $raw_markup );
	amp_ok( false !== strpos( $raw_blocked, '<script type="application/json">' . $json_payload . '</script>' ), 'serialized AMP-looking strings inside application/json stay byte-identical' );
	amp_ok( false !== strpos( $raw_blocked, '<style>.fixture::before{content:"<amp-ad></amp-ad>"}</style>' ), 'AMP-looking CSS strings stay byte-identical' );
	amp_ok( false !== strpos( $raw_blocked, '<textarea><amp-analytics></amp-analytics></textarea>' ), 'AMP-looking textarea content is not treated as live markup' );
	amp_ok( false !== strpos( $raw_blocked, '<!-- <amp-ad width="99"></amp-ad> -->' ), 'commented AMP markup is not rewritten' );
	amp_ok( preg_match( '#<script type="application/json">(.*?)</script>#s', $raw_blocked, $raw_json ) === 1 && is_array( json_decode( $raw_json[1], true ) ), 'the protected application/json block remains valid JSON' );
	amp_ok( false !== strpos( $raw_blocked, '<amp-ad data-block-on-consent-purposes="marketing" width="1">' ), 'a live AMP component beside protected raw text is still gated' );
	unset( $GLOBALS['faz_test_amp_map'] );

	// Accepted decision with no optional purposes must log accepted, not rejected.
	Category_Controller::$items = array( array( 'slug' => 'necessary', 'name' => 'Necessary', 'visibility' => 1 ) );
	$GLOBALS['faz_test_cookie'] = '';
	$before_logs = count( Log_Controller::$rows );
	$no_optional = $bridge->handle_update( new Faz_AMP_Test_Request( $base + array( 'consentStateValue' => 'accepted', 'purposeConsent' => array() ), '/faz/v1/amp-consent/update' ) );
	amp_ok( ! is_wp_error( $no_optional ), 'accepted state without optional categories is valid' );
	amp_same( Log_Controller::$rows[ $before_logs ]['status'], 'accepted', 'zero-purpose accepted state logs as accepted' );

	// Cached pages stop prompting and cannot mutate consent after the global
	// banner runtime is disabled. Deactivating the scoped banner behaves alike.
	$GLOBALS['faz_test_options']['faz_settings']['banner_control']['status'] = false;
	$disabled_check = $bridge->handle_check( new Faz_AMP_Test_Request( $base + array( 'consentStateValue' => 'accepted' ) ) );
	amp_same( $disabled_check->get_data()['consentRequired'], false, 'disabled banner control tells cached AMP pages consent is no longer required' );
	amp_same( $disabled_check->get_data()['expireCache'], true, 'disabled banner control expires cached AMP consent' );
	$before_disabled_cookie = $GLOBALS['faz_test_cookie'];
	$disabled_update = $bridge->handle_update( new Faz_AMP_Test_Request( $base + array( 'consentStateValue' => 'accepted' ), '/faz/v1/amp-consent/update' ) );
	amp_same( $disabled_update->get_error_code(), 'faz_amp_banner_disabled', 'disabled banner control rejects stale AMP updates' );
	amp_same( $GLOBALS['faz_test_cookie'], $before_disabled_cookie, 'disabled banner update cannot mutate consent' );
	$GLOBALS['faz_test_options']['faz_settings']['banner_control']['status'] = true;
	// A cached AMP document naming a banner that no longer resolves. The old
	// answer here was consentRequired:false, which in AMP unblocks EVERY gated
	// component — so renaming or replacing a banner silently turned tracker
	// gating off for everyone still served that document from the cache, until
	// it re-crawled. This assertion used to demand that behaviour.
	//
	// The distinction the bridge now makes: is any banner still active?
	// Restore the optional categories first — an earlier fixture left only
	// "necessary", and a site with no optional purposes cannot show whether the
	// replaced-banner answer denies them.
	Category_Controller::$items = array(
		array( 'slug' => 'necessary', 'name' => 'Necessary', 'visibility' => 1 ),
		array( 'slug' => 'analytics', 'name' => 'Analytics', 'visibility' => 1 ),
		array( 'slug' => 'marketing', 'name' => 'Marketing', 'visibility' => 1 ),
	);
	Banner_Controller::$banner     = false;
	Banner_Controller::$any_active = $banner;
	$replaced_check = $bridge->handle_check( new Faz_AMP_Test_Request( $base + array( 'consentStateValue' => 'accepted' ) ) );
	amp_same( $replaced_check->get_data()['consentRequired'], true, 'a replaced banner still requires consent — the canonical page is prompting for it' );
	amp_same( $replaced_check->get_data()['purposeConsents'], array( 'analytics' => false, 'marketing' => false ), 'a replaced banner denies every optional purpose until the visitor decides' );
	amp_same( $replaced_check->get_data()['expireCache'], true, 'a replaced banner expires the cached AMP decision so the document is refetched' );

	// Only when the publisher has genuinely stopped asking anywhere is
	// "no consent required" the honest answer.
	Banner_Controller::$any_active = false;
	$inactive_check = $bridge->handle_check( new Faz_AMP_Test_Request( $base + array( 'consentStateValue' => 'accepted' ) ) );
	amp_same( $inactive_check->get_data()['consentRequired'], false, 'with no banner active anywhere there is nothing left to gate' );
	amp_same( $inactive_check->get_data()['expireCache'], true, 'inactive scoped banner expires cached AMP consent' );
	Banner_Controller::$banner     = $banner;
	Banner_Controller::$any_active = null;

	// A denied subrequest must clear CORS state left by a previous success.
	$_SERVER = array( 'HTTP_ORIGIN' => 'https://evil.example' );
	$denied_after_success = $bridge->handle_check( new Faz_AMP_Test_Request( $base + array( '__amp_source_origin' => 'https://publisher.example' ) ) );
	amp_same( $denied_after_success->get_error_code(), 'faz_amp_cors_denied', 'denied request after a success still fails CORS' );
	$cors_property = new ReflectionProperty( AMP_Consent_Rest::class, 'cors_origin' );
	$cors_property->setAccessible( true );
	amp_same( $cors_property->getValue( $bridge ), '', 'denied request cannot reuse a previous accepted CORS origin' );
	$_SERVER = array( 'HTTP_AMP_SAME_ORIGIN' => 'true' );

	// Static guard for the error-path header boundary: the route branch removes
	// WordPress's generic reflected CORS headers before checking cors_origin.
	$rest_source = file_get_contents( dirname( __DIR__, 2 ) . '/frontend/class-amp-consent-rest.php' );
	$serve_start = strpos( $rest_source, 'public function serve_cors_headers' );
	$serve_code  = substr( $rest_source, $serve_start, 2200 );
	// strpos() returns false when the needle is absent, and false < N is true
	// after coercion to 0 — comparing positions without first proving both exist
	// gives an assertion that survives the removal of the very call it checks.
	$faz_remove_pos = strpos( $serve_code, "header_remove( 'Access-Control-Allow-Origin' )" );
	$faz_guard_pos  = strpos( $serve_code, "if ( '' !== \$this->cors_origin )" );
	amp_ok(
		false !== $faz_remove_pos && false !== $faz_guard_pos && $faz_remove_pos < $faz_guard_pos,
		'generic WordPress CORS grant is removed even when an AMP route returns an error'
	);

	// The shared cookie helper remains backwards-compatible while enforcing the
	// browser requirement that SameSite=None is never emitted without Secure.
	$bootstrap_source = file_get_contents( dirname( __DIR__, 2 ) . '/faz-cookie-manager.php' );
	amp_ok( false !== strpos( $bootstrap_source, "\$same_site = 'Lax', \$force_secure = null" ), 'shared cookie helper keeps Lax/default call compatibility' );
	amp_ok( false !== strpos( $bootstrap_source, "if ( 'None' === \$same_site && ! \$secure )" ), 'shared cookie helper rejects insecure SameSite=None combinations' );
	amp_ok( false !== strpos( $bootstrap_source, "'samesite' => \$same_site" ) && false !== strpos( $bootstrap_source, "'secure'   => \$secure" ), 'normalized AMP cookie options reach the real setcookie call' );

	// ── The transport the runtime actually uses ────────────────────────────
	// amp-consent serializes its payload as JSON but labels it
	// text/plain;charset=utf-8 so the request stays preflight-free. WordPress
	// parses a body into params only for application/json or form-urlencoded, so
	// with the real runtime every body param was null: check failed its instance
	// comparison and 400'd, update was rejected during dispatch by a `required`
	// arg. The bridge never served a single real AMP request.
	//
	// No assertion could catch that while the request double fed get_param()
	// directly. These post the way the runtime does.
	$_SERVER = array( 'HTTP_AMP_SAME_ORIGIN' => 'true' );
	Banner_Controller::$banner     = $banner;
	Banner_Controller::$any_active = null;
	$GLOBALS['faz_test_cookie'] = '';

	$amp_body = wp_json_encode(
		array(
			'consentInstanceId' => $instance,
			'consentStateValue' => 'accepted',
			'purposeConsents'   => array( 'analytics' => true, 'marketing' => false ),
		)
	);
	// banner/scope travel in the query string, exactly as endpoint_urls() bakes
	// them into checkConsentHref — only the rest comes from the body.
	$url_params = array( 'banner' => 'main-banner', 'scope' => $scope );

	$plain_check = $bridge->handle_check(
		new Faz_AMP_Test_Request( $url_params, '/faz/v1/amp-consent/check', $amp_body, 'text/plain;charset=utf-8' )
	);
	amp_ok( ! is_wp_error( $plain_check ), 'a text/plain AMP check body is understood instead of 400ing' );
	amp_same( $plain_check->get_data()['consentRequired'], true, 'the hydrated check still answers restrictively with no stored state' );

	$plain_update = $bridge->handle_update(
		new Faz_AMP_Test_Request( $url_params, '/faz/v1/amp-consent/update', $amp_body, 'text/plain;charset=utf-8' )
	);
	amp_ok( ! is_wp_error( $plain_update ), 'a text/plain AMP update body reaches the callback instead of rest_missing_callback_param' );
	amp_same( $plain_update->get_data()['consentStateValue'], 'accepted', 'the decision carried in the text/plain body is the one recorded' );
	amp_ok( false !== strpos( $GLOBALS['faz_test_cookie'], 'analytics:yes' ), 'a granted purpose from the text/plain body reaches the cookie' );
	amp_ok( false !== strpos( $GLOBALS['faz_test_cookie'], 'marketing:no' ), 'a denied purpose from the text/plain body reaches the cookie' );

	// A URL param must win over a body key claiming otherwise: banner and scope
	// are what the server itself signed into the endpoint URL.
	$spoof_body = wp_json_encode(
		array(
			'consentInstanceId' => $instance,
			'consentStateValue' => 'accepted',
			'banner'            => 'attacker-banner',
			'scope'             => 'forged',
		)
	);
	$spoofed = $bridge->handle_check(
		new Faz_AMP_Test_Request( $url_params, '/faz/v1/amp-consent/check', $spoof_body, 'text/plain;charset=utf-8' )
	);
	amp_ok( ! is_wp_error( $spoofed ), 'a body key cannot override the signed banner/scope from the URL' );

	// An update with no state anywhere is refused by the callback, since the
	// route arg can no longer enforce it during dispatch.
	$stateless = $bridge->handle_update(
		new Faz_AMP_Test_Request( $url_params, '/faz/v1/amp-consent/update', wp_json_encode( array( 'consentInstanceId' => $instance ) ), 'text/plain;charset=utf-8' )
	);
	amp_ok( is_wp_error( $stateless ), 'an update carrying no consent state is still rejected' );
	amp_same( $stateless->get_error_code(), 'faz_amp_missing_state', 'the missing-state rejection is explicit rather than a dispatch-level 400' );

	// Malformed JSON must be ignored rather than throwing or half-populating
	// params: the request then simply has no stored state, which is the
	// restrictive answer.
	$garbage_request = new Faz_AMP_Test_Request( $url_params, '/faz/v1/amp-consent/check', '{not json', 'text/plain;charset=utf-8' );
	$garbage         = $bridge->handle_check( $garbage_request );
	amp_same( $garbage_request->get_param( 'consentStateValue' ), null, 'a malformed body injects no params' );
	// It fails, and failing is right: with nothing decoded there is no
	// consentInstanceId, and an unidentified check must not be answered. What
	// matters is that it is a clean, explicit rejection rather than a crash or a
	// permissive default.
	amp_ok( is_wp_error( $garbage ), 'a malformed body is rejected rather than answered' );
	amp_same( $garbage->get_error_code(), 'faz_amp_invalid_instance', 'the rejection names the missing instance instead of failing open' );

	// ── Blocking coverage ───────────────────────────────────────────────────
	// amp-embed is the documented ALIAS of amp-ad and is how Taboola/Outbrain
	// embeds are conventionally written. It was absent from the map, so
	// advertising rendered before consent on exactly the placements most likely
	// to carry it — while the feature claimed advertising was natively blocked.
	$amp_source = file_get_contents( dirname( __DIR__, 2 ) . '/frontend/class-amp-consent.php' );
	foreach ( array( 'amp-embed', 'amp-story-auto-ads' ) as $ad_component ) {
		amp_ok(
			(bool) preg_match( "/'" . preg_quote( $ad_component, '/' ) . "'\\s*=>\\s*'marketing'/", $amp_source ),
			"{$ad_component} is gated as advertising"
		);
	}
	foreach ( array( 'amp-brightcove', 'amp-dailymotion', 'amp-jwplayer', 'amp-tiktok', 'amp-reddit', 'amp-connatix-player', 'amp-3q-player', 'amp-brid-player' ) as $embed_component ) {
		amp_ok(
			false !== strpos( $amp_source, "'" . $embed_component . "'" ),
			"{$embed_component} is gated rather than left to load before consent"
		);
	}

	// ── Preflight ──────────────────────────────────────────────────────────
	// Core answers OPTIONS at rest_pre_dispatch priority 10, before any route
	// callback, so the bridge has exactly one place to establish the CORS origin
	// for a preflight. Running later meant serve_cors_headers() had nothing to
	// emit and stripped the header core had set — every real preflight failed.
	$preflight_hook = null;
	foreach ( $GLOBALS['faz_test_filters'] as $registered_filter ) {
		if ( 'rest_pre_dispatch' === $registered_filter['hook'] ) {
			$preflight_hook = $registered_filter;
		}
	}
	amp_ok( null !== $preflight_hook, 'the bridge hooks rest_pre_dispatch for preflight' );
	amp_same( $preflight_hook ? $preflight_hook['priority'] : 0, 9, 'it runs before core answers OPTIONS at priority 10' );

	// A denied preflight must leave no origin behind: emitting nothing makes the
	// browser refuse the follow-up request, which is the fail-closed direction.
	$_SERVER = array( 'HTTP_AMP_SAME_ORIGIN' => 'true' );
	$ok_preflight = new Faz_AMP_Test_Request( array(), '/faz/v1/amp-consent/check', '', '', 'OPTIONS' );
	amp_same( $bridge->authorize_preflight( null, null, $ok_preflight ), null, 'preflight authorisation is a side effect, never a response' );
	amp_same( $bridge->cors_origin_for_tests(), 'https://publisher.example', 'a same-origin preflight establishes the origin core will need' );

	// A denied origin must leave nothing behind: with no origin recorded,
	// serve_cors_headers() emits none and the browser refuses the follow-up.
	$_SERVER = array( 'HTTP_ORIGIN' => 'https://evil.example' );
	$bridge->authorize_preflight( null, null, new Faz_AMP_Test_Request( array(), '/faz/v1/amp-consent/check', '', '', 'OPTIONS' ) );
	amp_same( $bridge->cors_origin_for_tests(), '', 'a foreign preflight origin is not recorded' );

	// A POST is left to the normal path, and an unrelated route is ignored.
	$_SERVER = array( 'HTTP_AMP_SAME_ORIGIN' => 'true' );
	$bridge->authorize_preflight( null, null, new Faz_AMP_Test_Request( array(), '/faz/v1/amp-consent/check', '', '', 'POST' ) );
	amp_same( $bridge->cors_origin_for_tests(), '', 'a POST is not treated as a preflight' );
	$bridge->authorize_preflight( null, null, new Faz_AMP_Test_Request( array(), '/wp/v2/posts', '', '', 'OPTIONS' ) );
	amp_same( $bridge->cors_origin_for_tests(), '', 'an unrelated route is left alone' );

	// WordPress matches route patterns case-insensitively, so a case variant
	// reaches the handlers; it must reach the preflight guard too.
	$_SERVER = array( 'HTTP_AMP_SAME_ORIGIN' => 'true' );
	$bridge->authorize_preflight( null, null, new Faz_AMP_Test_Request( array(), '/faz/v1/AMP-Consent/Check', '', '', 'OPTIONS' ) );
	amp_same( $bridge->cors_origin_for_tests(), 'https://publisher.example', 'a case-variant route is authorised by the preflight guard' );
	$bridge->authorize_preflight( null, null, new Faz_AMP_Test_Request( array(), '/faz/v1/AMP-CONSENT/update', '', '', 'POST' ) );
	amp_same( $bridge->cors_origin_for_tests(), '', 'and a case-variant request resets the inherited origin' );

	// ── Where a logged AMP consent claims to have been given ───────────────
	// resolve_consent_url() trusts the referer only when its origin is the
	// publisher's own or the AMP cache origin already accepted for this request,
	// and otherwise records the home URL. The rejection path carries the risk: an
	// attacker-chosen referer written into the accountability record is a false
	// statement about where consent was collected, in the one table meant to be
	// evidence. Nothing asserted on the url field before this.
	$faz_logged_url = function ( $server, $params ) use ( $bridge, $base ) {
		$GLOBALS['faz_test_cookie'] = '';
		$_SERVER                    = $server;
		$before                     = count( Log_Controller::$rows );
		$response                   = $bridge->handle_update( new Faz_AMP_Test_Request(
			$base + $params + array( 'consentStateValue' => 'accepted', 'purposeConsent' => array() ),
			'/faz/v1/amp-consent/update'
		) );
		if ( is_wp_error( $response ) || count( Log_Controller::$rows ) === $before ) {
			return '';
		}
		$rows = Log_Controller::$rows;
		$row  = end( $rows );
		return $row['url'];
	};

	amp_same(
		$faz_logged_url(
			array( 'HTTP_AMP_SAME_ORIGIN' => 'true', 'HTTP_REFERER' => 'https://publisher.example/amp/article/' ),
			array()
		),
		'https://publisher.example/amp/article/',
		'a referer from the publisher itself is recorded as the consent page'
	);
	amp_same(
		$faz_logged_url(
			array(
				'HTTP_ORIGIN'  => 'https://publisher-example.cdn.ampproject.org',
				'HTTP_REFERER' => 'https://publisher-example.cdn.ampproject.org/c/s/publisher.example/amp/article/',
			),
			array( '__amp_source_origin' => 'https://publisher.example' )
		),
		'https://publisher-example.cdn.ampproject.org/c/s/publisher.example/amp/article/',
		'the AMP cache document accepted for this request is recorded as given'
	);
	amp_same(
		$faz_logged_url(
			array( 'HTTP_AMP_SAME_ORIGIN' => 'true', 'HTTP_REFERER' => 'https://evil.example/claimed-page/' ),
			array()
		),
		'https://publisher.example/',
		'a foreign referer is replaced by the home URL rather than recorded as fact'
	);
	amp_same(
		$faz_logged_url( array( 'HTTP_AMP_SAME_ORIGIN' => 'true' ), array() ),
		'https://publisher.example/',
		'and a request with no referer falls back to the home URL'
	);

	// ── A structured value where a scalar belongs ──────────────────────────
	// A body like {"consentStateValue":{"a":1}} used to be hydrated as-is and
	// then handed to sanitize_key( (string) $value ), which emits "Array to string
	// conversion". The answer stayed fail-closed, so this was never a hole — but
	// filling a publisher's error log is something any stranger could do on
	// demand. Values are now dropped at the boundary unless the key's shape allows
	// them, leaving a request that simply carries no state.
	$_SERVER            = array( 'HTTP_AMP_SAME_ORIGIN' => 'true' );
	$structured_request = new Faz_AMP_Test_Request(
		$url_params,
		'/faz/v1/amp-consent/update',
		wp_json_encode(
			array(
				'consentInstanceId' => $instance,
				'consentStateValue' => array( 'a' => 1 ),
				// The mirror image: a scalar where the purpose map belongs.
				'purposeConsents'   => 'not-a-map',
			)
		),
		'text/plain;charset=utf-8'
	);
	$faz_php_diagnostics = array();
	set_error_handler(
		function ( $errno, $errstr ) use ( &$faz_php_diagnostics ) {
			$faz_php_diagnostics[] = $errstr;
			return true;
		}
	);
	$structured = $bridge->handle_update( $structured_request );
	restore_error_handler();
	amp_same( $structured_request->get_param( 'consentStateValue' ), null, 'a structured value never becomes a scalar param' );
	amp_same( $structured_request->get_param( 'purposeConsents' ), null, 'nor a scalar a purpose map' );
	amp_ok( is_wp_error( $structured ), 'the malformed update is refused' );
	amp_same( $structured->get_error_code(), 'faz_amp_missing_state', 'and refused for the honest reason: no state was sent' );
	amp_ok( empty( $faz_php_diagnostics ), 'handling it raises no PHP diagnostics: ' . implode( ' | ', $faz_php_diagnostics ) );

	// ── Two slugs that used to share one AMP action argument ───────────────
	// setPurpose() arguments must be plain identifiers, so hyphens become
	// underscores — and "social-media" and "social_media" are both legal
	// admin-editable slugs that collapsed onto "social_media". Both boxes then
	// reported under one name and the server, matching the underscore form back to
	// the hyphenated slug, gave both categories the same answer: ticking one
	// granted the other. Granting a category the visitor did not choose is the one
	// direction this bridge may never fail in.
	$_SERVER                    = array( 'HTTP_AMP_SAME_ORIGIN' => 'true' );
	Category_Controller::$items = array(
		array( 'slug' => 'necessary', 'name' => 'Necessary', 'visibility' => 1 ),
		array( 'slug' => 'social-media', 'name' => 'Social media', 'visibility' => 1 ),
		array( 'slug' => 'social_media', 'name' => 'Social media (legacy)', 'visibility' => 1 ),
	);
	$collide_purposes = AMP_Consent_Rest::get_purposes();
	$collide_args     = AMP_Consent_Rest::purpose_action_args( $collide_purposes );
	amp_same( count( array_unique( array_values( $collide_args ) ) ), 2, 'two colliding slugs get two distinct action arguments' );
	amp_ok( false === strpos( $collide_args['social-media'], '-' ), 'the hyphenated slug still yields an identifier AMP can parse' );
	$faz_arg_shadows_slug = false;
	foreach ( $collide_args as $faz_purpose_id => $faz_arg ) {
		if ( $faz_arg !== $faz_purpose_id && isset( $collide_args[ $faz_arg ] ) ) {
			// An argument equal to ANOTHER category's slug is the same ambiguity
			// wearing a different hat: the server could not tell whose answer it is.
			$faz_arg_shadows_slug = true;
		}
	}
	amp_ok( ! $faz_arg_shadows_slug, 'no action argument doubles as a different category slug' );

	amp_same(
		AMP_Consent_Rest::normalize_purpose_consent( array( $collide_args['social_media'] => 1 ), $collide_purposes, 'accepted' ),
		array( 'social-media' => false, 'social_media' => true ),
		'granting the underscore category leaves the hyphenated one denied'
	);
	amp_same(
		AMP_Consent_Rest::normalize_purpose_consent( array( $collide_args['social-media'] => 1 ), $collide_purposes, 'accepted' ),
		array( 'social-media' => true, 'social_media' => false ),
		'and granting the hyphenated category leaves the underscore one denied'
	);
	// The plain slug stays readable, because that is the vocabulary of the signed
	// consentString and of the bridge's own purposeConsents responses.
	amp_same(
		AMP_Consent_Rest::normalize_purpose_consent( array( 'social-media' => 1 ), $collide_purposes, 'accepted' ),
		array( 'social-media' => true, 'social_media' => false ),
		'a stored map keyed by the raw slug still round-trips'
	);

	// The rendered markup is where the collision was produced, so it gets its own
	// assertion. output_amp_consent() renders once per request by design; the
	// static guard has to be released to render a second fixture.
	$faz_render_guard = new ReflectionProperty( AMP_Consent::class, 'consent_output' );
	$faz_render_guard->setAccessible( true );
	$faz_render_guard->setValue( null, false );
	ob_start();
	$amp->output_amp_consent();
	$collide_html = ob_get_clean();
	amp_ok( preg_match( '#<script type="application/json">(.*?)</script>#s', $collide_html, $collide_json_match ) === 1, 'colliding-purpose fixture emits AMP configuration' );
	$collide_config = json_decode( $collide_json_match[1], true );
	amp_same(
		$collide_config['purposeConsentRequired'],
		array_values( $collide_args ),
		'purposeConsentRequired uses the same collision-safe identifiers as the checkboxes'
	);
	foreach ( $collide_args as $faz_purpose_id => $faz_arg ) {
		amp_ok(
			// The trailing "=event.checked)" closes the needle: without it
			// "setPurpose(social_media" also matches the social_media_2 call and the
			// assertion passes for the wrong checkbox.
			false !== strpos( $collide_html, 'setPurpose(' . $faz_arg . '=event.checked)' ),
			"the '{$faz_purpose_id}' checkbox reports under its own argument"
		);
	}
	amp_same( substr_count( $collide_html, '.setPurpose(' ), 2, 'two categories render exactly two setPurpose calls' );
	$collide_blocked = $amp->apply_component_blocking( '<amp-owner-social data-faz-purpose="social-media"></amp-owner-social>' );
	amp_ok(
		false !== strpos( $collide_blocked, 'data-block-on-consent-purposes="' . $collide_args['social-media'] . '"' ),
		'a component gate uses the same identifier as the hyphenated category checkbox'
	);
	amp_same(
		AMP_Consent_Rest::purpose_values_for_amp(
			array( 'social-media' => true, 'social_media' => false ),
			$collide_purposes
		),
		array( $collide_args['social-media'] => true, $collide_args['social_media'] => false ),
		'REST responses expose the same identifiers while persisted consent keeps raw slugs'
	);

	Category_Controller::$items = array(
		array( 'slug' => 'necessary', 'name' => 'Necessary', 'visibility' => 1 ),
		array( 'slug' => 'analytics', 'name' => 'Analytics', 'visibility' => 1 ),
		array( 'slug' => 'marketing', 'name' => 'Marketing', 'visibility' => 1 ),
	);

	// ── The log row says what the cookie it wrote says ─────────────────────
	// An AMP accept under GPC keeps a service the visitor accepted on its own
	// embed (svc.<id>:yes + gpcx.<id>:1) in the cookie, but logged only the
	// purposes: the row claimed no exception while the cookie carried one. That
	// row then ended the carry chain for the next classic page, whose exception
	// was judged afresh, and reported every following post as a "new" exception.
	$_SERVER                      = array( 'HTTP_AMP_SAME_ORIGIN' => 'true', 'HTTP_SEC_GPC' => '1' );
	$_COOKIE['fazcookie-consent'] = 'consentid:amp-gpcx,consent:yes,action:yes,necessary:yes,gpc:1,svc.maps:yes,gpcx.maps:1,gpcx.ghost:1,rev:2';
	$GLOBALS['faz_test_cookie']   = $_COOKIE['fazcookie-consent'];
	Log_Controller::$rows         = array();
	$bridge->handle_update( new Faz_AMP_Test_Request(
		$base + array( 'consentStateValue' => 'accepted', 'purposeConsents' => array( 'analytics' => 1, 'marketing' => 1 ) ),
		'/faz/v1/amp-consent/update'
	) );
	$faz_gpcx_row = end( Log_Controller::$rows );
	$faz_gpcx_cat = is_array( $faz_gpcx_row ) && isset( $faz_gpcx_row['categories'] ) ? $faz_gpcx_row['categories'] : array();
	amp_same( isset( $faz_gpcx_cat['meta.gpc_exception.maps'] ) ? $faz_gpcx_cat['meta.gpc_exception.maps'] : '', 'yes', 'an exception the AMP cookie preserves is recorded in its log row' );
	amp_ok( ! isset( $faz_gpcx_cat['meta.gpc_exception.ghost'] ), 'a marker the cookie drops is not logged as an exception' );
	unset( $_COOKIE['fazcookie-consent'] );
	$_COOKIE['fazcookie-consent'] = 'consentid:amp-gpcx,consent:yes,action:yes,necessary:yes,gpc:1,svc.maps:yes,gpcx.maps:1,rev:2';
	Log_Controller::$rows         = array();
	$bridge->handle_update( new Faz_AMP_Test_Request(
		$base + array( 'consentStateValue' => 'rejected', 'purposeConsents' => array() ),
		'/faz/v1/amp-consent/update'
	) );
	$faz_gpcx_rej = end( Log_Controller::$rows );
	amp_ok( is_array( $faz_gpcx_rej ) && ! isset( $faz_gpcx_rej['categories']['meta.gpc_exception.maps'] ), 'a reject, which withdraws the exception, logs none' );
	unset( $_COOKIE['fazcookie-consent'] );
	$_SERVER = array( 'HTTP_AMP_SAME_ORIGIN' => 'true' );

	// ── A visitor who turned on what the signal closes ─────────────────────
	// script.js records that consent as gpc_override:<slugs>, the ones it named. AMP reads the same
	// cookie, so it must not close again what the visitor opened, nor let the
	// consent outlive a refusal.
	$faz_over_items = Category_Controller::$items;
	Category_Controller::$items[2]['sell_personal_data'] = 1;
	$_SERVER                      = array( 'HTTP_AMP_SAME_ORIGIN' => 'true' );
	$bridge->handle_update( new Faz_AMP_Test_Request(
		$base + array( 'consentStateValue' => 'accepted', 'purposeConsents' => array( 'analytics' => 1, 'marketing' => 1 ) ),
		'/faz/v1/amp-consent/update'
	) );
	$faz_over = $GLOBALS['faz_test_cookie'] . ',gpc_override:marketing';
	$faz_amp_accept = function ( $cookie, $state, $purposes, $extra = array(), $server = array( 'HTTP_SEC_GPC' => '1' ) ) use ( $bridge, $base ) {
		$_SERVER = array( 'HTTP_AMP_SAME_ORIGIN' => 'true' ) + $server;
		$_COOKIE = array( 'fazcookie-consent' => $cookie ) + $extra;
		$GLOBALS['faz_test_cookie'] = $cookie;
		Log_Controller::$rows       = array();
		$response = $bridge->handle_update( new Faz_AMP_Test_Request(
			$base + array( 'consentStateValue' => $state, 'purposeConsents' => $purposes ),
			'/faz/v1/amp-consent/update'
		) );
		if ( is_wp_error( $response ) || true !== $response->get_data()['updated'] ) {
			// The cookie read below would be the one sent: no check may pass on it.
			amp_ok( false, 'AMP saved the choice' . ( is_wp_error( $response ) ? ': ' . $response->get_error_code() : '' ) );
			return array( array( 'marketing' => '', 'gpc' => '' ), array() );
		}
		$row = end( Log_Controller::$rows );
		return array( faz_parse_consent_cookie( $GLOBALS['faz_test_cookie'] ), is_array( $row ) ? $row['categories'] : array() );
	};
	$_SERVER = array( 'HTTP_AMP_SAME_ORIGIN' => 'true', 'HTTP_SEC_GPC' => '1' );
	$_COOKIE = array( 'fazcookie-consent' => $faz_over );
	$GLOBALS['faz_test_cookie'] = $faz_over;
	$faz_over_check = $bridge->handle_check( new Faz_AMP_Test_Request( $base + array( 'consentStateValue' => 'accepted' ) ) );
	amp_same( $faz_over_check->get_data()['purposeConsents'], array( 'analytics' => true, 'marketing' => true ), 'AMP keeps on what the visitor turned on despite GPC' );
	$_COOKIE = array( 'fazcookie-consent' => $faz_over, 'fazcookie-dnsmpi' => '1' );
	$faz_over_check = $bridge->handle_check( new Faz_AMP_Test_Request( $base + array( 'consentStateValue' => 'accepted' ) ) );
	amp_same( $faz_over_check->get_data()['purposeConsents'], array( 'analytics' => true, 'marketing' => false ), 'but not over a Do Not Sell request' );
	$faz_all = array( 'analytics' => 1, 'marketing' => 1 );
	list( $faz_o_cookie, $faz_o_log ) = $faz_amp_accept( $faz_over, 'accepted', $faz_all );
	amp_ok( 'yes' === $faz_o_cookie['marketing'] && isset( $faz_o_cookie['gpc_override'] ) && 'marketing' === $faz_o_cookie['gpc_override'] && ! isset( $faz_o_cookie['gpc'] ), 'an AMP accept keeps the category and the consent' );
	amp_same( isset( $faz_o_log['meta.gpc_override'] ) ? $faz_o_log['meta.gpc_override'] : '', 'yes', 'and its log row says so' );
	list( $faz_o_cookie, $faz_o_log ) = $faz_amp_accept( $faz_over, 'rejected', array() );
	amp_ok( 'no' === $faz_o_cookie['marketing'] && ! isset( $faz_o_cookie['gpc_override'] ) && '1' === $faz_o_cookie['gpc'], 'an AMP reject ends it: the signal binds again' );
	amp_ok( ! isset( $faz_o_log['meta.gpc_override'] ), 'and logs none' );
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_over, 'accepted', array( 'analytics' => 1 ) );
	amp_ok( 'no' === $faz_o_cookie['marketing'] && ! isset( $faz_o_cookie['gpc_override'] ) && '1' === $faz_o_cookie['gpc'], 'so does an AMP choice that leaves every sale or sharing category out' );
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_over, 'accepted', $faz_all, array( 'fazcookie-dnsmpi' => '1' ) );
	amp_ok( 'no' === $faz_o_cookie['marketing'] && ! isset( $faz_o_cookie['gpc_override'] ), 'and a Do Not Sell request' );
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_over, 'accepted', $faz_all, array(), array() );
	amp_ok( 'yes' === $faz_o_cookie['marketing'] && ! isset( $faz_o_cookie['gpc_override'] ), 'without the signal it is not carried on' );
	list( $faz_o_cookie ) = $faz_amp_accept( str_replace( '__scope.fp:', '__scope.fp:x', $faz_over ), 'accepted', $faz_all );
	amp_ok( 'no' === $faz_o_cookie['marketing'] && ! isset( $faz_o_cookie['gpc_override'] ), 'a consent given to another banner does not count' );
	list( $faz_o_cookie ) = $faz_amp_accept( str_replace( 'gpc_override:marketing', 'gpc_override:1', $faz_over ), 'accepted', $faz_all );
	amp_ok( 'no' === $faz_o_cookie['marketing'] && ! isset( $faz_o_cookie['gpc_override'] ), 'nor one that names no category' );
	// With per-service consent the browser keeps the override while one service
	// of a named category is on, whatever the category itself says.
	$faz_off = str_replace( 'marketing:yes', 'marketing:no', $faz_over );
	// With the option off a svc.* grant is a leftover: it must not keep the
	// override, or the next Accept All would turn marketing on without the notice.
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_off . ',svc.facebook:yes', 'accepted', array( 'analytics' => 1 ) );
	amp_ok( ! isset( $faz_o_cookie['gpc_override'] ) && '1' === $faz_o_cookie['gpc'], 'a service grant left from before the option was turned off does not keep it' );
	list( $faz_o_cookie ) = $faz_amp_accept( $GLOBALS['faz_test_cookie'], 'accepted', $faz_all );
	amp_ok( 'no' === $faz_o_cookie['marketing'], 'and the next AMP accept leaves the category closed' );
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_off . ',svc.facebook:yes,gpcx.facebook:1', 'accepted', array( 'analytics' => 1 ) );
	amp_ok( isset( $faz_o_cookie['gpc_override'] ) && 'yes' === ( $faz_o_cookie['svc.facebook'] ?? '' ), 'an embed opened on its own does' );
	$GLOBALS['faz_test_options']['faz_settings']['banner_control']['per_service_consent'] = true;
	// Hiding a category the visitor was told about takes nothing back.
	Category_Controller::$items[2]['visibility'] = 0;
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_off . ',svc.facebook:yes', 'accepted', array( 'analytics' => 1 ) );
	amp_ok( 'marketing' === ( $faz_o_cookie['gpc_override'] ?? '' ) && 'yes' === ( $faz_o_cookie['svc.facebook'] ?? '' ) && 'no' === $faz_o_cookie['marketing'], 'a service keeps it also in a category hidden since' );
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_over, 'accepted', array( 'analytics' => 1 ) );
	amp_ok( isset( $faz_o_cookie['gpc_override'] ) && 'yes' === $faz_o_cookie['marketing'], 'so does that category itself, if it was on' );
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_off, 'accepted', array( 'analytics' => 1 ) );
	amp_ok( ! isset( $faz_o_cookie['gpc_override'] ) && '1' === $faz_o_cookie['gpc'], 'with nothing on in it the signal binds again' );
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_over . ',svc.facebook:yes', 'accepted', array( 'analytics' => 1 ), array( 'fazcookie-dnsmpi' => '1' ) );
	amp_ok( ! isset( $faz_o_cookie['gpc_override'] ) && ! isset( $faz_o_cookie['svc.facebook'] ), 'and a Do Not Sell request still ends it' );
	Category_Controller::$items[2]['visibility'] = 1;
	foreach ( array( 'facebook' => 'a service of a named category', 'booking' => 'so does a cookie the administrator declared' ) as $faz_svc => $faz_what ) {
		list( $faz_o_cookie ) = $faz_amp_accept( $faz_off . ",svc.{$faz_svc}:yes", 'accepted', array( 'analytics' => 1 ) );
		amp_ok( 'no' === $faz_o_cookie['marketing'] && isset( $faz_o_cookie['gpc_override'], $faz_o_cookie[ 'svc.' . $faz_svc ] ) && ! isset( $faz_o_cookie['gpc'] ), "{$faz_what} keeps it, and stays on" );
	}
	foreach ( array( 'google-analytics:yes' => 'one of another category does not', 'facebook:no' => 'nor one refused', 'unknown-thing:yes' => 'nor one nobody knows' ) as $faz_svc => $faz_what ) {
		list( $faz_o_cookie ) = $faz_amp_accept( $faz_off . ",svc.{$faz_svc}", 'accepted', array( 'analytics' => 1 ) );
		amp_ok( ! isset( $faz_o_cookie['gpc_override'] ) && '1' === $faz_o_cookie['gpc'], $faz_what );
	}
	// A site can move a service to another category with the two filters the
	// browser's list goes through: the category it has there is the one that counts.
	$faz_move = function ( $id, $category ) {
		return function ( $services ) use ( $id, $category ) {
			foreach ( $services as $i => $service ) {
				if ( $id === $service['id'] ) { $services[ $i ]['category'] = $category; }
			}
			return $services;
		};
	};
	foreach ( array(
		array( 'faz_enforceable_services', 'facebook', 'analytics', false, 'a service moved out of the named category no longer keeps it' ),
		array( 'faz_per_service_services', 'facebook', 'analytics', false, 'also when only the list with the toggles is filtered' ),
		array( 'faz_enforceable_services', 'google-analytics', 'marketing', true, 'one moved into it does' ),
		array( 'faz_per_service_services', 'google-analytics', 'marketing', true, 'by either filter' ),
		array( 'faz_enforceable_services', 'booking', 'analytics', false, 'a declared cookie follows the same rule' ),
		array( 'faz_enforceable_services', 'youtube', 'analytics', true, 'moving another service changes nothing for this one', 'facebook' ),
	) as $faz_case ) {
		list( $faz_hook, $faz_svc, $faz_cat, $faz_kept, $faz_what ) = $faz_case;
		$GLOBALS['faz_test_service_filters'] = array( $faz_hook => $faz_move( $faz_svc, $faz_cat ) );
		list( $faz_o_cookie ) = $faz_amp_accept( $faz_off . ',svc.' . ( $faz_case[5] ?? $faz_svc ) . ':yes', 'accepted', array( 'analytics' => 1 ) );
		amp_same( isset( $faz_o_cookie['gpc_override'] ), $faz_kept, $faz_what );
	}
	// A provider the scanner found is in the list with the toggles as the
	// database has it: there only faz_per_service_services moves it.
	$GLOBALS['faz_test_transients']['faz_detected_cookie_names'] = array( '_FBP' );
	foreach ( array(
		array( 'faz_enforceable_services', 'facebook', 'analytics', true, 'the category of a service the scanner found is not the enforceable list\'s' ),
		array( 'faz_per_service_services', 'facebook', 'analytics', false, 'but that of the list with the toggles' ),
		array( 'faz_enforceable_services', 'google-analytics', 'marketing', true, 'one it did not find follows the enforceable list' ),
	) as $faz_case ) {
		list( $faz_hook, $faz_svc, $faz_cat, $faz_kept, $faz_what ) = $faz_case;
		$GLOBALS['faz_test_service_filters'] = array( $faz_hook => $faz_move( $faz_svc, $faz_cat ) );
		list( $faz_o_cookie ) = $faz_amp_accept( $faz_off . ',svc.' . $faz_svc . ':yes', 'accepted', array( 'analytics' => 1 ) );
		amp_ok( $faz_kept === isset( $faz_o_cookie['gpc_override'] ) && $faz_kept === isset( $faz_o_cookie[ 'svc.' . $faz_svc ] ), $faz_what );
	}
	$GLOBALS['faz_test_options']['faz_settings']['banner_control']['per_service_consent'] = false;
	$GLOBALS['faz_test_service_filters'] = array( 'faz_per_service_services' => $faz_move( 'facebook', 'analytics' ) );
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_off . ',svc.facebook:yes,gpcx.facebook:1', 'accepted', array( 'analytics' => 1 ) );
	amp_ok( isset( $faz_o_cookie['gpc_override'] ), 'with the option off there is no list with toggles to move it in' );
	$GLOBALS['faz_test_options']['faz_settings']['banner_control']['per_service_consent'] = true;
	unset( $GLOBALS['faz_test_transients']['faz_detected_cookie_names'] );
	$GLOBALS['faz_test_service_filters'] = array(
		'faz_enforceable_services' => function ( $services ) {
			$services[] = array( 'id' => 'house-widget', 'label' => 'Widget', 'category' => 'marketing', 'patterns' => array(), 'cookies' => array() );
			return $services;
		},
	);
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_off . ',svc.house-widget:yes', 'accepted', array( 'analytics' => 1 ) );
	amp_ok( isset( $faz_o_cookie['gpc_override'] ), 'and a service the site adds counts too' );
	$GLOBALS['faz_test_service_filters'] = array( 'faz_per_service_services' => function () { return array(); } );
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_off . ',svc.facebook:yes', 'accepted', array( 'analytics' => 1 ) );
	amp_ok( isset( $faz_o_cookie['gpc_override'] ), 'one without a toggle is read from the enforceable list' );
	$GLOBALS['faz_test_service_filters'] = array();
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_off . ',svc.facebook:yes', 'rejected', array() );
	amp_ok( ! isset( $faz_o_cookie['gpc_override'] ) && ! isset( $faz_o_cookie['svc.facebook'] ), 'and a reject ends it with a service on too' );
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_off . ',svc.facebook:yes', 'accepted', array( 'analytics' => 1 ), array( 'fazcookie-dnsmpi' => '1' ) );
	amp_ok( ! isset( $faz_o_cookie['gpc_override'] ) && ! isset( $faz_o_cookie['svc.facebook'] ), 'as does a Do Not Sell request' );
	// Issued under a longer lifetime than the banner now allows: the check asks
	// again, so the answer to it is a new one.
	$faz_long = preg_replace( '/(^|,)exp:\d+/', '${1}exp:' . ( time() + 400 * DAY_IN_SECONDS ), $faz_over, 1, $faz_long_n );
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_long, 'accepted', $faz_all );
	amp_ok( 1 === $faz_long_n && 'no' === $faz_o_cookie['marketing'] && ! isset( $faz_o_cookie['gpc_override'] ), 'nor one in a record that outlives the allowed lifetime' );
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_over . ',secret:no,svc.clip:yes,gpcx.clip:1', 'accepted', $faz_all );
	amp_ok( isset( $faz_o_cookie['gpcx.clip'], $faz_o_cookie['svc.clip'] ), 'an embed opened on its own stays open next to it' );
	Category_Controller::$items[1]['sell_personal_data'] = 1;
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_over, 'accepted', $faz_all );
	amp_ok( 'yes' === $faz_o_cookie['marketing'] && 'no' === $faz_o_cookie['analytics'], 'a category flagged later was not named: the signal still closes it' );
	$faz_granular = ',svc.google-analytics:yes,ck.google-analytics._ga:yes,svc.facebook:yes,ck.facebook._fbp:no,svc.nobody-knows:yes';
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_over . $faz_granular, 'accepted', $faz_all );
	amp_ok( ! isset( $faz_o_cookie['svc.google-analytics'] ) && ! isset( $faz_o_cookie['ck.google-analytics._ga'] ), 'with the service and cookie grants inside it' );
	amp_ok( ! isset( $faz_o_cookie['svc.nobody-knows'] ), 'and those of a service nobody can place' );
	amp_ok( isset( $faz_o_cookie['gpc_override'] ) && 'yes' === ( $faz_o_cookie['svc.facebook'] ?? '' ) && 'no' === ( $faz_o_cookie['ck.facebook._fbp'] ?? '' ), 'while the choices inside the named category stay' );
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_over . $faz_granular . ',gpcx.google-analytics:1', 'accepted', $faz_all );
	amp_ok( 'yes' === ( $faz_o_cookie['svc.google-analytics'] ?? '' ) && 'yes' === ( $faz_o_cookie['ck.google-analytics._ga'] ?? '' ), 'and so does an embed opened on its own in the closed one' );
	$GLOBALS['faz_test_service_filters'] = array( 'faz_enforceable_services' => $faz_move( 'google-analytics', 'marketing' ) );
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_over . $faz_granular, 'accepted', $faz_all );
	amp_ok( 'yes' === ( $faz_o_cookie['svc.google-analytics'] ?? '' ), 'and a service the site moved into the named one' );
	$GLOBALS['faz_test_service_filters'] = array();
	// A category that is neither Sale nor Sharing is not the signal's business,
	// refusals included, while analytics next to it stays closed.
	Category_Controller::$items[] = array( 'slug' => 'functional', 'name' => 'Functional', 'visibility' => 1 );
	$GLOBALS['faz_test_service_filters'] = array(
		'faz_enforceable_services' => function ( $services ) {
			$services[] = array( 'id' => 'house-chat', 'label' => 'Chat', 'category' => 'functional', 'patterns' => array(), 'cookies' => array() );
			$services[] = array( 'id' => 'house-map', 'label' => 'Map', 'category' => 'functional', 'patterns' => array(), 'cookies' => array() );
			return $services;
		},
	);
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_over . $faz_granular . ',svc.house-chat:no,ck.house-chat._sid:no,svc.house-map:yes', 'accepted', $faz_all + array( 'functional' => 1 ) );
	amp_ok( 'yes' === ( $faz_o_cookie['functional'] ?? '' ) && 'no' === ( $faz_o_cookie['svc.house-chat'] ?? '' ) && 'no' === ( $faz_o_cookie['ck.house-chat._sid'] ?? '' ), 'a refusal in a category that is neither Sale nor Sharing survives' );
	amp_ok( 'yes' === ( $faz_o_cookie['svc.house-map'] ?? '' ) && ! isset( $faz_o_cookie['svc.google-analytics'] ), 'and so does a yes in it, while the closed category is cleared' );
	$GLOBALS['faz_test_service_filters'] = array();
	array_pop( Category_Controller::$items );
	$faz_shown = Category_Controller::$items[1];
	Category_Controller::$items[1]['visibility'] = false;
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_over . $faz_granular, 'accepted', array( 'marketing' => 1 ) );
	amp_ok( isset( $faz_o_cookie['gpc_override'] ) && ! isset( $faz_o_cookie['svc.google-analytics'] ), 'a closed category the banner does not show is cleared too' );
	Category_Controller::$items[1] = $faz_shown;
	Category_Controller::$items[1]['sell_personal_data'] = 0;
	list( $faz_o_cookie ) = $faz_amp_accept( $faz_over . $faz_granular, 'accepted', $faz_all );
	amp_ok( 'yes' === ( $faz_o_cookie['svc.google-analytics'] ?? '' ) && 'yes' === ( $faz_o_cookie['svc.facebook'] ?? '' ), 'with every Sale or Sharing category named, no choice is lost' );
	Category_Controller::$items[1] = $faz_shown;
	$_COOKIE = array( 'fazcookie-consent' => $faz_over );
	$GLOBALS['faz_test_cookie'] = $faz_over;
	$faz_over_check = $bridge->handle_check( new Faz_AMP_Test_Request( $base + array( 'consentStateValue' => 'accepted' ) ) );
	amp_same( $faz_over_check->get_data()['purposeConsents'], array( 'analytics' => false, 'marketing' => true ), 'on a check too' );
	Category_Controller::$items = $faz_over_items;
	unset( $GLOBALS['faz_test_options']['faz_settings']['banner_control']['per_service_consent'] );
	$_COOKIE = array();
	$_SERVER = array( 'HTTP_AMP_SAME_ORIGIN' => 'true' );

	// ── A banner that never stored a lifetime ──────────────────────────────
	// The two entry points must fall back to the SAME number. Frontend's classic
	// path uses 180 (what gdpr.json ships and the wizard writes); the bridge used
	// 182, so the AMP copy of a default banner outlived its canonical twin by two
	// days. Goes red again the moment either fallback is edited alone.
	$_SERVER                    = array( 'HTTP_AMP_SAME_ORIGIN' => 'true' );
	$GLOBALS['faz_test_cookie'] = '';
	$faz_saved_expiry           = $banner->expiry;
	$banner->expiry             = null; // isset() is false → the fallback branch runs.
	$faz_default_update         = $bridge->handle_update( new Faz_AMP_Test_Request(
		$base + array( 'consentStateValue' => 'accepted', 'purposeConsent' => array() ),
		'/faz/v1/amp-consent/update'
	) );
	amp_ok( ! is_wp_error( $faz_default_update ), 'a banner with no stored consentExpiry still updates' );
	amp_same(
		(int) round( ( $faz_default_update->get_data()['sharedData']['fazExpiresAt'] - time() ) / DAY_IN_SECONDS ),
		180,
		'an unset GDPR-family lifetime falls back to 180 days, exactly as the classic path does'
	);
	$banner->expiry = $faz_saved_expiry;

	// ── An expiry that is not known is not an expiry of zero ───────────────
	// A pre-bridge cookie carries no absolute `exp`, so state_from_cookie() reports
	// expires = 0. Published as fazExpiresAt: 0 that reads as "expired at the
	// epoch" to anything consuming sharedData; the honest encoding is no key.
	$GLOBALS['faz_test_cookie'] = 'action:yes,consent:yes,rev:2,__scope.banner:main-banner,__scope.law:gdpr,__scope.fp:'
		. substr( wp_hash( 'main-banner|gdpr', 'auth' ), 0, 32 ) . ',analytics:yes,marketing:no';
	$faz_legacy_check = $bridge->handle_check( new Faz_AMP_Test_Request( $base + array( 'consentStateValue' => 'accepted' ) ) );
	amp_same( $faz_legacy_check->get_data()['consentStateValue'], 'accepted', 'a legacy cookie without exp is still honoured' );
	amp_same(
		array_key_exists( 'fazExpiresAt', $faz_legacy_check->get_data()['sharedData'] ),
		false,
		'an unknown deadline is omitted from sharedData rather than published as epoch zero'
	);
	amp_ok(
		! isset( $faz_legacy_check->get_data()['consentString'] ),
		'and no state is signed into AMP local storage for a lifetime the server cannot prove'
	);
	$GLOBALS['faz_test_cookie'] = '';

	// Production scope checks must reject cross-blog/network replay in AMP too.
	$GLOBALS['amp_multisite'] = true;
	$GLOBALS['faz_test_cookie'] = 'action:yes,consent:yes,rev:2,__scope.banner:main-banner,__scope.law:gdpr,__scope.fp:' . faz_scope_fingerprint( 'main-banner', 'gdpr' ) . ',analytics:yes';
	$own_cookie = $GLOBALS['faz_test_cookie'];
	amp_same( faz_get_valid_consent_cookie(), $own_cookie, 'AMP uses the production cookie validator for its own blog' );
	$own = $bridge->handle_check( new Faz_AMP_Test_Request( $base + array( 'consentStateValue' => 'accepted' ) ) );
	amp_same( $own->get_data()['consentStateValue'], 'accepted', 'control: on its own blog the bridge restores the acceptance' );
	$GLOBALS['amp_blog'] = 2;
	$foreign = $bridge->handle_check( new Faz_AMP_Test_Request( $base + array( 'consentStateValue' => 'accepted' ) ) );
	amp_same( faz_get_valid_consent_cookie(), '', 'AMP rejects the other blog through production validation' );
	amp_same( $foreign->get_data()['consentStateValue'], 'unknown', 'AMP does not restore acceptance from another blog' );
	$GLOBALS['amp_blog'] = 1;
	$GLOBALS['amp_network'] = 2;
	amp_same( faz_get_valid_consent_cookie(), '', 'AMP rejects a foreign network fingerprint' );
	$GLOBALS['amp_multisite'] = false;
	$GLOBALS['amp_network'] = 1;
	$GLOBALS['faz_test_cookie'] = '';

	// ── A CORS origin is never inherited on the AMP routes ─────────────────
	// serve_cors_headers() acts on exactly these two routes, so anything that can
	// reach it without running a callback (a dispatch-time 400, a denied
	// preflight) must find the state already cleared. Before the reset moved into
	// authorize_preflight() this assertion returned the previous request's origin.
	$_SERVER = array( 'HTTP_AMP_SAME_ORIGIN' => 'true' );
	$bridge->authorize_preflight( null, null, new Faz_AMP_Test_Request( array(), '/faz/v1/amp-consent/check', '', '', 'OPTIONS' ) );
	amp_same( $bridge->cors_origin_for_tests(), 'https://publisher.example', 'the preflight establishes an origin to inherit' );
	$bridge->authorize_preflight( null, null, new Faz_AMP_Test_Request( array(), '/faz/v1/amp-consent/update', '', '', 'POST' ) );
	amp_same( $bridge->cors_origin_for_tests(), '', 'a later AMP-route request starts from no origin at all' );

	// ── A publisher policy written on a self-closed tag ────────────────────
	// AMP custom elements are never validly self-closed, but the buffer carries
	// whatever the theme emitted. The guard used to require whitespace, "=" or
	// end-of-string after the attribute, so a trailing solidus hid it and a second
	// blocking attribute was injected next to the publisher's own.
	$faz_selfclosed = $amp->apply_component_blocking( '<amp-ad width="1" data-block-on-consent/>' );
	amp_same( substr_count( $faz_selfclosed, 'data-block-on-consent' ), 1, 'a self-closed tag keeps exactly one blocking attribute' );
	amp_same( $faz_selfclosed, '<amp-ad width="1" data-block-on-consent/>', 'and the publisher policy is preserved verbatim' );

	// A normal-page footer probe cannot prove that an AMP template has a
	// working AMP action. The native postPromptUI must remain available.
	$GLOBALS['faz_test_options']['faz_settings']['geolocation']['geo_targeting'] = true;
	$GLOBALS['faz_test_options']['faz_settings']['banner_control']['withdrawal_path'] = 'footer_link';
	$GLOBALS['faz_test_options']['faz_withdrawal_link_probe'] = array( 'status' => 'verified', 'checked' => time() );
	$banner->properties = array(
		'settings' => array( 'applicableLaw' => 'gdpr', 'ruleSet' => array() ),
		'config'   => array( 'revisitConsent' => array( 'status' => false ) ),
	);
	Banner_Controller::$banner = $banner;
	amp_same( \FazCookie\Includes\Withdrawal_Path::satisfies_revisit_requirement(), true, 'the normal footer verification is valid' );
	$amp = ( new ReflectionClass( AMP_Consent::class ) )->newInstanceWithoutConstructor();
	$faz_render_guard->setValue( null, false );
	ob_start();
	$amp->output_amp_consent();
	$amp_footer_html = ob_get_clean();
	amp_ok( false !== strpos( $amp_footer_html, '"postPromptUI":"faz-amp-post-consent"' ), 'verified normal footer does not remove AMP postPromptUI' );
	amp_ok( false !== strpos( $amp_footer_html, 'on="tap:faz-amp-consent.prompt"' ), 'AMP still renders a native reopen action' );

	// ── Opt-in ruleset, no GDPR banner: blocking and the prompt must survive ──
	// A wizard "US only" install has one banner, law 'ccpa'. With geo-targeting
	// on, the resolved ruleset (here the stub's opt-in model, which is also what
	// the unresolved-country fallback 'fallback-gdpr-most-protective' yields)
	// maps to 'gdpr', the laws disagree, and get_active_banner_for_law('gdpr')
	// finds nothing. The classic page keeps the CCPA banner so server-side
	// blocking still runs and hides only its UI. The AMP bridge returned false
	// instead, and false means "nothing to do" to both consumers: no
	// <amp-consent>, no ob_start(), no data-block-on-consent-purposes — every
	// amp-analytics/amp-ad/amp-pixel ran unconditionally on an opt-in visitor,
	// and the AMP caches then served that document to everyone. The AMP prompt
	// is already opt-in shaped (Accept/Reject/Save, unticked purposes, the check
	// endpoint answers consentRequired:true), so rendering it over the CCPA
	// banner's scope misrepresents nothing.
	$GLOBALS['faz_test_options']['faz_settings']['geolocation']['geo_targeting'] = true;
	$banner->law        = 'ccpa';
	$banner->properties = array(
		'settings' => array( 'applicableLaw' => 'ccpa', 'ruleSet' => array() ),
		'config'   => array(),
	);
	Banner_Controller::$banner     = $banner;
	Banner_Controller::$law_banner = false;
	$amp = ( new ReflectionClass( AMP_Consent::class ) )->newInstanceWithoutConstructor();
	$faz_render_guard->setValue( null, false );
	ob_start();
	$amp->output_amp_consent();
	$faz_ccpa_only_html = ob_get_clean();
	amp_ok( false !== strpos( $faz_ccpa_only_html, '<amp-consent id="faz-amp-consent"' ), 'an opt-in ruleset with no GDPR banner still renders the <amp-consent> instance' );
	amp_ok( preg_match( '#<script type="application/json">(.*?)</script>#s', $faz_ccpa_only_html, $faz_ccpa_only_json ) === 1, 'and that instance carries a JSON configuration' );
	$faz_ccpa_only_config = isset( $faz_ccpa_only_json[1] ) ? json_decode( $faz_ccpa_only_json[1], true ) : array();
	amp_same( isset( $faz_ccpa_only_config['consentRequired'] ) ? $faz_ccpa_only_config['consentRequired'] : null, 'remote', 'the kept banner still asks the server whether consent is required' );
	amp_same( isset( $faz_ccpa_only_config['policy']['default']['timeout']['fallbackAction'] ) ? $faz_ccpa_only_config['policy']['default']['timeout']['fallbackAction'] : null, 'reject', 'and still fails closed on an unreachable endpoint' );
	amp_ok( false !== strpos( $faz_ccpa_only_html, 'reject(purposeConsentDefault=false)' ) && false !== strpos( $faz_ccpa_only_html, 'accept(purposeConsentDefault=true)' ), 'the opt-in shaped prompt (Accept and Reject) is what the visitor sees, not an opt-out notice' );

	// The late markup pass is the only thing that gates AMP components; it
	// must start a buffer and classify what flows through it.
	$faz_ob_level = ob_get_level();
	ob_start();
	$amp->start_component_blocking_buffer();
	$faz_blocking_started = ( ob_get_level() === $faz_ob_level + 2 );
	echo '<amp-analytics type="gtag"></amp-analytics><amp-pixel src="https://t.example/p"></amp-pixel>';
	if ( $faz_blocking_started ) {
		ob_end_flush();
	}
	$faz_ccpa_only_blocked = ob_get_clean();
	amp_ok( $faz_blocking_started, 'an opt-in ruleset with no GDPR banner still starts the component blocking buffer' );
	amp_ok( false !== strpos( $faz_ccpa_only_blocked, '<amp-analytics data-block-on-consent-purposes="analytics"' ), 'and amp-analytics leaves it gated on the analytics purpose' );
	amp_ok( false !== strpos( $faz_ccpa_only_blocked, '<amp-pixel data-block-on-consent' ), 'and amp-pixel leaves it gated as well' );

	// The Accept given through that opt-in prompt is an opt-in consent: its
	// lifetime follows the GDPR-family cap, not the kept banner's CCPA floor.
	$GLOBALS['faz_test_cookie'] = '';
	$_COOKIE = array();
	$_SERVER = array( 'HTTP_AMP_SAME_ORIGIN' => 'true' );
	$faz_saved_expiry = $banner->expiry;
	$banner->expiry   = 365;
	$bridge->handle_update( new Faz_AMP_Test_Request( $base + array( 'consentStateValue' => 'accepted', 'purposeConsents' => array( 'analytics' => 1, 'marketing' => 1 ) ), '/faz/v1/amp-consent/update' ) );
	$faz_optin_days = isset( $GLOBALS['faz_test_set_cookie']['expires'] ) ? (int) round( ( $GLOBALS['faz_test_set_cookie']['expires'] - time() ) / DAY_IN_SECONDS ) : -1;
	amp_ok( $faz_optin_days > 0 && $faz_optin_days <= 182, 'an AMP Accept under an opt-in ruleset over the kept CCPA banner lives at most 182 days (got ' . $faz_optin_days . ')' );
	amp_ok( false !== strpos( (string) $GLOBALS['faz_test_cookie'], '__scope.law:gdpr' ), 'AMP uses the same effective GDPR law as the classic rendition' );
	$faz_classic_scope = array( 'slug' => $banner->get_slug(), 'law' => 'gdpr', 'fingerprint' => faz_scope_fingerprint( $banner->get_slug(), 'gdpr' ), 'routed' => true );
	amp_ok( ! faz_consent_cookie_scope_changed( faz_parse_consent_cookie( $GLOBALS['faz_test_cookie'] ), $faz_classic_scope ), 'a classic GDPR rendition recognizes the AMP-written cookie' );
	$faz_amp_context_method = new ReflectionMethod( AMP_Consent_Rest::class, 'resolve_context' );
	$faz_amp_context_method->setAccessible( true );
	$faz_amp_context = $faz_amp_context_method->invoke( $bridge, new Faz_AMP_Test_Request( $base ) );
	amp_same( $faz_amp_context['scope_fingerprint'], $faz_classic_scope['fingerprint'], 'AMP and classic hash the same effective banner/law scope' );
	$faz_classic_cookie = 'action:yes,consent:yes,rev:' . $faz_amp_context['revision'] . ',__scope.banner:' . $banner->get_slug() . ',__scope.law:gdpr,__scope.fp:' . $faz_classic_scope['fingerprint'] . ',analytics:yes,marketing:yes';
	amp_ok( false !== AMP_Consent_Rest::state_from_cookie( $faz_classic_cookie, $faz_amp_context ), 'AMP recognizes a cookie written by the classic GDPR rendition' );
	$faz_fresh_check = $bridge->handle_check( new Faz_AMP_Test_Request( $base + array( 'consentStateValue' => 'accepted' ) ) );
	amp_same( $faz_fresh_check->get_data()['consentStateValue'], 'accepted', 'control: the record just written reads back as a decision' );
	// A record from before this fix: same scope, 300 days still to run.
	$GLOBALS['faz_test_cookie'] = preg_replace( '/exp:\d+/', 'exp:' . ( time() + 300 * DAY_IN_SECONDS ), (string) $GLOBALS['faz_test_cookie'] );
	$faz_long_check = $bridge->handle_check( new Faz_AMP_Test_Request( $base + array( 'consentStateValue' => 'accepted' ) ) );
	amp_same( $faz_long_check->get_data()['consentStateValue'], 'unknown', 'a record with more lifetime left than the opt-in cap is not honoured by the check' );
	$banner->expiry = $faz_saved_expiry;
	$GLOBALS['faz_test_cookie'] = '';
	$banner->law        = 'gdpr';
	$banner->properties = null;

	echo "Passed: {$passed}; Failed: {$failed}\n";
	exit( $failed > 0 ? 1 : 0 );
}
