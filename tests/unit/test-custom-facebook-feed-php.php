<?php
/**
 * Custom Facebook Feed (Smash Balloon) before consent, on the server.
 *
 * The feed's stylesheet and script were blocked and its HTML was not. The feed
 * prints its icons as SVG with no width or height, sized only by that
 * stylesheet, so a visitor who had not accepted marketing saw every icon grow
 * to the width of the column — while the avatars and the cover, plain <img>
 * tags on *.fbcdn.net, were requested from Meta all the same.
 *
 * This suite renders whole pages through block_buffered_markup() with the real
 * provider catalogue and the real placeholder builder, because the defect was
 * in how the passes combined, not in one of them. The markup is synthetic and
 * reproduces the structure the free 4.x and Pro 4.x plugins print:
 * div.cff-wrapper > (header) + div.cff-wrapper-ctn > div#cff.
 *
 * Run: php tests/unit/test-custom-facebook-feed-php.php
 */
namespace FazCookie\Frontend {
	function header( $line, $replace = true ) {
		$GLOBALS['cf_headers'][] = $line;
	}
	function headers_sent() {
		return ! empty( $GLOBALS['cf_headers_sent'] );
	}
}
namespace FazCookie\Frontend\Includes {
	// Records which embeds a page showed, for the consent log; it writes to the
	// database and decides nothing here.
	class Embed_Inventory {
		public static $noted = array();
		public static function note( $service_id, $category ) { self::$noted[] = $service_id . ':' . $category; }
		public static function complete_render() {}
		public static function begin() { self::$noted = array(); }
	}
}
namespace FazCookie\Includes {
	class Geolocation {
		public static function get_visitor_country() { return ''; }
		public static function has_country_source() { return false; }
	}
}
namespace FazCookie\Admin\Modules\Banners\Includes {
	class Controller {
		public static function get_instance() { return new self(); }
		public function has_country_dependent_banners() { return false; }
	}
}
namespace FazCookie\Admin\Modules\Cookies\Includes {
	class Category_Controller {
		public static function get_instance() { return new self(); }
		public function get_items() {
			return array_map(
				function ( $slug ) { return array( 'slug' => $slug ); },
				array( 'necessary', 'functional', 'analytics', 'marketing' )
			);
		}
	}
	class Cookie_Categories {
		private $data;
		public function __construct( $data ) { $this->data = $data; }
		public function get_slug() { return $this->data['slug']; }
		public function get_name( $language = '' ) { return ucfirst( $this->get_slug() ); }
		public function get_visibility() { return true; }
		public function get_cookies() { return array(); }
		public function get_prior_consent() { return true; }
		public function get_sell_personal_data() { return 'marketing' === $this->get_slug(); }
		public function get_share_personal_data() { return 'marketing' === $this->get_slug(); }
	}
	class Cookie_Controller {
		public static function get_instance() { return new self(); }
		public function get_items() { return array(); }
		public function get_item_from_db() { return array(); }
	}
}
namespace {
	define( 'WPINC', 'wp-includes' );
	define( 'ABSPATH', __DIR__ . '/' );
	define( 'HOUR_IN_SECONDS', 3600 );

	$GLOBALS['cf_headers']      = array();
	$GLOBALS['cf_headers_sent'] = false;
	$GLOBALS['cf_options']      = array();

	function plugin_basename( $file ) { return basename( $file ); }
	function plugin_dir_path( $file ) { return rtrim( dirname( $file ), '/\\' ) . '/'; }
	function plugin_dir_url( $file ) { return 'http://example.test/wp-content/plugins/faz-cookie-manager/'; }
	function get_option( $name, $default = false ) {
		if ( 'WPLANG' === $name ) { return 'en_US'; }
		if ( 'siteurl' === $name ) { return 'http://example.test'; }
		return array_key_exists( $name, $GLOBALS['cf_options'] ) ? $GLOBALS['cf_options'][ $name ] : $default;
	}
	function is_ssl() { return false; }
	function get_transient() { return false; }
	function set_transient() { return true; }
	function wp_cache_get() { return false; }
	function wp_cache_set() { return true; }
	function wp_unslash( $value ) { return $value; }
	function set_url_scheme( $url, $scheme = null ) { return $url; }
	function add_filter() { return true; }
	function sanitize_text_field( $value ) { return trim( strip_tags( (string) $value ) ); }
	function sanitize_key( $value ) { return preg_replace( '/[^a-z0-9_\-]/', '', strtolower( (string) $value ) ); }
	function apply_filters( $tag, $value ) { return $value; }
	function do_action() {}
	function absint( $value ) { return abs( (int) $value ); }
	function wp_salt( $scheme = 'auth' ) { return 'unit-test-salt-' . $scheme; }
	function wp_hash( $data, $scheme = 'auth' ) { return hash_hmac( 'md5', (string) $data, wp_salt( $scheme ) ); }
	function wp_generate_password( $length = 12 ) { return substr( str_repeat( 'k3yV4lu3', 8 ), 0, $length ); }
	function wp_parse_url( $url, $component = -1 ) { return parse_url( $url, $component ); }
	function wp_json_encode( $value ) { return json_encode( $value ); }
	function wp_strip_all_tags( $value ) { return trim( strip_tags( (string) $value ) ); }
	function wp_kses( $html ) { return $html; }
	function wp_kses_allowed_html() { return array(); }
	function esc_attr( $value ) { return htmlspecialchars( (string) $value, ENT_QUOTES, 'UTF-8' ); }
	function esc_html( $value ) { return htmlspecialchars( (string) $value, ENT_QUOTES, 'UTF-8' ); }
	function esc_html__( $value ) { return esc_html( $value ); }
	function __( $value ) { return $value; }
	function home_url( $path = '' ) { return 'http://example.test' . $path; }
	function is_admin() { return false; }
	function wp_doing_ajax() { return false; }
	// What the plugin registered: set by cf_page(), empty before the first page.
	function wp_styles() { return (object) array( 'registered' => isset( $GLOBALS['cf_registered'] ) ? $GLOBALS['cf_registered'] : array() ); }
	function wp_scripts() { return wp_styles(); }
	function wp_doing_cron() { return false; }
	function faz_disable_banner() { return false; }
	function faz_is_front_end_request() { return true; }
	function faz_is_bot() { return false; }
	function faz_current_language() { return 'en'; }

	class Faz_CF_Stop_Bootstrap extends RuntimeException {}
	function add_action() { throw new Faz_CF_Stop_Bootstrap(); }
	try {
		require dirname( __DIR__, 2 ) . '/faz-cookie-manager.php';
	} catch ( Faz_CF_Stop_Bootstrap $e ) {
		// Expected: the cookie helpers are defined by then.
	}
	require_once dirname( __DIR__, 2 ) . '/includes/class-known-providers.php';
	require_once dirname( __DIR__, 2 ) . '/frontend/includes/class-geo-runtime.php';
	require_once dirname( __DIR__, 2 ) . '/includes/class-cache-compatibility.php';
	require_once dirname( __DIR__, 2 ) . '/includes/class-withdrawal-path.php';
	require_once dirname( __DIR__, 2 ) . '/frontend/includes/class-placeholder-builder.php';
	require_once dirname( __DIR__, 2 ) . '/frontend/class-frontend.php';

	use FazCookie\Frontend\Frontend;

	class Faz_CF_Frontend extends Frontend {
		protected function is_banner_disabled_by_settings() { return false; }
		protected function is_blocking_disabled_for_page() { return false; }
	}

	$passed = 0;
	$failed = 0;
	function cf_check( $condition, $label, $detail = '' ) {
		global $passed, $failed;
		if ( $condition ) { $passed++; echo "  PASS {$label}\n"; return; }
		$failed++;
		echo "  FAIL {$label}\n";
		if ( '' !== $detail ) { echo '       ' . str_replace( "\n", "\n       ", substr( $detail, 0, 1500 ) ) . "\n"; }
	}
	function cf_set( $object, $name, $value ) {
		$p = new ReflectionProperty( Frontend::class, $name );
		$p->setAccessible( true );
		$p->setValue( $object, $value );
	}
	function cf_call( $object, $name, array $args = array() ) {
		$m = new ReflectionMethod( Frontend::class, $name );
		$m->setAccessible( true );
		return $m->invokeArgs( $object, $args );
	}

	/** Settings for the next request. */
	function cf_settings( $per_service = false, array $whitelist = array(), array $rules = array(), $cache_compat = false ) {
		$GLOBALS['cf_options']['faz_settings'] = array(
			'general'         => array( 'consent_revision' => 1 ),
			'geolocation'     => array( 'geo_targeting' => ! $cache_compat ),
			'banner_control'  => array( 'per_service_consent' => $per_service, 'cache_compatibility' => $cache_compat ),
			'script_blocking' => array( 'whitelist_patterns' => $whitelist, 'custom_rules' => $rules ),
		);
	}

	/** A fresh request under a GDPR banner. */
	function cf_request( $consent = '', $gpc = false, $dnsmpi = false, $headers_sent = false ) {
		$GLOBALS['cf_headers']      = array();
		$GLOBALS['cf_headers_sent'] = $headers_sent;
		$_COOKIE = array();
		if ( '' !== $consent ) { $_COOKIE['fazcookie-consent'] = $consent; }
		if ( $dnsmpi ) { $_COOKIE['fazcookie-dnsmpi'] = '1'; }
		$_SERVER = $gpc ? array( 'HTTP_SEC_GPC' => '1' ) : array();
		$frontend = ( new ReflectionClass( Faz_CF_Frontend::class ) )->newInstanceWithoutConstructor();
		cf_set( $frontend, 'template', array( 'html' => '<div></div>' ) );
		cf_set( $frontend, 'geo_bootstrap_active_cache', false );
		cf_set( $frontend, 'banner', new class() {
			public function get_slug() { return 'b-gdpr'; }
			public function get_law() { return 'gdpr'; }
		} );
		$frontend->send_geo_cache_headers();
		return $frontend;
	}
	function cf_render( $frontend, $html ) {
		return cf_call( $frontend, 'block_buffered_markup', array( $html ) );
	}
	/**
	 * A page carrying $body, with the plugin's two assets printed the way
	 * WordPress prints them: through the loader tag filters, which match a
	 * pattern anywhere in the URL, and only then through the output buffer,
	 * which wants it between separators. A tag one layer parks and the other
	 * cannot attribute to the service stays parked for ever.
	 */
	function cf_page( $frontend, $body, $dir = 'custom-facebook-feed-pro', $before = '', $after = '' ) {
		$base = 'http://example.test/wp-content/plugins/' . $dir . '/assets/';
		$css  = $base . 'css/cff-style.min.css?ver=4.5';
		$js   = $base . 'js/cff-scripts.min.js?ver=4.5';
		$GLOBALS['cf_registered'] = array( 'cff' => (object) array( 'src' => $css ), 'cffscripts' => (object) array( 'src' => $js ) );
		return '<html><head>'
			. $frontend->filter_style_loader_tag( "<link rel='stylesheet' id='cff-css' href='{$css}' media='all' />\n", 'cff', $css, 'all' )
			. '</head><body><p>Before</p>' . str_replace( 'custom-facebook-feed-pro', $dir, $body ) . '<p>After</p>'
			. $frontend->filter_script_loader_tag( $before . "<script src=\"{$js}\" id=\"cffscripts-js\"></script>\n" . $after, 'cffscripts', $js )
			. '</body></html>';
	}
	/** One request that prints $body in that page. */
	function cf_view( $frontend, $body, $dir = 'custom-facebook-feed-pro' ) {
		return cf_render( $frontend, cf_page( $frontend, $body, $dir ) );
	}
	/** Whether the feed's stylesheet / script would load. */
	function cf_css_live( $html ) { return 1 === preg_match( '#<link(?=[^>]*id=.cff-css)[^>]*\shref=#', $html ); }
	function cf_js_live( $html ) { return 1 === preg_match( '#<script(?=[^>]*id=.cffscripts-js)(?![^>]*text/plain)[^>]*\ssrc=#', $html ); }
	function cf_vetoed() {
		foreach ( $GLOBALS['cf_headers'] as $line ) {
			if ( 0 === stripos( $line, 'Cache-Control:' ) && false !== strpos( $line, 'no-store' ) ) { return true; }
		}
		return false;
	}

	/** Placeholders for the feed on a page. */
	function cf_placeholders( $html ) {
		return preg_match_all( '#<div class="[^"]*faz-social-placeholder[^"]*"[^>]*data-faz-service="custom-facebook-feed"#', $html );
	}
	/** URLs on Meta's image CDN a browser would fetch from this markup. */
	function cf_live_fbcdn( $html ) {
		$live = array();
		preg_match_all( '#<(?:img|source|video|link|image)\b[^>]*>#i', $html, $tags );
		foreach ( $tags[0] as $tag ) {
			if ( preg_match( '#(?<![-\w])(?:src|srcset|href|poster)\s*=\s*["\'][^"\']*fbcdn\.net#i', $tag ) ) { $live[] = $tag; }
		}
		preg_match_all( '#(?<![-\w])style\s*=\s*"([^"]*)"#i', $html, $styles );
		foreach ( $styles[1] as $style ) {
			if ( preg_match( '#url\([^)]*fbcdn\.net#i', $style ) ) { $live[] = $style; }
		}
		return $live;
	}
	/** Whether the feed's own opening tag is hidden. */
	function cf_hidden( $html, $needle = 'cff-wrapper' ) {
		preg_match_all( '#<div\b[^>]*>#', $html, $divs );
		foreach ( $divs[0] as $div ) {
			if ( ! preg_match( '#\sclass="([^"]*)"#', $div, $class ) ) { continue; }
			$classes = preg_split( '/\s+/', $class[1] );
			if ( in_array( $needle, $classes, true ) ) { return in_array( 'faz-hidden', $classes, true ); }
		}
		return null;
	}

	$header = '<div id="cff-visual-header-17" class="cff-visual-header cff-has-cover"><div class="cff-header-hero"><img src="https://scontent-mxp1-1.xx.fbcdn.net/v/cover.jpg?oh=1" alt="Cover"></div>'
		. '<div class="cff-header-inner-wrap"><img src="https://scontent-mxp1-1.xx.fbcdn.net/v/avatar.jpg?oh=2" alt="Page"></div></div>';
	$post   = '<div id="cff_111_222" class="cff-item cff-status-post"><div class="cff-author-img" data-avatar="https://scontent.xx.fbcdn.net/v/a1.jpg"><img src="https://scontent.xx.fbcdn.net/v/a1.jpg" class="cff-feed-image" onerror="this.style.display=\'none\'"></div>'
		. '<div class="cff-photo" style="background-image:url(https://external.xx.fbcdn.net/v/bg.jpg)"><img src="http://example.test/wp-content/plugins/custom-facebook-feed-pro/assets/img/placeholder.png" data-orig-source="https://scontent.xx.fbcdn.net/v/p1.jpg"></div>'
		. '<svg viewBox="0 0 448 512"><path d="M0 0h1"></path></svg></div>';
	$inner  = '<div class="cff-wrapper-ctn cff-wrapper-fixed-height"><div id="cff" class="cff cff-list-container" data-char="400">' . $post . '</div><div id="cff-load-more" class="cff-load-more">More</div></div>';
	$feed   = '<div class="cff-wrapper">' . $header . $inner . '</div>';
	$pixel  = '<script src="https://connect.facebook.net/en_US/fbevents.js"></script>';

	$undecided = 'consentid:abc,consent:no,action:yes,necessary:yes,functional:no,analytics:no,marketing:no,gpc:1,rev:1';
	$accepted  = 'consentid:abc,consent:yes,action:yes,necessary:yes,functional:yes,analytics:yes,marketing:yes,rev:1';
	$rejected  = 'consentid:abc,consent:no,action:yes,necessary:yes,functional:no,analytics:no,marketing:no,rev:1';
	$excepted  = $undecided . ',svc.custom-facebook-feed:yes,gpcx.custom-facebook-feed:1';

	echo "No consent: the whole feed gives way to one placeholder\n";
	cf_settings();
	$out = cf_view( cf_request(), $feed );
	cf_check( 1 === cf_placeholders( $out ), 'one placeholder for the feed', $out );
	cf_check( true === cf_hidden( $out ), 'the outermost .cff-wrapper is hidden, header included' );
	cf_check( false === cf_hidden( $out, 'cff-wrapper-ctn' ), 'the nested .cff-wrapper-ctn is not a second match' );
	cf_check( false === cf_hidden( $out, 'cff' ), 'nor is #cff inside the wrapper' );
	cf_check( 1 === preg_match( '#faz-social-placeholder.*?</div></div><div class="cff-wrapper faz-hidden"[^>]*data-faz-category="marketing"#s', $out ), 'the hidden feed is the placeholder\'s next sibling, under the same category' );
	cf_check( array() === cf_live_fbcdn( $out ), 'no request to fbcdn.net: cover, avatars and inline background are parked', implode( "\n", cf_live_fbcdn( $out ) ) );
	cf_check( ! cf_css_live( $out ) && ! cf_js_live( $out ), 'the stylesheet and the script are still parked, as before' );
	cf_check( 3 === substr_count( $out, 'data-faz-src="https://scontent' ), 'the three fbcdn images can be given back after consent' );
	cf_check( false !== strpos( $out, '<p>Before</p>' ) && false !== strpos( $out, '<p>After</p>' ), 'the rest of the page is untouched' );
	$out = cf_view( cf_request(), $feed, 'custom-facebook-feed' );
	cf_check( 1 === cf_placeholders( $out ) && ! cf_css_live( $out ) && array() === cf_live_fbcdn( $out ), 'the free plugin renders the same' );
	$both = cf_render( cf_request(), '<html><body>' . $feed . $feed . '</body></html>' );
	cf_check( 2 === cf_placeholders( $both ), 'two feeds get two placeholders' );
	$again = cf_render( cf_request(), $out );
	cf_check( 1 === cf_placeholders( $again ), 'a feed the content filter already handled is not wrapped twice' );
	$out = cf_view( cf_request( $rejected ), $feed );
	cf_check( 1 === cf_placeholders( $out ) && array() === cf_live_fbcdn( $out ), 'a recorded Reject renders the same' );

	echo "Consent given\n";
	$out = cf_view( cf_request( $accepted ), $feed );
	cf_check( 0 === cf_placeholders( $out ) && false === cf_hidden( $out ), 'marketing accepted: the feed is served as printed' );
	cf_check( 4 === count( cf_live_fbcdn( $out ) ), 'and its images are live' );

	echo "Only the feed's own container is a match\n";
	$look_alikes = '<div class="cff-wrapper-ctn">a</div><div class="my-cff-wrapper">b</div><div id="cff-load-more">c</div><div id="cff_1_2">d</div>'
		. '<div id="cff-visual-header-3">e</div><span data-tip=\'<div class="cff-wrapper">\'>f</span><!-- <div class="cff-wrapper"> --><script>var t=\'<div class="cff-wrapper"><div id="cff">\';</script>';
	$out = cf_render( cf_request(), '<html><body>' . $look_alikes . '</body></html>' );
	cf_check( 0 === cf_placeholders( $out ), 'look-alike classes, ids, attribute values, comments and strings are left alone', $out );
	$bare = '<div id="cff" class="cff">' . $post . '</div>';
	$out  = cf_render( cf_request(), '<html><body>' . $bare . $feed . '</body></html>' );
	cf_check( 2 === cf_placeholders( $out ), 'a #cff printed without .cff-wrapper is covered, once, next to a wrapped feed', $out );
	cf_check( true === cf_hidden( $out, 'cff' ), 'and hidden' );
	$out = cf_render( cf_request(), "<html><body><div class='cff-wrapper'><div id=cff>x</div></div></body></html>" );
	cf_check( 1 === cf_placeholders( $out ), 'single-quoted and unquoted attributes are read too', $out );

	echo "Images on fbcdn.net outside a feed\n";
	$out = cf_render( cf_request(), '<html><body><img src="https://scontent.xx.fbcdn.net/v/x.jpg" alt="x"><img src="http://example.test/fbcdn.net.jpg" alt="local"></body></html>' );
	cf_check( array() === cf_live_fbcdn( str_replace( 'http://example.test/fbcdn.net.jpg', '', $out ) ) && 1 === substr_count( $out, 'data-faz-category="marketing"' ), 'one from Meta waits for marketing' );
	cf_check( false !== strpos( $out, '<img src="http://example.test/fbcdn.net.jpg"' ), 'a local file that only spells the name does not', $out );

	echo "Instagram's photos on the same host are Instagram's\n";
	// Instagram serves its media from cdninstagram.com and, by region or through
	// the Graph API, from Meta's CDN: under an `instagram.` host, or under the
	// host Facebook uses with a media type of its own in the path.
	$ig_urls = array(
		'the instagram host'          => 'https://instagram.fmxp5-1.fna.fbcdn.net/v/t51.82787-15/ig.jpg?stp=dst&oh=1',
		'its z-p3 form'               => 'https://z-p3-instagram.fmxp5-1.fna.fbcdn.net/v/t39.30808-6/ig.jpg?oh=1',
		'the shared host, a photo'    => 'https://scontent-mxp1-1.xx.fbcdn.net/v/t51.2885-15/ig.jpg?oh=1',
		'the shared host, an avatar'  => 'https://scontent.fmxp5-1.fna.fbcdn.net/v/t51.82787-19/ig.jpg?oh=1',
	);
	$fb_url  = 'https://scontent-mxp1-1.xx.fbcdn.net/v/t39.30808-6/fb.jpg?oh=1';
	$ig_yes  = str_replace( 'gpc:1,', '', $undecided ) . ',svc.instagram:yes,svc.smash-balloon-instagram:yes';
	$fb_yes  = str_replace( 'gpc:1,', '', $undecided ) . ',svc.custom-facebook-feed:yes';
	$ways    = array(
		'src'             => '<img src="%s" alt="x">',
		'srcset'          => '<img src="http://example.test/local.png" srcset="%1$s 1x, %1$s 2x" alt="x">',
		'a style'         => '<div style="background-image:url(%s)"></div>',
		'a style element' => '<style>.x{background:url("%s")}</style>',
	);
	// Whether the page as served for this visitor requests $url in every way.
	$ig_live = function ( $consent, $url, $only = null ) use ( $ways ) {
		$live = array();
		foreach ( $ways as $way => $markup ) {
			if ( null !== $only && $only !== $way ) { continue; }
			$out  = cf_render( cf_request( $consent ), '<html><body>' . sprintf( $markup, $url ) . '</body></html>' );
			$out  = preg_replace( '#\sdata-faz-[a-z-]+=("[^"]*"|\'[^\']*\')#', '', $out );
			$live[ $way ] = false !== strpos( $out, 'fbcdn.net' );
		}
		return $live;
	};
	$all  = function ( $live ) { return ! in_array( false, $live, true ); };
	$none = function ( $live ) { return ! in_array( true, $live, true ); };
	cf_settings( true );
	foreach ( $ig_urls as $what => $url ) {
		cf_check( $none( $ig_live( '', $url ) ), "{$what}: held before any choice", json_encode( $ig_live( '', $url ) ) );
		cf_check( $all( $ig_live( $ig_yes, $url ) ), "{$what}: a yes to Instagram opens it", json_encode( $ig_live( $ig_yes, $url ) ) );
		cf_check( $none( $ig_live( $fb_yes, $url ) ), "{$what}: a yes to the Facebook feed does not", json_encode( $ig_live( $fb_yes, $url ) ) );
		cf_check( $all( $ig_live( $accepted . ',svc.custom-facebook-feed:no', $url ) ), "{$what}: marketing accepted and the Facebook feed refused: shown", json_encode( $ig_live( $accepted . ',svc.custom-facebook-feed:no', $url ) ) );
		cf_check( $none( $ig_live( $accepted . ',svc.instagram:no', $url ) ), "{$what}: marketing accepted and Instagram refused: held", json_encode( $ig_live( $accepted . ',svc.instagram:no', $url ) ) );
	}
	cf_check( $none( $ig_live( '', $fb_url ) ), 'a Facebook photo: held before any choice' );
	cf_check( $none( $ig_live( $ig_yes, $fb_url ) ), 'a Facebook photo: a yes to Instagram does not open it' );
	cf_check( $all( $ig_live( $fb_yes, $fb_url ) ), 'a Facebook photo: a yes to its own feed does' );
	cf_check( $none( $ig_live( $accepted . ',svc.custom-facebook-feed:no', $fb_url ) ), 'a Facebook photo: held once its feed is refused' );
	foreach ( array( 'https://notinstagram.fmxp5-1.fna.fbcdn.net/v/x.jpg', 'https://scontent.xx.fbcdn.net/v/x.jpg?u=instagram.a.fbcdn.net&t=/t51.2885-15/', 'https://scontent.instagram.fbcdn.net/v/x.jpg' ) as $url ) {
		cf_check( $none( $ig_live( $ig_yes, $url ) ), "not taken for Instagram: {$url}" );
	}
	$pair = '<html><body><img src="' . $ig_urls['the instagram host'] . '" srcset="' . $fb_url . ' 2x" alt="x"></body></html>';
	cf_check( false === strpos( preg_replace( '#\sdata-faz-[a-z-]+="[^"]*"#', '', cf_render( cf_request( $accepted . ',svc.custom-facebook-feed:no' ), $pair ) ), 'fbcdn.net' ), 'one tag naming both is held when either is refused' );
	// One yes used to answer for every address in the tag.
	$ig_url = $ig_urls['the instagram host'];
	$mixed  = array(
		'an image, src and srcset'   => '<img src="%1$s" srcset="%2$s 2x" alt="x">',
		'an image, srcset alone'     => '<img src="http://example.test/local.png" srcset="%1$s 1x, %2$s 2x" alt="x">',
		'a picture source'           => '<picture><source srcset="%1$s 1x, %2$s 2x"><img src="http://example.test/local.png" alt="x"></picture>',
		'an image preload'           => '<link rel="preload" as="image" href="%1$s" imagesrcset="%1$s 1x, %2$s 2x">',
		'an <image> outside an SVG'  => '<image src="%1$s" srcset="%2$s 2x">',
	);
	$fbcdn_live = function ( $consent, $markup ) {
		$out = cf_render( cf_request( $consent ), '<html><body>' . $markup . '</body></html>' );
		return false !== strpos( preg_replace( '#\sdata-faz-[a-z-]+=("[^"]*"|\'[^\']*\')#', '', $out ), 'fbcdn.net' );
	};
	// The page as served, with every live attribute of the tag as written.
	$untouched = function ( $consent, $markup ) {
		return false !== strpos( cf_render( cf_request( $consent ), '<html><body>' . $markup . '</body></html>' ), $markup );
	};
	foreach ( $mixed as $what => $markup ) {
		cf_check( ! $fbcdn_live( $ig_yes, sprintf( $markup, $ig_url, $fb_url ) ), "{$what}: naming both, a yes to Instagram alone does not open it" );
		cf_check( ! $fbcdn_live( $fb_yes, sprintf( $markup, $ig_url, $fb_url ) ), "{$what}: nor a yes to the Facebook feed alone" );
		cf_check( $untouched( $ig_yes . ',svc.custom-facebook-feed:yes', sprintf( $markup, $ig_url, $fb_url ) ), "{$what}: a yes to both leaves every address live" );
		cf_check( $untouched( $ig_yes, sprintf( $markup, $ig_url, $ig_urls['the shared host, a photo'] ) ), "{$what}: Instagram's only, its yes leaves every address live" );
	}
	// An exempt address holds nothing, and exempts no other.
	$fb_host = (string) parse_url( $fb_url, PHP_URL_HOST );
	cf_settings( true, array( $fb_host . '/' ) );
	foreach ( $mixed as $what => $markup ) {
		cf_check( $untouched( $ig_yes, sprintf( $markup, $ig_url, $fb_url ) ), "{$what}: the Facebook address on the whitelist, a yes to Instagram is enough" );
	}
	cf_check( ! $fbcdn_live( $ig_yes, sprintf( $mixed['an image, src and srcset'], $ig_url, $fb_url . ' 1x, https://static.other.fbcdn.net/x.jpg' ) ), 'another Facebook address next to it is still held' );
	// The other way round: the exempt address is the one in src or href.
	foreach ( array( false, true ) as $per_service ) {
		$mode = $per_service ? 'per-service on' : 'per-service off';
		foreach ( $mixed as $what => $markup ) {
			if ( false === strpos( $markup, '="%1$s"' ) ) {
				continue; // Lists alone: the whitelist never reads them.
			}
			cf_settings( $per_service, array( 'cdninstagram.com/' ) );
			cf_check( ! $fbcdn_live( '', sprintf( $markup, $ig_url, $fb_url ) ), "{$what}, {$mode}: Instagram on the whitelist does not exempt the Facebook address" );
			cf_check( $untouched( '', sprintf( $markup, $ig_url, $ig_urls['the shared host, a photo'] ) ), "{$what}, {$mode}: with Instagram's addresses only it is exempt" );
			cf_settings( $per_service, array( 'cdninstagram.com/', $fb_host . '/' ) );
			cf_check( $untouched( '', sprintf( $markup, $ig_url, $fb_url ) ), "{$what}, {$mode}: both on the whitelist, exempt" );
			cf_settings( $per_service, array( 'cdninstagram.com/', 'my-photo' ) );
			foreach ( array( 'class="faz-skip"', 'class="my-photo"', 'id="my-photo"' ) as $attr ) {
				$named = preg_replace( '#<(img|link|image) #', '<$1 ' . $attr . ' ', $markup, 1 );
				cf_check( $untouched( '', sprintf( $named, $ig_url, $fb_url ) ), "{$what}, {$mode}: {$attr} exempts the whole tag" );
			}
		}
	}
	// An attribute the element requests nothing from neither exempts nor hides.
	$host_live = function ( $consent, $markup ) use ( $fb_host ) {
		$out = cf_render( cf_request( $consent ), '<html><body>' . $markup . '</body></html>' );
		return false !== strpos( preg_replace( '#\sdata-faz-[a-z-]+=("[^"]*"|\'[^\']*\')#', '', $out ), $fb_host );
	};
	$inert = array(
		'an image with an href'               => '<img src="%2$s" href="%1$s" alt="x">',
		'a preload with a src'                => '<link rel="preload" as="image" src="%1$s" href="%2$s">',
		'an SVG image with a src'             => '<svg><image src="%1$s" href="%2$s"/></svg>',
		'an SVG image with a src, old href'   => '<svg><image src="%1$s" xlink:href="%2$s"/></svg>',
		'an SVG image with both href'         => '<svg><image href="%2$s" xlink:href="%1$s"/></svg>',
		'an <image> outside an SVG, two URLs' => '<image src="%2$s" href="%1$s">',
	);
	foreach ( $inert as $what => $markup ) {
		cf_settings( false, array( 'cdninstagram.com/' ) );
		cf_check( ! $host_live( '', sprintf( $markup, $ig_url, $fb_url ) ), "{$what}: a whitelisted address there exempts nothing" );
		cf_settings( false );
		cf_check( ! $host_live( '', sprintf( $markup, 'http://example.test/local.png', $fb_url ) ), "{$what}: a local address there hides nothing" );
		cf_check( $untouched( $accepted, sprintf( $markup, $ig_url, $fb_url ) ), "{$what}: accepted, as written" );
		cf_settings( false, array( 'my-photo' ) );
		$named = preg_replace( '#<(img|link|image) #', '<$1 class="my-photo" ', $markup, 1 );
		cf_check( $untouched( '', sprintf( $named, $ig_url, $fb_url ) ), "{$what}: a class exempts the tag" );
	}
	cf_settings( false );
	cf_check( $untouched( '', sprintf( $inert['an SVG image with both href'], $fb_url, 'http://example.test/local.png' ) ), 'an xlink:href that href overrides holds nothing' );
	cf_check( $untouched( '', sprintf( $inert['an image with an href'], $fb_url, 'http://example.test/local.png' ) ), 'nor the href of an image' );
	cf_settings( true, array( 'cdninstagram.com/' ) );
	cf_check( ! $fbcdn_live( $accepted . ',svc.custom-facebook-feed:no', sprintf( $mixed['an image, src and srcset'], $ig_url, $fb_url ) ), 'marketing accepted, the Facebook feed refused: an exempt src does not open the Facebook address' );
	cf_settings( true );
	cf_settings( false );
	foreach ( $ig_urls as $what => $url ) {
		cf_check( $all( $ig_live( $accepted, $url ) ) && $none( $ig_live( $rejected, $url ) ), "{$what}: per-service consent off, the category decides" );
	}
	foreach ( array( 'cdninstagram.com', 'cdninstagram.com/' ) as $entry ) {
		cf_settings( false, array( $entry, 'instagram-feed' ) );
		foreach ( $ig_urls as $what => $url ) {
			$live = $ig_live( '', $url );
			unset( $live['srcset'] ); // The whitelist has never read a srcset, on either host.
			cf_check( $all( $live ), "{$what}: exempt with {$entry} on the whitelist", json_encode( $live ) );
		}
		cf_check( $none( $ig_live( '', $fb_url ) ), "a Facebook photo is not, with {$entry}" );
	}
	cf_settings( false, array( 'fbcdn.net/' ) );
	cf_check( $all( array( $ig_live( '', $ig_urls['the instagram host'], 'src' )['src'], $ig_live( '', $fb_url, 'src' )['src'] ) ), 'the host itself on the whitelist exempts both' );
	$analytics_only = str_replace( 'analytics:no', 'analytics:yes', $rejected );
	foreach ( array( 'fbcdn.net/', 'fbcdn.net', 'instagram.fmxp5-1.fna.fbcdn.net' ) as $pattern ) {
		cf_settings( false, array(), array( array( 'pattern' => $pattern, 'category' => 'functional' ) ) );
		cf_check( $none( $ig_live( str_replace( 'functional:yes', 'functional:no', $accepted ), $ig_urls['the instagram host'] ) ), "a rule of the administrator on {$pattern} still covers it" );
	}
	cf_settings( false, array(), array( array( 'pattern' => 'custom-facebook-feed', 'category' => 'analytics' ) ) );
	cf_check( $none( $ig_live( $analytics_only, $ig_urls['the instagram host'] ) ) && $all( $ig_live( $analytics_only, $fb_url ) ), 'a rule that moves the Facebook feed moves its photos, not Instagram\'s' );
	cf_settings( false, array(), array( array( 'pattern' => 'cdninstagram.com', 'category' => 'analytics' ) ) );
	cf_check( $all( $ig_live( $analytics_only, $ig_urls['the instagram host'] ) ) && $none( $ig_live( $analytics_only, $fb_url ) ), 'and one that moves cdninstagram.com moves Instagram\'s wherever they are' );
	cf_settings();

	echo "The administrator's exemptions keep exempting the feed, images included\n";
	$skip_wrapper = str_replace( '<div class="cff-wrapper">', '<div class="cff-wrapper faz-skip">', $feed );
	$out          = cf_view( cf_request(), $skip_wrapper );
	cf_check( 0 === cf_placeholders( $out ) && false === cf_hidden( $out ), 'class="faz-skip" on the wrapper' );
	cf_check( 4 === count( cf_live_fbcdn( $out ) ), 'with its images', $out );
	cf_check( cf_css_live( $out ) && cf_js_live( $out ), 'and its stylesheet and script: without them the icons fill the column', $out );
	$skip_inner = str_replace( 'class="cff cff-list-container"', 'class="cff cff-list-container faz-skip"', $feed );
	$out        = cf_view( cf_request(), $skip_inner );
	cf_check( 0 === cf_placeholders( $out ) && false === cf_hidden( $out ), 'class="faz-skip" given through the shortcode, which prints it on #cff' );
	cf_check( 4 === count( cf_live_fbcdn( $out ) ), 'with its images, header included' );
	cf_check( cf_css_live( $out ) && cf_js_live( $out ), 'and its stylesheet and script' );
	cf_check( 1 === preg_match( '#<div class="cff-wrapper faz-skip"#', $out ), 'and the wrapper says so to the browser, which judges the posts added later' );
	$out = cf_render( cf_request(), '<html><body>' . str_replace( '<div class="cff-wrapper">', '<div class="cff-wrapper faz-skip">', $feed ) . $feed . '</body></html>' );
	cf_check( 1 === cf_placeholders( $out ) && 4 === count( cf_live_fbcdn( $out ) ), 'an exempt feed does not exempt the next one' );
	$out = cf_view( cf_request(), $skip_wrapper . '<link rel="stylesheet" id="cff-extra-css" href="http://example.test/wp-content/plugins/custom-facebook-feed-pro/x.css">' );
	cf_check( 1 === preg_match( '#<link(?=[^>]*id="cff-extra-css")[^>]*data-faz-href=#', $out ), 'only the feed\'s own two files are released', $out );
	$tip = '<div data-tip="<link id=\'cff-css\' rel=\'stylesheet\' href=\'/foo.css\'><script id=\'cffscripts-js\'>">tip</div>';
	$out = cf_view( cf_request(), $skip_wrapper . $tip );
	cf_check( false !== strpos( $out, $tip ), 'a tag spelled inside an attribute is left as it is', $out );
	foreach ( array( 'cffscripts-js-before', 'cffscripts-js-after', 'cffscripts-js' ) as $id ) {
		$out = cf_view( cf_request(), $skip_wrapper . '<script id="' . $id . '">fbq("track","PageView");</script>' );
		cf_check( 1 === preg_match( '#<script(?=[^>]*id="' . $id . '")(?![^>]*\ssrc=)[^>]*type="text/plain"#', $out ), "inline code under the id {$id} is not one of them: a pixel in it stays held", $out );
	}
	// The same code printed with the script, as WordPress hands it to the loader filter.
	$cf_inline  = function ( $where, $code ) { return '<script id="cffscripts-js-' . $where . '" type="module">' . $code . "</script>\n"; };
	$cf_running = function ( $html, $where ) { return 1 === preg_match( '#<script(?=[^>]*id="cffscripts-js-' . $where . '")(?=[^>]*type="module")(?![^>]*text/plain)(?![^>]*data-faz-)#', $html ); };
	$cf_parked  = function ( $html, $where ) { return 1 === preg_match( '#<script(?=[^>]*id="cffscripts-js-' . $where . '")(?=[^>]*\stype="text/plain")(?=[^>]*data-faz-category=")(?=[^>]*data-faz-original-type="module")#', $html ); };
	$benign     = 'window.cffExtra = 1;';
	$with       = function ( $feed_html, $before, $after ) use ( $cf_inline ) {
		$fe = cf_request();
		return cf_render( $fe, cf_page( $fe, $feed_html, 'custom-facebook-feed-pro', $cf_inline( 'before', $before ), $cf_inline( 'after', $after ) ) );
	};
	$out = $with( $skip_wrapper, $benign, $benign );
	cf_check( cf_js_live( $out ) && $cf_running( $out, 'before' ) && $cf_running( $out, 'after' ), 'code attached to the script goes with it, its own type kept', $out );
	cf_check( 2 === substr_count( $out, $benign ) && strpos( $out, 'cffscripts-js-before' ) < strpos( $out, 'id="cffscripts-js"' ), 'unchanged, and in its place' );
	$out = $with( $skip_wrapper, 'fbq("track","PageView");', $benign );
	cf_check( cf_js_live( $out ) && $cf_parked( $out, 'before' ) && $cf_running( $out, 'after' ), 'a pixel in it stays held, alone', $out );
	$out = $with( $feed, $benign, $benign );
	cf_check( ! cf_js_live( $out ) && $cf_parked( $out, 'before' ) && $cf_parked( $out, 'after' ), 'with a feed that is not exempt all of it waits', $out );
	$beacon = 'navigator.sendBeacon("https://metrics.example.test/collect","visit");';
	foreach ( array( 'cffscripts-js-before', '-js-before' ) as $pattern ) {
		cf_settings( false, array(), array( array( 'pattern' => $pattern, 'category' => 'analytics' ) ) );
		$out = $with( $skip_wrapper, $beacon, $benign );
		cf_check( cf_js_live( $out ) && $cf_parked( $out, 'before' ) && $cf_running( $out, 'after' ), "a rule on {$pattern} still holds that code, and that code alone", $out );
	}
	cf_settings( false, array( 'cffscripts-js-before' ), array( array( 'pattern' => 'cffscripts-js-before', 'category' => 'analytics' ) ) );
	cf_check( $cf_running( $with( $skip_wrapper, $beacon, $benign ), 'before' ), 'unless the same id is on the whitelist' );
	cf_settings( false, array(), array( array( 'pattern' => 'cffscripts', 'category' => 'analytics' ) ) );
	cf_check( $cf_running( $with( $skip_wrapper, $benign, $benign ), 'before' ), 'a rule on the handle is the script\'s, which the feed exempts' );
	cf_settings();
	$cdn    = 'https://scontent.xx.fbcdn.net/a.jpg';
	$pixel1 = 'https://www.facebook.com/tr?id=1';
	$inside = function ( $markup ) use ( $feed ) { return cf_view( cf_request(), str_replace( '<div class="cff-wrapper">', '<div class="cff-wrapper faz-skip">' . $markup, $feed ) ); };
	$foreign = array(
		'in metadata'                => "<img src=\"{$pixel1}\" data-original=\"{$cdn}\">",
		'in its own query'           => "<img src=\"{$pixel1}&amp;u={$cdn}\">",
		'in an attribute it ignores' => "<img href=\"{$cdn}\" src=\"{$pixel1}\">",
		'next to it in the srcset'   => "<img src=\"{$cdn}\" srcset=\"{$cdn} 1x, {$pixel1} 2x\">",
		'as its poster'              => "<video poster=\"{$cdn}\" src=\"{$pixel1}\"></video>",
		'in the same style'          => "<div style=\"background-image:url({$cdn}),url({$pixel1})\"></div>",
		'before a query'             => "<img src=\"https://www.facebook.com?x.fbcdn.net/tr\" data-original=\"{$cdn}\">",
		'on a script'                => "<script data-original=\"{$cdn}\">fbq('track','PageView');</script>",
	);
	$parked_as = array(
		'as its poster'     => 'data-faz-src="[^"]*www\.facebook\.com',
		'in the same style' => 'data-faz-style="[^"]*www\.facebook\.com',
		'on a script'       => 'type="text/plain"',
	);
	foreach ( $foreign as $what => $markup ) {
		$out  = $inside( $markup );
		$live = preg_match( '#<(?:img|video|div|script)(?=[^>]*(?:www\.facebook\.com|data-original))(?![^>]*text/plain)(?=[^>]*\s(?:src|srcset|style|class)=(?:"[^"]*www\.facebook\.com|"[^"]*faz-skip))[^>]*>#', $out, $m );
		cf_check( 0 === $live, "a pixel in an exempt feed that names the CDN {$what} stays held", $m[0] ?? '' );
		$proof = $parked_as[ $what ] ?? 'data-faz-src(?:set)?="[^"]*www\.facebook\.com';
		cf_check( 1 === preg_match( '#<(?:img|video|div|script)(?=[^>]*\s' . $proof . ')(?=[^>]*data-faz-category="marketing")(?![^>]*\s(?:src|srcset|style)="[^"]*www\.facebook\.com)[^>]*>#', $out ), "parked, not lost ({$what})", $out );
	}
	$local = "<img class=\"mine\" src=\"http://example.test/a.png\" data-original=\"{$cdn}\" srcset=\"{$cdn} 1x, {$cdn}?x=1 2x\">";
	cf_check( 1 === preg_match( '#<img class="mine faz-skip"#', $inside( $local ) ), 'a photo of the feed with a local stand-in is still exempt' );
	foreach ( array( '/wp-content', '../wp-content', 'http://example.test/wp-content', 'https://cdn.example.test/wp-content' ) as $base ) {
		foreach ( array( 'custom-facebook-feed', 'custom-facebook-feed-pro' ) as $dir ) {
			$src = "{$base}/plugins/{$dir}/assets/img/placeholder.png";
			foreach ( array( '', " data-original=\"{$cdn}\"" ) as $lazy ) {
				$out = $inside( "<img id=\"own\" src=\"{$src}\"{$lazy}>" );
				cf_check( 1 === preg_match( '#<img(?=[^>]* id="own")(?=[^>]*class="faz-skip")(?=[^>]* src="' . preg_quote( $src, '#' ) . '")#', $out ), "the plugin's own image {$src}" . ( $lazy ? ' standing in for a photo' : '' ) . ' is exempt', $out );
			}
		}
	}
	foreach ( array( "{$pixel1}&amp;u=/wp-content/plugins/custom-facebook-feed/a.png", 'https://www.facebook.com/plugins/custom-facebook-feed/tr?id=1' ) as $src ) {
		$out = $inside( "<img id=\"own\" src=\"{$src}\">" );
		cf_check( 1 === preg_match( '#<img(?=[^>]* id="own")(?=[^>]*data-faz-src="' . preg_quote( $src, '#' ) . '")(?![^>]*\ssrc=)(?![^>]*faz-skip)#', $out ), "a pixel does not become the plugin's by naming its directory: {$src}", $out );
	}
	$out = cf_view( cf_request( $accepted ), $skip_wrapper );
	cf_check( cf_css_live( $out ) && cf_js_live( $out ) && false === strpos( $out, 'data-faz-' ), 'with marketing accepted there is nothing to release' );
	foreach ( array( 'the plugin directory' => array( 'plugins/custom-facebook-feed' ), 'both handles' => array( 'cff', 'cffscripts' ) ) as $what => $entries ) {
		cf_settings( false, $entries );
		$fe  = cf_request();
		$out = cf_view( $fe, $feed );
		cf_check( 0 === cf_placeholders( $out ) && false === cf_hidden( $out ), "{$what} on the whitelist", $out );
		cf_check( 4 === count( cf_live_fbcdn( $out ) ), 'with its images' );
		cf_check( cf_css_live( $out ) && cf_js_live( $out ), 'and its stylesheet and script' );
		cf_check( 1 === preg_match( '#<div class="cff-wrapper faz-skip"#', $out ), 'and the feed is marked for the browser, which judges the posts added later' );
		$stray = '<img src="https://scontent.xx.fbcdn.net/v/stray.jpg" alt="x">';
		$out   = cf_view( cf_request(), $feed . $stray );
		cf_check( 4 === count( cf_live_fbcdn( $out ) ) && false === strpos( implode( '', cf_live_fbcdn( $out ) ), 'stray.jpg' ), 'an image on the same host outside the feed still waits', $out );
		$client = cf_call( $fe, 'apply_client_provider_exemptions', array( array( 'fbcdn.net/' => array( 'marketing' ) ), array() ) );
		cf_check( isset( $client['providers']['fbcdn.net/'] ), 'in the browser too: the rule for the host stays' );
	}
	$entry = 'plugins/custom-facebook-feed/';
	cf_settings( false, array( $entry ) );
	$out = cf_view( cf_request(), $feed, 'custom-facebook-feed' );
	cf_check( 0 === cf_placeholders( $out ) && 4 === count( cf_live_fbcdn( $out ) ), 'the free plugin\'s directory, spelled whole' );
	cf_settings( false, array( 'cff-wrapper' ) );
	$out = cf_view( cf_request(), $feed );
	cf_check( 0 === cf_placeholders( $out ) && 4 === count( cf_live_fbcdn( $out ) ), 'the container class on the whitelist' );
	cf_check( cf_css_live( $out ) && cf_js_live( $out ) && 1 === preg_match( '#<div class="cff-wrapper faz-skip"#', $out ), 'with its stylesheet and script, and marked for the browser' );

	echo "The feed never shows while one of its assets is held\n";
	cf_settings( false, array(), array( array( 'pattern' => 'cff-style', 'category' => 'analytics' ), array( 'pattern' => 'custom-facebook-feed', 'category' => 'analytics' ) ) );
	$out = cf_view( cf_request( str_replace( 'analytics:yes', 'analytics:no', $accepted ) ), $feed );
	cf_check( 1 === cf_placeholders( $out ) && true === cf_hidden( $out ), 'a rule files the stylesheet under a category still denied: hidden', $out );
	cf_check( false !== strpos( $out, 'data-faz-accept="analytics"' ), 'and the button asks for that category' );
	// A rule on the free plugin's directory has always covered Pro as well.
	cf_settings( false, array(), array( array( 'pattern' => 'custom-facebook-feed', 'category' => 'functional' ), array( 'pattern' => 'cffscripts', 'category' => 'functional' ) ) );
	$functional = str_replace( 'functional:no', 'functional:yes', $rejected );
	$out        = cf_view( cf_request( $functional ), $feed );
	cf_check( 0 === cf_placeholders( $out ) && cf_css_live( $out ) && cf_js_live( $out ), 'a rule that moves custom-facebook-feed to an accepted category moves Pro too', $out );
	cf_check( 4 === count( cf_live_fbcdn( $out ) ), 'and the images on Meta\'s CDN' );
	$out = cf_view( cf_request( $rejected ), $feed );
	cf_check( 1 === cf_placeholders( $out ) && array() === cf_live_fbcdn( $out ) && false !== strpos( $out, 'data-faz-accept="functional"' ), 'and until that category is accepted all of it waits', $out );
	cf_settings( false, array(), array( array( 'pattern' => 'custom-facebook-feed', 'category' => 'functional' ), array( 'pattern' => 'fbcdn.net/', 'category' => 'marketing' ) ) );
	cf_check( array() === cf_live_fbcdn( cf_view( cf_request( $functional ), $feed ) ), 'a rule on the image host itself is kept' );
	cf_settings( false, array( 'cffscripts' ) );
	$out = cf_view( cf_request(), $feed );
	cf_check( true === cf_hidden( $out ), 'whitelisting the script alone leaves the stylesheet held, so the feed stays hidden' );

	echo "The feed's own GDPR setting is not a reason to stand down\n";
	// With the setting on, the cover, the avatars and the post images are still
	// printed with their fbcdn.net address: it does not remove the requests.
	cf_settings();
	$GLOBALS['cf_options']['cff_style_settings'] = array( 'gdpr' => 'yes' );
	$out = cf_view( cf_request(), $feed );
	cf_check( 1 === cf_placeholders( $out ) && array() === cf_live_fbcdn( $out ), 'cff_style_settings[gdpr]=yes: still behind the placeholder' );
	unset( $GLOBALS['cf_options']['cff_style_settings'] );

	foreach ( array( 'off' => false, 'on' => true ) as $name => $per_service ) {
		echo "Global Privacy Control, per-service consent {$name}\n";
		cf_settings( $per_service );
		$out = cf_view( cf_request( $undecided, true ), $feed );
		cf_check( 1 === cf_placeholders( $out ), 'GPC alone: blocked' );

		$out = cf_view( cf_request( $excepted, true ), $feed . $pixel );
		cf_check( 0 === cf_placeholders( $out ) && false === cf_hidden( $out ), 'the visitor opened this feed: the next page serves it', $out );
		cf_check( 4 === count( cf_live_fbcdn( $out ) ), 'images included' );
		cf_check( cf_css_live( $out ) && cf_js_live( $out ), 'and the stylesheet and script with it' );
		cf_check( 0 === preg_match( '#<script(?![^>]*text/plain)[^>]*fbevents#', $out ), 'the category stays denied: the Meta Pixel does not run' );
		cf_check( cf_vetoed(), 'that page is kept out of shared caches' );

		$out = cf_view( cf_request( $excepted, true, false, true ), $feed );
		cf_check( 1 === cf_placeholders( $out ) && array() === cf_live_fbcdn( $out ), 'where the cache cannot be told, the shareable page is served and the browser opens the feed' );

		$out = cf_view( cf_request( $excepted, true, true ), $feed );
		cf_check( 1 === cf_placeholders( $out ), 'a Do Not Sell request wins over the exception' );
		$out = cf_view( cf_request( str_replace( ',gpcx.custom-facebook-feed:1', '', $excepted ), true ), $feed );
		cf_check( 1 === cf_placeholders( $out ), 'a grant without its marker is not an exception' );
		$out = cf_view( cf_request( str_replace( 'svc.custom-facebook-feed:yes,', '', $excepted ), true ), $feed );
		cf_check( 1 === cf_placeholders( $out ), 'a marker without its grant is not one either' );
	}

	echo "Per-service consent off: nothing but a live GPC exception is read\n";
	cf_settings( false );
	$out = cf_view( cf_request( $excepted ), $feed );
	cf_check( 1 === cf_placeholders( $out ), 'without the signal the pair opens nothing: the category decides' );
	$fe = cf_request( $accepted . ',svc.custom-facebook-feed:no' );
	cf_check( array() === cf_call( $fe, 'get_service_consent' ), 'an old svc.*:no is ignored, as before' );
	$fe = cf_request( $undecided . ',svc.not-a-provider:yes,gpcx.not-a-provider:1', true );
	cf_check( array() === cf_call( $fe, 'get_service_consent' ), 'an unknown service cannot be excepted' );
	// The marker is written only by a click on a placeholder in a category the
	// signal closes. A rule can put an embed there that the catalogue files
	// elsewhere, on a pattern the catalogue does not list.
	$map    = '<html><body><iframe src="https://www.google.com/maps/embed?pb=1"></iframe></body></html>';
	$opened = str_replace( 'marketing:no', 'marketing:no,svc.google-maps:yes,gpcx.google-maps:1', $undecided );
	foreach ( array( 'google.com/maps', 'maps/embed' ) as $pattern ) {
		cf_settings( false, array(), array( array( 'pattern' => $pattern, 'category' => 'marketing' ) ) );
		$live = '#<iframe[^>]*\ssrc="https://www\.google\.com/maps/embed#';
		cf_check( 0 === preg_match( $live, cf_render( cf_request( $undecided, true ), $map ) ), "a rule on {$pattern} moves Google Maps to marketing: held" );
		cf_check( 1 === preg_match( $live, cf_render( cf_request( $opened, true ), $map ) ), 'and served once the visitor has opened it' );
		cf_check( 0 === preg_match( $live, cf_render( cf_request( $opened, true, true ), $map ) ), 'but not with a Do Not Sell request' );
	}
	cf_settings( false, array(), array(), true );
	$fe = cf_request( $excepted, true );
	cf_check( array() === cf_call( $fe, 'get_service_consent' ), 'under Cache Compatibility the render stays the same for everyone' );

	echo "\n{$passed} passed, {$failed} failed\n";
	exit( $failed > 0 ? 1 : 0 );
}
