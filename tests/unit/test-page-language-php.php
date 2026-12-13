<?php
/**
 * "Follow the page language" (#424).
 *
 * A site translated by a plugin FAZ does not detect (Phox Translate for
 * Breakdance, or any plugin that serves /de/, /it/ … with the page locale
 * switched per URL) had its banner language picked from the visitor's
 * browser, and the per-language privacy link with it: a German page in an
 * English browser showed the English banner. With languages.language_detection =
 * 'page' the banner follows the page language instead.
 *
 * Covers faz_language_detection_mode(), faz_match_selected_language(),
 * faz_page_language(), the page branch of faz_current_language() (and that it
 * stands down under Cache Compatibility Mode, leaving the client to read
 * <html lang>), and the settings whitelist.
 *
 * Run from project root:
 *   php tests/unit/test-page-language-php.php
 *  or: bash scripts/run-unit-tests.sh
 *
 * @package FazCookie\Tests\Unit
 */

namespace FazCookie\Includes {
	// Stub so the opt-in country fallback of faz_current_language() is
	// reachable: it only runs when the Geolocation class exists.
	class Geolocation {
		public static $visitorCountry = '';
		public static function get_visitor_country() {
			return self::$visitorCountry;
		}
		public static function has_country_source() {
			return false;
		}
	}
}

namespace {
	if ( ! defined( 'ABSPATH' ) ) {
		define( 'ABSPATH', __DIR__ . '/' );
	}

	$GLOBALS['faz_test_options'] = array();
	$GLOBALS['faz_test_filters'] = array();
	$GLOBALS['faz_test_bloginfo_language'] = 'en-US';

	function get_option( $name, $default = false ) { // phpcs:ignore
		return isset( $GLOBALS['faz_test_options'][ $name ] ) ? $GLOBALS['faz_test_options'][ $name ] : $default;
	}
	function apply_filters( $tag, $value ) { // phpcs:ignore
		$args = array_slice( func_get_args(), 2 );
		foreach ( $GLOBALS['faz_test_filters'][ $tag ] ?? array() as $callback ) {
			$value = call_user_func_array( $callback, array_merge( array( $value ), $args ) );
		}
		return $value;
	}
	function add_filter( $tag, $callback ) { // phpcs:ignore
		$GLOBALS['faz_test_filters'][ $tag ][] = $callback;
		return true;
	}
	function get_bloginfo( $show = '' ) { // phpcs:ignore
		return 'language' === $show ? $GLOBALS['faz_test_bloginfo_language'] : '';
	}
	function wp_strip_all_tags( $str ) { // phpcs:ignore
		return trim( preg_replace( '/<[^>]*>/', '', (string) $str ) );
	}
	function sanitize_text_field( $str ) { // phpcs:ignore
		return trim( wp_strip_all_tags( (string) $str ) );
	}
	function faz_sanitize_text( $value ) { // phpcs:ignore
		if ( is_array( $value ) ) {
			return array_map( 'faz_sanitize_text', $value );
		}
		return sanitize_text_field( $value );
	}

	if ( ! function_exists( '__' ) ) {
		function __( $text ) { // phpcs:ignore
			return $text;
		}
	}

	require_once dirname( __DIR__, 2 ) . '/includes/class-cache-compatibility.php';
	require_once dirname( __DIR__, 2 ) . '/includes/class-i18n-helpers.php';
	require_once dirname( __DIR__, 2 ) . '/includes/class-store.php';
	require_once dirname( __DIR__, 2 ) . '/admin/modules/settings/includes/class-settings.php';

	$tests_run = $tests_passed = $tests_failed = 0;
	function assert_eq( $actual, $expected, $label ) { // phpcs:ignore
		global $tests_run, $tests_passed, $tests_failed;
		$tests_run++;
		if ( $actual === $expected ) {
			$tests_passed++;
			echo "  \033[32m✓\033[0m $label\n";
		} else {
			$tests_failed++;
			echo "  \033[31m✗\033[0m $label\n";
			echo '      expected: ' . var_export( $expected, true ) . "\n";
			echo '      actual:   ' . var_export( $actual, true ) . "\n";
		}
	}

	/** Seed faz_settings: EN default, EN+DE+IT+PT-BR selected. */
	function faz_seed( $detection, $cache_compat = false ) { // phpcs:ignore
		$languages = array( 'default' => 'en', 'selected' => array( 'en', 'de', 'it', 'pt-br' ) );
		if ( null !== $detection ) {
			$languages['language_detection'] = $detection;
		}
		$GLOBALS['faz_test_options']['faz_settings'] = array(
			'languages'      => $languages,
			'banner_control' => array( 'cache_compatibility' => (bool) $cache_compat ),
		);
		$GLOBALS['faz_test_filters'] = array();
		faz_current_language( true );
	}

	function faz_lang_for( $bloginfo_language ) { // phpcs:ignore
		$GLOBALS['faz_test_bloginfo_language'] = $bloginfo_language;
		faz_current_language( true );
		return faz_current_language();
	}

	echo "\n\033[1mFollow the page language (#424)\033[0m\n";

	// The stored value passes through the real sanitiser with the real
	// defaults: a key missing from the defaults would be dropped on save, and
	// one missing from get_excludes() would be recursed into.
	$settings_class    = \FazCookie\Admin\Modules\Settings\Includes\Settings::class;
	$settings_defaults = ( new ReflectionClass( $settings_class ) )->newInstanceWithoutConstructor()->get_defaults();
	assert_eq( $settings_defaults['languages']['language_detection'] ?? null, 'browser', 'defaults declare languages.language_detection = browser' );
	assert_eq( in_array( 'language_detection', $settings_class::get_excludes(), true ), true, 'language_detection is handled by sanitize_option(), not recursed into' );
	$faz_sanitized = function ( $input ) use ( $settings_class, $settings_defaults ) {
		$languages = array( 'selected' => array( 'en', 'de' ), 'default' => 'en' );
		if ( null !== $input ) {
			$languages['language_detection'] = $input;
		}
		$out = $settings_class::sanitize( $languages, $settings_defaults['languages'], 'languages' );
		return $out['language_detection'] ?? '(dropped)';
	};
	assert_eq( $faz_sanitized( 'page' ), 'page', 'sanitize: page is kept' );
	assert_eq( $faz_sanitized( ' PAGE ' ), 'page', 'sanitize: " PAGE " is normalised to page' );
	assert_eq( $faz_sanitized( 'browser' ), 'browser', 'sanitize: browser is kept' );
	assert_eq( $faz_sanitized( null ), 'browser', 'sanitize: missing value → browser' );
	assert_eq( $faz_sanitized( 'cookie' ), 'browser', 'sanitize: unknown value → browser' );
	assert_eq( $faz_sanitized( array( 'page' ) ), 'browser', 'sanitize: array → browser' );
	assert_eq( $settings_class::sanitize_option( 'detection', 'page' ), 'page', "a generic 'detection' leaf elsewhere is not forced to browser|page" );

	// Mode.
	faz_seed( null );
	assert_eq( faz_language_detection_mode(), 'browser', 'no stored mode → browser (unchanged behaviour)' );
	faz_seed( 'page' );
	assert_eq( faz_language_detection_mode(), 'page', 'stored page → page' );
	faz_seed( 'bogus' );
	assert_eq( faz_language_detection_mode(), 'browser', 'unknown stored value → browser' );
	faz_seed( 'browser' );
	add_filter( 'faz_language_detection_mode', function () { return 'page'; } );
	assert_eq( faz_language_detection_mode(), 'page', 'faz_language_detection_mode filter can switch to page' );

	// Matching.
	faz_seed( 'page' );
	assert_eq( faz_match_selected_language( 'de-DE' ), 'de', 'de-DE → de' );
	assert_eq( faz_match_selected_language( 'de_DE' ), 'de', 'WordPress locale de_DE → de' );
	assert_eq( faz_match_selected_language( 'IT' ), 'it', 'upper-case IT → it' );
	assert_eq( faz_match_selected_language( 'pt-BR' ), 'pt-br', 'pt-BR → exact pt-br before base' );
	assert_eq( faz_match_selected_language( 'fr-FR' ), '', 'unselected language → no match' );
	// BCP 47 lookup (RFC 4647), same rule as _fazMatchLanguage() in script.js.
	$GLOBALS['faz_test_options']['faz_settings']['languages']['selected'] = array( 'en', 'pt', 'pt-br', 'zh-hans', 'zh-hant' );
	assert_eq( faz_match_selected_language( 'pt-BR-x-site' ), 'pt-br', 'pt-BR-x-site → pt-br before pt (singleton x skipped)' );
	assert_eq( faz_match_selected_language( 'pt-BR' ), 'pt-br', 'pt-BR → exact pt-br still wins over pt' );
	assert_eq( faz_match_selected_language( 'pt-PT-x-site' ), 'pt', 'pt-PT-x-site → pt through the pt-pt map' );
	assert_eq( faz_match_selected_language( 'zh-Hans-CN' ), 'zh-hans', 'zh-Hans-CN → zh-hans' );
	// Region-named Chinese tags map to the catalogue's script-named codes.
	assert_eq( faz_match_selected_language( 'zh-CN' ), 'zh-hans', 'zh-CN → zh-hans' );
	assert_eq( faz_match_selected_language( 'zh_TW' ), 'zh-hant', 'WordPress locale zh_TW → zh-hant' );
	assert_eq( faz_match_selected_language( 'zh-hans' ), 'zh-hans', 'direct zh-hans still matches' );
	assert_eq( faz_match_selected_language( 'zh-hant' ), 'zh-hant', 'direct zh-hant still matches' );
	$GLOBALS['faz_test_options']['faz_settings']['languages']['selected'] = array( 'en', 'zh' );
	assert_eq( faz_match_selected_language( 'zh-CN' ), 'zh', 'zh-CN → base zh when only zh is selected' );
	faz_seed( 'page' );
	assert_eq( faz_match_selected_language( '' ), '', 'empty → no match' );
	assert_eq( faz_match_selected_language( null ), '', 'null → no match' );

	// faz_current_language() in page mode, cache-compat off.
	faz_seed( 'page' );
	assert_eq( faz_lang_for( 'de-DE' ), 'de', 'page mode: German page → de' );
	assert_eq( faz_lang_for( 'it-IT' ), 'it', 'page mode: Italian page → it' );
	assert_eq( faz_lang_for( 'en-US' ), 'en', 'page mode: English page → en' );
	assert_eq( faz_lang_for( 'fr-FR' ), 'en', 'page mode: page in an unselected language → default' );

	faz_seed( 'page' );
	add_filter( 'faz_page_language', function () { return 'it'; } );
	assert_eq( faz_lang_for( 'de-DE' ), 'it', 'faz_page_language filter overrides the tag' );

	// Browser mode keeps the cacheable site default on the server.
	faz_seed( 'browser' );
	assert_eq( faz_lang_for( 'de-DE' ), 'en', 'browser mode: server ignores the page locale (site default)' );

	// The opt-in country fallback belongs to browser mode only. In page mode
	// a page in an unselected language falls back to the default, never to
	// the visitor's country: the page, not the visitor, picks the language.
	$faz_geo_seed = function ( $detection ) {
		$GLOBALS['faz_test_options']['faz_settings'] = array(
			'languages'      => array(
				'default'            => 'en',
				'selected'           => array( 'en', 'it' ),
				'language_detection' => $detection,
			),
			'banner_control' => array( 'cache_compatibility' => false ),
		);
		$GLOBALS['faz_test_filters'] = array();
		add_filter( 'faz_use_country_language_fallback', function () { return true; } );
	};
	\FazCookie\Includes\Geolocation::$visitorCountry = 'IT';
	$faz_geo_seed( 'page' );
	assert_eq( faz_lang_for( 'fr-FR' ), 'en', 'page mode + country fallback: unselected page language → default, not the IT country' );
	$faz_geo_seed( 'browser' );
	assert_eq( faz_lang_for( 'fr-FR' ), 'it', 'browser mode + country fallback: IT visitor → it' );
	\FazCookie\Includes\Geolocation::$visitorCountry = '';

	// Cache Compatibility Mode: the server stays on the default, the client
	// reads <html lang>.
	faz_seed( 'page', true );
	assert_eq( faz_lang_for( 'de-DE' ), 'en', 'page mode + cache-compat: server renders the default' );
	assert_eq( faz_browser_detect_enabled(), true, 'page mode keeps the client-side pass on (it reads <html lang>)' );

	// The existing escape hatch still turns the client pass off.
	faz_seed( 'page' );
	add_filter( 'faz_disable_browser_language_detection', '__return_true_stub' );
	function __return_true_stub() { return true; } // phpcs:ignore
	assert_eq( faz_browser_detect_enabled(), false, 'faz_disable_browser_language_detection still disables the client pass' );

	// The explicit faz_current_language filter still has the last word.
	faz_seed( 'page' );
	add_filter( 'faz_current_language', function () { return 'it'; } );
	assert_eq( faz_lang_for( 'de-DE' ), 'it', 'faz_current_language filter still wins' );

	echo "RESULT {$tests_passed}/{$tests_run}\n";
	exit( $tests_failed > 0 ? 1 : 0 );
}
