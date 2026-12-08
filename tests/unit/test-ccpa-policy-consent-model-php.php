<?php
/**
 * The California notice describes the consent model the banner really applies.
 *
 * WHY THIS EXISTS
 *
 * Until 1.40.0 the ccpa-california scaffold said, in every language and for
 * every site, "We do not sell or share Personal Information for cross-context
 * behavioral advertising unless you have opted in", that analytics run "with
 * your consent" and that advertising is personalised "only with your opt-in
 * consent". With the default CCPA banner (applicableLaw `ccpa`) none of that is
 * true: the frontend holds nothing back before a choice, analytics and
 * marketing run, and only "Do Not Sell or Share" or Global Privacy Control
 * stops them. A notice that promises "we do not sell" while advertising
 * trackers run by default is the misrepresentation of People v. Sephora
 * (2022). The same text also sent the visitor to a "link in the website
 * footer" the plugin does not print.
 *
 * What is pinned here:
 *
 *  1. Renderer::ccpa_consent_model() reads the banner the frontend picks:
 *     `ccpa` banner => opt-out; `gdpr` banner (alone or with the Do Not Sell
 *     control, the "both" wizard choice) => opt-in; a banner that cannot be
 *     resolved => opt-out, because over-disclosing a sale is the safe error.
 *  2. Renderer::build_data() gives the three model tokens to ccpa-california
 *     only. Every other jurisdiction keeps the data, and so the policy version
 *     hash, it had before: the hashes are pinned to the values origin/main
 *     produced, and do not move with the banner.
 *  3. In opt-out mode no ccpa-california language still says "unless you have
 *     opted in" or points to a footer link, as rendered and as shipped.
 *  4. The six shipped catalogues translate both variants.
 *
 * Real: Generator, Renderer, Template_Translations, Section_Overrides and the
 * bundled scaffolds. Stubbed: WordPress, and the banner Controller and
 * Geo_Runtime the model is read from.
 *
 * Run: php tests/unit/test-ccpa-policy-consent-model-php.php
 *
 * @package FazCookie\Tests\Unit
 */

namespace FazCookie\Admin\Modules\Banners\Includes {

	/** A banner that only knows its law. */
	class Fake_Banner {
		private $law;
		public function __construct( $law ) {
			$this->law = $law;
		}
		public function get_law() {
			return $this->law;
		}
	}

	/** Stand-in for the banner controller the frontend picks its banner with. */
	class Controller {
		/** @var array{default:mixed,US:mixed,throw:bool} */
		public static $state = array(
			'default' => false,
			'US'      => false,
			'throw'   => false,
		);
		public static $calls = array();

		public static function get_instance() {
			if ( self::$state['throw'] ) {
				throw new \RuntimeException( 'banner table unavailable' );
			}
			return new self();
		}
		public function get_active_banner() {
			self::$calls[] = 'default';
			return self::$state['default'];
		}
		public function get_active_banner_for_country( $country = '' ) {
			self::$calls[] = 'country:' . $country;
			return 'US' === $country ? self::$state['US'] : self::$state['default'];
		}
	}
}

namespace FazCookie\Frontend\Includes {

	/** Stand-in for the geo-targeting switch. */
	class Geo_Runtime {
		public static $enabled = false;
		public static function is_enabled() {
			return self::$enabled;
		}
	}
}

namespace {

	if ( ! defined( 'ABSPATH' ) ) {
		define( 'ABSPATH', __DIR__ );
	}
	if ( ! defined( 'FAZ_VERSION' ) ) {
		define( 'FAZ_VERSION', '1.25.0-test' );
	}
	if ( ! defined( 'MINUTE_IN_SECONDS' ) ) {
		define( 'MINUTE_IN_SECONDS', 60 );
	}
	if ( ! defined( 'HOUR_IN_SECONDS' ) ) {
		define( 'HOUR_IN_SECONDS', 3600 );
	}
	if ( ! defined( 'OBJECT' ) ) {
		define( 'OBJECT', 'OBJECT' );
	}
	if ( ! defined( 'ARRAY_A' ) ) {
		define( 'ARRAY_A', 'ARRAY_A' );
	}

	$GLOBALS['faz_test_state'] = array(
		'now'     => '2026-06-03 09:41:00',
		'locale'  => 'en_US',
		'options' => array(),
		'filters' => array(),
		'mo'      => array(), // "ctxt\x04msgid" or "msgid" => translation, for the locale in force.
	);
	$_SERVER['REQUEST_URI'] = '/cookie-policy/';

	// -----------------------------------------------------------------------
	// WordPress stubs. Deterministic, not faithful: the pinned hashes below
	// were produced on origin/main with exactly these.
	// -----------------------------------------------------------------------
	function esc_html( $v ) {
		return htmlspecialchars( (string) $v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8' );
	}
	function esc_attr( $v ) {
		return htmlspecialchars( (string) $v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8' );
	}
	function esc_url( $u ) {
		return trim( str_replace( array( '"', "'", '<', '>' ), '', (string) $u ) );
	}
	function __( $t, $d = 'default' ) {
		$map = $GLOBALS['faz_test_state']['mo'];
		return ( isset( $map[ $t ] ) && '' !== $map[ $t ] ) ? $map[ $t ] : (string) $t;
	}
	function esc_html__( $t, $d = 'default' ) {
		return esc_html( __( $t, $d ) );
	}
	function _x( $text, $context = '', $domain = 'default' ) {
		$map = $GLOBALS['faz_test_state']['mo'];
		$key = $context . "\x04" . $text;
		return ( isset( $map[ $key ] ) && '' !== $map[ $key ] ) ? $map[ $key ] : (string) $text;
	}
	function wp_kses_post( $v ) {
		return (string) $v;
	}
	function wp_kses_allowed_html( $context = 'post' ) {
		return array( 'p' => array( 'class' => true ) );
	}
	function wp_kses( $html, $allowed = array(), $protocols = array() ) {
		return (string) $html;
	}
	function get_option( $name, $default = false ) {
		return array_key_exists( $name, $GLOBALS['faz_test_state']['options'] )
			? $GLOBALS['faz_test_state']['options'][ $name ]
			: $default;
	}
	function home_url( $path = '/' ) {
		return 'https://example.test/' . ltrim( (string) $path, '/' );
	}
	function get_privacy_policy_url() {
		return '';
	}
	function current_time( $type = 'mysql', $gmt = 0 ) {
		return 'timestamp' === $type
			? strtotime( $GLOBALS['faz_test_state']['now'] )
			: $GLOBALS['faz_test_state']['now'];
	}
	function get_locale() {
		return (string) $GLOBALS['faz_test_state']['locale'];
	}
	function determine_locale() {
		return get_locale();
	}
	function switch_to_locale( $locale ) {
		return false;
	}
	function restore_previous_locale() {
		return false;
	}
	function faz_wp_locale( $lang ) {
		$map = array(
			'en'    => 'en_US',
			'it'    => 'it_IT',
			'de'    => 'de_DE',
			'fr'    => 'fr_FR',
			'es'    => 'es_ES',
			'pt-br' => 'pt_BR',
			'nl'    => 'nl_NL',
			'cs'    => 'cs_CZ',
			'bg'    => 'bg_BG',
			'hr'    => 'hr',
			'tr'    => 'tr_TR',
		);
		$key = strtolower( (string) $lang );
		return isset( $map[ $key ] ) ? $map[ $key ] : '';
	}
	function wp_cache_get( $key, $group = '', $force = false, &$found = null ) {
		$found = false;
		return false;
	}
	function wp_cache_set( $key, $data, $group = '', $expire = 0 ) {
		return true;
	}
	function add_action( $hook, $cb, $priority = 10, $args = 1 ) {
		return true;
	}
	function did_action( $hook ) {
		return 0;
	}
	function current_user_can( $cap ) {
		return false;
	}
	function apply_filters( $tag, $value, ...$args ) {
		if ( isset( $GLOBALS['faz_test_state']['filters'][ $tag ] ) ) {
			return call_user_func( $GLOBALS['faz_test_state']['filters'][ $tag ], $value, ...$args );
		}
		return $value;
	}
	function wp_json_encode( $v, $flags = 0, $depth = 512 ) {
		return json_encode( $v, $flags, $depth );
	}
	function wp_unslash( $v ) {
		return is_string( $v ) ? stripslashes( $v ) : $v;
	}
	function wp_parse_url( $url, $component = -1 ) {
		return parse_url( $url, $component );
	}
	function absint( $v ) {
		return abs( (int) $v );
	}
	function sanitize_text_field( $v ) {
		return trim( strip_tags( (string) $v ) );
	}
	function number_format_i18n( $n, $decimals = 0 ) {
		return number_format( (float) $n, (int) $decimals );
	}

	/** Only the calls the renderer makes: the table probe and the cookie join. */
	class FAZ_Ccpa_Fake_WPDB {
		public $prefix = 'wp_';
		public function prepare( $query, ...$args ) {
			foreach ( $args as $arg ) {
				$query = preg_replace( '/%s/', "'" . (string) $arg . "'", $query, 1 );
			}
			return $query;
		}
		public function get_var( $query ) {
			return preg_match( "/SHOW TABLES LIKE '([^']+)'/", (string) $query, $m ) ? $m[1] : null;
		}
		public function get_results( $query, $output = OBJECT ) {
			return array(
				array(
					'cookie_id'            => 1,
					'cookie_name'          => '_ga',
					'cookie_domain'        => '.example.test',
					'cookie_duration'      => '{"en":"2 years"}',
					'cookie_description'   => '{"en":"Google Analytics visitor id."}',
					'cookie_meta'          => '',
					'category_id'          => 3,
					'category_name'        => '{"en":"Analytics"}',
					'category_description' => '{"en":"Measure how visitors use the site."}',
					'category_slug'        => 'analytics',
				),
			);
		}
	}
	$GLOBALS['wpdb'] = new FAZ_Ccpa_Fake_WPDB();

	$faz_root = dirname( __DIR__, 2 );
	$faz_inc  = $faz_root . '/admin/modules/cookie-policy-generator/includes';
	require_once $faz_inc . '/class-generator.php';
	require_once $faz_inc . '/class-template-translations.php';
	require_once $faz_inc . '/class-section-overrides.php';
	require_once $faz_inc . '/class-renderer.php';

	$tests_run    = 0;
	$tests_failed = 0;

	function ccpa_ok( $cond, $label, $detail = '' ) {
		global $tests_run, $tests_failed;
		$tests_run++;
		if ( $cond ) {
			echo "  \033[32mPASS\033[0m {$label}\n";
			return;
		}
		$tests_failed++;
		echo "  \033[31mFAIL\033[0m {$label}\n";
		if ( '' !== $detail ) {
			echo "        {$detail}\n";
		}
	}

	/** Reset the renderer's request-scoped caches between renders. */
	function ccpa_reset_renderer() {
		foreach ( array(
			'cookie_list_cache'        => array(),
			'transfer_cache'           => array(),
			'public_cookie_rows_cache' => null,
		) as $prop => $value ) {
			if ( ! property_exists( 'FazCookie\\Admin\\Modules\\Cookie_Policy_Generator\\Includes\\Renderer', $prop ) ) {
				continue;
			}
			$ref = new ReflectionProperty( 'FazCookie\\Admin\\Modules\\Cookie_Policy_Generator\\Includes\\Renderer', $prop );
			$ref->setAccessible( true );
			$ref->setValue( null, $value );
		}
	}

	/**
	 * Put the site under one banner arrangement.
	 *
	 * @param string|false $default Law of the default active banner, or false.
	 * @param string|false $us      Law of the banner a US visitor is served.
	 * @param bool         $geo     Whether geo-targeting is on.
	 * @param bool         $throw   Whether the banner lookup fails.
	 */
	function ccpa_site( $default, $us = null, $geo = false, $throw = false ) {
		$us = null === $us ? $default : $us;
		\FazCookie\Admin\Modules\Banners\Includes\Controller::$state = array(
			'default' => false === $default ? false : new \FazCookie\Admin\Modules\Banners\Includes\Fake_Banner( $default ),
			'US'      => false === $us ? false : new \FazCookie\Admin\Modules\Banners\Includes\Fake_Banner( $us ),
			'throw'   => $throw,
		);
		\FazCookie\Frontend\Includes\Geo_Runtime::$enabled = $geo;
	}

	/** Render the saved policy; '' when the renderer is the pre-fix one. */
	function ccpa_render( $jurisdiction, $lang ) {
		$GLOBALS['faz_test_state']['options']['faz_cookie_policy_data'] = array(
			'jurisdiction'     => $jurisdiction,
			'company'          => array(
				'name'     => 'Example Inc.',
				'address'  => '1 Market Street, San Francisco, CA',
				'email'    => 'privacy@example.test',
				'registry' => 'C1234567',
			),
			'dpo'              => array(
				'name'  => 'A. Officer',
				'email' => 'officer@example.test',
			),
			'retention_months' => 6,
			'services'         => array( 'Google Analytics' ),
			'obfuscate_emails' => false,
			// POPIA refuses to render without a privacy policy link.
			'privacy_policy_url' => 'https://example.test/privacy/',
		);
		ccpa_reset_renderer();
		return (string) \FazCookie\Admin\Modules\Cookie_Policy_Generator\Includes\Renderer::render(
			array(
				'jurisdiction' => $jurisdiction,
				'lang'         => $lang,
			)
		);
	}

	function ccpa_version( $html ) {
		return preg_match( '/data-faz-policy-version="([^"]*)"/', $html, $m ) ? $m[1] : '';
	}

	function ccpa_plain( $html ) {
		return html_entity_decode( strip_tags( $html ), ENT_QUOTES, 'UTF-8' );
	}

	/** Decode a .mo into "ctxt\x04msgid" / "msgid" => translation. */
	function ccpa_decode_mo( $path ) {
		$blob = (string) file_get_contents( $path );
		if ( strlen( $blob ) < 28 ) {
			return array();
		}
		$fmt  = "\xde\x12\x04\x95" === substr( $blob, 0, 4 ) ? 'V' : 'N';
		$head = unpack( "{$fmt}rev/{$fmt}n/{$fmt}orig/{$fmt}trans", substr( $blob, 4, 16 ) );
		$map  = array();
		for ( $i = 0; $i < $head['n']; $i++ ) {
			$o = unpack( "{$fmt}len/{$fmt}off", substr( $blob, $head['orig'] + 8 * $i, 8 ) );
			$t = unpack( "{$fmt}len/{$fmt}off", substr( $blob, $head['trans'] + 8 * $i, 8 ) );
			$map[ substr( $blob, $o['off'], $o['len'] ) ] = substr( $blob, $t['off'], $t['len'] );
		}
		return $map;
	}

	$renderer  = 'FazCookie\\Admin\\Modules\\Cookie_Policy_Generator\\Includes\\Renderer';
	$has_model = method_exists( $renderer, 'ccpa_consent_model' );
	$labels    = defined( $renderer . '::CCPA_MODE_LABELS' ) ? constant( $renderer . '::CCPA_MODE_LABELS' ) : array();
	$langs     = array( 'en', 'it', 'fr', 'de', 'es', 'pt-BR', 'bg', 'cs', 'nl', 'hr', 'tr' );
	$tokens    = array( 'CCPA_ANALYTICS_PURPOSE', 'CCPA_ADVERTISING_PURPOSE', 'CCPA_SALE_SHARING_STATEMENT' );

	// -----------------------------------------------------------------------
	echo "\n1. The model is read from the banner the frontend picks\n";
	// -----------------------------------------------------------------------
	$model = static function () use ( $renderer, $has_model ) {
		return $has_model ? $renderer::ccpa_consent_model() : '(no ccpa_consent_model())';
	};

	ccpa_site( 'ccpa' );
	ccpa_ok( 'opt-out' === $model(), 'ccpa banner => opt-out', 'got ' . $model() );

	ccpa_site( 'gdpr' );
	ccpa_ok( 'opt-in' === $model(), 'gdpr banner (also the "both" choice: law gdpr + Do Not Sell) => opt-in', 'got ' . $model() );

	\FazCookie\Admin\Modules\Banners\Includes\Controller::$calls = array();
	$model();
	ccpa_ok(
		array( 'default', 'country:US' ) === \FazCookie\Admin\Modules\Banners\Includes\Controller::$calls,
		'both the default banner and the one served to a US visitor are asked, through the Controller',
		'calls: ' . implode( ', ', \FazCookie\Admin\Modules\Banners\Includes\Controller::$calls )
	);

	ccpa_site( 'gdpr', 'ccpa' );
	ccpa_ok( 'opt-out' === $model(), 'gdpr default banner, ccpa banner targeted at US visitors => opt-out', 'got ' . $model() );

	ccpa_site( 'ccpa', 'gdpr' );
	ccpa_ok( 'opt-out' === $model(), 'ccpa default banner, gdpr banner targeted at US visitors => opt-out', 'got ' . $model() );

	ccpa_site( false );
	ccpa_ok( 'opt-out' === $model(), 'no banner resolved => opt-out', 'got ' . $model() );

	ccpa_site( 'gdpr', false );
	ccpa_ok( 'opt-out' === $model(), 'US banner not resolved => opt-out', 'got ' . $model() );

	ccpa_site( '' );
	ccpa_ok( 'opt-out' === $model(), 'banner with no readable law => opt-out', 'got ' . $model() );

	ccpa_site( 'gdpr', null, false, true );
	ccpa_ok( 'opt-out' === $model(), 'banner lookup throws => opt-out', 'got ' . $model() );

	ccpa_site( 'gdpr', null, true );
	ccpa_ok( 'opt-out' === $model(), 'geo-targeting on (the California ruleset grants analytics and marketing) => opt-out', 'got ' . $model() );

	ccpa_site( 'ccpa' );
	$GLOBALS['faz_test_state']['filters']['faz_cookie_policy_ccpa_consent_model'] = static function () {
		return 'opt-in';
	};
	ccpa_ok( 'opt-in' === $model(), 'faz_cookie_policy_ccpa_consent_model can state opt-in', 'got ' . $model() );
	$GLOBALS['faz_test_state']['filters']['faz_cookie_policy_ccpa_consent_model'] = static function () {
		return 'whatever';
	};
	ccpa_site( 'gdpr' );
	ccpa_ok( 'opt-out' === $model(), 'an unknown filter value is read as opt-out', 'got ' . $model() );
	unset( $GLOBALS['faz_test_state']['filters']['faz_cookie_policy_ccpa_consent_model'] );

	// -----------------------------------------------------------------------
	echo "\n2. build_data(): the tokens exist for ccpa-california only\n";
	// -----------------------------------------------------------------------
	$settings = array(
		'company' => array(
			'name'  => 'Example Inc.',
			'email' => 'privacy@example.test',
		),
	);
	foreach ( array( 'ccpa' => 'opt-out', 'gdpr' => 'opt-in' ) as $law => $expected_model ) {
		ccpa_site( $law );
		ccpa_reset_renderer();
		$data = $renderer::build_data( $settings, 'ccpa-california', 'en' );
		foreach ( $tokens as $token ) {
			$want = isset( $labels[ $token ][ $expected_model ]['en'] ) ? esc_html( $labels[ $token ][ $expected_model ]['en'] ) : null;
			ccpa_ok(
				null !== $want && isset( $data[ $token ] ) && $want === $data[ $token ],
				"{$law} banner: {$token} carries the {$expected_model} sentence",
				'got ' . var_export( $data[ $token ] ?? null, true )
			);
		}
	}

	ccpa_site( 'ccpa' );
	ccpa_reset_renderer();
	$optout = $renderer::build_data( $settings, 'ccpa-california', 'en' );
	ccpa_ok(
		isset( $optout['CCPA_SALE_SHARING_STATEMENT'] )
			&& false !== strpos( $optout['CCPA_SALE_SHARING_STATEMENT'], 'by default' )
			&& false !== strpos( $optout['CCPA_SALE_SHARING_STATEMENT'], 'Global Privacy Control' )
			&& false === strpos( $optout['CCPA_SALE_SHARING_STATEMENT'], 'do not sell' ),
		'opt-out statement discloses the default, names GPC, and does not say "do not sell"'
	);

	foreach ( array( 'gdpr-strict', 'lgpd-brazil', 'popia-southafrica' ) as $other ) {
		foreach ( array( 'ccpa', 'gdpr' ) as $law ) {
			ccpa_site( $law );
			ccpa_reset_renderer();
			$data  = $renderer::build_data( $settings, $other, 'en' );
			$leaks = array_filter(
				array_keys( $data ),
				static function ( $key ) {
					return 0 === strpos( (string) $key, 'CCPA_' );
				}
			);
			ccpa_ok( array() === $leaks, "{$other} under a {$law} banner: no CCPA_* key in the data", implode( ', ', $leaks ) );
		}
	}

	$GLOBALS['faz_test_state']['filters']['faz_cookie_policy_data'] = static function ( $data, $jurisdiction ) {
		if ( 'ccpa-california' === $jurisdiction ) {
			$data['CCPA_SALE_SHARING_STATEMENT'] = 'Site-specific statement.';
		}
		return $data;
	};
	ccpa_site( 'ccpa' );
	$html = ccpa_render( 'ccpa-california', 'en' );
	ccpa_ok( false !== strpos( $html, 'Site-specific statement.' ), 'faz_cookie_policy_data still has the last word on the tokens' );
	unset( $GLOBALS['faz_test_state']['filters']['faz_cookie_policy_data'] );

	// -----------------------------------------------------------------------
	echo "\n3. Policy version hash: only ccpa-california moves\n";
	// -----------------------------------------------------------------------
	// Produced on origin/main (9f443f04) by this file's own stubs and fixture.
	$pinned = array(
		'gdpr-strict'       => 'ad2409.bddb4f',
		'lgpd-brazil'       => 'dbbd82.5a0ef8',
		'popia-southafrica' => 'bf0d55.28fa6e',
	);
	foreach ( $pinned as $other => $hash ) {
		ccpa_site( 'ccpa' );
		$under_ccpa = ccpa_version( ccpa_render( $other, 'en' ) );
		ccpa_site( 'gdpr' );
		$under_gdpr = ccpa_version( ccpa_render( $other, 'en' ) );
		ccpa_ok( '' !== $under_ccpa && $hash === $under_ccpa, "{$other}: hash is the one origin/main produced", "pinned {$hash}, got {$under_ccpa}" );
		ccpa_ok( $under_ccpa === $under_gdpr, "{$other}: hash does not depend on the banner", "{$under_ccpa} vs {$under_gdpr}" );
	}
	ccpa_site( 'ccpa' );
	$ccpa_optout = ccpa_version( ccpa_render( 'ccpa-california', 'en' ) );
	ccpa_site( 'gdpr' );
	$ccpa_optin = ccpa_version( ccpa_render( 'ccpa-california', 'en' ) );
	ccpa_ok(
		'' !== $ccpa_optout && $ccpa_optout !== $ccpa_optin,
		'ccpa-california: moving between an opt-out and an opt-in banner changes the hash',
		"{$ccpa_optout} vs {$ccpa_optin}"
	);
	ccpa_ok(
		substr( $ccpa_optout, 0, 6 ) === substr( $ccpa_optin, 0, 6 ),
		'ccpa-california: the scaffold half of the hash is the same in both models, only the data half moves',
		"{$ccpa_optout} vs {$ccpa_optin}"
	);

	// -----------------------------------------------------------------------
	echo "\n4. Every language, as rendered\n";
	// -----------------------------------------------------------------------
	$footer = '/footer|fußzeile|pied de page|pi[eè] di pagina|pie del sitio|rodap[eé]|voettekst|podnožj|zápatí|patičc|колонтитул|alt bilgi/iu';
	// The "we do not sell or share … for advertising" claim, as each language
	// words it, in the bundled scaffold and (it/de/fr) in the catalogue. Spelled
	// out here rather than read from the label table, so the assertion does not
	// depend on the code it checks.
	$claim = array(
		'en'    => '/do not sell or share Personal Information for cross-context/u',
		'it'    => '/Non vendiamo né condividiamo Informazioni Personali per pubblicità/u',
		'fr'    => '/ne vendons ni ne partageons d\'informations personnelles/iu',
		'de'    => '/verkaufen oder teilen keine Personal Information für|verkaufen oder geben personenbezogene Informationen nicht für/u',
		'es'    => '/No vendemos ni compartimos Información Personal para publicidad/u',
		'pt-BR' => '/Não vendemos nem compartilhamos Informações Pessoais para publicidade/u',
		'bg'    => '/не продаваме и не споделяме Лични данни за поведенческа/u',
		'cs'    => '/neprodáváme ani nesdílíme\*{0,2} za účelem/u',
		'nl'    => '/verkopen of delen geen (Personal Information|persoonsgegevens) voor/u',
		'hr'    => '/Ne prodajemo niti dijelimo (Personal Information|osobne podatke) za/u',
		'tr'    => '/Kişisel Bilgileri satmayız veya paylaşmayız\. Bu seçimi/u',
	);
	foreach ( $langs as $lang ) {
		$optin_label  = $labels['CCPA_SALE_SHARING_STATEMENT']['opt-in'][ $lang ] ?? '(missing opt-in label)';
		$optout_label = $labels['CCPA_SALE_SHARING_STATEMENT']['opt-out'][ $lang ] ?? '(missing opt-out label)';
		$optin_text   = str_replace( '**', '', $optin_label );
		$optout_text  = str_replace( '**', '', $optout_label );

		ccpa_site( 'ccpa' );
		$html  = ccpa_render( 'ccpa-california', $lang );
		$plain = ccpa_plain( $html );
		ccpa_ok( false !== strpos( $plain, $optout_text ), "{$lang} / opt-out: states that analytics and advertising run by default" );
		ccpa_ok( false === strpos( $plain, $optin_text ), "{$lang} / opt-out: the opt-in statement is not rendered" );
		ccpa_ok( 1 !== preg_match( $claim[ $lang ], $plain ), "{$lang} / opt-out: no \"we do not sell or share … for advertising\" claim" );
		ccpa_ok( 1 !== preg_match( $footer, $plain ), "{$lang} / opt-out: no footer link", preg_match( $footer, $plain, $m ) ? 'found: ' . $m[0] : '' );
		ccpa_ok( false === strpos( $html, '{{' ) && false === strpos( $html, 'CCPA_' ), "{$lang} / opt-out: no unresolved token" );

		ccpa_site( 'gdpr' );
		$html  = ccpa_render( 'ccpa-california', $lang );
		$plain = ccpa_plain( $html );
		ccpa_ok( false !== strpos( $plain, $optin_text ), "{$lang} / opt-in: keeps \"we do not sell or share unless you have opted in\"" );
		ccpa_ok( false === strpos( $plain, $optout_text ), "{$lang} / opt-in: no opt-out disclosure" );
		ccpa_ok( 1 === preg_match( $claim[ $lang ], $plain ), "{$lang} / opt-in: the \"we do not sell or share … for advertising\" claim is the one made" );
		ccpa_ok( 1 !== preg_match( $footer, $plain ), "{$lang} / opt-in: no footer link" );
	}

	ccpa_site( 'ccpa' );
	$plain = ccpa_plain( ccpa_render( 'ccpa-california', 'en' ) );
	ccpa_ok( false === strpos( $plain, 'unless you have opted in' ), 'en / opt-out: the literal "unless you have opted in" is gone' );
	ccpa_ok( false !== strpos( $plain, 'the opt-out control in the cookie notice ("Do Not Sell or Share My Personal Information", where shown)' ), 'en / opt-out: the statement names the opt-out control, and the Do Not Sell label only where the banner shows it' );
	// The quoted label has to be the one the Turkish banner shows, or the
	// policy sends the visitor to a control that does not exist under that name.
	$tr_banner = json_decode( (string) file_get_contents( $faz_root . '/admin/modules/banners/includes/contents/tr.json' ), true );
	$tr_button = $tr_banner['ccpa']['notice']['elements']['buttons']['elements']['donotSell'] ?? '';
	ccpa_ok(
		1 === preg_match( '/"([^"]+)", gösterildiğinde/u', $labels['CCPA_SALE_SHARING_STATEMENT']['opt-out']['tr'] ?? '', $tr_quote ) && '' !== $tr_button && $tr_button === $tr_quote[1],
		'tr / opt-out: the quoted Do Not Sell label is the one of the Turkish banner',
		'quoted: ' . ( $tr_quote[1] ?? '(none)' )
	);
	ccpa_ok( false === strpos( $plain, 'with your consent' ) && false === strpos( $plain, 'only with your opt-in consent' ), 'en / opt-out: purposes no longer claim consent' );
	ccpa_ok( false === strpos( $plain, 'we share Personal Information with the following service providers' ), 'en: service providers receive a disclosure, not a "share"' );
	ccpa_ok( false !== strpos( $plain, 'sell or share the Personal Information of consumers under 16' ), 'en: the under-16 rule is about sale and sharing' );
	ccpa_ok( false === strpos( $plain, 'AG enforcement guidance' ) && false !== strpos( $plain, '11 CCR § 7025' ), 'en: GPC cites 11 CCR § 7025' );

	// A gdpr-law banner may not show the Do Not Sell button (gdpr.json ships it
	// off), so no text that renders in opt-in mode may send the visitor to it.
	$button = '/Do Not Sell or Share|Non vendere o condividere|Ne pas vendre ou partager|Verkaufen oder teilen Sie|No vendan ni compartan|Não venda ou compartilhe|Neprodávat ani nesdílet|niet verkopen of delen|Ne prodavaj niti dijeli|Satılmasını veya Paylaşılmasını İstemiyorum|Satmayın veya Paylaşmayın/u';
	foreach ( $langs as $lang ) {
		ccpa_site( 'gdpr' );
		$plain = ccpa_plain( ccpa_render( 'ccpa-california', $lang ) );
		ccpa_ok( 1 !== preg_match( $button, $plain ), "{$lang} / opt-in: nothing points to a Do Not Sell button the banner may not show", preg_match( $button, $plain, $m ) ? 'found: ' . $m[0] : '' );
	}

	// -----------------------------------------------------------------------
	echo "\n5. Every language, as shipped\n";
	// -----------------------------------------------------------------------
	$templates = $faz_root . '/admin/modules/cookie-policy-generator/templates/ccpa-california/';
	$verify    = array(
		'bg' => 'Ще проверим самоличността ви (CCPA',
		'cs' => 'Ověříme vaši totožnost (CCPA',
		'es' => 'o use los enlaces',
	);
	foreach ( $langs as $lang ) {
		$md = (string) file_get_contents( $templates . $lang . '.md' );
		ccpa_ok( 1 === substr_count( $md, '{{CCPA_SALE_SHARING_STATEMENT}}' ), "{$lang}.md: carries the sale/sharing token once" );
		ccpa_ok( 1 !== preg_match( $footer, $md ), "{$lang}.md: no footer link" );
		ccpa_ok( false !== strpos( $md, '1798.120(c)' ), "{$lang}.md: under-16 rule cites § 1798.120(c)" );
		ccpa_ok( false !== strpos( $md, '11 CCR § 7025' ) && false !== strpos( $md, '1798.135' ), "{$lang}.md: GPC cites 11 CCR § 7025 and § 1798.135" );
		ccpa_ok( false !== strpos( $md, '7060(b)' ), "{$lang}.md: opt-outs need no identity verification (CPPA Reg. § 7060(b))" );
		if ( isset( $verify[ $lang ] ) ) {
			ccpa_ok( false === strpos( $md, $verify[ $lang ] ), "{$lang}.md: opt-outs no longer go through the verified 45-day process" );
		}
	}
	foreach ( $langs as $lang ) {
		$md = (string) file_get_contents( $templates . $lang . '.md' );
		ccpa_ok(
			1 === substr_count( $md, '{{CCPA_ANALYTICS_PURPOSE}}' ) && 1 === substr_count( $md, '{{CCPA_ADVERTISING_PURPOSE}}' ),
			"{$lang}.md: the two purposes are tokens"
		);
	}
	$cs = (string) file_get_contents( $templates . 'cs.md' );
	ccpa_ok( false === strpos( $cs, 'neposkytl ' ), 'cs.md: the ungrammatical "pokud k tomu neposkytl souhlas" is gone' );
	foreach ( array( 'gdpr-strict', 'lgpd-brazil', 'popia-southafrica' ) as $other ) {
		$dir   = $faz_root . '/admin/modules/cookie-policy-generator/templates/' . $other . '/';
		$leaks = array();
		foreach ( (array) glob( $dir . '*.md' ) as $file ) {
			if ( false !== strpos( (string) file_get_contents( $file ), '{{CCPA_' ) ) {
				$leaks[] = basename( $file );
			}
		}
		ccpa_ok( array() === $leaks, "{$other}: no scaffold uses a CCPA_* token", implode( ', ', $leaks ) );
	}

	// -----------------------------------------------------------------------
	echo "\n6. The shipped catalogues translate both variants\n";
	// -----------------------------------------------------------------------
	$catalogues = array(
		'it' => 'it_IT',
		'de' => 'de_DE',
		'fr' => 'fr_FR',
		'nl' => 'nl_NL',
		'cs' => 'cs_CZ',
		'hr' => 'hr',
		'tr' => 'tr_TR',
	);
	foreach ( $catalogues as $lang => $locale ) {
		$mo      = ccpa_decode_mo( $faz_root . '/languages/faz-cookie-manager-' . $locale . '.mo' );
		$missing = array();
		foreach ( $tokens as $token ) {
			foreach ( array( 'opt-out', 'opt-in' ) as $variant ) {
				$msgid = $labels[ $token ][ $variant ]['en'] ?? '(no msgid)';
				if ( ! isset( $mo[ $msgid ] ) || '' === $mo[ $msgid ] || $mo[ $msgid ] === $msgid ) {
					$missing[] = "{$token}/{$variant}";
				}
			}
		}
		ccpa_ok( array() === $missing, "{$locale}.mo: all six sentences are translated", implode( ', ', $missing ) );

		// Rendered as WordPress would under that locale: gettext sections and
		// gettext tokens, not the bundled Markdown.
		$GLOBALS['faz_test_state']['locale'] = $locale;
		$GLOBALS['faz_test_state']['mo']     = $mo;
		ccpa_site( 'ccpa' );
		$plain = ccpa_plain( ccpa_render( 'ccpa-california', $lang ) );
		$want  = str_replace( '**', '', $mo[ $labels['CCPA_SALE_SHARING_STATEMENT']['opt-out']['en'] ?? '' ] ?? '(untranslated)' );
		$never = str_replace( '**', '', $mo[ $labels['CCPA_SALE_SHARING_STATEMENT']['opt-in']['en'] ?? '' ] ?? '(untranslated)' );
		ccpa_ok( false !== strpos( $plain, $want ), "{$locale} / opt-out: the catalogue's opt-out statement is what renders" );
		ccpa_ok( false === strpos( $plain, $never ), "{$locale} / opt-out: the catalogue's opt-in statement does not" );
		ccpa_ok( 1 !== preg_match( $claim[ $lang ], $plain ), "{$locale} / opt-out: no \"we do not sell or share … for advertising\" claim in the gettext policy" );
		ccpa_ok( 1 !== preg_match( $footer, $plain ), "{$locale} / opt-out: no footer link in the gettext policy", preg_match( $footer, $plain, $m ) ? 'found: ' . $m[0] : '' );
		ccpa_ok( false !== strpos( $plain, '11 CCR § 7025' ) && false !== strpos( $plain, '1798.120(c)' ), "{$locale}: the gettext policy carries the corrected citations" );
		ccpa_ok( false === strpos( $plain, '{{' ) && false === strpos( $plain, 'CCPA_' ), "{$locale}: no unresolved token in the gettext policy" );

		// Each model must pick its own three catalogue entries: a wrong msgid
		// in ccpa_mode_strings() would fall back to the bundled sentence, which
		// for most locales reads the same and would go unnoticed. So the
		// catalogue is given a sentinel per entry, and the render must carry the
		// three of the model in force and none of the other.
		$sentinel = $mo;
		foreach ( $tokens as $token ) {
			foreach ( array( 'opt-out', 'opt-in' ) as $variant ) {
				$sentinel[ $labels[ $token ][ $variant ]['en'] ?? "(no msgid {$token})" ] = "SENTINEL-{$token}-{$variant}";
			}
		}
		$GLOBALS['faz_test_state']['mo'] = $sentinel;
		foreach ( array( 'ccpa' => 'opt-out', 'gdpr' => 'opt-in' ) as $law => $variant ) {
			$other = 'opt-out' === $variant ? 'opt-in' : 'opt-out';
			ccpa_site( $law );
			$plain = ccpa_plain( ccpa_render( 'ccpa-california', $lang ) );
			// One by one, not as a sum: two copies of one sentence would hide
			// the absence of another.
			foreach ( $tokens as $token ) {
				$found = substr_count( $plain, "SENTINEL-{$token}-{$variant}" );
				ccpa_ok( 1 === $found, "{$locale} / {$variant}: {$token} comes once from the catalogue entry of that model", "found {$found}" );
			}
			ccpa_ok( false === strpos( $plain, "-{$other}" ), "{$locale} / {$variant}: no catalogue entry of the other model is used" );
		}
		$GLOBALS['faz_test_state']['locale'] = 'en_US';
		$GLOBALS['faz_test_state']['mo']     = array();
	}

	echo "\n{$tests_run} tests, " . ( $tests_run - $tests_failed ) . " passed, {$tests_failed} failed\n";
	exit( $tests_failed > 0 ? 1 : 0 );
}
