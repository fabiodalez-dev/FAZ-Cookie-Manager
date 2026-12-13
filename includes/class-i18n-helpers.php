<?php
/**
 * Translation helper functions
 *
 * @link       https://fabiodalez.it/
 * @since      3.0.0
 * @package    FazCookie\Includes
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit; // Exit if accessed directly.
}
if ( ! function_exists( 'faz_default_language' ) ) {

	/**
	 * Check if a request is a rest request
	 *
	 * @return string
	 */
	function faz_default_language() {
		$settings = get_option( 'faz_settings' );
		if ( isset( $settings['languages']['default'] ) && is_string( $settings['languages']['default'] ) && '' !== $settings['languages']['default'] ) {
			return faz_sanitize_text( $settings['languages']['default'] );
		}
		// Fall back to WordPress site language (e.g. de_DE → de) instead of hardcoded 'en'.
		return function_exists( 'faz_set_default_language' ) ? faz_set_default_language() : 'en';
	}
}
if ( ! function_exists( 'faz_selected_languages' ) ) {

	/**
	 * Check if a request is a rest request
	 *
	 * @param string $language Language to add temporarily to the existing list.
	 * @return array
	 */
	function faz_selected_languages( $language = '' ) {
		$settings  = get_option( 'faz_settings' );
		$languages = isset( $settings['languages']['selected'] ) ? faz_sanitize_text( $settings['languages']['selected'] ) : array();
		// Defend against a stored scalar (e.g. a single language saved as a
		// string instead of an array): faz_sanitize_text() would return that
		// scalar, and the in_array()/array_push() calls below would emit
		// warnings and fatally TypeError on PHP 8. Normalise to an array first.
		if ( ! is_array( $languages ) ) {
			$languages = ( '' === $languages || null === $languages ) ? array() : array( $languages );
		}
		if ( ! in_array( faz_default_language(), $languages, true ) ) {
			array_push( $languages, faz_default_language() );
		}
		if ( '' !== $language && ! in_array( $language, $languages, true ) ) {
			array_push( $languages, $language );
		}
		return $languages;
	}
}

if ( ! function_exists( 'faz_i18n_is_multilingual' ) ) {

	/**
	 * Return true if multilingual plugin is active
	 *
	 * @return boolean
	 */
	function faz_i18n_is_multilingual() {
		$status = false;

		if ( defined( 'ICL_LANGUAGE_CODE' ) || defined( 'POLYLANG_FILE' ) ) {
			$status = true;
		}

		// TranslatePress compatibility.
		if ( defined( 'TRP_PLUGIN_VERSION' ) || class_exists( 'TRP_Translate_Press' ) ) {
			$status = true;
		}

		// Weglot compatibility.
		if ( defined( 'WEGLOT_VERSION' ) || function_exists( 'weglot_get_current_language' ) ) {
			$status = true;
		}

		// qTranslate family (original, mqTranslate, qTranslate Plus, zTranslate,
		// qTranslate-X, qTranslate-XT). Without this the install looked
		// monolingual, the server rendered the FAZ default and
		// faz_browser_detect_enabled() let the browser pick the banner language
		// instead of the visitor's qTranslate choice.
		if ( faz_qtranslate_active() ) {
			$status = true;
		}

		return $status;
	}
}

if ( ! function_exists( 'faz_qtranslate_config' ) ) {

	/**
	 * The qTranslate configuration global, when it has the shape every member
	 * of the family gives it.
	 *
	 * All of them keep their state in `global $q_config`, with the same keys:
	 * `language` (current), `default_language`, `enabled_languages`,
	 * `url_mode` and `locale` (code => WordPress locale). Verified in
	 * qTranslate 2.5.40b qtranslate.php / qtranslate_core.php (qtrans_init),
	 * mqTranslate 2015.4.0-alpha1 mqtranslate.php, qTranslate Plus 2.7.2
	 * ppqtranslate.php, zTranslate 2.6.3 ztranslate.php, qTranslate-X 3.4.6.8
	 * qtranslate_options.php and qTranslate-XT 3.16.2 src/options.php +
	 * src/init.php (qtranxf_init_language).
	 *
	 * @return array|null The global, or null when it is absent or not shaped
	 *                    like qTranslate's (another plugin's variable).
	 */
	function faz_qtranslate_config() {
		if ( ! isset( $GLOBALS['q_config'] ) || ! is_array( $GLOBALS['q_config'] ) ) {
			return null;
		}
		$config = $GLOBALS['q_config'];
		if (
			empty( $config['enabled_languages'] )
			|| ! is_array( $config['enabled_languages'] )
			|| empty( $config['default_language'] )
			|| ! is_string( $config['default_language'] )
		) {
			return null;
		}
		return $config;
	}
}

if ( ! function_exists( 'faz_qtranslate_active' ) ) {

	/**
	 * Whether a member of the qTranslate family is active.
	 *
	 * Detected by API presence, never by plugin slug, so forks and renamed
	 * installs are covered:
	 *   - qtranxf_getLanguage() and QTX_VERSION / QTX_URL_PATH: qTranslate-X
	 *     (2.9.7.3 – 3.4.6.8, qtranslate_utils.php / qtranslate.php) and
	 *     qTranslate-XT (3.5 – 3.16.2, src/language_config.php:3,
	 *     qtranslate.php:58, src/options.php:23-26);
	 *   - qtrans_getLanguage() and QT_URL_PATH: original qTranslate 2.5.40b
	 *     (qtranslate_utils.php:63, qtranslate.php:96-98) and mqTranslate
	 *     2015.4.0-alpha1 (mqtranslate_utils.php:62, mqtranslate.php:118-120);
	 *     X/XT also define qtrans_getLanguage() as an opt-in alias;
	 *   - ppqtrans_getLanguage(): qTranslate Plus 2.7.2 (wordpress.org slug
	 *     qtranslate-xp, ppqtranslate_utils.php:65; it reuses QT_URL_*);
	 *   - ztrans_getLanguage() and ZT_URL_PATH: zTranslate 2.6.3
	 *     (ztranslate_utils.php:63, ztranslate.php:104-106);
	 *   - otherwise the shared `$q_config` global alone, when it carries
	 *     qTranslate's shape (see faz_qtranslate_config()).
	 *
	 * @return bool
	 */
	function faz_qtranslate_active() {
		if (
			function_exists( 'qtranxf_getLanguage' )
			|| function_exists( 'qtrans_getLanguage' )
			|| function_exists( 'ppqtrans_getLanguage' )
			|| function_exists( 'ztrans_getLanguage' )
		) {
			return true;
		}
		if (
			defined( 'QTX_VERSION' )
			|| defined( 'QTX_URL_PATH' )
			|| defined( 'QT_URL_PATH' )
			|| defined( 'ZT_URL_PATH' )
		) {
			return true;
		}
		return null !== faz_qtranslate_config();
	}
}

if ( ! function_exists( 'faz_qtranslate_language_in_url' ) ) {

	/**
	 * Whether qTranslate is active AND the language of this request is keyed
	 * by its URL, so reading it is safe under Cache Compatibility Mode.
	 *
	 * Every member of the family numbers `$q_config['url_mode']` the same way:
	 *   1 = query string (?lang=xx)    QTX_URL_QUERY / QT_URL_QUERY / ZT_URL_QUERY
	 *   2 = pre-path (/xx/)            QTX_URL_PATH  / QT_URL_PATH  / ZT_URL_PATH
	 *   3 = pre-domain (xx.domain.com) QTX_URL_DOMAIN / QT_URL_DOMAIN / ZT_URL_DOMAIN
	 *   4 = one domain per language    QTX_URL_DOMAINS (qTranslate-X 3.0+ and XT)
	 *
	 * Modes 2-4 are URL-keyed: a page rendered there carries the language the
	 * URL names, or the default on an unprefixed URL. When a cookie or the
	 * browser asks for another language on an unprefixed URL, X/XT redirect to
	 * the prefixed one rather than render it (qtranxf_detect_language_front()
	 * in XT 3.16.2 src/language_detect.php and X 3.4.6.8 qtranslate_core.php
	 * set `doredirect`; the original qTranslate redirects from qtrans_init()).
	 * So a URL-keyed full-page cache stores one entry per language, exactly
	 * like Polylang or WPML directory mode.
	 *
	 * Mode 1 is not: the language rides in a query string many caches strip
	 * or ignore, and on an unprefixed URL it comes from the visitor's cookie
	 * or browser. It is treated like WPML's parameter mode. A `lang` query
	 * argument on a mode 2-4 URL is the same query-string language (qTranslate
	 * lets it override the URL), so it is not URL-keyed either.
	 *
	 * @return bool
	 */
	function faz_qtranslate_language_in_url() {
		if ( ! faz_qtranslate_active() ) {
			return false;
		}
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- presence check only, the value is never read.
		if ( isset( $_GET['lang'] ) ) {
			return false;
		}
		$config = isset( $GLOBALS['q_config'] ) && is_array( $GLOBALS['q_config'] ) ? $GLOBALS['q_config'] : array();
		$mode   = isset( $config['url_mode'] ) && is_numeric( $config['url_mode'] ) ? (int) $config['url_mode'] : 0;
		return in_array( $mode, array( 2, 3, 4 ), true );
	}
}

if ( ! function_exists( 'faz_qtranslate_raw_language' ) ) {

	/**
	 * The current language code as qTranslate reports it (its own code, which
	 * is not always ISO: 'pb' is Brazilian Portuguese in qTranslate-XT).
	 *
	 * Uses the newest accessor available, then the shared global. All of them
	 * return `$q_config['language']`; the accessor is preferred because it is
	 * the public API. qTranslate-XT declares qtranxf_getLanguage(): string, so
	 * calling it before qtranxf_init_language() has run (plugins_loaded,
	 * priority 2) throws a TypeError on the null language: that is caught and
	 * treated as "no language yet".
	 *
	 * @return string Empty string when no language is set.
	 */
	function faz_qtranslate_raw_language() {
		foreach ( array( 'qtranxf_getLanguage', 'qtrans_getLanguage', 'ppqtrans_getLanguage', 'ztrans_getLanguage' ) as $accessor ) {
			if ( ! function_exists( $accessor ) ) {
				continue;
			}
			try {
				$language = call_user_func( $accessor );
			} catch ( \Throwable $e ) {
				$language = '';
			}
			if ( is_string( $language ) && '' !== $language ) {
				return $language;
			}
			break;
		}
		if ( isset( $GLOBALS['q_config']['language'] ) && is_string( $GLOBALS['q_config']['language'] ) ) {
			return $GLOBALS['q_config']['language'];
		}
		return '';
	}
}

if ( ! function_exists( 'faz_qtranslate_map_language' ) ) {

	/**
	 * Map a qTranslate language code to the FAZ code selected for it.
	 *
	 * qTranslate codes are admin-defined two/three-letter tags with a locale
	 * attached (`$q_config['locale'][ $code ]`): XT ships 'pb' => 'pt_BR' and
	 * 'ua' => 'uk', and the original qTranslate gives 'pt' the locale pt_BR.
	 * FAZ codes are ISO 639-1 plus a few regional forms ('pt-br', 'zh-hans').
	 * The candidates are tried in this order against the FAZ selected
	 * languages, each through faz_get_lang_map():
	 *   1. the full locale, lowercased and hyphenated (pt_BR → pt-br);
	 *   2. the qTranslate code itself;
	 *   3. the language part of the locale (uk, ro).
	 * The first selected one wins. With none selected the code is returned
	 * unchanged and faz_current_language() falls back to the default.
	 *
	 * @param string $code qTranslate language code.
	 * @return string
	 */
	function faz_qtranslate_map_language( $code ) {
		$code = is_string( $code ) ? trim( $code ) : '';
		if ( '' === $code ) {
			return '';
		}
		$config  = isset( $GLOBALS['q_config'] ) && is_array( $GLOBALS['q_config'] ) ? $GLOBALS['q_config'] : array();
		$locales = isset( $config['locale'] ) && is_array( $config['locale'] ) ? $config['locale'] : array();
		$locale  = '';
		if ( isset( $locales[ $code ] ) && is_string( $locales[ $code ] ) ) {
			$locale = $locales[ $code ];
		} elseif ( isset( $locales[ strtolower( $code ) ] ) && is_string( $locales[ strtolower( $code ) ] ) ) {
			$locale = $locales[ strtolower( $code ) ];
		}
		$locale = strtolower( str_replace( '_', '-', $locale ) );

		// Chinese locales name the region, FAZ names the script.
		$aliases = array(
			'zh-cn' => 'zh-hans',
			'zh-sg' => 'zh-hans',
			'zh-tw' => 'zh-hant',
			'zh-hk' => 'zh-hant',
		);

		$candidates = array();
		if ( '' !== $locale ) {
			$candidates[] = isset( $aliases[ $locale ] ) ? $aliases[ $locale ] : $locale;
		}
		$candidates[] = strtolower( $code );
		if ( '' !== $locale ) {
			$parts        = explode( '-', $locale );
			$candidates[] = $parts[0];
		}

		$selected = faz_selected_languages();
		$map      = faz_get_lang_map();
		foreach ( $candidates as $candidate ) {
			$candidate = isset( $map[ $candidate ] ) ? $map[ $candidate ] : $candidate;
			if ( in_array( $candidate, $selected, true ) ) {
				return $candidate;
			}
		}
		return strtolower( $code );
	}
}

if ( ! function_exists( 'faz_qtranslate_current_language' ) ) {

	/**
	 * The visitor's qTranslate language, as a FAZ code.
	 *
	 * @return string Empty string when qTranslate has no language yet.
	 */
	function faz_qtranslate_current_language() {
		return faz_qtranslate_map_language( faz_qtranslate_raw_language() );
	}
}

if ( ! function_exists( 'faz_wpml_language_in_url' ) ) {

	/**
	 * Whether WPML is active AND encodes the language in the URL — a different
	 * directory per language (/it/, /en/) or a different domain per language.
	 *
	 * In those two negotiation modes the language is a stable, URL-keyed signal
	 * (exactly like Polylang), so a URL-keyed page/CDN cache stores one entry
	 * per language and resolving the WPML language is cache-safe EVEN under
	 * Cache Compatibility Mode — the rendered HTML still varies only by URL,
	 * never by visitor. This lets a WPML + directory/domain site keep both
	 * Cache Compatibility Mode and a per-language banner.
	 *
	 * The remaining WPML mode — language name added as a URL parameter
	 * (?lang=xx) — is deliberately NOT treated as URL-safe: many full-page
	 * caches strip or ignore query strings, so the language would not reliably
	 * key the cache. It stays gated behind Cache Compatibility Mode and falls
	 * back to the site default.
	 *
	 * WPML `icl_sitepress_settings['language_negotiation_type']`:
	 *   1 = different languages in directories (/it/, /en/)
	 *   2 = a different domain per language
	 *   3 = language name added as a URL parameter (?lang=it)
	 *
	 * @return bool
	 */
	function faz_wpml_language_in_url() {
		// WPML defines ICL_LANGUAGE_CODE; SitePress is its core class.
		if ( ! defined( 'ICL_LANGUAGE_CODE' ) && ! class_exists( 'SitePress' ) ) {
			return false;
		}

		// Prefer WPML's own settings filter; fall back to the raw option so
		// the check still works if the filter isn't registered yet.
		$negotiation = apply_filters( 'wpml_setting', null, 'language_negotiation_type' );
		if ( null === $negotiation ) {
			$settings    = get_option( 'icl_sitepress_settings' );
			$negotiation = ( is_array( $settings ) && isset( $settings['language_negotiation_type'] ) )
				? $settings['language_negotiation_type']
				: 0;
		}

		return in_array( (int) $negotiation, array( 1, 2 ), true );
	}
}

if ( ! function_exists( 'faz_trp_language_in_url' ) ) {

	/**
	 * Whether TranslatePress is active. TranslatePress ALWAYS encodes the
	 * language in the URL: non-default languages live in a subdirectory
	 * (/de/, /fr/) and $TRP_LANGUAGE is derived from that URL by its
	 * URL-converter — there is no cookie/parameter negotiation mode. So, exactly
	 * like Polylang, each language is a distinct URL and a URL-keyed page/CDN
	 * cache stores one entry per language; resolving the TranslatePress language
	 * is therefore cache-safe even under Cache Compatibility Mode.
	 *
	 * (Verified against translatepress-multilingual's class-url-converter.php,
	 * which unconditionally adds the language to the home URL.)
	 *
	 * @return bool
	 */
	function faz_trp_language_in_url() {
		return defined( 'TRP_PLUGIN_VERSION' ) || class_exists( 'TRP_Translate_Press' );
	}
}

if ( ! function_exists( 'faz_weglot_language_in_url' ) ) {

	/**
	 * Whether Weglot is active. Weglot resolves the current language from the
	 * request URL — a language subdirectory (/fr/, /de/), or a subdomain on paid
	 * plans — through its Request_Url_Service, never from a cookie. Each language
	 * is thus URL-keyed and cache-safe even under Cache Compatibility Mode, just
	 * like Polylang and TranslatePress.
	 *
	 * (Verified against weglot/weglot-functions.php ::weglot_get_current_language(),
	 * which delegates to Request_Url_Service_Weglot::get_current_language().)
	 *
	 * @return bool
	 */
	function faz_weglot_language_in_url() {
		return defined( 'WEGLOT_VERSION' ) || function_exists( 'weglot_get_current_language' );
	}
}

if ( ! function_exists( 'faz_current_language' ) ) {
	/**
	 * Returns the current language code of the site.
	 *
	 * IMPORTANT: this function is cache-safe. When no URL-based multilingual
	 * plugin is active (WPML, Polylang, TranslatePress, Weglot, the qTranslate
	 * family), the function
	 * returns the site's default language rather than parsing the visitor's
	 * Accept-Language header. Accept-Language parsing on the server would
	 * contaminate full-page/CDN caches with the first visitor's language and
	 * serve it to everyone else (see GitHub issue #67).
	 *
	 * Browser-based language detection still happens, but client-side in
	 * script.js using `navigator.languages`. The JS reads
	 * `_fazStore._availableLanguages` and `_fazStore._browserDetect`, performs
	 * the match, and — if the detected language differs from the cacheable one
	 * the server picked — fetches the banner in the correct language through
	 * the REST API and swaps the DOM before the banner is shown.
	 *
	 * @return string
	 */
	function faz_current_language( $reset_cache = false ) {
		static $cached = null;
		if ( true === $reset_cache ) {
			$cached = null;
			return '';
		}
		if ( null !== $cached ) {
			return $cached;
		}
		$current_language = null;

		// Cache Compatibility Mode: the rendered HTML must be identical for
		// every anonymous visitor on a given URL. Polylang encodes the language
		// in the URL (a URL-keyed full-page cache distinguishes it correctly),
		// but TranslatePress ($TRP_LANGUAGE), Weglot, and WPML "No language in
		// URLs" mode can resolve language from request state. Reading those
		// values here would vary the cached banner store (language, category
		// names, GVL/TCF) across visitors sharing the same cached URL. Under
		// cache-compat we therefore consult only URL-stable sources and
		// otherwise fall back to the site default.
		//
		// This used to read the raw option, with a comment saying a procedural
		// helper had no access to Frontend::is_cache_compatibility_enabled().
		// That was the gap: the render seam stands the mode down while
		// jurisdiction routing is on and this one did not, so with routing
		// enabled and the flag saved the whole stack resolved per visitor while
		// the language alone stayed frozen on the site default. The predicate
		// now lives in a static the procedural helpers can reach, and the two
		// cannot drift apart again.
		//
		// It asks is_shared_cache_render(), not is_active(): while routing
		// pauses the mode on an install with no country source, the page is
		// still served from the shared cache (nothing varies by country, so
		// nothing vetoes it), and the language must stay pinned for exactly
		// the reason above. Only a page the routing veto keeps out of the cache
		// may resolve the language per visitor.
		$cache_compatibility = \FazCookie\Includes\Cache_Compatibility::is_shared_cache_render();

		if ( faz_i18n_is_multilingual() ) {
			// If the plugin used is Polylang.
			if ( function_exists( 'pll_current_language' ) ) {

				$current_language = pll_current_language();
				// If current_language is still empty, we have to get the default language.
				if ( empty( $current_language ) ) {
					$current_language = pll_default_language();
				}
			} elseif ( faz_trp_language_in_url() ) {
				// TranslatePress. It always encodes the language in the URL
				// (non-default languages in a subdirectory), so — exactly like
				// Polylang above — a URL-keyed cache stores one entry per language
				// and $TRP_LANGUAGE is safe to read even under Cache Compatibility
				// Mode. faz_trp_language_in_url() is true whenever TRP is active.
				global $TRP_LANGUAGE;
				if ( ! empty( $TRP_LANGUAGE ) ) {
					$current_language = substr( $TRP_LANGUAGE, 0, 2 );
				}
			} elseif ( faz_weglot_language_in_url() ) {
				// Weglot. Resolves the language from the request URL
				// (subdirectory/subdomain), never a cookie, so it is URL-keyed
				// and cache-safe even under Cache Compatibility Mode.
				$current_language = weglot_get_current_language();
			} elseif ( faz_qtranslate_active() ) {
				// qTranslate family. Its pre-path, pre-domain and per-domain
				// modes put the language in the URL, so — like WPML's
				// directory/domain modes — the language is read even under
				// Cache Compatibility Mode. Its query mode (?lang=xx), or a
				// ?lang= override on any URL, can carry a cookie- or
				// browser-negotiated language a shared cache would hand to
				// everyone: under cache-compat that falls back to the default,
				// exactly like WPML's parameter mode.
				if ( ! $cache_compatibility || faz_qtranslate_language_in_url() ) {
					$current_language = faz_qtranslate_current_language();
				}
			} elseif ( ! $cache_compatibility || faz_wpml_language_in_url() ) {
				// WPML. Normally skipped under cache-compat: WPML's
				// "language as a URL parameter" (and browser/cookie) negotiation
				// can resolve from visitor state, which would poison the shared
				// cached render — so it falls back to the site default.
				//
				// Exception: WPML's directory/domain modes encode the language
				// in the URL, so — exactly like Polylang above — a URL-keyed
				// cache stores one entry per language and resolving here stays
				// cache-safe even under Cache Compatibility Mode. faz_wpml_language_in_url()
				// gates that exception.
				$current_language = apply_filters( 'wpml_current_language', null );
			}

			// Fallback if neither WPML nor Polylang is used.
			if ( 'all' === $current_language || empty( $current_language ) ) {
				$current_language = faz_default_language();
			}
		} else {
			// No URL-based multilingual plugin — fall back to the site default
			// so that the rendered HTML stays cacheable. The browser-preferred
			// language is resolved client-side in script.js.
			//
			// Opt-in country→language fallback (1.14.0+): when the admin
			// has filtered `faz_use_country_language_fallback` to true,
			// derive the banner language from the visitor's detected
			// country before falling back to the site default. Lets
			// installs WITHOUT Polylang/WPML still serve country-localised
			// banner copy via multi-banner geo-routing — an Italian
			// visitor on a site with selected langs ["en","it"] sees the
			// `it` content even though the URL is /en/.
			$current_language = faz_default_language();
			// "Follow the page language" (#424): a site translated by a plugin
			// FAZ does not detect (URL-prefix languages such as /de/) renders
			// each page in its own locale. Read it here so the first render is
			// already in that language. Skipped under Cache Compatibility Mode,
			// where only URL-stable sources may be read and an unknown plugin's
			// locale could come from a cookie; script.js then reads the
			// rendered <html lang> and swaps the banner, which is cache-safe.
			$page_mode = 'page' === faz_language_detection_mode();
			if ( $page_mode && ! $cache_compatibility ) {
				$page_language = faz_page_language();
				if ( '' !== $page_language ) {
					$current_language = $page_language;
				}
			} elseif (
				! $page_mode
				&& ! $cache_compatibility
				&& class_exists( '\\FazCookie\\Includes\\Geolocation' )
				&& apply_filters( 'faz_use_country_language_fallback', false )
			) {
				$country = \FazCookie\Includes\Geolocation::get_visitor_country();
				if ( ! empty( $country ) ) {
					$selected = faz_selected_languages();
					// Issue #108: prefer the BCP-47 locale form when the
					// install actually has a regional-dialect translation
					// selected (es. `pt_BR` vs `pt_PT`). Falls back to the
					// language-only form when no regional variant is in
					// scope — preserves the pre-#108 behaviour on installs
					// that ship only `pt`.
					$country_locale = function_exists( 'faz_country_to_locale' ) ? faz_country_to_locale( $country ) : '';
					// Normalise WP-style locale (`pt_BR`) to the plugin-internal
					// hyphenated lowercase form (`pt-br`) — that's the shape
					// faz_selected_languages() returns. Without this the
					// regional-variant branch could never match (CodeRabbit
					// review, 1.14.2).
					if ( '' !== $country_locale ) {
						$country_locale = strtolower( str_replace( '_', '-', $country_locale ) );
					}
					if ( '' !== $country_locale && in_array( $country_locale, $selected, true ) ) {
						$current_language = $country_locale;
					} else {
						$country_lang = faz_country_to_language( $country );
						if ( ! empty( $country_lang ) && in_array( $country_lang, $selected, true ) ) {
							$current_language = $country_lang;
						}
					}
				}
			}
		}
		$map              = faz_get_lang_map();
		$current_language = isset( $map[ $current_language ] ) ? $map[ $current_language ] : $current_language;
		if ( in_array( $current_language, faz_selected_languages(), true ) === false ) {
			$current_language = faz_default_language();
		}
		$cached = apply_filters( 'faz_current_language', $current_language );
		return $cached;
	}
}

if ( ! function_exists( 'faz_country_to_language' ) ) {
	/**
	 * Map an ISO-3166 alpha-2 country code to its primary ISO-639-1 language
	 * code. Used by the opt-in country-based language fallback in
	 * `faz_current_language()` so installs without a URL-based multilingual
	 * plugin can still serve country-localised banner copy.
	 *
	 * The default map covers the regions the plugin's region presets list
	 * (EU / EEA, UK, US, Canada, Brazil, Switzerland, Japan, Australia) plus
	 * a handful of common destinations. Officially-multilingual countries
	 * (CH=de, CA=en, BE=nl, LU=fr, …) pick the most-spoken option; sites
	 * with a different default can override via the
	 * `faz_country_to_language` filter.
	 *
	 * @since 1.14.0
	 * @param string $country ISO-3166 alpha-2 country code.
	 * @return string ISO-639-1 language code, or '' when unmapped.
	 */
	function faz_country_to_language( $country ) {
		$country = is_string( $country ) ? strtoupper( trim( $country ) ) : '';
		if ( '' === $country ) {
			return '';
		}
		$map = array(
			// Italian
			'IT' => 'it', 'SM' => 'it', 'VA' => 'it',
			// German
			'DE' => 'de', 'AT' => 'de', 'LI' => 'de', 'CH' => 'de',
			// French
			// BE: Dutch (Vlaams) is the most-spoken language (~60%); French
			// (Wallonia, ~38%) and German (East Cantons, ~1%) are also
			// official. Override via the faz_country_to_language filter for
			// French- or German-primary Belgian sites.
			'FR' => 'fr', 'MC' => 'fr', 'BE' => 'nl', 'LU' => 'fr',
			// Spanish
			'ES' => 'es', 'MX' => 'es', 'AR' => 'es', 'CL' => 'es', 'CO' => 'es', 'PE' => 'es', 'VE' => 'es', 'UY' => 'es', 'PY' => 'es',
			// Portuguese
			'PT' => 'pt', 'BR' => 'pt',
			// Dutch
			'NL' => 'nl',
			// Polish
			'PL' => 'pl',
			// Czech / Slovak
			'CZ' => 'cs', 'SK' => 'sk',
			// Hungarian
			'HU' => 'hu',
			// Romanian
			'RO' => 'ro',
			// Greek
			'GR' => 'el', 'CY' => 'el',
			// Scandinavian
			'SE' => 'sv', 'NO' => 'no', 'DK' => 'da', 'FI' => 'fi', 'IS' => 'is',
			// Baltic
			'EE' => 'et', 'LV' => 'lv', 'LT' => 'lt',
			// Slovenian / Croatian / Bulgarian / Maltese.
			//
			// MT stays 'mt' even though faz_country_to_locale('MT') returns
			// 'en_GB'. The two maps answer different questions and are NOT
			// required to agree:
			//   - this map returns a plugin BANNER-CONTENT language key, one of
			//     the codes the Languages screen offers (it lists 'Maltese' =>
			//     'mt'), so an admin who wrote Maltese banner copy gets it used;
			//   - faz_country_to_locale() returns a WordPress/multilingual-plugin
			//     LOCALE, and WordPress has no Maltese locale to return.
			// faz_current_language() tries the locale form first and this one
			// second, so the divergence is inert in practice: 'en_GB' normalises
			// to 'en-gb', which the Languages screen never offers (it has plain
			// 'en'), so the locale branch cannot match for MT and Maltese copy
			// still wins. Do not "align" them — mapping MT to 'en' here would
			// silently switch Maltese visitors to English banner content.
			'SI' => 'sl', 'HR' => 'hr', 'BG' => 'bg', 'MT' => 'mt',
			// Irish (English is also official)
			'IE' => 'en',
			// English-speaking
			'GB' => 'en', 'US' => 'en', 'CA' => 'en', 'AU' => 'en', 'NZ' => 'en', 'IN' => 'en', 'ZA' => 'en',
			// East Asia
			'JP' => 'ja', 'CN' => 'zh', 'TW' => 'zh', 'HK' => 'zh', 'KR' => 'ko',
			// Russian / Ukrainian / Turkish / Arabic
			'RU' => 'ru', 'UA' => 'uk', 'TR' => 'tr',
			'SA' => 'ar', 'AE' => 'ar', 'EG' => 'ar',
		);
		/**
		 * Filter the country→language map.
		 *
		 * Override for installs whose audience does not match the default
		 * mapping (e.g. a Swiss site whose audience is primarily French
		 * would return 'fr' for 'CH' instead of the default 'de').
		 *
		 * @since 1.14.0
		 * @param array  $map     Country code → language code map.
		 * @param string $country The country code being resolved.
		 */
		$map = (array) apply_filters( 'faz_country_to_language_map', $map, $country );
		$lang = isset( $map[ $country ] ) ? (string) $map[ $country ] : '';
		/**
		 * Filter the resolved language for a specific country.
		 *
		 * Lets callers override individual mappings without re-declaring
		 * the full map.
		 *
		 * @since 1.14.0
		 * @param string $lang    Resolved language code, '' when unmapped.
		 * @param string $country The country code being resolved.
		 */
		return (string) apply_filters( 'faz_country_to_language', $lang, $country );
	}
}

if ( ! function_exists( 'faz_country_to_locale' ) ) {
	/**
	 * Map an ISO-3166 alpha-2 country code to a BCP-47 / WordPress locale
	 * (e.g. `pt_BR`, `zh_TW`, `en_US`) — the regional-dialect-aware
	 * counterpart of {@see faz_country_to_language()}.
	 *
	 * Why this exists (issue #108): the bare ISO-639-1 form
	 * (\`pt\`, \`zh\`, \`es\`) cannot distinguish between Brazilian and
	 * European Portuguese, Mainland and Traditional Chinese, Mexican and
	 * Castilian Spanish, etc. Multilingual plugins (Polylang, WPML,
	 * TranslatePress, Weglot) match against full WP-style locales, so a
	 * Brazilian visitor on a site that ships both pt_BR and pt_PT would
	 * otherwise fall through to whichever the plugin defaults to.
	 *
	 * The default table covers the regional variants the multilingual
	 * ecosystem actually distinguishes. Officially-multilingual
	 * countries follow the same most-spoken pick used by
	 * faz_country_to_language(). Override per-country via
	 * `faz_country_to_locale` (single value) or `faz_country_to_locale_map`
	 * (full table). Compatible with ClassicPress 1.x — pure data + filters.
	 *
	 * @since 1.14.0
	 * @param string $country ISO-3166 alpha-2 country code.
	 * @return string Underscored WP-style locale (e.g. `pt_BR`), or '' when unmapped.
	 */
	function faz_country_to_locale( $country ) {
		$country = is_string( $country ) ? strtoupper( trim( $country ) ) : '';
		if ( '' === $country ) {
			return '';
		}
		$map = array(
			// Portuguese — Brazilian vs European
			'PT' => 'pt_PT', 'BR' => 'pt_BR',
			// Spanish — Spain / Mexico / South America (most ship es_MX as
			// the Latin-American baseline, hence the shared mapping).
			'ES' => 'es_ES', 'MX' => 'es_MX', 'AR' => 'es_AR',
			'CL' => 'es_CL', 'CO' => 'es_CO', 'PE' => 'es_PE',
			'VE' => 'es_VE', 'UY' => 'es_UY',
			// Paraguay has no es_PY in WordPress (the thirteen Spanish locales
			// are es_AR CL CO CR DO EC ES GT MX PE PR UY VE), so the old es_PY
			// resolved to nothing and a Paraguayan visitor fell back to ENGLISH
			// — the opposite of the intent. es_MX is this block's own stated
			// Latin-American baseline, so use it rather than inventing a locale.
			'PY' => 'es_MX',
			// English — preserve regional spelling/locale conventions.
			'GB' => 'en_GB', 'US' => 'en_US', 'CA' => 'en_CA',
			'AU' => 'en_AU', 'NZ' => 'en_NZ',
			// WordPress ships only en_AU, en_CA, en_GB, en_NZ, en_US and en_ZA.
			// en_IN and en_IE never existed, so both fell through to en_US and
			// silently lost the British spelling this block exists to preserve;
			// en_GB is the closest locale that actually resolves for each.
			'IN' => 'en_GB', 'IE' => 'en_GB',
			'ZA' => 'en_ZA',
			// French — France / Monaco / Luxembourg.
			// (Canada returns 'en_CA' from this map; sites targeting
			// Quebec-French audiences should override via the
			// `faz_country_to_locale` filter to return 'fr_CA' for CA —
			// the 2-letter input contract makes a synthetic CA_FR key
			// here unreachable. F012 fix.)
			'FR' => 'fr_FR', 'MC' => 'fr_FR', 'LU' => 'fr_FR',
			// German — Germany / Austria / Switzerland
			'DE' => 'de_DE', 'AT' => 'de_AT', 'CH' => 'de_CH', 'LI' => 'de_DE',
			// Italian
			'IT' => 'it_IT', 'SM' => 'it_IT', 'VA' => 'it_IT',
			// Dutch / Flemish
			'NL' => 'nl_NL', 'BE' => 'nl_BE',
			// Chinese — Mainland / Taiwan / Hong Kong
			'CN' => 'zh_CN', 'TW' => 'zh_TW', 'HK' => 'zh_HK',
			// East Asia + others — most have a single canonical locale.
			'JP' => 'ja', 'KR' => 'ko_KR',
			'RU' => 'ru_RU', 'UA' => 'uk', 'TR' => 'tr_TR',
			'PL' => 'pl_PL', 'CZ' => 'cs_CZ', 'SK' => 'sk_SK',
			'HU' => 'hu_HU', 'RO' => 'ro_RO',
			'GR' => 'el', 'CY' => 'el',
			'SE' => 'sv_SE', 'NO' => 'nb_NO', 'DK' => 'da_DK',
			'FI' => 'fi', 'IS' => 'is_IS',
			'EE' => 'et', 'LV' => 'lv', 'LT' => 'lt_LT',
			// MT is NOT a typo and NOT part of the code-shortening above:
			// WordPress ships no Maltese locale at all (the translate.w.org
			// locale list has no `mt*` entry), so `mt_MT` would be a locale
			// nothing can ever resolve. English is co-official in Malta, hence
			// en_GB. Note this deliberately DIVERGES from
			// faz_country_to_language('MT') === 'mt' — see the comment there.
			'SI' => 'sl_SI', 'HR' => 'hr', 'BG' => 'bg_BG', 'MT' => 'en_GB',
			// Arabic — most-deployed locale per country.
			'SA' => 'ar', 'AE' => 'ar', 'EG' => 'ar',
		);
		/**
		 * Filter the country→locale map (full table override).
		 *
		 * @since 1.14.0
		 * @param array  $map     Country code → WP locale map.
		 * @param string $country The country code being resolved.
		 */
		$map    = (array) apply_filters( 'faz_country_to_locale_map', $map, $country );
		$locale = isset( $map[ $country ] ) ? (string) $map[ $country ] : '';
		/**
		 * Filter the resolved locale for a specific country (single override).
		 *
		 * Lets callers override individual mappings without re-declaring
		 * the full map — e.g. flip BE from Flemish (nl_BE) to French (fr_BE)
		 * for a Wallonian audience.
		 *
		 * @since 1.14.0
		 * @param string $locale  Resolved WP locale, '' when unmapped.
		 * @param string $country The country code being resolved.
		 */
		return (string) apply_filters( 'faz_country_to_locale', $locale, $country );
	}
}

if ( ! function_exists( 'faz_browser_detect_enabled' ) ) {
	/**
	 * Whether the client-side JS should perform browser-language detection.
	 *
	 * Returns true when no URL-based multilingual plugin is active AND the
	 * admin has selected at least two languages. When this is true,
	 * `_fazStore._browserDetect` is exposed to the frontend and script.js
	 * reads `navigator.languages`, matches against the selected languages,
	 * and fetches the banner in the matching language if it differs from the
	 * server-rendered (cacheable) default.
	 *
	 * In "follow the page language" mode (faz_language_detection_mode() ===
	 * 'page', #424) the same client-side path reads the page's `<html lang>`
	 * instead of `navigator.languages`.
	 *
	 * Site owners with aggressive CDN configurations can short-circuit
	 * detection entirely by returning true from the
	 * `faz_disable_browser_language_detection` filter: the banner then keeps
	 * the language the server rendered.
	 *
	 * @return bool
	 */
	function faz_browser_detect_enabled() {
		if ( faz_i18n_is_multilingual() ) {
			return false;
		}
		if ( count( faz_selected_languages() ) < 2 ) {
			return false;
		}
		/**
		 * Filter to disable client-side browser-language detection.
		 *
		 * Returning true forces the banner to always use the default language.
		 *
		 * @param bool $disabled Defaults to false (detection enabled).
		 */
		if ( true === apply_filters( 'faz_disable_browser_language_detection', false ) ) {
			return false;
		}
		return true;
	}
}

if ( ! function_exists( 'faz_language_detection_mode' ) ) {
	/**
	 * Where the banner language comes from when no supported multilingual
	 * plugin (WPML, Polylang, TranslatePress, Weglot, qTranslate) is active.
	 *
	 *  - 'browser' (default): the visitor's browser languages
	 *    (navigator.languages, resolved client-side in script.js).
	 *  - 'page': the language of the page itself, i.e. its `<html lang>`.
	 *    For sites translated by a plugin FAZ does not detect, which serves
	 *    each language under its own URL (#424). The privacy-policy link,
	 *    stored per language, follows along.
	 *
	 * Set under Languages → "Banner language", or with the
	 * `faz_language_detection_mode` filter.
	 *
	 * @since 1.42.0
	 * @return string 'browser' or 'page'.
	 */
	function faz_language_detection_mode() {
		$settings = get_option( 'faz_settings' );
		$mode     = ( isset( $settings['languages']['language_detection'] ) && is_string( $settings['languages']['language_detection'] ) )
			? $settings['languages']['language_detection']
			: 'browser';
		/**
		 * Filter where the banner language comes from.
		 *
		 * @since 1.42.0
		 * @param string $mode 'browser' or 'page'.
		 */
		$mode = apply_filters( 'faz_language_detection_mode', $mode );
		return 'page' === $mode ? 'page' : 'browser';
	}
}

if ( ! function_exists( 'faz_match_selected_language' ) ) {
	/**
	 * The selected FAZ language that a language tag or locale stands for.
	 *
	 * Accepts `de`, `de-DE`, `de_DE`, `pt-BR`…: the exact form is tried
	 * first (so `pt-br` wins when selected), then ever shorter prefixes, as in
	 * the RFC 4647 lookup: `pt-BR-x-site` tries `pt-br` before `pt`. A prefix
	 * ending in a singleton (`pt-br-x`) is skipped, since a singleton only
	 * introduces the extension or private-use subtags after it. Same rules as
	 * _fazMatchLanguage() in script.js, so server and client agree.
	 *
	 * @since 1.42.0
	 * @param string $code Language tag or WordPress locale.
	 * @return string Selected language code, '' when none matches.
	 */
	function faz_match_selected_language( $code ) {
		$code = is_string( $code ) ? strtolower( str_replace( '_', '-', trim( $code ) ) ) : '';
		if ( '' === $code ) {
			return '';
		}
		$selected = faz_selected_languages();
		$map      = faz_get_lang_map();
		$parts    = explode( '-', $code );
		while ( ! empty( $parts ) ) {
			if ( 1 === strlen( end( $parts ) ) && count( $parts ) > 1 ) {
				array_pop( $parts );
				continue;
			}
			$candidate = implode( '-', $parts );
			$candidate = isset( $map[ $candidate ] ) ? $map[ $candidate ] : $candidate;
			if ( in_array( $candidate, $selected, true ) ) {
				return $candidate;
			}
			array_pop( $parts );
		}
		return '';
	}
}

if ( ! function_exists( 'faz_page_language' ) ) {
	/**
	 * The selected FAZ language of the page being rendered, from the value
	 * WordPress prints in `<html lang>` (get_bloginfo( 'language' ), i.e. the
	 * locale a translation plugin set for this URL).
	 *
	 * A plugin that rewrites `<html lang>` in the output instead of switching
	 * the locale is not seen here; script.js reads the rendered attribute and
	 * corrects the banner on those sites.
	 *
	 * @since 1.42.0
	 * @return string Selected language code, '' when the page language is not
	 *                one of the selected languages.
	 */
	function faz_page_language() {
		$tag = function_exists( 'get_bloginfo' ) ? (string) get_bloginfo( 'language' ) : '';
		/**
		 * Filter the page language tag FAZ matches against the selected
		 * languages in "follow the page language" mode.
		 *
		 * @since 1.42.0
		 * @param string $tag Language tag, e.g. `de-DE`.
		 */
		$tag = (string) apply_filters( 'faz_page_language', $tag );
		return faz_match_selected_language( $tag );
	}
}

if ( ! function_exists( 'faz_get_lang_map' ) ) {
	/**
	 * Returns the current language code of the site
	 *
	 * @return string
	 */
	function faz_get_lang_map() {
		// Region-named tags for the catalogue's script-named Chinese codes:
		// WordPress prints `zh-CN` / `zh-TW` in <html lang> and browsers send
		// them in Accept-Language, while the catalogue offers `zh-hans` /
		// `zh-hant`. Shared with script.js through _languageMap.
		$map = array(
			'pt-pt' => 'pt',
			'zh-cn' => 'zh-hans',
			'zh-sg' => 'zh-hans',
			'zh-tw' => 'zh-hant',
			'zh-hk' => 'zh-hant',
		);

		return apply_filters( 'faz_language_map', $map );
	}
}

if ( ! function_exists( 'faz_detect_browser_language' ) ) {
	/**
	 * Detect visitor's preferred language from the Accept-Language header.
	 * Returns a language code from faz_selected_languages() if matched,
	 * otherwise returns the default language.
	 *
	 * @return string
	 */
	function faz_detect_browser_language() {
		if ( empty( $_SERVER['HTTP_ACCEPT_LANGUAGE'] ) ) {
			return faz_default_language();
		}

		$selected = faz_selected_languages();
		if ( count( $selected ) <= 1 ) {
			return faz_default_language();
		}

		$accept = sanitize_text_field( wp_unslash( $_SERVER['HTTP_ACCEPT_LANGUAGE'] ) );
		$map    = faz_get_lang_map();

		// Parse Accept-Language: e.g. "it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7"
		$langs = array();
		foreach ( explode( ',', $accept ) as $part ) {
			$part = trim( $part );
			if ( empty( $part ) ) {
				continue;
			}
			$pieces = explode( ';', $part );
			$code   = strtolower( trim( $pieces[0] ) );
			$q      = 1.0;
			if ( isset( $pieces[1] ) && preg_match( '/q\s*=\s*([\d.]+)/', $pieces[1], $m ) ) {
				$q = (float) $m[1];
			}
			$langs[ $code ] = $q;
		}
		arsort( $langs );

		foreach ( $langs as $code => $q ) {
			// Apply language map normalization.
			$normalized = isset( $map[ $code ] ) ? $map[ $code ] : $code;

			// Exact match (e.g. "pt-br").
			if ( in_array( $normalized, $selected, true ) ) {
				return $normalized;
			}

			// Try base language (e.g. "it-IT" → "it").
			$base = substr( $code, 0, 2 );
			$base = isset( $map[ $base ] ) ? $map[ $base ] : $base;
			if ( in_array( $base, $selected, true ) ) {
				return $base;
			}
		}

		return faz_default_language();
	}
}

if ( ! function_exists( 'faz_i18n_default_language' ) ) {
	/**
	 * Returns the current language code of the site
	 *
	 * @return string
	 */
	function faz_i18n_default_language() {
		if ( faz_i18n_is_multilingual() ) {
			if ( function_exists( 'pll_default_language' ) ) {
				$default = pll_default_language();
			} elseif ( faz_qtranslate_active() && ! faz_wpml_active() ) {
				$config  = faz_qtranslate_config();
				$default = null !== $config ? faz_qtranslate_map_language( $config['default_language'] ) : faz_default_language();
			} else {
				$null    = null;
				$default = apply_filters( 'wpml_default_language', $null );
			}
		} else {
			$default = faz_default_language();
		}
		return $default;
	}
}
if ( ! function_exists( 'faz_i18n_term_by_language' ) ) {
	/**
	 * Returns the current language code of the site
	 *
	 * @param integer $term_id Original term id.
	 * @param string  $language Language code.
	 * @return object
	 */
	function faz_i18n_term_by_language( $term_id, $language ) {
		$term = false;
		if ( faz_i18n_is_multilingual() ) {
			if ( function_exists( 'pll_get_term_translations' ) ) {
				$terms = pll_get_term_translations( $term_id );
				if ( isset( $terms[ $language ] ) ) {
					$original_term_id = $terms[ $language ];
					$term             = get_term_by( 'id', $original_term_id, 'cookielawinfo-category' );
				}
			} else {
				if ( function_exists( 'icl_object_id' ) ) {
					global $sitepress;
					if ( $sitepress ) {
						if ( version_compare( ICL_SITEPRESS_VERSION, '3.2.0' ) >= 0 ) {
							$original_term_id = apply_filters( 'wpml_object_id', $term_id, 'category', true, $language );
						} else {
							$original_term_id = icl_object_id( $term_id, 'category', true, $language );
						}
						remove_filter( 'get_term', array( $sitepress, 'get_term_adjust_id' ), 1 );
						$term = get_term_by( 'id', $original_term_id, 'cookielawinfo-category' );
						add_filter( 'get_term', array( $sitepress, 'get_term_adjust_id' ), 1, 1 );
					}
				}
			}
		}
		return $term;
	}
}

if ( ! function_exists( 'faz_i18n_post_by_language' ) ) {
	/**
	 * Returns the current language code of the site
	 *
	 * @param integer $post_id Original post id.
	 * @param string  $language Language code.
	 * @return object|false
	 */
	function faz_i18n_post_by_language( $post_id, $language ) {
		$post = false;
		if ( faz_i18n_is_multilingual() ) {
			if ( function_exists( 'pll_get_post_translations' ) ) {
				$posts = pll_get_post_translations( $post_id );
				if ( isset( $posts[ $language ] ) ) {
					$original_post_id = $posts[ $language ];
					$post             = get_post( $original_post_id );
				}
			} else {
				if ( function_exists( 'icl_object_id' ) ) {
					$type = apply_filters( 'wpml_element_type', get_post_type( $post_id ) );
					$trid = apply_filters( 'wpml_element_trid', false, $post_id, $type );

					$translations = apply_filters( 'wpml_get_element_translations', array(), $trid, $type );
					if ( isset( $translations[ $language ] ) ) {
						$original_post_id = isset( $translations[ $language ]->element_id ) ? $translations[ $language ]->element_id : false;
						if ( $original_post_id ) {
							$post = get_post( $original_post_id );
						}
					}
				}
			}
		}
		return $post;
	}
}

if ( ! function_exists( 'faz_wpml_active' ) ) {
	function faz_wpml_active() {
		return class_exists( 'SitePress' );
	}
}

if ( ! function_exists( 'faz_i18n_selected_languages' ) ) {
	function faz_i18n_selected_languages() {
		$languages = array( faz_i18n_default_language() );
		if ( faz_i18n_is_multilingual() ) {
			if ( faz_wpml_active() ) {
				return faz_i18n_wpml_languages();
			} elseif ( ! function_exists( 'pll_languages_list' ) && faz_qtranslate_active() ) {
				$config = faz_qtranslate_config();
				if ( null === $config ) {
					return $languages;
				}
				$mapped = array();
				foreach ( $config['enabled_languages'] as $code ) {
					$mapped[] = faz_qtranslate_map_language( $code );
				}
				return array_values( array_unique( array_filter( $mapped ) ) );
			} else {
				return faz_i18n_pll_languages();
			}
		}
		return $languages;
	}
}

if ( ! function_exists( 'faz_i18n_pll_languages' ) ) {
	function faz_i18n_pll_languages() {
		$languages = array();
		if ( function_exists( 'pll_languages_list' ) ) {
			$configured = pll_languages_list();
			if ( empty( $configured ) ) {
				return $languages;
			}
			foreach ( $configured as $language ) {
				$languages[] = $language;
			}
		}
		return $languages;
	}
}
if ( ! function_exists( 'faz_i18n_wpml_languages' ) ) {
	function faz_i18n_wpml_languages() {
		$languages  = array();
		$configured = apply_filters( 'wpml_active_languages', null );
		if ( empty( $configured ) ) {
			return $languages;
		}
		foreach ( $configured as $key => $language ) {
			$languages[] = $key;
		}
		return $languages;
	}
}

if ( ! function_exists( 'faz_i18n_translate_string' ) ) {
	function faz_i18n_translate_string( $string, $key, $language, $context = 'CookieLawInfo-0.9' ) {
		if ( function_exists( 'pll_translate_string' ) ) {
			return pll_translate_string( $string, $language );
		} else {
			return apply_filters( 'wpml_translate_single_string', $string, "admin_texts_{$context}", "[{$context}]" . $key, $language );
		}
	}
}

if ( ! function_exists( 'faz_i18n_term_language' ) ) {
	function faz_i18n_term_language( $term ) {
		$language = faz_i18n_default_language();
		if ( faz_i18n_is_multilingual() ) {
			if ( function_exists( 'pll_get_term_language' ) ) {
				$language = pll_get_term_language( $term );
			}
		}
		return $language;
	}
}

if ( ! function_exists( 'faz_wp_locale' ) ) {
	/**
	 * Map a plugin language code (e.g. "de", "pt-br") to a WordPress locale
	 * (e.g. "de_DE", "pt_BR"). Falls back to the input when no mapping exists.
	 *
	 * Single source of truth used both by the REST banner endpoint and the
	 * initial server-side banner render. Without it the initial render would
	 * call `__( '...', 'faz-cookie-manager' )` against the WP-installed
	 * locale (e.g. en_US) even when the plugin's configured default is a
	 * different language — producing a cached banner template with English
	 * strings under a `[de]` cache key.
	 *
	 * Override via the `faz_wp_locale_from_language` filter.
	 *
	 * @param string $lang Plugin language code.
	 * @return string WordPress locale code.
	 */
	function faz_wp_locale( $lang ) {
		$map = array(
			'en'    => 'en_US',
			'it'    => 'it_IT',
			'de'    => 'de_DE',
			'fr'    => 'fr_FR',
			'es'    => 'es_ES',
			'pt'    => 'pt_PT',
			'pt-br' => 'pt_BR',
			'nl'    => 'nl_NL',
			'pl'    => 'pl_PL',
			'ru'    => 'ru_RU',
			'cs'    => 'cs_CZ',
			'sk'    => 'sk_SK',
			'hu'    => 'hu_HU',
			'ro'    => 'ro_RO',
			'bg'    => 'bg_BG',
			'hr'    => 'hr',
			'el'    => 'el',
			'tr'    => 'tr_TR',
			'sv'    => 'sv_SE',
			'no'    => 'nb_NO',
			'da'    => 'da_DK',
			'fi'    => 'fi',
			'zh'    => 'zh_CN',
			'ja'    => 'ja',
			'ko'    => 'ko_KR',
			'ar'    => 'ar',
			'he'    => 'he_IL',
			'uk'    => 'uk',
			'sr'    => 'sr_RS',
		);
		$locale = isset( $map[ $lang ] ) ? $map[ $lang ] : $lang;
		return apply_filters( 'faz_wp_locale_from_language', $locale, $lang );
	}
}

if ( ! defined( 'FAZ_TEMPLATE_GENERATION_OPTION' ) ) {
	// Not under the faz_banner_template prefix on purpose: the clear below
	// deletes every option with that prefix, and the bulky-option demotion in
	// the activator turns its autoload off.
	define( 'FAZ_TEMPLATE_GENERATION_OPTION', 'faz_template_cache_generation' );
}

if ( ! function_exists( 'faz_new_banner_template_generation' ) ) {
	/**
	 * A fresh, unique banner-template cache generation token.
	 *
	 * @return string
	 */
	function faz_new_banner_template_generation() {
		try {
			$random = bin2hex( random_bytes( 6 ) );
		} catch ( \Exception $e ) {
			$random = (string) mt_rand(); // phpcs:ignore WordPress.WP.AlternativeFunctions.rand_mt_rand -- fallback only when the CSPRNG is unavailable; uniqueness, not secrecy, is what matters.
		}
		return substr( md5( uniqid( '', true ) . $random ), 0, 16 );
	}
}

if ( ! function_exists( 'faz_banner_template_generation' ) ) {
	/**
	 * The current banner-template cache generation.
	 *
	 * Without $fresh this is the value the request has seen since it loaded
	 * its options (autoloaded, so read once at the start of the request): the
	 * generation a template built in this request belongs to. With $fresh it
	 * is read from the database, bypassing the request's option cache, to tell
	 * whether a clear has happened since.
	 *
	 * '' is the generation of an install that has never cleared the cache
	 * since this token was introduced, and of every slot stored before it, so
	 * the slots already saved stay valid until the first clear.
	 *
	 * @param bool $fresh Read the stored value, not the request's copy.
	 * @return string
	 */
	function faz_banner_template_generation( $fresh = false ) {
		global $wpdb;
		if ( $fresh && isset( $wpdb ) && is_object( $wpdb ) && isset( $wpdb->options ) ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- the point is to bypass the request's option cache.
			$value = $wpdb->get_var(
				$wpdb->prepare(
					"SELECT option_value FROM {$wpdb->options} WHERE option_name = %s LIMIT 1",
					FAZ_TEMPLATE_GENERATION_OPTION
				)
			);
			return is_string( $value ) ? $value : '';
		}
		$value = get_option( FAZ_TEMPLATE_GENERATION_OPTION, '' );
		return is_string( $value ) ? $value : '';
	}
}

if ( ! function_exists( 'faz_banner_template_generation_is_current' ) ) {
	/**
	 * Whether a template cache write built under $generation may still land.
	 *
	 * False once a clear has started a new generation: what the caller is
	 * about to write was read or built from the state before that clear.
	 *
	 * @param string $generation Generation the caller read its data under.
	 * @return bool
	 */
	function faz_banner_template_generation_is_current( $generation ) {
		return (string) $generation === faz_banner_template_generation( true );
	}
}

if ( ! function_exists( 'faz_clear_banner_template_cache' ) ) {
	/**
	 * Clear all banner template cache variants.
	 *
	 * Deletes the base option and any language-suffixed variants created by
	 * the faz_banner_template_cache_key filter (e.g. faz_banner_template_en,
	 * faz_banner_template_it). Used whenever the banner needs full regeneration.
	 *
	 * @return void
	 */
	function faz_clear_banner_template_cache() {
		global $wpdb;

		// Start a new cache generation BEFORE the rows go. A render that read
		// the banner (or the stored row) before this clear can still be running,
		// and its write would put the pre-save template back for every later
		// visitor: the layout signature does not cover colours, button texts or
		// category names, so nothing would reject it. Every slot carries the
		// generation it was built under and is served only while that is the
		// current one (Template::load()), so such a late write is ignored.
		// A random token, not a counter: two clears racing on a counter could
		// both write N+1, which a write built under N+1 elsewhere would match.
		update_option( FAZ_TEMPLATE_GENERATION_OPTION, faz_new_banner_template_generation(), true );

		// Delete the base option.
		delete_option( 'faz_banner_template' );

		// Delete any language-suffixed variants.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching
		$rows = $wpdb->get_col(
			$wpdb->prepare(
				"SELECT option_name FROM {$wpdb->options} WHERE option_name LIKE %s AND option_name != %s",
				$wpdb->esc_like( 'faz_banner_template_' ) . '%',
				'faz_banner_template'
			)
		);
		foreach ( $rows as $option_name ) {
			delete_option( $option_name );
		}
	}
}
