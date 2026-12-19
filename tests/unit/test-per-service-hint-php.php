<?php
/**
 * Per_Service_Hint (#252): the Cookies page says per-service consent exists
 * only while it is off and the scanner found services the catalogue knows.
 *
 * Run: php tests/unit/test-per-service-hint-php.php
 */

namespace {
	define( 'ABSPATH', '/tmp/' );
	define( 'HOUR_IN_SECONDS', 3600 );

	$GLOBALS['psh_options']        = array();
	$GLOBALS['psh_transients']     = array();
	$GLOBALS['psh_set_transients'] = array();

	function get_option( $name, $default = false ) {
		return array_key_exists( $name, $GLOBALS['psh_options'] ) ? $GLOBALS['psh_options'][ $name ] : $default;
	}
	function get_transient( $name ) {
		return array_key_exists( $name, $GLOBALS['psh_transients'] ) ? $GLOBALS['psh_transients'][ $name ] : false;
	}
	function set_transient( $name, $value, $ttl = 0 ) {
		$GLOBALS['psh_set_transients'][ $name ] = $value;
		$GLOBALS['psh_transients'][ $name ]     = $value;
		return true;
	}

	class Psh_Wpdb {
		public $prefix = 'wp_';
		/** @var mixed What get_col() answers; null stands for a failed read. */
		public $col = array();
		public $reads = 0;
		public function get_col( $sql ) {
			++$this->reads;
			return $this->col;
		}
	}
	$GLOBALS['wpdb'] = new Psh_Wpdb();
}

namespace FazCookie\Includes {
	/** Catalogue double: the real one reads a JSON file this test must not depend on. */
	class Known_Providers {
		public static $all = array();
		public static function get_all() {
			return self::$all;
		}
	}
}

namespace {
	require dirname( __DIR__, 2 ) . '/includes/class-per-service-hint.php';

	use FazCookie\Includes\Known_Providers;
	use FazCookie\Includes\Per_Service_Hint;

	$pass = 0;
	$fail = 0;
	function psh_check( $ok, $label ) {
		global $pass, $fail;
		if ( $ok ) {
			++$pass;
			echo "  ok: {$label}\n";
		} else {
			++$fail;
			echo "  FAIL: {$label}\n";
		}
	}
	function psh_reset( $per_service, $transient = null ) {
		$GLOBALS['psh_options']        = array( 'faz_settings' => array( 'banner_control' => array( 'per_service_consent' => $per_service ) ) );
		$GLOBALS['psh_transients']     = null === $transient ? array() : array( 'faz_detected_cookie_names' => $transient );
		$GLOBALS['psh_set_transients'] = array();
		$GLOBALS['wpdb']->col          = array();
		$GLOBALS['wpdb']->reads        = 0;
	}

	$catalogue = array(
		'google-analytics' => array( 'label' => 'Google Analytics', 'category' => 'analytics', 'patterns' => array( 'gtag/js' ), 'cookies' => array( '_ga', '_ga_*', '_gid' ) ),
		'youtube'          => array( 'label' => 'YouTube', 'category' => 'marketing', 'patterns' => array( 'youtube.com' ), 'cookies' => array( 'YSC', 'VISITOR_INFO1_LIVE' ) ),
		'openstreetmap'    => array( 'label' => 'OpenStreetMap', 'category' => 'functional', 'patterns' => array( 'openstreetmap.org' ), 'cookies' => array( '_osm_session' ) ),
		'wordpress'        => array( 'label' => 'WordPress', 'category' => 'necessary', 'patterns' => array( 'wp-login' ), 'cookies' => array( 'wordpress_logged_in_*' ) ),
		'no-cookies'       => array( 'label' => 'Cookieless', 'category' => 'analytics', 'patterns' => array( 'x' ), 'cookies' => array() ),
		'no-label'         => array( 'category' => 'analytics', 'patterns' => array( 'y' ), 'cookies' => array( '_nolabel' ) ),
		'ga-twin'          => array( 'label' => 'Google Analytics', 'category' => 'analytics', 'patterns' => array( 'z' ), 'cookies' => array( '_gat' ) ),
	);
	Known_Providers::$all = $catalogue;

	echo "== Matching detected cookies against the catalogue ==\n";
	psh_check(
		array( 'OpenStreetMap', 'YouTube' ) === Per_Service_Hint::detected_service_labels( array( 'YSC', '_osm_session' ), $catalogue ),
		'exact cookie names match their services, labels sorted'
	);
	psh_check(
		array( 'Google Analytics' ) === Per_Service_Hint::detected_service_labels( array( '_ga_ABC123' ), $catalogue ),
		'a "*" in a declared name is a wildcard'
	);
	psh_check(
		array( 'YouTube' ) === Per_Service_Hint::detected_service_labels( array( 'ysc' ), $catalogue ),
		'matching ignores case'
	);
	psh_check(
		array() === Per_Service_Hint::detected_service_labels( array( '_gaX', 'x_ga' ), $catalogue ),
		'a name that only contains a declared name does not match'
	);
	psh_check(
		array() === Per_Service_Hint::detected_service_labels( array( 'wordpress_logged_in_abc' ), $catalogue ),
		'a necessary service is left out (it gets no switch)'
	);
	psh_check(
		array( 'YouTube' ) === Per_Service_Hint::detected_service_labels( array( 'YSC', '_osm_session' ), $catalogue, array( 'necessary', 'analytics', 'marketing' ) ),
		'a service in a category the site removed is left out (it gets no switch either)'
	);
	psh_check(
		array( 'OpenStreetMap', 'YouTube' ) === Per_Service_Hint::detected_service_labels( array( 'YSC', '_osm_session' ), $catalogue, null ),
		'without the list of categories the check is skipped'
	);
	psh_check(
		array() === Per_Service_Hint::detected_service_labels( array( 'YSC' ), $catalogue, array() ),
		'an empty list of categories names no service'
	);
	psh_check(
		array( 'Google Analytics' ) === Per_Service_Hint::detected_service_labels( array( '_ga', '_gat' ), $catalogue ),
		'two services with the same label are listed once'
	);
	psh_check(
		array( 'no-label' ) === Per_Service_Hint::detected_service_labels( array( '_nolabel' ), $catalogue ),
		'a service without a label is listed by its id'
	);
	psh_check(
		array() === Per_Service_Hint::detected_service_labels( array(), $catalogue )
			&& array() === Per_Service_Hint::detected_service_labels( array( '', null ), $catalogue ),
		'no detected cookie, no service'
	);
	psh_check(
		array() === Per_Service_Hint::detected_service_labels( array( '_ga' ), array( 'broken' => 'not-an-array', 'x' => array( 'cookies' => 'nope' ) ) ),
		'malformed catalogue entries are skipped'
	);
	psh_check(
		array( 'YouTube' ) === Per_Service_Hint::detected_service_labels( array( 'YSC' ) ),
		'without a catalogue argument it reads Known_Providers::get_all()'
	);

	echo "\n== state(): when the Cookies page shows the hint ==\n";
	psh_reset( false, array( '_ga', 'YSC' ) );
	$state = Per_Service_Hint::state();
	psh_check(
		true === $state['show'] && array( 'Google Analytics', 'YouTube' ) === $state['labels'] && 0 === $GLOBALS['wpdb']->reads,
		'per-service off + recognised services: shown, names from the cached cookie list'
	);

	psh_reset( true, array( '_ga', 'YSC' ) );
	$state = Per_Service_Hint::state();
	psh_check( false === $state['show'] && array() === $state['labels'], 'per-service on: not shown' );

	psh_reset( false, array( 'PHPSESSID', 'wordpress_logged_in_x' ) );
	$state = Per_Service_Hint::state();
	psh_check( false === $state['show'], 'per-service off but nothing recognised: not shown' );

	psh_reset( false );
	$GLOBALS['wpdb']->col = array( '_osm_session', '' );
	$state                = Per_Service_Hint::state();
	psh_check(
		true === $state['show'] && array( 'OpenStreetMap' ) === $state['labels'] && 1 === $GLOBALS['wpdb']->reads
			&& array( '_osm_session' ) === $GLOBALS['psh_set_transients']['faz_detected_cookie_names'],
		'with no cached list it reads the cookie table once and caches the names'
	);

	psh_reset( false );
	$GLOBALS['wpdb']->col = null;
	$state                = Per_Service_Hint::state();
	psh_check(
		false === $state['show'] && ! isset( $GLOBALS['psh_set_transients']['faz_detected_cookie_names'] ),
		'a failed read shows nothing and is not cached as "no cookies"'
	);

	$GLOBALS['psh_options'] = array();
	$GLOBALS['psh_transients'] = array( 'faz_detected_cookie_names' => array( '_ga' ) );
	psh_check( true === Per_Service_Hint::state()['show'], 'settings never saved (option missing): treated as off' );
	$GLOBALS['psh_options'] = array( 'faz_settings' => 'corrupt' );
	psh_check( true === Per_Service_Hint::state()['show'], 'a non-array settings option: treated as off, no warning' );

	echo "\n== The views that ship ==\n";
	$root     = dirname( __DIR__, 2 );
	$settings = file_get_contents( $root . '/admin/views/settings.php' );
	$cookies  = file_get_contents( $root . '/admin/views/cookies.php' );
	$card_at  = strpos( $settings, 'id="faz-consent-granularity"' );
	$next_at  = false === $card_at ? false : strpos( $settings, '<div class="faz-card">', $card_at );
	$card     = false === $card_at || false === $next_at ? '' : substr( $settings, $card_at, $next_at - $card_at );
	psh_check(
		false !== strpos( $card, 'data-path="banner_control.per_service_consent"' )
			&& false !== strpos( $card, 'data-path="banner_control.per_cookie_consent"' ),
		'the Consent granularity card holds the per-service and per-cookie switches'
	);
	psh_check(
		1 === substr_count( $settings, 'data-path="banner_control.per_service_consent"' )
			&& 1 === substr_count( $settings, 'data-path="banner_control.per_cookie_consent"' ),
		'each switch appears once in Settings'
	);
	$banner_card = substr( $settings, 0, (int) $card_at );
	psh_check(
		false !== strpos( $banner_card, 'banner_control.adblock_resilience' ) && false === strpos( $banner_card, 'per_service_consent"' ),
		'the Banner Control card no longer carries it under the ad-blocker options'
	);
	psh_check(
		false !== strpos( $cookies, 'Per_Service_Hint::state()' )
			&& false !== strpos( $cookies, 'page=faz-cookie-manager-settings#faz-consent-granularity' ),
		'the Cookies page hint links to that card'
	);
	psh_check(
		false !== strpos( $cookies, "_n( 'And %d more service.', 'And %d more services.', \$faz_hint_more, 'faz-cookie-manager' )" ),
		'the count of further services is pluralised'
	);
	$hint_source = file_get_contents( $root . '/includes/class-per-service-hint.php' );
	psh_check(
		false !== strpos( $hint_source, 'self::detected_service_labels( self::detected_cookie_names(), null, self::category_slugs() )' ),
		'state() passes the categories the site has'
	);
	$readme = file_get_contents( $root . '/readme.txt' );
	psh_check( false !== strpos( $readme, '* **Per-service consent**' ), 'readme.txt lists per-service consent among the features' );
	psh_check( false !== strpos( $readme, 'The event carries **category slugs only**' ), 'readme.txt says the event carries category slugs only' );

	echo "\n{$pass}/" . ( $pass + $fail ) . " passed\n";
	exit( $fail ? 1 : 0 );
}
