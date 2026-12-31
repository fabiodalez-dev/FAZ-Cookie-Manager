<?php
/**
 * Standalone regression tests: an Avada Google map shows the consent notice,
 * and the maps of Avada versions without a queue are held until consent.
 *
 * Subsystem: script-blocking
 *
 * Avada prints an empty `<div class="shortcode-map fusion-google-map">` and
 * draws it from JavaScript. The Maps API was held, so a visitor saw an empty
 * box with no way to accept.
 *
 * Avada 7.17.3 queues its maps until Google calls back. Older versions
 * (markup below read from 5.2.3, 5.7.2, 7.11.11 and 7.14) call `google.maps`
 * straight away, in the map's own script and in the info-box library. Both
 * failed before consent and were never run again.
 *
 * Run: php tests/unit/test-avada-map-widget-php.php
 *
 * @package FazCookie\Tests\Unit
 */

namespace FazCookie\Includes {
	class Known_Providers {
		public static function get_all() { return array( 'google-maps' => array( 'label' => 'Google Maps', 'category' => 'functional', 'patterns' => array( 'maps.googleapis.com', 'new google.maps.' ) ) ); }
		public static function get_cookie_map() { return array(); }
		public static function get_pattern_map() { return array(); }
	}
}

namespace FazCookie\Frontend\Includes {
	class Placeholder_Builder {
		public static function is_embed_service( $service_id ) { return false; }
		public static function get_service_name( $service_id ) { return 'Google Maps'; }
		public static function build_social( $service_id, $name, $category ) { return '<p data-notice="' . $service_id . '" data-cat="' . $category . '"></p>'; }
	}
	class Embed_Inventory {
		public static function complete_render() {}
	}
}

namespace FazCookie\Admin\Modules\Cookies\Includes {
	class Cookie_Categories {
		private $row;
		public function __construct( $row ) { $this->row = (array) $row; }
		public function get_id() { return $this->row['id']; }
		public function get_slug() { return $this->row['slug']; }
	}
	class Category_Controller {
		public static function get_instance() { return new self(); }
		public function get_items() { return array( array( 'id' => 1, 'slug' => 'necessary' ), array( 'id' => 2, 'slug' => 'functional' ), array( 'id' => 4, 'slug' => 'marketing' ) ); }
	}
}

namespace {

	define( 'ABSPATH', __DIR__ . '/' );
	define( 'HOUR_IN_SECONDS', 3600 );

	function is_admin() { return false; }
	function faz_disable_banner() { return false; }
	function faz_is_machine_readable_request() { return false; }
	function wp_doing_cron() { return false; }
	function get_the_ID() { return 0; }
	function wp_parse_url( $u, $c = -1 ) { return parse_url( $u, $c ); }
	function get_transient( $k ) { return false; }
	function set_transient( $k, $v, $t = 0 ) { return true; }
	function get_option( $n, $d = array() ) { return $d; }
	function wp_unslash( $v ) { return $v; }
	function wp_strip_all_tags( $s ) { return trim( preg_replace( '/<[^>]*>/', '', (string) $s ) ); }
	function sanitize_text_field( $s ) { return trim( wp_strip_all_tags( (string) $s ) ); }
	function sanitize_key( $k ) { return preg_replace( '/[^a-z0-9_\-]/', '', strtolower( (string) $k ) ); }
	function esc_attr( $v ) { return htmlspecialchars( (string) $v, ENT_QUOTES, 'UTF-8' ); }
	function apply_filters( $tag, $value ) { return $value; }
	function faz_get_valid_consent_cookie() { return ''; }
	function faz_sanitize_bool_strict( $v ) { return in_array( $v, array( true, 1, '1', 'true', 'yes', 'on' ), true ); }

	/** The "before" code registered for google-maps-api, as WP_Scripts returns it. */
	class FazTest_Scripts {
		public $before = false;
		public $registered = array();
		public function get_data( $handle, $key ) { return 'google-maps-api' === $handle && 'before' === $key ? $this->before : false; }
	}
	$GLOBALS['faz_scripts'] = new FazTest_Scripts();
	function wp_scripts() { return $GLOBALS['faz_scripts']; }

	class FazTest_WPDB {
		public $prefix = 'wp_';
		public function get_col( $q ) { return array(); }
	}
	$GLOBALS['wpdb'] = new FazTest_WPDB();

	class FazTest_Settings {
		public function get( $group, $key = null ) { return 'banner_control' === $group && 'status' === $key ? true : null; }
	}

	require_once dirname( __DIR__, 2 ) . '/frontend/class-frontend.php';

	use FazCookie\Frontend\Frontend;

	$passed = 0;
	$failed = 0;

	function eq( $actual, $expected, $label ) {
		global $passed, $failed;
		if ( $actual === $expected ) {
			++$passed;
			echo "  \033[32m✓\033[0m " . $label . "\n";
			return;
		}
		++$failed;
		echo "  \033[31m✗\033[0m " . $label . "\n      expected: " . var_export( $expected, true ) . "\n      actual:   " . var_export( $actual, true ) . "\n";
	}

	function arrange( array $map, array $blocked, array $whitelist = array(), array $services = array() ) {
		$fe = ( new ReflectionClass( Frontend::class ) )->newInstanceWithoutConstructor();
		foreach ( array(
			'template'                  => '<div id="faz-consent"></div>',
			'settings'                  => new FazTest_Settings(),
			'settings_option_cache'     => array(),
			'whitelist_cache'           => $whitelist,
			'provider_map_cache'        => $map,
			'blocked_categories_cache'  => $blocked,
			'service_consent_cache'     => $services,
			'provider_match_meta_cache' => null,
		) as $prop => $value ) {
			$p = new ReflectionProperty( Frontend::class, $prop );
			$p->setAccessible( true );
			$p->setValue( $fe, $value );
		}
		return $fe;
	}

	function callm( $fe, $method, array $args ) {
		$m = new ReflectionMethod( Frontend::class, $method );
		$m->setAccessible( true );
		return $m->invokeArgs( $fe, $args );
	}

	$maps    = array( 'maps.googleapis.com' => 'functional' );
	$blocked = array( 'functional', 'marketing' );
	$widget  = function ( $html, $map = null, $denied = null, $whitelist = array(), $services = array() ) use ( $maps, $blocked ) {
		$map    = null === $map ? $maps : $map;
		$denied = null === $denied ? $blocked : $denied;
		return callm( arrange( $map, $denied, $whitelist, $services ), 'process_avada_map_widgets', array( $html, $denied, $map ) );
	};
	$notices = function ( $html ) { return substr_count( $html, 'data-notice="google-maps"' ); };

	echo "\n  A. the notice in front of the map: process_avada_map_widgets()\n";
	// 7.17.3 element, 7.11 element, theme contact map, 5.2 element.
	$js     = '<div class="shortcode-map fusion-google-map fusion-maps-js-type" style="--awb-height:300px;--awb-width:100%;" id="fusion_map_69540a1b2c3d4"></div>';
	$theme  = '<div class="shortcode-map fusion-google-map avada-google-map" id="fusion_map_69540a1b2c3d5" style="height:415px;width:100%;"></div>';
	$old    = '<div class="shortcode-map fusion-google-map" id="fusion_map_58ff0a1b2c3d4" style="height:300px;width:100%;"></div>';
	$static = '<div class="shortcode-map fusion-google-map fusion-maps-static-type" style=""><img alt="Map of Padova" %s="https://maps.googleapis.com/maps/api/staticmap?key=k"></div>';
	$image  = str_replace( array( '<img', '%s' ), array( '<img data-faz-category="functional"', 'data-faz-src' ), $static );
	$static = str_replace( '%s', 'src', $static );
	$embed  = '<div class="shortcode-map fusion-google-map fusion-maps-embed-type" id="where"><iframe src="https://www.google.com/maps/embed/v1/place?q=Padova"></iframe></div>';
	foreach ( array( 'A1 Avada 7' => $js, 'A2 the theme contact map' => $theme, 'A3 Avada 5' => $old, 'A4 a static map whose image is held' => $image ) as $label => $html ) {
		$out = $widget( $html );
		eq( array( $notices( $out ), (bool) preg_match( '#^<p data-notice="google-maps" data-cat="functional"></p><div class="shortcode-map fusion-google-map[^"]* faz-hidden"[^>]* data-faz-category="functional" data-faz-service="google-maps">#', $out ) ), array( 1, true ), $label . ': one notice, the map hidden behind it' );
	}
	$out = $widget( $js );
	eq( $widget( $out ), $out, 'A5 the second buffer pass changes nothing' );
	eq( strpos( $out, 'id="fusion_map_69540a1b2c3d4"' ) !== false && strpos( $out, '--awb-height:300px' ) !== false, true, 'A6 the id and the size of the map are kept' );
	eq( $widget( $embed ), $embed, 'A7 an embed map is an iframe and has its own notice' );
	eq( $widget( $js, null, array( 'marketing' ) ), $js, 'A8 an accepted category leaves the map alone' );
	eq( $widget( $js, array( 'maps.googleapis.com' => 'necessary' ) ), $js, 'A9 a rule making Google Maps necessary is respected' );
	eq( $widget( $js, null, null, array( 'maps.googleapis.com' ) ), $js, 'A10 so is an exemption on the address' );
	eq( $widget( $js, null, null, array( 'google-maps-api' ) ), $js, 'A11 and one on the script handle' );
	$skip = str_replace( 'fusion-google-map ', 'fusion-google-map faz-skip ', $js );
	eq( $widget( $skip ), $skip, 'A12 faz-skip is respected' );
	eq( strpos( $widget( $js, array( 'google-maps-api' => 'marketing' ) + $maps ), 'data-cat="marketing"' ) !== false, true, 'A13 a rule on the handle gives the map the category of its script' );
	eq( $notices( $widget( $js, null, array(), array(), array( 'google-maps' => 'no' ) ) ), 1, 'A14 Google Maps refused by service, category accepted: held' );
	eq( $widget( $js, null, null, array(), array( 'google-maps' => 'yes' ) ), $js, 'A15 Google Maps accepted by service, category refused: free' );
	// The address the script is registered with, as Avada and Bricks write it.
	$register = function ( $handle, $url ) {
		$GLOBALS['faz_scripts']->registered = null === $url ? array() : array( $handle => (object) array( 'src' => $url ) );
	};
	$api   = 'https://maps.googleapis.com/maps/api/js?key=k&language=it&loading=async&callback=awbMapInit';
	$keyed = array( 'maps.googleapis.com/maps/api/js?key=' => 'marketing' ) + $maps;
	$tag   = '<script src="' . $api . '" id="google-maps-api-js"></script>';
	$cat   = function ( $html ) { return preg_match( '/data-faz-category="([^"]*)"/', $html, $m ) ? $m[1] : ''; };
	foreach ( array( 'both refused' => $blocked, 'the generic rule accepted' => array( 'marketing' ) ) as $label => $denied ) {
		$register( 'google-maps-api', $api );
		$script = $cat( arrange( $keyed, $denied )->filter_script_loader_tag( $tag, 'google-maps-api', $api ) );
		eq( array( $script, $cat( $widget( $js, $keyed, $denied ) ) ), array( 'marketing', 'marketing' ), "A21 a rule on the key, {$label}: script and map wait for the same category" );
	}
	$entry = 'maps.googleapis.com/maps/api/js?key=k';
	eq( array( $cat( arrange( $maps, $blocked, array( $entry ) )->filter_script_loader_tag( $tag, 'google-maps-api', $api ) ), $cat( $widget( $js, null, null, array( $entry ) ) ) ), array( 'functional', 'functional' ), 'A22 an exemption never reads the parameters: it frees neither the script nor the map' );
	$register( 'google-maps-api', '//maps.googleapis.com/maps/api/js?key=k' );
	eq( $cat( $widget( $js, $keyed ) ), 'marketing', 'A23 an address without the protocol is read too' );
	foreach ( array( 'not registered' => null, 'another library under the handle' => 'https://example.test/leaflet.js?key=k', 'a look-alike host' => 'https://maps.googleapis.com.example.test/js?key=k' ) as $label => $url ) {
		$register( 'google-maps-api', $url );
		// The rule names the parameter alone, so reading the wrong address shows.
		eq( $cat( $widget( $js, array( '?key=' => 'marketing' ) + $maps ) ), 'functional', "A24 {$label}: the usual address decides" );
	}
	$bricks = '<div class="brxe-map" data-bricks-map-options="{}"></div>';
	$wpgmp  = '<div class="wpgmp_map_container wpgmp-map-provider-google"><div class="wpgmp_map" id="map1"></div></div>';
	foreach ( array( 'process_bricks_map_widgets' => array( $bricks, 'bricks-google-maps', 'https://maps.googleapis.com/maps/api/js?callback=bricksMap&loading=async&key=k', '&loading=async&key=' ), 'process_wpgmp_map_widgets' => array( $wpgmp, 'wpgmp-google-api', 'https://maps.google.com/maps/api/js?key=k&callback=wpgmpInitMap', '?key=' ) ) as $method => $case ) {
		$rules = array( $case[3] => 'marketing', 'maps.google' => 'functional' );
		$register( $case[1], $case[2] );
		$known = $cat( callm( arrange( $rules, $blocked ), $method, array( $case[0], $blocked, $rules ) ) );
		$register( $case[1], null );
		eq( array( $known, $cat( callm( arrange( $rules, $blocked ), $method, array( $case[0], $blocked, $rules ) ) ) ), array( 'marketing', 'functional' ), "A25 {$method}(): the same, and the usual address when not registered" );
	}
	$quoted = '<span data-tip="<div class=\'fusion-google-map\' id=\'fusion_map_1\'></div>">x</span>';
	eq( $widget( $quoted ), $quoted, 'A16 a map written inside an attribute value is text' );
	$osm = '<div class="shortcode-map fusion-open-street-map" id="fusion_map_1"></div>';
	eq( $widget( $osm ), $osm, 'A17 an OpenStreetMap element is not a Google map' );
	$plain = '<div class="fusion-google-map" id="mine"></div>';
	eq( $widget( $plain ), $plain, 'A18 a div that only borrows the class is left alone' );
	eq( $notices( $widget( $js . $old ) ), 2, 'A19 two maps, two notices' );
	eq( $widget( $static ), $static, 'A20 a static map whose image is free gets no notice' );

	echo "\n  B. the map script of older versions: is_avada_direct_map_script(), process_script_tag()\n";
	$body = "\n\t\t\tvar map_fusion_map_1;\n\t\t\tvar markers = [];\n\t\t\tfunction fusion_run_map_fusion_map_1() {\n\t\t\t\tjQuery('#fusion_map_1').fusion_maps({\n\t\t\t\t\taddresses: [{\"address\":\"Padova\"}],\n\t\t\t\t\tzoom: 14\n\t\t\t\t});\n\t\t\t}\n\n\t\t\t%s\n\t\t";
	$direct = sprintf( $body, "google.maps.event.addDomListener(window, 'load', fusion_run_map_fusion_map_1);" );
	$onload = sprintf( $body, "window.addEventListener( 'load', fusion_run_map_fusion_map_1 );" );
	$queued = sprintf( $body, 'awbGoogleMaps.ready( function() { fusion_run_map_fusion_map_1(); } );' );
	$fe     = arrange( $maps, $blocked );
	eq( callm( $fe, 'is_avada_direct_map_script', array( $direct ) ), true, 'B1 a map calling Google at once is recognised' );
	eq( callm( $fe, 'is_avada_direct_map_script', array( $onload ) ), true, 'B2 so is one waiting for the page only' );
	eq( callm( $fe, 'is_avada_direct_map_script', array( $queued ) ), false, 'B3 a map that uses the queue is not' );
	eq( callm( $fe, 'is_avada_direct_map_script', array( 'if ( window.fusion_run_map_1 ) { fusion_run_map_1(); }' ) ), false, 'B4 nor is code that only mentions a map' );
	$judge = function ( $code, $map = null, $denied = null, $services = array(), $attrs = ' type="text/javascript"' ) use ( $maps, $blocked ) {
		$map    = null === $map ? $maps : $map;
		$denied = null === $denied ? $blocked : $denied;
		return callm( arrange( $map, $denied, array(), $services ), 'process_script_tag', array( array( '<script' . $attrs . '>' . $code . '</script>', $attrs, $code ), $map, $denied ) );
	};
	$parked = function ( $tag, $category ) {
		return (bool) preg_match( '#^<script(?=[^>]* type="text/plain")(?=[^>]* data-faz-category="' . $category . '")(?=[^>]* data-faz-service="google-maps")[^>]*>#', $tag );
	};
	eq( $parked( $judge( $direct ), 'functional' ), true, 'B5 it is held, labelled as Google Maps' );
	eq( strpos( $judge( $direct ), '>' . $direct . '</script>' ) !== false, true, 'B6 its code is not altered' );
	$live = function ( $code ) { return '<script type="text/javascript">' . $code . '</script>'; };
	eq( $judge( $queued ), $live( $queued ), 'B7 the queued map script runs' );
	eq( $judge( $direct, null, array( 'marketing' ) ), $live( $direct ), 'B8 nothing is held once accepted' );
	eq( $parked( $judge( $direct, array( 'google-maps-api' => 'marketing' ) + $maps ), 'marketing' ), true, 'B9 it follows the category of the Google script' );
	eq( $judge( $direct, null, null, array( 'google-maps' => 'yes' ) ), $live( $direct ), 'B10 accepted by service: it runs' );
	eq( $parked( $judge( $direct, null, array(), array( 'google-maps' => 'no' ) ), 'functional' ), true, 'B11 refused by service: it is held' );
	eq( substr_count( $judge( $direct, null, null, array(), ' type="text/plain" data-faz-category="functional"' ), 'data-faz-category' ), 1, 'B12 a script already held is not labelled twice' );
	// An optimiser can merge a tracker into the map script.
	$merged = $direct . "fbq('init','123');";
	$fbq    = $maps + array( 'fbq(' => 'marketing' );
	eq( strpos( $judge( $merged, $fbq, array( 'marketing' ) ), 'data-faz-category="marketing"' ) !== false, true, 'B13 a tracker merged into it is held although Google Maps is accepted' );
	eq( strpos( $judge( $merged, $fbq ), 'data-faz-category="marketing"' ) !== false, true, 'B14 and with both refused it waits for the tracker\'s category' );
	eq( $parked( $judge( $merged, $fbq, array( 'functional' ) ), 'functional' ), true, 'B15 with only Google Maps refused it goes with the map' );

	echo "\n  C. the info-box library of older versions: is_avada_direct_infobox(), filter_script_loader_tag()\n";
	$src  = 'https://example.test/wp-content/themes/Avada/includes/lib/assets/min/js/library/infobox_packed.js?ver=7.11.11';
	$tag  = '<script type="text/javascript" src="' . $src . '" id="google-maps-infobox-js"></script>' . "\n";
	$load = function ( $before, $map = null, $denied = null, $handle = 'google-maps-infobox', $url = null, $services = array() ) use ( $maps, $blocked, $tag, $src ) {
		$GLOBALS['faz_scripts']->before = $before;
		return arrange( null === $map ? $maps : $map, null === $denied ? $blocked : $denied, array(), $services )->filter_script_loader_tag( $tag, $handle, null === $url ? $src : $url );
	};
	eq( $parked( $load( false ), 'functional' ), true, 'C1 Avada 5: held, labelled as Google Maps' );
	eq( $parked( $load( array( false, 'function awbMapInit() {}' ) ), 'functional' ), true, 'C2 Avada 7.11: the same' );
	eq( $load( array( false, 'window.awbGoogleMaps=window.awbGoogleMaps||{};' ) ), $tag, 'C3 Avada 7.17: it waits in the queue by itself' );
	eq( $load( false, null, array( 'marketing' ) ), $tag, 'C4 nothing is held once accepted' );
	eq( $load( false, null, null, 'other-infobox' ), $tag, 'C5 the same file under another handle is not Avada\'s' );
	eq( $load( false, null, null, 'google-maps-infobox', 'https://example.test/own.js' ), $tag, 'C6 nor is another file under that handle' );
	eq( $parked( $load( false, array( 'google-maps-api' => 'marketing' ) + $maps ), 'marketing' ), true, 'C7 it follows the category of the Google script' );
	eq( $load( false, null, null, 'google-maps-infobox', null, array( 'google-maps' => 'yes' ) ), $tag, 'C8 accepted by service: it loads' );
	// A rule written on the library itself.
	$own = array( 'google-maps-infobox' => 'marketing' ) + $maps;
	foreach ( array(
		'C8a a rule of its own holds it when Google Maps is accepted' => array( array( 'marketing' ), array() ),
		'C8b also by service'                                        => array( $blocked, array( 'google-maps' => 'yes' ) ),
		'C8c and decides its category when both are refused'         => array( $blocked, array() ),
	) as $label => $case ) {
		$out = $load( false, $own, $case[0], 'google-maps-infobox', null, $case[1] );
		eq( array( (bool) preg_match( '#^<script(?=[^>]* type="text/plain")(?=[^>]* data-faz-category="marketing")#', $out ), strpos( $out, 'data-faz-service' ) ), array( true, false ), $label );
	}
	eq( $parked( $load( false, $own, array( 'functional' ) ), 'functional' ), true, 'C8d with its own category accepted it goes with the map' );

	foreach ( array(
		'C9 the id first'            => '<script id="google-maps-infobox-js" src="' . $src . '"></script>',
		'C10 a ">" in another value' => '<script title="x>y" src="' . $src . '" id=\'google-maps-infobox-js\'></script>',
	) as $label => $variant ) {
		$GLOBALS['faz_scripts']->before = false;
		eq( $parked( str_replace( 'x>y', 'xy', arrange( $maps, $blocked )->filter_script_loader_tag( $variant, 'google-maps-infobox', $src ) ), 'functional' ), true, $label . ': the service is still named' );
	}

	$code   = 'var t = "<script id=\'google-maps-infobox-js\'>";';
	$before = '<script id="google-maps-infobox-js-before">' . $code . '</script>';
	$out    = arrange( $maps, $blocked )->filter_script_loader_tag( $before . $tag, 'google-maps-infobox', $src );
	eq( array( strpos( $out, '>' . $code . '</script>' ) !== false, substr_count( $out, 'type="text/plain"' ), substr_count( $out, 'data-faz-service="google-maps"' ) ), array( true, 2, 2 ), 'C11 code attached before it is held with it and not altered' );
	$pixel = '<script id="google-maps-infobox-js-before">fbq(\'init\',\'123\');</script>';
	$held  = str_replace( '<script ', '<script type="text/plain" data-faz-category="marketing" ', $pixel );
	foreach ( array( 'C12 a tracker attached before it' => $pixel, 'C13 the same, held already' => $held ) as $label => $attached ) {
		$out = arrange( $maps + array( 'fbq(' => 'marketing' ), $blocked )->filter_script_loader_tag( $attached . $tag, 'google-maps-infobox', $src );
		$one = function ( $id ) use ( $out ) {
			preg_match( '#<script(?=[^>]* id="' . $id . '")[^>]*>#', $out, $m );
			$at = function ( $name ) use ( $m ) {
				return isset( $m[0] ) && preg_match( '# ' . $name . '="([^"]*)"#', $m[0], $v ) ? $v[1] : '';
			};
			return array( $at( 'type' ), $at( 'data-faz-category' ), $at( 'data-faz-service' ) );
		};
		eq( $one( 'google-maps-infobox-js-before' ), array( 'text/plain', 'marketing', '' ), $label . ' keeps its category and is not named Google Maps' );
		eq( $one( 'google-maps-infobox-js' ), array( 'text/plain', 'functional', 'google-maps' ), $label . ': the library goes with the map' );
	}

	echo "\n  D. both page passes run it\n";
	$page = '<html><body><script>var s = "<div class=\'fusion-google-map\' id=\'fusion_map_9\'></div>";</script>' . $js . '</body></html>';
	$out  = arrange( $maps, $blocked )->process_output_buffer( $page );
	eq( $notices( $out ), 1, 'D1 the full page: one notice, none inside the script' );
	$out = arrange( $maps, $blocked )->filter_content_blocking( '<script>var s = "<div class=\'fusion-google-map\' id=\'fusion_map_9\'></div>";</script>' . $js . '<script>' . $direct . '</script>' );
	eq( array( $notices( $out ), substr_count( $out, 'type="text/plain"' ) ), array( 1, 1 ), 'D2 post content: one notice, the old map script held' );
	$again = arrange( $maps, $blocked )->process_output_buffer( $out );
	eq( array( $notices( $again ), substr_count( $again, 'type="text/plain"' ) ), array( 1, 1 ), 'D3 the full page after it adds nothing' );

	$rules = array( 'maps.googleapis.com/maps/api/staticmap?key=k' => 'marketing' ) + $maps;
	$out   = arrange( $rules, $blocked )->process_output_buffer( '<html><body>' . $static . '</body></html>' );
	eq( array( substr_count( $out, 'data-notice="google-maps" data-cat="marketing"' ), substr_count( $out, '<img data-faz-category="marketing"' ) ), array( 1, 1 ), 'D4 a static map: the notice asks for the category its image is held under' );

	echo "\n  {$passed} passed, {$failed} failed\n\n";
	exit( $failed > 0 ? 1 : 0 );
}
