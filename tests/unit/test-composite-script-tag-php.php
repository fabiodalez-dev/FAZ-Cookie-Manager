<?php
/**
 * Standalone regression tests: an enqueued script printed together with its
 * wp_add_inline_script() code is parked whole.
 *
 * Subsystem: script-blocking
 *
 * WordPress hands `script_loader_tag` one string holding the inline "before"
 * code, the external script and the inline "after" code.
 * filter_script_loader_tag() parked the first <script> of that string, so with
 * "before" code the external script stayed live. The output buffer parks it
 * again when its URL names a provider, but it does not know handles: a rule
 * written on the handle let the script load before consent.
 *
 * The same mistake emptied Avada's maps (7.17.3). The "before" code of its
 * Google Maps script only defines the queue its maps wait in. With the queue
 * parked they ran at once, failed, and were gone when consent arrived.
 *
 * Run: php tests/unit/test-composite-script-tag-php.php
 *  or: bash scripts/run-unit-tests.sh
 *
 * @package FazCookie\Tests\Unit
 */

namespace FazCookie\Includes {
	class Known_Providers {
		public static function get_all() { return array(); }
		public static function get_cookie_map() { return array(); }
		public static function get_pattern_map() { return $GLOBALS['__faz_known_pattern_map']; }
	}
}

namespace FazCookie\Frontend\Includes {
	class Placeholder_Builder {
		public static function is_embed_service( $service_id ) { return false; }
		public static function build_social( $a, $b, $c ) { return ''; }
	}
}

namespace FazCookie\Admin\Modules\Cookies\Includes {
	class Cookie_Categories {
		private $row;
		public function __construct( $row ) { $this->row = (array) $row; }
		public function get_id() { return isset( $this->row['id'] ) ? $this->row['id'] : 0; }
		public function get_slug() { return $this->row['slug']; }
	}
	class Category_Controller {
		public static function get_instance() { return new self(); }
		public function get_items() { return $GLOBALS['__faz_categories']; }
	}
}

namespace {

	if ( ! defined( 'ABSPATH' ) ) { define( 'ABSPATH', __DIR__ . '/' ); }
	if ( ! defined( 'HOUR_IN_SECONDS' ) ) { define( 'HOUR_IN_SECONDS', 3600 ); }

	$GLOBALS['__faz_known_pattern_map'] = array();
	$GLOBALS['__faz_categories']        = array(
		array( 'id' => 1, 'slug' => 'necessary' ),
		array( 'id' => 2, 'slug' => 'functional' ),
		array( 'id' => 3, 'slug' => 'analytics' ),
		array( 'id' => 4, 'slug' => 'marketing' ),
	);

	if ( ! function_exists( 'is_admin' ) ) { function is_admin() { return false; } }
	if ( ! function_exists( 'faz_disable_banner' ) ) { function faz_disable_banner() { return false; } }
	if ( ! function_exists( 'get_the_ID' ) ) { function get_the_ID() { return 0; } }
	if ( ! function_exists( 'wp_parse_url' ) ) { function wp_parse_url( $u, $c = -1 ) { return parse_url( $u, $c ); } }
	if ( ! function_exists( 'get_transient' ) ) { function get_transient( $k ) { return false; } }
	if ( ! function_exists( 'set_transient' ) ) { function set_transient( $k, $v, $t = 0 ) { return true; } }
	if ( ! function_exists( 'get_option' ) ) { function get_option( $n, $d = array() ) { return $d; } }
	if ( ! function_exists( 'wp_unslash' ) ) { function wp_unslash( $v ) { return $v; } }
	if ( ! function_exists( 'wp_strip_all_tags' ) ) { function wp_strip_all_tags( $s ) { return trim( preg_replace( '/<[^>]*>/', '', (string) $s ) ); } }
	if ( ! function_exists( 'sanitize_text_field' ) ) { function sanitize_text_field( $s ) { return trim( wp_strip_all_tags( preg_replace( '/[\r\n\t ]+/', ' ', (string) $s ) ) ); } }
	if ( ! function_exists( 'sanitize_key' ) ) { function sanitize_key( $k ) { return preg_replace( '/[^a-z0-9_\-]/', '', strtolower( (string) $k ) ); } }
	if ( ! function_exists( 'esc_attr' ) ) { function esc_attr( $v ) { return htmlspecialchars( (string) $v, ENT_QUOTES, 'UTF-8' ); } }
	if ( ! function_exists( 'apply_filters' ) ) { function apply_filters( $tag, $value ) { return $value; } }
	if ( ! function_exists( 'faz_get_valid_consent_cookie' ) ) { function faz_get_valid_consent_cookie() { return ''; } }
	if ( ! function_exists( 'faz_sanitize_bool_strict' ) ) { function faz_sanitize_bool_strict( $v ) { return in_array( $v, array( true, 1, '1', 'true', 'yes', 'on' ), true ); } }

	class FazTest_WPDB {
		public $prefix = 'wp_';
		public function get_col( $q ) { return array(); }
	}
	$GLOBALS['wpdb'] = new FazTest_WPDB();

	/** Banner on, nothing excluded. */
	class FazTest_Settings {
		public function get( $group, $key = null ) {
			if ( 'banner_control' === $group && 'status' === $key ) { return true; }
			return null;
		}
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
		} else {
			++$failed;
			echo "  \033[31m✗\033[0m " . $label . "\n";
			echo "      expected: " . var_export( $expected, true ) . "\n";
			echo "      actual:   " . var_export( $actual, true ) . "\n";
		}
	}

	function setp( $fe, $prop, $value ) {
		$p = new ReflectionProperty( Frontend::class, $prop );
		$p->setAccessible( true );
		$p->setValue( $fe, $value );
	}

	function callm( $fe, $method, array $args = array() ) {
		$m = new ReflectionMethod( Frontend::class, $method );
		$m->setAccessible( true );
		return $m->invokeArgs( $fe, $args );
	}

	/**
	 * A frontend whose provider map and blocked-category list are fixed, so the
	 * only variable under test is how a tag is matched against them.
	 *
	 * @param array $map     Provider map, in the order the assembler produced it.
	 * @param array $blocked Categories blocked on this request.
	 * @return Frontend
	 */
	function arrange( array $map, array $blocked ) {
		$rc = new ReflectionClass( Frontend::class );
		$fe = $rc->newInstanceWithoutConstructor();
		setp( $fe, 'template', '<div id="faz-consent"></div>' );
		setp( $fe, 'settings', new FazTest_Settings() );
		setp( $fe, 'settings_option_cache', array() );
		setp( $fe, 'whitelist_cache', array() );
		setp( $fe, 'provider_map_cache', $map );
		setp( $fe, 'blocked_categories_cache', $blocked );
		setp( $fe, 'service_consent_cache', array() );
		setp( $fe, 'provider_match_meta_cache', null );
		return $fe;
	}


	/** One letter per <script>: P parked under $category, L live, ? parked otherwise. */
	function states( $html, $category = 'marketing' ) {
		$document = new DOMDocument();
		$document->loadHTML( '<html><body>' . $html . '</body></html>', LIBXML_NOERROR | LIBXML_NOWARNING );
		$out = '';
		foreach ( $document->getElementsByTagName( 'script' ) as $script ) {
			$parked = 'text/plain' === $script->getAttribute( 'type' );
			$out   .= ! $parked ? 'L' : ( $category === $script->getAttribute( 'data-faz-category' ) ? 'P' : '?' );
		}
		return $out;
	}

	function inline_tag( $id, $code ) {
		return '<script id="' . $id . '">' . "\n" . $code . "\n</script>\n";
	}

	function external_tag( $handle, $src, $extra = '' ) {
		return '<script src="' . $src . '" id="' . $handle . '-js"' . $extra . "></script>\n";
	}

	$blocked = array( 'functional', 'analytics', 'marketing' );
	$url     = 'https://example.test/wp-content/plugins/acme/pixel.js';
	$ext     = external_tag( 'acme-pixel', $url );
	$before  = inline_tag( 'acme-pixel-js-before', 'window.acme = window.acme || [];' );
	$after   = inline_tag( 'acme-pixel-js-after', 'window.acmeReady = 1;' );
	$i18n    = inline_tag( 'acme-pixel-js-translations', 'wp.i18n.setLocaleData( {}, "acme" );' );
	$rule    = array( 'acme-pixel' => 'marketing' );
	$run     = function ( $tag, $map, $blocked, $handle, $src ) {
		return arrange( $map, $blocked )->filter_script_loader_tag( $tag, $handle, $src );
	};

	echo "\n  A. a rule on the handle holds the external script, whatever surrounds it\n";
	eq( states( $run( $ext, $rule, $blocked, 'acme-pixel', $url ) ), 'P', 'A1 external script alone' );
	eq( states( $run( $before . $ext, $rule, $blocked, 'acme-pixel', $url ) ), 'PP', 'A2 "before" code and external script are both held' );
	eq( states( $run( $ext . $after, $rule, $blocked, 'acme-pixel', $url ) ), 'PL', 'A3 "after" code is judged by its own filter, not here' );
	eq( states( $run( $i18n . $before . $ext . $after, $rule, $blocked, 'acme-pixel', $url ) ), 'LPPL', 'A4 translations are data and stay' );
	$tricky = inline_tag( 'acme-pixel-js-before', 'var t = "<script src=\'x.js\'>"; var u = 1;' );
	eq( states( $run( $tricky . $ext, $rule, $blocked, 'acme-pixel', $url ) ), 'PP', 'A5 a tag written inside a string is not taken for the external script' );
	eq( strpos( $run( $tricky . $ext, $rule, $blocked, 'acme-pixel', $url ), 'var t = "<script src=\'x.js\'>"; var u = 1;' ) !== false, true, 'A6 inline code is not altered' );
	$module = external_tag( 'acme-pixel', $url, ' type="module"' );
	eq( strpos( $run( $before . $module, $rule, $blocked, 'acme-pixel', $url ), 'data-faz-original-type="module"' ) !== false, true, 'A7 the type of a module is kept for the restore' );
	eq( states( $run( $before . $ext, $rule, array( 'analytics' ), 'acme-pixel', $url ) ), 'LL', 'A8 nothing is held once the category is accepted' );
	eq( $run( $before . $ext, array( 'other' => 'marketing' ), $blocked, 'acme-pixel', $url ), $before . $ext, 'A9 a script no rule names is returned unchanged' );
	eq( states( $run( $before, $rule, $blocked, 'acme-pixel', $url ) ), 'P', 'A10 with no external script the first tag is held, as before' );
	$once = $run( $before . $ext, $rule, $blocked, 'acme-pixel', $url );
	$twice = $run( $once, $rule, $blocked, 'acme-pixel', $url );
	eq( preg_replace( '/ +/', ' ', $twice ), preg_replace( '/ +/', ' ', $once ), 'A11 a second pass changes nothing but spacing' );
	// "Before" code can carry a tracker of a stricter category than its script.
	$mixed = array( 'acme-pixel.js' => 'functional', 'fbq(' => 'marketing' );
	$pixel = inline_tag( 'acme-js-before', "fbq('init','1');" );
	$out   = $run( $pixel . external_tag( 'acme', 'https://example.test/acme-pixel.js' ), $mixed, $blocked, 'acme', 'https://example.test/acme-pixel.js' );
	eq( states( $out ) . states( $out, 'functional' ), 'P??P', 'A12 a tracker in the "before" code keeps its own category' );
	$held = str_replace( '<script ', '<script type="text/plain" data-faz-category="marketing" ', $pixel );
	$out  = $run( $held . external_tag( 'acme', 'https://example.test/acme-pixel.js' ), $mixed, $blocked, 'acme', 'https://example.test/acme-pixel.js' );
	eq( states( $out ) . states( $out, 'functional' ), 'P??P', 'A13 also when it was held already' );

	echo "\n  B. when PCRE gives up, everything is held\n";
	$limit = ini_get( 'pcre.backtrack_limit' );
	$jit   = ini_get( 'pcre.jit' );
	$fe    = arrange( $rule, $blocked );
	ini_set( 'pcre.jit', '0' );
	ini_set( 'pcre.backtrack_limit', '1' );
	ini_set( 'error_log', '/dev/null' );
	$failsafe = callm( $fe, 'block_composite_script_tag', array( $tricky . $ext, 'marketing', 'script handle acme-pixel' ) );
	$named = callm( $fe, 'block_composite_script_tag', array( $tricky . $ext, 'functional', 'script handle acme-pixel', 'google-maps' ) );
	// Enough for the short patterns that judge the inline code, not for its body.
	ini_set( 'pcre.backtrack_limit', '500' );
	$long  = inline_tag( 'acme-js-before', "mixpanel.track('x');" . str_repeat( ' var a = 1;', 200 ) );
	$plain = inline_tag( 'acme-js-before', str_repeat( ' var a = 1;', 200 ) );
	$two   = array( 'acme-pixel.js' => 'functional', 'mixpanel.track(' => 'marketing' );
	$tail  = external_tag( 'acme', 'https://example.test/acme-pixel.js' );
	$own   = array();
	foreach ( array( $i18n . $long . $tail, $plain . $tail, str_replace( '<script ', '<script data-faz-category="analytics" ', $long ) . $tail ) as $markup ) {
		$own[] = callm( arrange( $two, $blocked ), 'block_composite_script_tag', array( $markup, 'functional', 'script handle acme' ) );
	}
	// The external script however its address is written; its id names another rule.
	$both     = array( 'acme-pixel.js' => 'functional', 'acme-js' => 'marketing' );
	$external = array();
	foreach ( array( ' src="%s"', ' src = "%s"', "\n\tSRC\n=\n'%s'", ' src=%s', ' data-src="x.js" src ="%s"', ' data-tip="a > b" src="%s"', ' data-tip="a"src="%s"' ) as $form ) {
		$markup     = $i18n . $plain . '<script id="acme-js"' . sprintf( $form, 'https://example.test/acme-pixel.js' ) . '></script>';
		$external[] = callm( arrange( $both, $blocked ), 'block_composite_script_tag', array( $markup, 'functional', 'script handle acme', 'acme' ) );
	}
	$decoys = array();
	foreach ( array( ' data-src="x.js"', ' title=" src=x.js"', ' title=\'a > b src="x.js" \'' ) as $form ) {
		$decoys[] = callm( arrange( $two, $blocked ), 'block_composite_script_tag', array( str_replace( '<script', '<script' . $form, $long ) . $tail, 'functional', 'script handle acme' ) );
	}
	ini_set( 'pcre.backtrack_limit', $limit );
	ini_set( 'pcre.jit', $jit );
	$labels = function ( $html ) { preg_match_all( '/data-faz-category="([^"]*)"/', $html, $m ); return $m[1]; };
	eq( states( $failsafe ), 'PP', 'B1 both tags are inert and labelled' );
	eq( strpos( $failsafe, 'var t = "<script src=\'x.js\'>"; var u = 1;' ) !== false, true, 'B2 inline code is not altered' );
	eq( states( $named, 'functional' ), 'PP', 'B3 with a service to name, both are held too' );
	eq( array( substr_count( $named, 'data-faz-service="google-maps"' ), (bool) preg_match( '#<script data-faz-service="google-maps"[^>]* src=#', $named ), substr_count( $failsafe, 'data-faz-service' ) ), array( 1, true, 0 ), 'B4 and the external script alone is named after it' );

	eq( array( $labels( $own[0] ), states( $own[0], 'marketing' ) ), array( array( 'functional', 'marketing', 'functional' ), '?P?' ), 'B5 a tracker in the "before" code keeps its own category here too' );
	eq( $labels( $own[1] ), array( 'functional', 'functional' ), 'B6 code no rule names is held with its script' );
	eq( $labels( $own[2] ), array( 'analytics', 'functional' ), 'B7 a category already written on it is kept' );

	foreach ( $external as $i => $html ) {
		eq( array( array_slice( $labels( $html ), -1 ), substr_count( $html, 'data-faz-service="acme"' ) ), array( array( 'functional' ), 1 ), 'B8 the external script keeps the category of its address, form ' . ( $i + 1 ) );
	}
	foreach ( $decoys as $i => $html ) {
		eq( $labels( $html ), array( 'marketing', 'functional' ), 'B9 a "src" in another name or in a value does not make code external, form ' . ( $i + 1 ) );
	}

	$read = function ( $tag, $name ) { return array_values( callm( arrange( array(), array() ), 'attribute_without_regex', array( $tag, $name ) ) ); };
	$reads = array(
		'a `>` inside a value'               => array( '<script a="x>y" type=\'text/x\'>var type="b";</script>', 'type', array( 16, 'text/x', 29 ) ),
		'a name inside a value'              => array( '<script a=" type=module" TYPE = text/x>', 'type', array( 25, 'text/x', 38 ) ),
		'a quote inside an unquoted value'   => array( '<script a=x"type=module src="/a.js">', 'type', array( false, '', 35 ) ),
		'no space after a quoted value'      => array( '<script a="x"type=module>', 'type', array( 13, 'module', 24 ) ),
		'a slash before the name'            => array( '<script/type=module>', 'type', array( 8, 'module', 19 ) ),
		'another name ending the same way'   => array( '<script data-type="module">', 'type', array( false, '', 26 ) ),
		'a name without a value'             => array( '<script type async>', 'type', array( false, '', 18 ) ),
		'two of them: the first'             => array( '<script type=a type=b>', 'type', array( 8, 'a', 21 ) ),
		'a value that never closes'          => array( '<script type="a>', 'type', array( 8, 'a>', 16 ) ),
		'nothing after the equals sign'      => array( '<script type=', 'type', array( 8, '', 13 ) ),
		'an empty string'                    => array( '', 'type', array( false, '', 0 ) ),
	);
	foreach ( $reads as $label => $case ) {
		eq( $read( $case[0], $case[1] ), $case[2], 'B10 attribute_without_regex(): ' . $label );
	}
	$park = function ( $tag ) { return callm( arrange( array(), array() ), 'block_script_tag_without_regex', array( $tag, 'marketing' ) ); };
	eq( strpos( $park( '<script title=x"type=application/json src="/a.js"></script>' ), 'data-faz-original-type' ), false, 'B11 a type inside an unquoted value is not kept for the restore' );
	eq( $park( '<script title="a > b" type="module" src="/a.js">x</script>' ), '<script data-faz-category="marketing" type="text/plain" data-faz-original-type="module" title="a > b" type="module" src="/a.js">x</script>', 'B12 one after a `>` in a value is' );
	$link = function ( $tag ) { return callm( arrange( array(), array() ), 'block_link_tag_without_regex', array( $tag, 'marketing' ) ); };
	eq( $link( '<link title="a > b" rel="stylesheet" href="/a.css">' ), '<link data-faz-category="marketing" title="a > b" rel="stylesheet" data-faz-href="/a.css">', 'B13 a stylesheet is held also after a `>` in a value' );
	eq( $link( '<link title=" href=x" href = "/a.css">' ), '<link data-faz-category="marketing" title=" href=x" data-faz-href = "/a.css">', 'B14 and by its own address, not by one inside a value' );

	echo "\n  C. Avada's map queue\n";
	// The string Avada 7.17.3 prints; %s is its filtered callback.
	$queue_code = 'window.awbGoogleMaps=window.awbGoogleMaps||{loaded:false,queue:[],ready:function(c){if(this.loaded){c();}else{this.queue.push(c);}}};function awbMapInit(){var c=%s,f=window;awbGoogleMaps.loaded=true;while(awbGoogleMaps.queue.length){awbGoogleMaps.queue.shift()();}if(c){c.split(".").forEach(function(p){f=f&&f[p];});if("function"===typeof f){f();}}}';
	$maps_url   = 'https://maps.googleapis.com/maps/api/js?key=k&language=en&loading=async&callback=awbMapInit';
	$api        = external_tag( 'google-maps-api', $maps_url );
	$maps       = array( 'maps.googleapis.com' => 'functional' );
	$id         = 'google-maps-api-js-before';
	$queue      = function ( $callback = 'false', $more = '' ) use ( $queue_code, $id ) {
		return inline_tag( $id, sprintf( $queue_code, $callback ) . $more );
	};
	$gate = function ( $tag ) use ( $run, $maps, $blocked, $maps_url ) {
		return states( $run( $tag, $maps, $blocked, 'google-maps-api', $maps_url ), 'functional' );
	};
	eq( $gate( $queue() . $api ), 'LP', 'C1 the queue runs, Google Maps is held' );
	eq( $gate( $queue( '"mySite.initMap"' ) . $api ), 'LP', 'C2 the same with a filtered callback name' );
	eq( $gate( $queue( 'false', "\nfetch('https://t.example/p');" ) . $api ), 'PP', 'C3 code another plugin appends to it is held with it' );
	eq( $gate( $queue( 'false', "//# sourceURL=google-maps-api-js-before" ) . $api ), 'PP', 'C4 so is anything glued to its last line' );
	eq( $gate( $queue( 'false', "\n//# sourceURL=google-maps-api-js-before" ) . $api ), 'LP', 'C5 the sourceURL comment WordPress adds is accepted' );
	eq( $gate( $queue( '(fetch("https://t.example/p"),"x")' ) . $api ), 'PP', 'C6 a callback that is not a plain name is held' );
	eq( $gate( inline_tag( 'other-js-before', sprintf( $queue_code, 'false' ) ) . $api ), 'PP', 'C7 the same code under another id is held' );
	// A rule on the handle reaches the inline code through its own filter too.
	$fe    = arrange( array( 'google-maps-api' => 'marketing' ), $blocked );
	$attrs = $fe->filter_inline_script_attributes( array( 'id' => $id ), sprintf( $queue_code, 'false' ) );
	eq( $attrs, array( 'id' => $id ), 'C8 a rule on the handle does not hold the queue' );
	$attrs = $fe->filter_inline_script_attributes( array( 'id' => $id ), 'fetch("https://t.example/p");' );
	eq( $attrs['type'] ?? '', 'text/plain', 'C9 but still holds other code under that id' );
	// And the output buffer judges the tag once more.
	$fe  = arrange( array( 'google' => 'marketing' ), $blocked );
	$tag = array( $queue(), ' id="' . $id . '"', "\n" . sprintf( $queue_code, 'false' ) . "\n" );
	eq( callm( $fe, 'process_script_tag', array( $tag, array( 'google' => 'marketing' ), $blocked ) ), $tag[0], 'C10 the output buffer leaves the queue alone' );

	echo "\n  D. Advanced Consent Mode\n";
	class FazTest_Advanced_Gcm {
		public function is_advanced_mode() { return true; }
		public function is_advanced_gtm_mode() { return false; }
	}
	$gtag_url = 'https://www.googletagmanager.com/gtag/js?id=G-TEST';
	$gtag     = inline_tag( 'site-gtag-js-before', 'window.siteGtag = 1;' ) . external_tag( 'site-gtag', $gtag_url );
	$gmap     = array( 'googletagmanager.com' => 'analytics' );
	$advanced = function ( $tag, $handle, $src, $map, $emitted = true, $services = array(), $buffer = false ) use ( $blocked ) {
		$fe = arrange( $map, $blocked );
		setp( $fe, 'service_consent_cache', $services );
		setp( $fe, 'pattern_service_cache', array( 'googletagmanager.com/gtag/js' => array( 'google-analytics' ) ) );
		setp( $fe, 'gcm_default_emitted', $emitted );
		setp( $fe, 'gcm_settings', new FazTest_Advanced_Gcm() );
		$out = $fe->filter_script_loader_tag( $tag, $handle, $src );
		if ( ! $buffer ) {
			return $out;
		}
		// The output buffer's own pass over each script.
		return preg_replace_callback( '#<script([^>]*)>(.*?)</script>#s', function ( $m ) use ( $fe, $map, $blocked ) {
			return callm( $fe, 'process_script_tag', array( $m, $map, $blocked ) );
		}, $out );
	};
	eq( states( $advanced( $gtag, 'site-gtag', $gtag_url, $gmap ), 'analytics' ), 'PL', 'D1 gtag.js with "before" code is left to the output buffer' );
	eq( states( $run( $gtag, $gmap, $blocked, 'site-gtag', $gtag_url ), 'analytics' ), 'PP', 'D2 with Advanced mode off it is held' );
	eq( states( $advanced( $before . $ext, 'acme-pixel', $url, $rule ) ), 'PP', 'D3 Advanced mode does not release other scripts' );
	eq( states( $advanced( $gtag, 'site-gtag', $gtag_url, $gmap, false ), 'analytics' ), 'PP', 'D4 nor gtag.js while the denied default has not been printed' );
	eq( states( $advanced( $gtag, 'site-gtag', $gtag_url, $gmap, true, array(), true ), 'analytics' ), 'PL', 'D5 the output buffer lets it run in Advanced mode' );
	eq( states( $advanced( $gtag, 'site-gtag', $gtag_url, $gmap, true, array( 'google-analytics' => 'no' ), true ), 'analytics' ), 'PP', 'D6 and holds it when the visitor refused the service' );

	echo "\n  {$passed} passed, {$failed} failed\n\n";
	exit( $failed > 0 ? 1 : 0 );
}
