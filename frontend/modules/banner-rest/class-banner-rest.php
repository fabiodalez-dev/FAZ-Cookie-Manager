<?php
/**
 * Banner REST endpoint — per-language banner payload.
 *
 * Exposes a public GET /faz/v1/banner/(?P<lang>[a-z0-9-]+) endpoint that
 * returns the banner HTML, styles, shortcodes, categories, and i18n strings
 * resolved for a specific language. Used by the client-side browser-language
 * detection in script.js to swap the banner when the visitor's preferred
 * language differs from the server-rendered (cacheable) default.
 *
 * See GitHub issue #67 and includes/class-i18n-helpers.php for the
 * server-side rationale behind client-side language resolution.
 *
 * @package FazCookie\Frontend\Modules\Banner_Rest
 */

namespace FazCookie\Frontend\Modules\Banner_Rest;

use FazCookie\Admin\Modules\Banners\Includes\Controller as Banner_Controller;
use FazCookie\Admin\Modules\Banners\Includes\Template as Banner_Template;
use FazCookie\Frontend\Modules\Shortcodes\Shortcodes;
use FazCookie\Admin\Modules\Cookies\Includes\Category_Controller;
use FazCookie\Admin\Modules\Cookies\Includes\Cookie_Categories;
use FazCookie\Includes\Geolocation;
use FazCookie\Includes\Ab_Test;
use FazCookie\Frontend\Includes\Geo_Runtime;
use FazCookie\Frontend\Frontend;
use WP_REST_Request;
use WP_REST_Response;
use WP_Error;

if ( ! defined( 'ABSPATH' ) ) {
	exit; // Exit if accessed directly.
}

/**
 * Banner REST controller.
 *
 * @class    Banner_Rest
 * @package  FazCookie
 */
class Banner_Rest {

	/**
	 * Constructor — register the REST route.
	 */
	public function __construct() {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	/**
	 * Register the /faz/v1/banner/(lang) route.
	 *
	 * @return void
	 */
	public function register_routes() {
		// `permission_callback => __return_true` is intentional and required.
		// This endpoint serves the cached, language-localised consent banner
		// HTML/JSON to anonymous frontend visitors — they need it BEFORE they
		// can grant or deny consent, so any capability check would prevent
		// the banner from ever rendering for new visitors. The endpoint is
		// strictly read-only (GET), returns no PII, and the `lang` parameter
		// is doubly validated (sanitize_callback + validate_callback) against
		// a strict regex of lowercase ASCII / digits / dashes.
		register_rest_route(
			'faz/v1',
			'/banner/(?P<lang>[a-z0-9-]+)',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'get_banner' ),
				'permission_callback' => '__return_true',
				'args'                => array(
					'lang' => array(
						'type'              => 'string',
						'required'          => true,
						'sanitize_callback' => array( $this, 'sanitize_language' ),
						'validate_callback' => array( $this, 'validate_language' ),
					),
					'banner' => array(
						'type'              => 'string',
						'required'          => false,
						'sanitize_callback' => 'sanitize_title',
					),
				),
			)
		);
	}

	/**
	 * Sanitize the language path parameter to lowercase letters/digits/dashes only.
	 *
	 * @param string $value Raw value from the URL.
	 * @return string
	 */
	public function sanitize_language( $value ) {
		return strtolower( preg_replace( '/[^a-z0-9-]/i', '', (string) $value ) );
	}

	/**
	 * Validate that the requested language is part of the admin's selected set.
	 *
	 * @param string $value Sanitised language code.
	 * @return bool
	 */
	public function validate_language( $value ) {
		if ( ! function_exists( 'faz_selected_languages' ) ) {
			return false;
		}
		return in_array( $value, faz_selected_languages(), true );
	}

	/**
	 * Return the banner payload for the requested language.
	 *
	 * Response body:
	 *   {
	 *     language:   "it",
	 *     html:       "<div class=...",
	 *     styles:     ".faz-consent-container { ... }",
	 *     shortCodes: [{ key, content, tag, status, attributes }, ...],
	 *     categories: [{ slug, name, description, ... }, ...],
	 *     i18n:       { privacy_region_label: "...", ... }
	 *   }
	 *
	 * The template for the requested language is lazily generated on first
	 * request and cached in the `faz_banner_template` option, so subsequent
	 * fetches are served from a single DB read.
	 *
	 * @param WP_REST_Request $request The REST request.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_banner( WP_REST_Request $request ) {
		$lang = $request->get_param( 'lang' );

		// Validate again defensively (the args callback should have already
		// rejected invalid values).
		if ( empty( $lang ) || ! in_array( $lang, faz_selected_languages(), true ) ) {
			return new WP_Error(
				'faz_invalid_language',
				__( 'The requested language is not configured for this site.', 'faz-cookie-manager' ),
				array( 'status' => 404 )
			);
		}

		// Honour the site-wide kill switch. This route is public
		// (permission_callback __return_true) and registered unconditionally,
		// so without this check an install whose banner is switched off still
		// served the full banner HTML/CSS/categories to anyone who asked —
		// nothing legitimate calls it then (script.js is not enqueued), but a
		// setting must not be ignored by one of its code paths.
		$settings      = \FazCookie\Admin\Modules\Settings\Includes\Settings::get_instance();
		$banner_status = $settings->get( 'banner_control', 'status' );
		if ( false === $banner_status ) {
			return new WP_Error(
				'faz_banner_disabled',
				__( 'The cookie banner is disabled on this site.', 'faz-cookie-manager' ),
				array( 'status' => 404 )
			);
		}

		$controller = Banner_Controller::get_instance();
		$cache_compatibility = $this->is_cache_compatibility_enabled();
		$country    = $cache_compatibility ? '' : Geolocation::get_visitor_country();
		$banner     = $controller->get_active_banner_for_country( $country );

		// Runtime geo-routing parity with the initial render (load_banner):
		// when the resolved ruleset's model maps to a different law than the
		// country-selected banner, prefer the active banner carrying that law so
		// the language-swapped banner enforces the same model as the first paint.
		$needs_gdpr_rendition = false;
		$runtime_ruleset = $cache_compatibility ? null : Geo_Runtime::resolve_for_country( $country );
		if ( null !== $runtime_ruleset ) {
			$wanted_law  = Geo_Runtime::model_to_law( $runtime_ruleset );
			$current_law = ( $banner ) ? $banner->get_law() : '';
			if ( $wanted_law !== $current_law ) {
				$law_banner = $controller->get_active_banner_for_law( $wanted_law, $country );
				if ( $law_banner ) {
					$banner = $law_banner;
				} elseif ( 'gdpr' === $wanted_law && $banner ) {
					$needs_gdpr_rendition = true;
				}
			}
		}

		if ( ! $banner ) {
			return new WP_Error(
				'faz_no_banner',
				__( 'No active banner found.', 'faz-cookie-manager' ),
				array( 'status' => 404 )
			);
		}

		// A client-side language swap must keep the banner variant selected for
		// the current page. Otherwise an Italian REST fetch after an A/B choice
		// would silently replace variant B with the default banner A. Honour the
		// requested slug only when it is the already-routed banner or a currently
		// configured A/B peer with the same law/Do-Not-Sell model and geo scope.
		$requested_slug = sanitize_title( (string) $request->get_param( 'banner' ) );
		if ( '' !== $requested_slug && $requested_slug !== $banner->get_slug() ) {
			$requested_variant = $this->resolve_requested_variant( $requested_slug, $banner, $country, $controller );
			if ( $requested_variant ) {
				$banner = $requested_variant;
			}
		}

		// Match A/B peers by their stored law first, just as load_banner()
		// selects a variant before applying jurisdiction requirements. Comparing
		// a converted GDPR banner with stored CCPA peers would reject them all.
		if ( $needs_gdpr_rendition && ! $banner->apply_runtime_law_rendition( 'gdpr' ) ) {
			return new WP_Error(
				'faz_no_law_banner',
				__( 'No banner available for the resolved jurisdiction.', 'faz-cookie-manager' ),
				array( 'status' => 404 )
			);
		}

		if ( null !== $runtime_ruleset ) {
			$banner->set_settings(
				Geo_Runtime::apply_ui_requirements(
					$runtime_ruleset,
					$banner->get_settings(),
					\FazCookie\Includes\Withdrawal_Path::satisfies_revisit_requirement( $this->get_faz_settings() )
				)
			);
		}

		// Force the language context for downstream helpers. The static cache
		// inside faz_current_language() is reset so the added filter actually
		// influences subsequent calls within this request.
		$filter = static function () use ( $lang ) {
			return $lang;
		};
		add_filter( 'faz_current_language', $filter, 1 );
		faz_current_language( true ); // reset static cache.

		// Switch WordPress translations so __( '...', 'faz-cookie-manager' )
		// returns strings in the target language. Best-effort: if the locale
		// is not installed, WP falls back to en_US gracefully.
		$target_locale   = $this->language_to_wp_locale( $lang );
		$locale_switched = false;
		if ( function_exists( 'switch_to_locale' ) && $target_locale ) {
			$locale_switched = switch_to_locale( $target_locale );
		}

		$orig_banner_lang = $banner->get_language();
		$banner->set_language( $lang );

		// Build the banner-scoped, language-specific template, with the
		// transfer wording of the ruleset applied to this visitor.
		Shortcodes::set_applied_ruleset( $runtime_ruleset );
		$template = new Banner_Template( $banner, $lang );
		$html     = $template->get_html();
		$styles   = $template->get_styles();

		// Prepare shortcodes with a fresh instance bound to the language-
		// switched banner.
		$settings   = $banner->get_settings();
		$version_id = isset( $settings['settings']['versionID'] ) ? $settings['settings']['versionID'] : 'default';
		$shortcodes_instance = new Shortcodes( $banner, $version_id ); // registers add_shortcode with this instance.

		$short_codes = $this->build_shortcodes_payload( $banner, $shortcodes_instance );

		// Categories with names/descriptions resolved in the target language.
		// Pass the runtime ruleset so the language swap preserves the
		// jurisdiction-authoritative defaultConsent instead of resetting it to
		// the catalogue values (finding #4).
		$hidden_categories = array();
		$categories = $this->build_categories_payload( $lang, $runtime_ruleset, $hidden_categories );

		// Build the i18n payload BEFORE restoring the locale — otherwise
		// __( '...', 'faz-cookie-manager' ) would resolve against the
		// original locale and the REST response would mix languages.
		$i18n = $this->build_i18n_payload();

		// Restore original state before responding.
		$banner->set_language( $orig_banner_lang );
		remove_filter( 'faz_current_language', $filter, 1 );
		faz_current_language( true );
		if ( $locale_switched && function_exists( 'restore_previous_locale' ) ) {
			restore_previous_locale();
		}

		// activeLaw must always reflect the law of the banner actually being
		// returned. When the runtime flag is on, banner selection already
		// preferred the banner whose applicableLaw matches the ruleset model;
		// if no such banner exists the original is kept, and its real law must
		// be reported so the served HTML and the JS regime stay coherent (a
		// ruleset-model law on a mismatched banner would desync the two).
		$active_law = $banner->get_law();
		$banner_settings = $banner->get_settings();
		$configured_expiry = isset( $banner_settings['settings']['consentExpiry']['value'] )
			? absint( $banner_settings['settings']['consentExpiry']['value'] )
			: ( 'ccpa' === $active_law ? 365 : 180 );

		$payload = array(
			'language'         => $lang,
			'templateGeneration' => function_exists( 'faz_banner_template_generation' ) ? faz_banner_template_generation() : '',
			'bannerSlug'       => $banner->get_slug(),
			'activeLaw'        => $active_law,
			'bannerConfig'     => Frontend::prepare_banner_config( $banner ),
			'tags'             => Frontend::prepare_banner_tags( $banner ),
			'siteScopeBound'   => faz_consent_site_bound(),
			'scopeFingerprint' => faz_scope_fingerprint( $banner->get_slug(), $active_law ),
			'consentExpiry'    => Frontend::normalize_consent_expiry( $active_law, $configured_expiry ),
			'runtimeGeo'       => ( null !== $runtime_ruleset ),
			'gpcNoticeOnly'    => ! Geo_Runtime::allows_gpc_reconsent( $runtime_ruleset ),
			// The WP Consent API regime for the banner actually returned; the
			// client replaces the shell's `_wpConsentType` with it.
			'wpConsentType'    => Frontend::resolve_wp_consent_type( $runtime_ruleset, $cache_compatibility, $active_law ),
			// The cached markup keeps a server-verified scheme; behind a
			// TLS-terminating proxy it is upgraded per request, as the inline
			// render does.
			'html'             => Frontend::https_plugin_urls_for_request( $html ),
			'styles'           => Frontend::prepare_banner_styles( $styles ),
			'shortCodes'       => $short_codes,
			'hiddenCategories' => $hidden_categories,
			'categories'       => $categories,
			'i18n'             => $i18n,
			// Properties of the language, not of the consent configuration:
			// a swapped banner needs them whatever else it keeps (#424).
			'rtl'              => Frontend::is_rtl_language( $lang ),
		);
		$faz_settings = $this->get_faz_settings();
		if ( ! empty( $faz_settings['iab']['enabled'] )
			&& absint( isset( $faz_settings['iab']['cmp_id'] ) ? $faz_settings['iab']['cmp_id'] : 0 ) >= 2
			&& \FazCookie\Includes\Gvl::get_instance()->has_data() ) {
			$payload['iabPurposes'] = Frontend::iab_purpose_data( $lang );
		}

		$response = new WP_REST_Response( $payload, 200 );
		// The runtime ruleset varies the payload (defaultConsent, activeLaw,
		// banner) by the visitor's jurisdiction, so it must never be cached
		// across visitors — force no-store while the flag is on.
		if ( $this->is_country_dependent_output( $controller ) ) {
			// The shared veto set (private, no-store, the CDN-targeted and
			// Surrogate-Control spellings) — see Cache_Compatibility.
			foreach ( \FazCookie\Includes\Cache_Compatibility::NO_STORE_HEADERS as $name => $value ) {
				$response->header( $name, $value );
			}
			$response->header( 'X-FAZ-Jurisdiction', 'live' );
			if ( apply_filters( 'faz_trust_cf_ipcountry_header', false ) ) {
				$response->header( 'Vary', 'CF-IPCountry' );
			}
		} else {
			// Allow CDNs to cache per-language responses for a short TTL. The
			// payload is deterministic when the selected banner is not country-dependent.
			//
			// F111 fix (1.14.3): add Vary: CF-IPCountry when CF
			// integration is on so the CDN keys cache entries per
			// country. has_country_dependent_banners() can return a
			// stale-false during cache-epoch propagation delay (or
			// between admin sessions that touch country targeting and
			// the next request); without Vary the CDN could serve a
			// stale answer composed for one country to a visitor in
			// another for the full 5-minute TTL. With Vary, a
			// publisher who toggles country-dependent state mid-window
			// at worst gets per-country cache entries that all match
			// the same payload — at best gets isolation when a banner
			// becomes country-dependent. Cheap insurance.
			$response->header( 'Cache-Control', 'public, max-age=300' );
			if ( apply_filters( 'faz_trust_cf_ipcountry_header', false ) ) {
				$response->header( 'Vary', 'CF-IPCountry' );
			}
		}
		return $response;
	}

	/**
	 * Return the raw faz_settings option.
	 *
	 * @return array
	 */
	private function get_faz_settings() {
		$settings = get_option( 'faz_settings', array() );
		return is_array( $settings ) ? $settings : array();
	}

	/**
	 * Whether Cache Compatibility Mode is enabled.
	 *
	 * @return bool
	 */
	private function is_cache_compatibility_enabled() {
		// Shared predicate — see FazCookie\Includes\Cache_Compatibility.
		return \FazCookie\Includes\Cache_Compatibility::is_active( $this->get_faz_settings() );
	}

	/**
	 * Resolve an A/B variant requested by the language-swap client.
	 *
	 * @param string            $requested_slug Requested current-page slug.
	 * @param object            $default_banner Banner selected by legal routing.
	 * @param string            $country        Visitor country or empty string.
	 * @param Banner_Controller $controller     Banner controller.
	 * @return object|false
	 */
	private function resolve_requested_variant( $requested_slug, $default_banner, $country, $controller ) {
		if ( $this->is_cache_compatibility_enabled() ) {
			return false;
		}
		$settings = $this->get_faz_settings();
		$ab       = isset( $settings['banner_control']['ab_test'] ) && is_array( $settings['banner_control']['ab_test'] )
			? $settings['banner_control']['ab_test'] : array();
		$configured = isset( $ab['variants'] ) && is_array( $ab['variants'] ) ? $ab['variants'] : array();
		if ( empty( $ab['status'] ) || count( $configured ) < 2 ) {
			return false;
		}

		$valid          = $controller->filter_active_variant_slugs( $configured );
		// A/B model + geo eligibility share ONE implementation with the initial
		// server render (Frontend::maybe_apply_ab_test) via Ab_Test, so the first
		// paint and this REST language-swap can never resolve a different variant
		// (a legal-compliance requirement, not just consistency).
		$required_model = Ab_Test::experiment_model( $default_banner );
		$compatible     = array();
		foreach ( $valid as $slug ) {
			$candidate = $controller->get_active_banner_by_slug( $slug );
			if ( ! $candidate
				|| Ab_Test::experiment_model( $candidate ) !== $required_model
				|| ! Ab_Test::is_banner_geo_eligible( $candidate, $country ) ) {
				continue;
			}
			$compatible[ $slug ] = $candidate;
		}

		return count( $compatible ) >= 2 && isset( $compatible[ $requested_slug ] )
			? $compatible[ $requested_slug ]
			: false;
	}

	/**
	 * Whether this REST payload must bypass shared caches.
	 *
	 * @param Banner_Controller $controller Banner controller instance.
	 * @return bool
	 */
	private function is_country_dependent_output( $controller ) {
		$settings = $this->get_faz_settings();
		if ( $this->is_cache_compatibility_enabled() ) {
			return (bool) apply_filters( 'faz_country_dependent_banner_output', false, $settings );
		}
		return $controller->has_country_dependent_banners() || Geo_Runtime::is_enabled();
	}

	/**
	 * Build the `shortCodes` payload for the REST banner response.
	 *
	 * Must stay in sync with Frontend::prepare_shortcodes(): script.js looks
	 * up entries by `key` (faz_readmore, faz_show_desc, faz_category_toggle_
	 * label, faz_optout_option_title, …) and a partial list would leave some
	 * labels stuck in the server-default language after a swap.
	 *
	 * @param object     $banner              Active banner.
	 * @param Shortcodes $shortcodes_instance Fresh shortcodes instance.
	 * @return array
	 */
	protected function build_shortcodes_payload( $banner, Shortcodes $shortcodes_instance ) {
		// The Shortcodes class re-registers itself via add_shortcode inside
		// init() (called in its constructor), so do_shortcode('[faz_*]') will
		// now use the fresh instance.
		$settings   = $banner->get_settings();
		$configs    = ( isset( $settings['config'] ) && is_array( $settings['config'] ) ) ? $settings['config'] : array();
		$readmore   = faz_array_search( $configs, 'tag', 'readmore-button' );
		$attributes = array();
		if ( isset( $readmore['meta']['noFollow'] ) && true === $readmore['meta']['noFollow'] ) {
			$attributes['rel'] = 'nofollow';
		}
		if ( isset( $readmore['meta']['newTab'] ) && true === $readmore['meta']['newTab'] ) {
			$attributes['target'] = '_blank';
		}

		$simple_entry = static function ( $key, $tag = '' ) {
			return array(
				'key'        => $key,
				'content'    => do_shortcode( '[' . $key . ']' ),
				'tag'        => $tag,
				'status'     => true,
				'attributes' => array(),
			);
		};

		$codes = array(
			array(
				'key'        => 'faz_readmore',
				'content'    => do_shortcode( '[faz_readmore]' ),
				'tag'        => 'readmore-button',
				'status'     => isset( $readmore['status'] ) && true === $readmore['status'],
				'attributes' => $attributes,
			),
			$simple_entry( 'faz_show_desc', 'show-desc-button' ),
			$simple_entry( 'faz_hide_desc', 'hide-desc-button' ),
			$simple_entry( 'faz_optout_show_desc', 'optout-show-desc-button' ),
			$simple_entry( 'faz_optout_hide_desc', 'optout-hide-desc-button' ),
			$simple_entry( 'faz_category_toggle_label' ),
			$simple_entry( 'faz_enable_category_label' ),
			$simple_entry( 'faz_disable_category_label' ),
			$simple_entry( 'faz_video_placeholder' ),
			$simple_entry( 'faz_enable_optout_label' ),
			$simple_entry( 'faz_disable_optout_label' ),
			$simple_entry( 'faz_optout_toggle_label' ),
			$simple_entry( 'faz_optout_option_title' ),
			$simple_entry( 'faz_optout_close_label' ),
			$simple_entry( 'faz_preference_close_label' ),
		);

		unset( $shortcodes_instance ); // keep the variable referenced so lints do not complain.

		/**
		 * Filter the banner REST shortcodes payload.
		 *
		 * @param array  $codes  Shortcode entries.
		 * @param object $banner Active banner.
		 */
		return apply_filters( 'faz_banner_rest_shortcodes', $codes, $banner );
	}

	/**
	 * Build the `categories` payload for the requested language.
	 *
	 * Mirrors Frontend::get_cookie_groups() but parametrised on $lang so the
	 * REST response matches what the client would have rendered on a fresh
	 * request in that language.
	 *
	 * @param string     $lang    Language code.
	 * @param array|null $ruleset Resolved runtime ruleset, or null for catalogue.
	 * @param array      $hidden_categories Resource consent metadata for hidden categories.
	 * @return array
	 */
	protected function build_categories_payload( $lang, $ruleset = null, &$hidden_categories = array() ) {
		$hidden_categories = array();
		$categories = Category_Controller::get_instance()->get_items();
		$out        = array();
		if ( empty( $categories ) || ! is_array( $categories ) ) {
			return $out;
		}
		foreach ( $categories as $category_data ) {
			if ( ! is_object( $category_data ) ) {
				continue;
			}
			$category = new Cookie_Categories( $category_data );
			$slug = $category->get_slug();
			if ( 'wordpress-internal' === $slug ) {
				continue;
			}
			if ( false === $category->get_visibility() ) {
				if ( 'necessary' !== $slug ) {
					$hidden_categories[] = Frontend::hidden_cookie_group( $category, $ruleset );
				}
				continue;
			}

			$out[] = array(
				'id'             => $category->get_id(),
				'name'           => $category->get_name( $lang ),
				'slug'           => $slug,
				'description'    => $category->get_description( $lang ),
				'isNecessary'    => 'necessary' === $slug,
				// SOLD or SHARED → subject to the combined CPRA opt-out. The
				// always-exempt `necessary` category is never opt-out-able,
				// regardless of its stored flags (kept in sync with defaultConsent.ccpa).
				'ccpaDoNotSell'  => 'necessary' !== $slug && ( $category->get_sell_personal_data() || $category->get_share_personal_data() ),
				'cookies'        => $this->build_category_cookies_payload( $category->get_cookies() ),
				'active'         => true,
				'defaultConsent' => Geo_Runtime::default_consent(
					$ruleset,
					$slug,
					(bool) $category->get_prior_consent(),
					(bool) $category->get_sell_personal_data(),
					(bool) $category->get_share_personal_data()
				),
				'defaultFromRuleset' => Geo_Runtime::is_ruleset_default( $ruleset, $slug ),
				'requiresSeparateOptIn' => Geo_Runtime::requires_separate_optin( $ruleset, $slug ),
			);
		}
		/**
		 * Filter the banner REST categories payload.
		 *
		 * @param array  $out  Category entries.
		 * @param string $lang Language code.
		 */
		return apply_filters( 'faz_banner_rest_categories', $out, $lang );
	}

	/**
	 * Build the category cookie payload consumed by script.js.
	 *
	 * @param array $items Raw/prepared cookie rows.
	 * @return array
	 */
	protected function build_category_cookies_payload( $items ) {
		$cookies = array();
		foreach ( (array) $items as $item ) {
			if ( is_array( $item ) ) {
				$item = (object) $item;
			}
			if ( ! is_object( $item ) ) {
				continue;
			}
			$name = isset( $item->name ) ? (string) $item->name : '';
			$name = isset( $item->storage ) && 'cookie' !== $item->storage ? faz_sanitize_storage_key( $name ) : sanitize_text_field( $name );
			if ( \FazCookie\Frontend\Frontend::is_declaration_suppressed( $name ) ) {
				continue;
			}
			$cookies[] = array(
				'cookieID'    => $name,
				'neverDelete' => \FazCookie\Frontend\Frontend::is_wp_internal_cookie( $name ),
				'domain'      => isset( $item->domain ) ? sanitize_text_field( (string) $item->domain ) : '',
				'provider'    => isset( $item->url_pattern ) ? sanitize_text_field( (string) $item->url_pattern ) : '',
			);
		}
		return $cookies;
	}

	/**
	 * Build the `i18n` payload — the same WordPress strings Frontend
	 * exposes in `_fazStore._i18n`. When switch_to_locale has successfully
	 * swapped the translation, __() returns strings in the target language.
	 *
	 * @return array
	 */
	protected function build_i18n_payload() {
		$settings = $this->get_faz_settings();
		$age_min  = isset( $settings['age_gate']['min_age'] ) ? absint( $settings['age_gate']['min_age'] ) : 16;
		return array(
			'privacy_region_label'                => __( 'We value your privacy', 'faz-cookie-manager' ),
			'consent_id'                          => __( 'Consent ID', 'faz-cookie-manager' ),
			'consent_saved'                       => __( 'Your cookie preferences have been saved.', 'faz-cookie-manager' ),
			'optout_preferences_label'            => __( 'Opt-out Preferences', 'faz-cookie-manager' ),
			'customise_consent_preferences_label' => __( 'Customise Consent Preferences', 'faz-cookie-manager' ),
			'service_consent_label'               => __( 'Service consent', 'faz-cookie-manager' ),
			'cookies'                             => __( 'Cookies', 'faz-cookie-manager' ),
			'cookie_consent_label'                => __( 'Cookie consent', 'faz-cookie-manager' ),
			'vendor_consent_label'                => __( 'Vendor consent', 'faz-cookie-manager' ),
			'third_party_cookie_note'             => __( 'These cookies are set by the embedded service on its own domain and are controlled by allowing or blocking the embed above — they cannot be removed individually.', 'faz-cookie-manager' ),
			// Age gate (GDPR Art. 8) — sprintf'd for the swapped locale so the
			// client-side language swap keeps the localized age-confirmation
			// label instead of reverting to English.
			// translators: %d is the minimum digital age of consent.
			'age_confirm_label'                   => sprintf( __( 'I confirm I am at least %d years old', 'faz-cookie-manager' ), $age_min ),
			'age_confirm_error'                   => __( 'Please confirm you meet the minimum age to accept optional cookies.', 'faz-cookie-manager' ),
			// translators: %d is a number of seconds.
			'optout_autoclose_countdown'          => sprintf( __( 'Banner closes automatically in %d s...', 'faz-cookie-manager' ), 0 ),
			// translators: %s is a comma-separated list of cookie category names, filled in by script.js.
			'gpc_notice'                          => __( 'Your browser sends the Global Privacy Control signal, which asks websites not to sell or share your data. For this reason the cookies in these categories stay off even though you accepted: %s. You can still open most blocked content one item at a time, with its own button.', 'faz-cookie-manager' ),
			'gpc_notice_accept'                   => __( 'Turn them on anyway', 'faz-cookie-manager' ),
			'gpc_notice_close'                    => __( 'Close', 'faz-cookie-manager' ),
			// IAB TCF section of the preference centre, including the Right-to-Object
			// controls: a legal notice to the visitor, so translated like the rest.
			'iab_consent'                         => __( 'Consent', 'faz-cookie-manager' ),
			'iab_cookie_retention'                => __( 'Cookie retention', 'faz-cookie-manager' ),
			'iab_features'                        => __( 'Features', 'faz-cookie-manager' ),
			'iab_legitimate_interest'             => __( 'Legitimate Interest', 'faz-cookie-manager' ),
			'iab_legitimate_interest_note'        => __( 'Some vendors process your data on the basis of legitimate interest rather than consent. You have the right to object: switch a purpose off to object to that processing.', 'faz-cookie-manager' ),
			'iab_vendor_consent'                  => __( 'IAB Vendor Consent', 'faz-cookie-manager' ),
			'iab_vendor_legitimate_interest_label'=> __( 'Allow processing based on legitimate interest', 'faz-cookie-manager' ),
			// Category switch labels read by a11y.js. Carried here too so a
			// client-side language swap does not leave them in the server's
			// language next to a translated category name (#424).
			/* translators: {name} is replaced with the cookie category name (appears twice, do not translate {name}) */
			'a11y_checkbox_enabled'               => __( '{name} enabled, disable {name}', 'faz-cookie-manager' ),
			/* translators: {name} is replaced with the cookie category name (appears twice, do not translate {name}) */
			'a11y_checkbox_disabled'              => __( '{name} disabled, enable {name}', 'faz-cookie-manager' ),
		);
	}

	/**
	 * Convert a plugin language code (e.g. "it", "pt-br") to a WordPress locale
	 * (e.g. "it_IT", "pt_BR"). Thin wrapper over the shared `faz_wp_locale()`
	 * helper so both the REST endpoint and the initial server-side banner
	 * render resolve locales from a single source of truth.
	 *
	 * @param string $lang Plugin language code.
	 * @return string
	 */
	protected function language_to_wp_locale( $lang ) {
		return faz_wp_locale( $lang );
	}
}
