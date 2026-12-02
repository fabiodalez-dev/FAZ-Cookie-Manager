<?php
/**
 * Pre-consent check: what a first visit receives before any consent choice.
 *
 * The browser scan appends faz_scanning=1 so the plugin's blocking steps aside
 * and every tracker can be discovered. That answers "what could this site
 * set?", not "with my configuration, what does a visitor who has not chosen
 * yet actually get?". Preconsent_Check answers the second one server-side.
 *
 *   1. analyze_html(): third-party code left executable in the markup is
 *      listed; what the blocker parked (type="text/plain", data-faz-src) is
 *      not; first-party and same-site subdomains are not; <noscript> and
 *      comments are ignored; an ordinary third-party image is not a pixel.
 *   2. run(): pages are fetched with NO cookies, a browser User-Agent and no
 *      scan marker; redirects are followed with their Set-Cookie collected;
 *      cookies the catalogue marks necessary are left out, unknown ones are
 *      reported as unclassified; the report is bounded and stored.
 *
 * Run: php tests/unit/test-preconsent-check-php.php
 */

namespace FazCookie\Includes {
	class Cookie_Definitions {
		public static function get_instance() { return new self(); }
		public function lookup( $name ) { return '_ocd_marketing' === $name ? array( 'category' => 'marketing' ) : false; }
	}
}

namespace FazCookie\Admin\Modules\Cookies\Includes {
	class Category_Controller {
		public static function get_instance() { return new self(); }
		public function get_items() {
			return array(
				(object) array( 'category_id' => 1, 'slug' => 'necessary' ),
				(object) array( 'category_id' => 3, 'slug' => 'analytics' ),
			);
		}
	}
	class Cookie_Controller {
		public static function get_instance() { return new self(); }
		public function get_item_from_db() {
			return array(
				(object) array( 'name' => 'PHPSESSID', 'category' => 1 ),
				(object) array( 'name' => '_ga', 'category' => 3 ),
			);
		}
	}
}

namespace FazCookie\Admin\Modules\Scanner\Includes {
	// The scanner controller as Preconsent_Check uses it: static host helpers
	// and an HTTP client whose requests are recorded.
	class Controller {
		public $requests = array();
		public $responses = array();
		public static function canonical_scan_host( $host ) { return strtolower( (string) $host ); }
		public static function is_loopback_scan_host( $host ) { return false; }
		public static function scan_hosts_match( $a, $b ) { return $a === $b; }
		public function discover_pages_from_db( $max ) { return array( 'https://example.test/about/' ); }
		public function sanitize_scanned_urls( $urls ) {
			return array_values( array_filter( $urls, static function ( $u ) { return 0 === strpos( (string) $u, 'https://example.test/' ); } ) );
		}
		public function normalize_url( $url ) { return rtrim( (string) $url, '/' ) . '/'; }
		public function remote_get( $url, $args ) {
			$this->requests[] = array( $url, $args );
			return isset( $this->responses[ $url ] ) ? $this->responses[ $url ] : new \WP_Error( 'x', 'unreachable' );
		}
		public function get_set_cookie_headers( $response ) { return isset( $response['set_cookies'] ) ? $response['set_cookies'] : array(); }
		public function parse_set_cookie( $header ) {
			$parts = explode( '=', explode( ';', (string) $header )[0], 2 );
			$out   = array( 'name' => trim( $parts[0] ) );
			if ( false !== stripos( (string) $header, 'max-age=0' ) ) {
				$out['max-age'] = '0';
			}
			return $out;
		}
		public function set_cookie_is_deletion( $parsed ) { return isset( $parsed['max-age'] ) && '0' === $parsed['max-age']; }
	}
}

namespace {
	if ( ! defined( 'ABSPATH' ) ) {
		define( 'ABSPATH', __DIR__ . '/' );
	}
	class WP_Error {
		public function __construct( $code = '', $message = '' ) {}
	}
	class WP_Http {
		public static function make_absolute_url( $location, $base ) {
			return 0 === strpos( $location, 'http' ) ? $location : 'https://example.test' . $location;
		}
	}
	$GLOBALS['opts'] = array();
	function home_url( $path = '' ) { return 'https://example.test' . ( $path ? $path : '' ); }
	function wp_parse_url( $url, $component = -1 ) { return parse_url( $url, $component ); }
	function apply_filters( $hook, $value ) { return $value; }
	function is_wp_error( $thing ) { return $thing instanceof WP_Error; }
	function wp_remote_retrieve_response_code( $r ) { return $r['code']; }
	function wp_remote_retrieve_body( $r ) { return isset( $r['body'] ) ? $r['body'] : ''; }
	function wp_remote_retrieve_header( $r, $h ) { return isset( $r['location'] ) ? $r['location'] : ''; }
	function update_option( $k, $v, $a = null ) { $GLOBALS['opts'][ $k ] = $v; return true; }
	function get_option( $k, $d = false ) { return array_key_exists( $k, $GLOBALS['opts'] ) ? $GLOBALS['opts'][ $k ] : $d; }
	function current_time( $type ) { return '2026-12-02 10:00:00'; }
	function esc_url_raw( $u ) { return (string) $u; }
	function sanitize_text_field( $v ) { return trim( strip_tags( (string) $v ) ); }
	function faz_is_bot_ua( $ua ) {
		foreach ( array( 'bot', 'crawler', 'spider', 'Scanner', 'Googlebot' ) as $p ) {
			if ( false !== stripos( $ua, $p ) ) {
				return true;
			}
		}
		return false;
	}

	$root = dirname( __DIR__, 2 );
	require_once $root . '/admin/modules/scanner/includes/class-cookie-database.php';
	$class_file = $root . '/admin/modules/scanner/includes/class-preconsent-check.php';

	$run  = 0;
	$fail = 0;
	function pc_ok( $condition, $label ) {
		global $run, $fail;
		++$run;
		if ( $condition ) {
			echo "PASS: {$label}\n";
			return;
		}
		++$fail;
		echo "FAIL: {$label}\n";
	}

	pc_ok( is_file( $class_file ), 'the pre-consent check exists' );
	if ( ! is_file( $class_file ) ) {
		echo "\nTests: {$run}, failed: {$fail}\n";
		exit( 1 );
	}
	require_once $class_file;

	use FazCookie\Admin\Modules\Scanner\Includes\Controller;
	use FazCookie\Admin\Modules\Scanner\Includes\Preconsent_Check;

	echo "== markup a first visit receives ==\n";
	$html = <<<'HTML'
<html><head>
<script src="https://www.googletagmanager.com/gtag/js?id=G-1"></script>
<script type="text/plain" data-faz-category="marketing" src="https://connect.facebook.net/en_US/fbevents.js"></script>
<script src="/wp-includes/js/jquery.js"></script>
<script src="https://cdn.example.test/app.js"></script>
<script src="//cdnjs.cloudflare.com/ajax/libs/lodash.js"></script>
<script type="module" src="https://unpkg.com/widget.mjs"></script>
<script type="application/ld+json">{"@context":"https://schema.org","gtag(":1}</script>
<script>window.dataLayer=[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());</script>
<script type="text/plain" data-faz-category="marketing">fbq('init','1');</script>
<!-- <script src="https://commented.example/out.js"></script> -->
</head><body>
<iframe src="https://www.youtube.com/embed/abc"></iframe>
<iframe data-faz-src="https://player.vimeo.com/video/1" data-faz-category="marketing"></iframe>
<iframe src="about:blank"></iframe>
<img src="https://www.facebook.com/tr?id=1&ev=PageView" height="1" width="1">
<img src="https://images.unsplash.com/photo.jpg" width="800" height="600">
<img src="https://px.ads.example/collect?x=1">
<img data-faz-src="https://bat.bing.com/action/0?ti=1" width="1" height="1">
<noscript><img height="1" width="1" src="https://www.facebook.com/tr?id=1&noscript=1"></noscript>
</body></html>
HTML;
	$entries = Preconsent_Check::analyze_html( $html, 'https://example.test/', 'example.test' );
	$keys    = array();
	foreach ( $entries as $e ) {
		$keys[] = $e['kind'] . ' ' . ( 'inline' === $e['kind'] ? $e['label'] : $e['url'] );
	}
	$has = static function ( $needle ) use ( $keys ) {
		foreach ( $keys as $k ) {
			if ( false !== strpos( $k, $needle ) ) {
				return true;
			}
		}
		return false;
	};
	$find = static function ( $needle ) use ( $entries ) {
		foreach ( $entries as $e ) {
			if ( false !== strpos( $e['url'], $needle ) ) {
				return $e;
			}
		}
		return null;
	};
	pc_ok( $has( 'script https://www.googletagmanager.com/gtag/js' ), 'an executable Google tag is listed' );
	$gtag = $find( 'googletagmanager.com' );
	pc_ok( $gtag && true === $gtag['tracker'] && 'googletagmanager.com' !== $gtag['category'] && '' !== $gtag['category'], 'and recognised as a tracker with a category' );
	pc_ok( ! $has( 'fbevents.js' ), 'a script the blocker retyped to text/plain is not listed' );
	pc_ok( ! $has( 'jquery.js' ), 'a first-party script is not listed' );
	pc_ok( ! $has( 'cdn.example.test' ), 'a subdomain of the site is first-party' );
	$lodash = $find( 'cdnjs.cloudflare.com' );
	pc_ok( $lodash && false === $lodash['tracker'], 'a protocol-relative third-party library is listed, not called a tracker' );
	pc_ok( $has( 'script https://unpkg.com/widget.mjs' ), 'a module script is executable' );
	pc_ok( 1 === count( array_filter( $entries, static function ( $e ) { return 'inline' === $e['kind']; } ) ), 'exactly one inline tracker: the executable gtag bootstrap, not JSON-LD, not the parked fbq()' );
	pc_ok( ! $has( 'commented.example' ), 'markup inside a comment is ignored' );
	pc_ok( $has( 'iframe https://www.youtube.com/embed/abc' ), 'a live third-party iframe is listed' );
	pc_ok( ! $has( 'vimeo' ) && ! $has( 'about:blank' ), 'a parked iframe and about:blank are not' );
	pc_ok( $has( 'pixel https://www.facebook.com/tr?id=1&ev=PageView' ), 'a live 1x1 pixel is listed' );
	pc_ok( ! $has( 'unsplash' ), 'an ordinary third-party image is not a pixel' );
	pc_ok( $has( 'pixel https://px.ads.example/collect' ), 'an image on a tracking endpoint path is a pixel even without 1x1 attributes' );
	pc_ok( ! $has( 'bat.bing.com' ), 'a parked pixel is not listed' );
	pc_ok( ! $has( 'noscript=1' ), 'a <noscript> pixel is ignored (it never loads with JavaScript on)' );

	echo "\n== a first visit, end to end ==\n";
	$controller            = new Controller();
	$controller->responses = array(
		'https://example.test/'       => array(
			'code'        => 200,
			'set_cookies' => array( 'PHPSESSID=abc; path=/', '_ga=GA1.1; Max-Age=63072000', '_mystery=1', 'old=; Max-Age=0' ),
			'body'        => '<script src="https://www.googletagmanager.com/gtag/js?id=G-1"></script>',
		),
		'https://example.test/about/' => array(
			'code'        => 301,
			'set_cookies' => array( '_ocd_marketing=1' ),
			'location'    => '/about-us/',
		),
		'https://example.test/about-us/' => array(
			'code'        => 200,
			'set_cookies' => array( '_ga=GA1.2' ),
			'body'        => '<script src="https://www.googletagmanager.com/gtag/js?id=G-1"></script>',
		),
	);
	$check  = new Preconsent_Check( $controller );
	$report = $check->run( array() );

	$first_args = $controller->requests[0][1];
	pc_ok( array() === $first_args['cookies'], 'pages are fetched with no cookies at all (no consent, no login)' );
	pc_ok( ! faz_is_bot_ua( $first_args['user-agent'] ), 'with a browser User-Agent, not a crawler one' );
	pc_ok( 0 === count( array_filter( $controller->requests, static function ( $r ) { return false !== strpos( $r[0], 'faz_scanning' ); } ) ), 'and never with the scan marker that switches blocking off' );
	pc_ok( 'https://example.test/' === $controller->requests[0][0], 'the home page is checked first' );
	pc_ok( in_array( 'https://example.test/about-us/', array_column( $controller->requests, 0 ), true ), 'a redirect is followed' );

	$cookie_names = array_column( $report['cookies'], 'name' );
	pc_ok( ! in_array( 'PHPSESSID', $cookie_names, true ), 'a cookie the catalogue marks necessary is not reported' );
	pc_ok( in_array( '_ga', $cookie_names, true ), 'an analytics cookie set before consent is reported' );
	pc_ok( in_array( '_ocd_marketing', $cookie_names, true ), 'a Set-Cookie on a redirect hop is not lost' );
	$mystery = null;
	foreach ( $report['cookies'] as $c ) {
		if ( '_mystery' === $c['name'] ) {
			$mystery = $c;
		}
	}
	pc_ok( $mystery && '' === $mystery['category'], 'an unknown cookie is reported as unclassified' );
	pc_ok( ! in_array( 'old', $cookie_names, true ), 'a deletion is not a cookie set' );
	$ga = $report['cookies'][ array_search( '_ga', $cookie_names, true ) ];
	pc_ok( 2 === $ga['pages'] && 'analytics' === $ga['category'], 'a cookie set on two pages is listed once, with its page count and catalogue category' );
	pc_ok( 1 === count( $report['resources'] ) && 2 === $report['resources'][0]['pages'], 'a resource on two pages is listed once' );
	pc_ok( 2 === count( $report['pages'] ) && 0 === $report['pages_failed'], 'the report names the pages it checked' );
	pc_ok( $report === Preconsent_Check::latest(), 'the report is stored for the admin screen' );

	$many = array();
	for ( $i = 0; $i < 80; $i++ ) {
		$many[] = 'c' . $i . '=1';
	}
	$big = $check->build_report( array( 'https://example.test/' ), array( array( 'url' => 'https://example.test/', 'set_cookies' => $many, 'html' => '' ) ), 1 );
	pc_ok( 50 === count( $big['cookies'] ) && true === $big['truncated'] && 1 === $big['pages_failed'], 'the stored report is bounded and says so' );

	$unreachable = new Preconsent_Check( new Controller() );
	$empty       = $unreachable->run( array( 'https://example.test/x/' ) );
	pc_ok( 2 === $empty['pages_failed'] && array() === $empty['cookies'], 'unreachable pages are counted, not reported as clean findings' );
	$controller->requests = array();
	$offsite              = ( new Preconsent_Check( $controller ) )->run( array( 'https://evil.example/', 'https://example.test/' ) );
	pc_ok( array( 'https://example.test/' ) === $offsite['pages'] && 0 === count( array_filter( $controller->requests, static function ( $r ) { return false !== strpos( $r[0], 'evil.example' ); } ) ), 'off-site URLs are dropped by the scanner URL policy and never fetched' );

	echo "\nTests: {$run}, failed: {$fail}\n";
	exit( $fail ? 1 : 0 );
}
