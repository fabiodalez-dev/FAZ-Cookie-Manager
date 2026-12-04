<?php
/**
 * Handles shortcodes used by the plugin.
 *
 * @link       https://fabiodalez.it/
 * @since      3.0.0
 *
 * @package    FazCookie\Includes
 */

namespace FazCookie\Frontend\Modules\Shortcodes;

use FazCookie\Admin\Modules\Cookies\Includes\Category_Controller;

if ( ! defined( 'ABSPATH' ) ) {
	exit; // Exit if accessed directly.
}

	/**
	 * Handles shortcodes
	 *
	 * @class       Shortcodes
	 * @version     3.0.0
	 * @package     FazCookie\Frontend\Modules\Shortcodes
	 */
class Shortcodes {

	/**
	 * Banner properties
	 *
	 * @var array
	 */
	protected $properties;

	/**
	 * Banner contents
	 *
	 * @var array
	 */
	protected $contents;

	/**
	 * Banner template
	 *
	 * @var array
	 */
	protected $template;

	/**
	 * Banner default language
	 *
	 * @var string
	 */
	protected $language = 'en';

	/**
	 * Shortcode data, loads based on versions.
	 *
	 * @var array
	 */
	protected $shortcode_data;

	/**
	 * Available shortcodes
	 *
	 * @var array
	 */
	protected $shortcodes;

	/**
	 * Check if preview mode is active.
	 *
	 * @var boolean
	 */
	private $preview = false;

	/**
	 * Check if preview mode is active.
	 *
	 * @var boolean
	 */
	private $law = 'gdpr';

	/**
	 * Transfer regime of the geo ruleset applied to this request: 'eu' for the
	 * GDPR family (the EU/EEA national rulesets and the most-protective
	 * fallback), 'other' for any other ruleset, '' when none was applied (the
	 * banner's own law decides). Set by the Frontend and the banner REST
	 * endpoint before the template is built; part of the template cache slot
	 * (Template::get_storage_key()), so one regime's wording is never cached
	 * for another's visitors.
	 *
	 * @var string
	 */
	private static $transfer_regime = '';

	/**
	 * Record the ruleset applied to this request (null: none).
	 *
	 * @param array|null $ruleset Resolved Geo_Runtime ruleset.
	 * @return void
	 */
	public static function set_applied_ruleset( $ruleset ) {
		if ( ! is_array( $ruleset ) || empty( $ruleset['id'] ) ) {
			self::$transfer_regime = '';
			return;
		}
		$id = (string) $ruleset['id'];
		self::$transfer_regime = ( 0 === strpos( $id, 'gdpr-' ) || 'fallback-gdpr-most-protective' === $id ) ? 'eu' : 'other';
	}

	/**
	 * The regime recorded by set_applied_ruleset(), '' when none.
	 *
	 * @return string
	 */
	public static function transfer_regime() {
		return self::$transfer_regime;
	}

	/**
	 * Default constructor
	 *
	 * @param object  $banner Banner object.
	 * @param boolean $template Banner template.
	 */
	public function __construct( $banner, $template = false ) {
		$contents         = $banner->get_contents();
		$settings         = $banner->get_settings();
		$this->preview    = defined( 'FAZ_PREVIEW_REQUEST' ) && FAZ_PREVIEW_REQUEST;
		$this->language   = $banner->get_language();
		$this->template   = $template;
		$this->properties = $settings;
		$this->law        = $banner->get_law();
		// Load contents for the current language with a fallback chain that
		// preserves translations whenever possible:
		//
		//   en.json (bundled)
		//   ← {lang}.json (bundled, if it exists for $this->language)
		//   ← DB contents[en]
		//   ← DB contents[$this->language]
		//
		// Without the {lang}.json layer a banner whose DB contents[de]
		// only partially overrides the defaults (e.g. description in
		// German but title left empty) would fall back to the English
		// en.json strings for every missing key — producing the
		// "Wir verwenden Cookies..." / "We value your privacy" mix
		// reported by the German-only regression test.
		$lang_contents = isset( $contents[ $this->language ] ) ? $contents[ $this->language ] : array();
		$en_contents   = isset( $contents['en'] ) ? $contents['en'] : array();
		$contents_dir  = dirname( dirname( dirname( __DIR__ ) ) ) . '/admin/modules/banners/includes/contents';

		$law     = $this->law;
		$extract = function ( $json ) use ( $law ) {
			if ( ! is_array( $json ) ) {
				return array();
			}
			if ( ! empty( $json[ $law ] ) ) {
				return $json[ $law ];
			}
			if ( ! empty( $json['gdpr'] ) ) {
				return $json['gdpr'];
			}
			return array();
		};

		$defaults_en = array();
		$defaults_en_file = $contents_dir . '/en.json';
		if ( file_exists( $defaults_en_file ) ) {
			$defaults_en = $extract( faz_read_json_file( $defaults_en_file ) );
		}

		$defaults_lang = array();
		if ( '' !== $this->language && 'en' !== $this->language ) {
			$safe_lang          = sanitize_file_name( $this->language );
			$defaults_lang_file = $contents_dir . '/' . $safe_lang . '.json';
			if ( file_exists( $defaults_lang_file ) ) {
				$defaults_lang = $extract( faz_read_json_file( $defaults_lang_file ) );
			}
		}

		// Subtle but important: when the admin selects a new non-English
		// language the plugin's legacy seed code copied the English
		// en.json defaults into `contents[$lang]` verbatim. Those values
		// are indistinguishable from genuine customisations in the DB —
		// but they ARE byte-identical to the values in the bundled
		// en.json. Treat those keys as unmodified inherited defaults so
		// the bundled `{lang}.json` translations win, while still
		// honouring keys where the admin has actually overridden the
		// English default from the banner settings UI.
		//
		// (We diff against the bundled en.json rather than DB[en],
		// because on fresh installs contents[en] is often empty — the
		// admin never visited the banner editor — yet contents[de] still
		// carries the English seed and would otherwise leak through.)
		$lang_custom = ( 'en' === $this->language )
			? $lang_contents
			: $this->strip_inherited_defaults( $lang_contents, $defaults_en );

		$this->contents = $this->merge_contents_deep(
			$defaults_en,
			$defaults_lang,
			$en_contents,
			$lang_custom
		);
		$this->load_shortcodes();
		$this->init();
	}

	/**
	 * Load shortcodes from a json file
	 *
	 * @return void
	 */
	/**
	 * Deep-merge content arrays: later arguments override earlier ones.
	 *
	 * Higher-priority layers always win, including empty strings.
	 * If an admin intentionally clears a field (e.g. the notice title),
	 * the saved empty value overrides the en.json default.  Defaults
	 * only fill in keys that are completely absent from the DB.
	 *
	 * @param array ...$layers Content arrays ordered from lowest to highest priority.
	 * @return array Merged contents.
	 */
	/**
	 * Recursively drop keys from $subject whose value is identical to the
	 * matching key in $reference. The remaining tree therefore contains
	 * only the real admin customisations, not the English defaults the
	 * seed flow previously copied into every language slot.
	 *
	 * @param array $subject   Current-language DB contents (possibly polluted
	 *                         with English defaults).
	 * @param array $reference English DB contents acting as the "is this
	 *                         actually a customisation?" baseline.
	 * @return array Only the real per-key overrides from $subject.
	 */
	private function strip_inherited_defaults( $subject, $reference ) {
		if ( ! is_array( $subject ) || ! is_array( $reference ) ) {
			return is_array( $subject ) ? $subject : array();
		}
		$out = array();
		foreach ( $subject as $key => $value ) {
			if ( ! array_key_exists( $key, $reference ) ) {
				$out[ $key ] = $value;
				continue;
			}
			if ( is_array( $value ) && is_array( $reference[ $key ] ) ) {
				$nested = $this->strip_inherited_defaults( $value, $reference[ $key ] );
				if ( ! empty( $nested ) ) {
					$out[ $key ] = $nested;
				}
				continue;
			}
			if ( $value !== $reference[ $key ] ) {
				$out[ $key ] = $value;
			}
		}
		return $out;
	}

	/**
	 * Translate a bundled English default while preserving admin custom text.
	 *
	 * @param string $value   Current banner text.
	 * @param string $default Bundled English default text.
	 * @return string
	 */
	private function translate_default_text( $value, $default ) {
		$value = (string) $value;
		if ( $default !== $value ) {
			return $value;
		}

		switch ( $default ) {
			case 'Always Active':
				return __( 'Always Active', 'faz-cookie-manager' );
			case 'Show more':
				return __( 'Show more', 'faz-cookie-manager' );
			case 'Show less':
				return __( 'Show less', 'faz-cookie-manager' );
			case 'Cookie':
				return __( 'Cookie', 'faz-cookie-manager' );
			case 'Duration':
				return __( 'Duration', 'faz-cookie-manager' );
			case 'Description':
				return __( 'Description', 'faz-cookie-manager' );
			default:
				return $value;
		}
	}

	/**
	 * Translate a cookie-audit-table column header while preserving any
	 * admin-customised text. The header value comes from the banner config
	 * (en.json `auditTable.elements.headers.elements.{id,duration,description}`)
	 * and was previously echoed raw, so it stayed English on the front end
	 * even when the locale had a translation (reported for sk_SK).
	 *
	 * @param array|string $contents Audit-table elements config array (may be an
	 *                               empty string when the section is absent).
	 * @param string       $key      Header key (id|duration|description).
	 * @param string       $default  Bundled English default for that header.
	 * @return string
	 */
	private function translate_header( $contents, $key, $default ) {
		// Guard is_array(): $contents is '' when the audit-table section is
		// absent. Fall back to the default (not '') so the header still renders
		// translated instead of vanishing.
		$value = ( is_array( $contents ) && isset( $contents['headers']['elements'][ $key ] ) && '' !== $contents['headers']['elements'][ $key ] )
			? (string) $contents['headers']['elements'][ $key ]
			: $default;
		return $this->translate_default_text( $value, $default );
	}

	private function merge_contents_deep( ...$layers ) {
		$result = array();
		foreach ( $layers as $layer ) {
			if ( ! is_array( $layer ) ) {
				continue;
			}
			foreach ( $layer as $key => $value ) {
				if ( is_array( $value ) && isset( $result[ $key ] ) && is_array( $result[ $key ] ) ) {
					$result[ $key ] = $this->merge_contents_deep( $result[ $key ], $value );
				} else {
					$result[ $key ] = $value;
				}
			}
		}
		return $result;
	}

	private function load_shortcodes() {
		$this->shortcodes = faz_read_json_file( dirname( __FILE__ ) . '/versions/' . esc_html( $this->template ) . '/shortcodes.json' );
	}
	/**
	 * Init shortcodes.
	 */
	public function init() {

		$shortcodes = ( isset( $this->shortcodes ) && is_array( $this->shortcodes ) ) ? $this->shortcodes : array();
		if ( empty( $shortcodes ) ) {
			return false;
		}
		foreach ( $shortcodes as $shortcode ) {
			$code = $shortcode['key'];
			if ( method_exists( $this, $code ) ) {
				add_shortcode( apply_filters( "faz_{$code}_shortcode_tag", $code ), array( $this, $code ) );
			}
		}
	}

	/**
	 * Return notice title
	 *
	 * @return string
	 */
	public function faz_notice_title() {
		return isset( $this->contents['notice']['elements']['title'] ) ? $this->contents['notice']['elements']['title'] : '';
	}

	/**
	 * Return notice description
	 *
	 * @return string
	 */
	public function faz_notice_description() {
		return isset( $this->contents['notice']['elements']['description'] ) ? do_shortcode( $this->contents['notice']['elements']['description'] ) : '';
	}

	/**
	 * Return accept button text
	 *
	 * @return string
	 */
	public function faz_accept_text() {
		return isset( $this->contents['notice']['elements']['buttons']['elements']['accept'] ) ? $this->contents['notice']['elements']['buttons']['elements']['accept'] : '';
	}

	/**
	 * Return reject button text
	 *
	 * @return string
	 */
	public function faz_reject_text() {
		return isset( $this->contents['notice']['elements']['buttons']['elements']['reject'] ) ? $this->contents['notice']['elements']['buttons']['elements']['reject'] : '';
	}

	/**
	 * Return settings button text
	 *
	 * @return string
	 */
	public function faz_settings_text() {
		return isset( $this->contents['notice']['elements']['buttons']['elements']['settings'] ) ? $this->contents['notice']['elements']['buttons']['elements']['settings'] : '';
	}

	/**
	 * Return readmore button text
	 *
	 * @return string
	 */
	public function faz_readmore_text() {
		return isset( $this->contents['notice']['elements']['buttons']['elements']['readMore'] ) ? $this->contents['notice']['elements']['buttons']['elements']['readMore'] : '';
	}

	/**
	 * Returns donotsell button text
	 *
	 * @return string
	 */
	public function faz_donotsell_text() {
		return isset( $this->contents['notice']['elements']['buttons']['elements']['donotSell'] ) ? $this->contents['notice']['elements']['buttons']['elements']['donotSell'] : '';
	}

	/**
	 * Preference title
	 *
	 * @return string
	 */
	public function faz_preference_title() {
		return isset( $this->contents['preferenceCenter']['elements']['title'] ) ? $this->contents['preferenceCenter']['elements']['title'] : '';
	}

	/**
	 * Return preference description
	 *
	 * @return string
	 */
	public function faz_preference_description() {
		return isset( $this->contents['preferenceCenter']['elements']['description'] ) ? $this->contents['preferenceCenter']['elements']['description'] : '';
	}

	/**
	 * Return preference accept button text
	 *
	 * @return string
	 */
	public function faz_preference_accept_text() {
		return isset( $this->contents['preferenceCenter']['elements']['buttons']['elements']['accept'] ) ? $this->contents['preferenceCenter']['elements']['buttons']['elements']['accept'] : '';
	}

	/**
	 * Return preference reject button text
	 *
	 * @return string
	 */
	public function faz_preference_reject_text() {
		return isset( $this->contents['preferenceCenter']['elements']['buttons']['elements']['reject'] ) ? $this->contents['preferenceCenter']['elements']['buttons']['elements']['reject'] : '';
	}

	/**
	 * Return preference save button text
	 *
	 * @return string
	 */
	public function faz_preference_save_text() {
		return isset( $this->contents['preferenceCenter']['elements']['buttons']['elements']['save'] ) ? $this->contents['preferenceCenter']['elements']['buttons']['elements']['save'] : '';
	}

	/**
	 * Return preference always enabled text
	 *
	 * @return string
	 */
	public function faz_preference_always_enabled() {
		$value = isset( $this->contents['preferenceCenter']['elements']['category']['elements']['alwaysEnabled'] )
			? $this->contents['preferenceCenter']['elements']['category']['elements']['alwaysEnabled']
			: '';
		return $this->translate_default_text( $value, 'Always Active' );
	}

	/**
	 * Callback for the shortcode [faz_revisit_title]
	 *
	 * @return string
	 */
	public function faz_revisit_title() {
		return isset( $this->contents['revisitConsent']['elements']['title'] ) ? $this->contents['revisitConsent']['elements']['title'] : '';
	}

	/**
	 * Callback for the shortcode [faz_preview_save_text]
	 *
	 * @return string
	 */
	public function faz_preview_save_text() {
		return isset( $this->contents['categoryPreview']['elements']['buttons']['elements']['save'] ) ? $this->contents['categoryPreview']['elements']['buttons']['elements']['save'] : '';
	}
	/**
	 * Return accept button HTML
	 *
	 * @param array $atts Shortcode attributes.
	 * @return string
	 */
	public function faz_accept( $atts ) {
		return $this->get_btn_html( 'accept-button' );
	}

	/**
	 * Return reject button HTML
	 *
	 * @param array $atts Shortcode attributes.
	 * @return string
	 */
	public function faz_reject( $atts ) {
		return $this->get_btn_html( 'reject-button' );
	}

	/**
	 * Return settings button HTML
	 *
	 * @param array $atts Shortcode attributes.
	 * @return string
	 */
	public function faz_settings( $atts ) {
		return $this->get_btn_html( 'settings-button' );
	}

	/**
	 * Return readmore button HTML
	 *
	 * @param array $atts Shortcode attributes.
	 * @return string
	 */
	public function faz_readmore( $atts ) {
		return $this->get_btn_html( 'readmore-button' );
	}

	/**
	 * Return donotsell button HTML
	 *
	 * @param array $atts Shortcode attributes.
	 * @return string
	 */
	public function faz_donot_sell( $atts ) {
		return $this->get_btn_html( 'donotsell-button' );
	}

	/**
	 * Return button HTML
	 *
	 * @param string $tag Shortcode tag.
	 * @return string
	 */
	public function get_btn_html( $tag = 'settings-button' ) {

		$config         = faz_array_search( $this->properties['config'], 'tag', $tag );
		$shortcode_data = faz_array_search( $this->shortcodes, 'uiTag', $tag );

		if ( false === $shortcode_data ) {
			return '';
		}
		$btn_html = isset( $shortcode_data['content']['button'] ) ? $shortcode_data['content']['button'] : '';
		if ( isset( $config['type'] ) && 'link' === $config['type'] ) {
			$btn_html = isset( $shortcode_data['content']['link'] ) ? wp_kses( $shortcode_data['content']['link'], faz_allowed_html() ) : '';
		}
		return do_shortcode( $btn_html );
	}

	/**
	 * Return preference table HTML
	 *
	 * @return string
	 */
	public function faz_preference_category() {
		$html           = '';
		$categories     = Category_Controller::get_instance()->get_items();
		$shortcode_data = faz_array_search( $this->shortcodes, 'uiTag', 'detail-categories' );
		$content        = isset( $shortcode_data['content']['container'] ) ? wp_kses( $shortcode_data['content']['container'], faz_allowed_html() ) : '';

		if ( '' === $content ) {
			return $html;
		}

		foreach ( $categories as $category ) {
			$category = new \FazCookie\Admin\Modules\Cookies\Includes\Cookie_Categories( $category );
			if ( false === $category->get_visibility() ) {
				continue;
			}
			// Never show WordPress internal cookies in the frontend banner.
			if ( 'wordpress-internal' === $category->get_slug() ) {
				continue;
			}
			// 1.14.3 fix: render every visible category in the preference
			// center, even when its cookie list is empty. Pre-fix, fresh
			// installs that hadn't yet run a cookie scan showed an empty
			// `<div data-faz-tag="detail-categories">` because every
			// category got skipped here — the banner UI looked broken
			// even though the categories existed in the DB. The audit-
			// table shortcode handles empty cookie arrays gracefully via
			// the audit-table-empty variant ("No cookies to display"),
			// so dropping this short-circuit just lets users see the
			// category list + toggle UI immediately after install, with
			// the cookie listing populating itself when a scan runs.
			$cookies = $category->get_cookies();
			$audit_table = $this->faz_audit_table( $cookies );
			$description = $category->get_description( $this->language );
			$name        = $category->get_name( $this->language );

			$shortcode_data = faz_array_search( $this->shortcodes, 'uiTag', 'detail-category-toggle' );

			$html .= str_replace(
				array(
					'[faz_preference_{{category_slug}}_title]',
					'[faz_preference_{{category_slug}}_status]',
					'[faz_preference_{{category_slug}}_description]',
					'{{category_slug}}',
					'[faz_audit_table]',
				),
				array(
					esc_html( $name ),
					esc_html( $category->get_prior_consent() ),
					wp_kses_post( $description ),
					esc_html( $category->get_slug() ),
					$audit_table,
				),
				$content
			);
		}
		return do_shortcode( $html );
	}

	/**
	 * Cookie audit table.
	 *
	 * @param array $cookies Cookies array.
	 * @return string
	 */
	public function faz_audit_table( $cookies = array() ) {
		$html = '';

		$shortcode_data = faz_array_search( $this->shortcodes, 'uiTag', 'audit-table' );
		$config         = faz_array_search( $this->properties['config'], 'tag', 'audit-table' );

		if ( isset( $config['status'] ) && false === $config['status'] ) {
			return '';
		}

		$container = isset( $shortcode_data['content']['container'] ) ? $shortcode_data['content']['container'] : '';
		if ( '' === $shortcode_data ) {
			return $html;
		}
		$contents = isset( $this->contents['auditTable']['elements'] ) ? $this->contents['auditTable']['elements'] : '';

		if ( empty( $cookies ) ) {
			$shortcode_data = faz_array_search( $this->shortcodes, 'uiTag', 'audit-table-empty' );
			$container      = isset( $shortcode_data['content']['container'] ) ? $shortcode_data['content']['container'] : '';
			$html           = do_shortcode( $container );
			return $html;
		}
		foreach ( $cookies as $cookie ) {
			// Skip WordPress-internal cookies — visitors never receive them.
			if ( \FazCookie\Frontend\Frontend::is_declaration_suppressed( $cookie['name'] ) ) {
				continue;
			}
			$table_body  = '';
			$section     = $container;
			$description = $cookie['description'];
			$duration    = $cookie['duration'];
			$description = isset( $description[ $this->language ] ) ? $description[ $this->language ] : '';
			$duration    = isset( $duration[ $this->language ] ) ? $duration[ $this->language ] : '';
			$table_body .= '<li>';
			$table_body .= '<div>' . esc_html( $this->translate_header( $contents, 'id', 'Cookie' ) ) . '</div>';
			$table_body .= '<div>' . esc_html( $cookie['name'] ) . '</div>';
			$table_body .= '</li>';
			$table_body .= '<li>';
			$table_body .= '<div>' . esc_html( $this->translate_header( $contents, 'duration', 'Duration' ) ) . '</div>';
			$table_body .= '<div>' . esc_html( $duration ) . '</div>';
			$table_body .= '</li>';
			$table_body .= '<li>';
			$table_body .= '<div>' . esc_html( $this->translate_header( $contents, 'description', 'Description' ) ) . '</div>';
			$table_body .= '<div>' . wp_kses( $description, faz_allowed_html() ) . '</div>';
			$table_body .= '</li>';

			// A localStorage / sessionStorage key the scan found is declared in
			// the same list; say what it is rather than letting it read as a
			// cookie. Cookies (every row that predates the field) add nothing.
			$storage_value = $this->render_storage_label( $cookie );
			if ( '' !== $storage_value ) {
				$switched      = $this->switch_to_banner_locale();
				$storage_label = esc_html__( 'Type', 'faz-cookie-manager' );
				$this->restore_banner_locale( $switched );
				$table_body .= '<li class="faz-audit-storage">';
				$table_body .= '<div>' . $storage_label . '</div>';
				$table_body .= '<div>' . $storage_value . '</div>';
				$table_body .= '</li>';
			}

			// Third-country (Schrems II) transfer disclosure — appended AFTER the
			// is_wp_internal_cookie() guard above so a flagged admin-only cookie can
			// never surface. Renders only when transfer.enabled is set.
			$transfer_disclosure = $this->render_transfer_disclosure( $cookie );
			if ( '' !== $transfer_disclosure ) {
				// Resolve the row label in the banner language, matching the
				// disclosure body (see render_transfer_disclosure()).
				$switched       = $this->switch_to_banner_locale();
				$transfer_label = esc_html__( 'Data transfer', 'faz-cookie-manager' );
				$this->restore_banner_locale( $switched );
				$table_body .= '<li class="faz-audit-transfer">';
				$table_body .= '<div>' . $transfer_label . '</div>';
				$table_body .= '<div>' . $transfer_disclosure . '</div>';
				$table_body .= '</li>';
			}

			// Provider privacy-policy link (#360) — same default-OFF contract as
			// the transfer row: renders only when the operator entered a URL.
			$policy_link = $this->render_policy_link( $cookie );
			if ( '' !== $policy_link ) {
				$switched     = $this->switch_to_banner_locale();
				$policy_label = esc_html__( 'Privacy policy', 'faz-cookie-manager' );
				$this->restore_banner_locale( $switched );
				$table_body .= '<li class="faz-audit-policy">';
				$table_body .= '<div>' . $policy_label . '</div>';
				$table_body .= '<div>' . $policy_link . '</div>';
				$table_body .= '</li>';
			}

			$html .= str_replace(
				array(
					'[CONTENT]',
				),
				array(
					$table_body,
				),
				$section
			);
		}
		return $html;
	}

	/**
	 * Category detail preview.
	 *
	 * @return string
	 */
	public function faz_preview_category() {
		$html           = '';
		$categories     = Category_Controller::get_instance()->get_items();
		$shortcode_data = faz_array_search( $this->shortcodes, 'uiTag', 'detail-category-preview' );
		$container      = isset( $shortcode_data['content']['container'] ) ? $shortcode_data['content']['container'] : '';
		foreach ( $categories as $category ) {
			$object = new \FazCookie\Admin\Modules\Cookies\Includes\Cookie_Categories( $category );
			if ( false === $object->get_visibility() ) {
				continue;
			}
			// Never show WordPress internal cookies in the frontend banner.
			if ( 'wordpress-internal' === $object->get_slug() ) {
				continue;
			}
			if ( empty( $object->get_cookies() ) ) {
				continue;
			}
			$name = esc_html( $object->get_name( $this->language ) );
			$html  .= str_replace(
				array(
					'[faz_preview_{{category_slug}}_title]',
					'{{category_slug}}',
				),
				array(
					$name,
					esc_attr( $object->get_slug() ),
				),
				$container
			);
		}
		return $html;
	}

	/**
	 * Callback for the shortcode [faz_privacy_link]
	 *
	 * @return string
	 */
	public function faz_privacy_link() {
		$privacy_link = isset( $this->contents['notice']['elements']['privacyLink'] ) ? trim( (string) $this->contents['notice']['elements']['privacyLink'] ) : '';
		if ( '' === $privacy_link ) {
			$privacy_link = home_url( '/cookie-policy' );
		}
		return esc_url( $privacy_link );
	}

	/**
	 * Callback for the shortcode [faz_show_desc]
	 *
	 * @return string
	 */
	public function faz_show_desc() {
		return $this->get_btn_html( 'show-desc-button' );
	}

	/**
	 * Callback for the shortcode [faz_hide_desc]
	 *
	 * @return string
	 */
	public function faz_hide_desc() {
		return $this->get_btn_html( 'hide-desc-button' );
	}

	/**
	 * Callback for the shortcode [faz_showmore_text]
	 *
	 * @return string
	 */
	public function faz_showmore_text() {
		$key = 'ccpa' === $this->law ? 'optoutPopup' : 'preferenceCenter';
		$value = isset( $this->contents[ $key ]['elements']['showMore'] ) ? $this->contents[ $key ]['elements']['showMore'] : '';
		return $this->translate_default_text( $value, 'Show more' );
	}

	/**
	 * Callback for the shortcode [faz_showless_text]
	 *
	 * @return string
	 */
	public function faz_showless_text() {
		$key = 'ccpa' === $this->law ? 'optoutPopup' : 'preferenceCenter';
		$value = isset( $this->contents[ $key ]['elements']['showLess'] ) ? $this->contents[ $key ]['elements']['showLess'] : '';
		return $this->translate_default_text( $value, 'Show less' );
	}

	/**
	 * Callback for the shortcode [faz_enable_category_label]
	 *
	 * @return string
	 */
	public function faz_enable_category_label() {
		return isset( $this->contents['preferenceCenter']['elements']['category']['elements']['enable'] ) ? $this->contents['preferenceCenter']['elements']['category']['elements']['enable'] : '';
	}

	/**
	 * Callback for the shortcode [faz_disable_category_label]
	 *
	 * @return string
	 */
	public function faz_disable_category_label() {
		return isset( $this->contents['preferenceCenter']['elements']['category']['elements']['disable'] ) ? $this->contents['preferenceCenter']['elements']['category']['elements']['disable'] : '';
	}

	/**
	 * Callback for the shortcode [faz_audit_table_empty_text]
	 *
	 * @return string
	 */
	public function faz_audit_table_empty_text() {
		return isset( $this->contents['auditTable']['elements']['message'] ) ? $this->contents['auditTable']['elements']['message'] : '';
	}

	/**
	 * Callback for the shortcode [faz_notice_close_label]
	 *
	 * @return string
	 */
	public function faz_notice_close_label() {
		return isset( $this->contents['notice']['elements']['closeButton'] ) ? $this->contents['notice']['elements']['closeButton'] : '';
	}

	/**
	 * Callback for the shortcode [faz_preference_close_label]
	 *
	 * @return string
	 */
	public function faz_preference_close_label() {
		return isset( $this->contents['preferenceCenter']['elements']['closeButton'] ) ? $this->contents['preferenceCenter']['elements']['closeButton'] : '';
	}

	/**
	 * Callback for the shortcode [faz_optout_cancel_text]
	 *
	 * @return string
	 */
	public function faz_optout_cancel_text() {
		return isset( $this->contents['optoutPopup']['elements']['buttons']['elements']['cancel'] ) ? $this->contents['optoutPopup']['elements']['buttons']['elements']['cancel'] : '';
	}

	/**
	 * Callback for the shortcode [faz_optout_confirm_text]
	 *
	 * @return string
	 */
	public function faz_optout_confirm_text() {
		return isset( $this->contents['optoutPopup']['elements']['buttons']['elements']['confirm'] ) ? $this->contents['optoutPopup']['elements']['buttons']['elements']['confirm'] : '';
	}

	/**
	 * Callback for the shortcode [faz_optout_confirmation]
	 *
	 * @return string
	 */
	public function faz_optout_confirmation() {
		return isset( $this->contents['optoutPopup']['elements']['confirmation'] ) ? $this->contents['optoutPopup']['elements']['confirmation'] : '';
	}

	/**
	 * Callback for the shortcode [faz_optout_success_text]
	 *
	 * Headline shown after a US-state-law (CCPA) opt-out is confirmed.
	 *
	 * @return string
	 */
	public function faz_optout_success_text() {
		return isset( $this->contents['optoutPopup']['elements']['optoutSuccess']['elements']['text'] ) ? $this->contents['optoutPopup']['elements']['optoutSuccess']['elements']['text'] : '';
	}

	/**
	 * Callback for the shortcode [faz_optout_success_subtext]
	 *
	 * Auto-close countdown line shown beneath the opt-out success headline.
	 * May contain a <span id="fazCountdownTimer"></span> that the frontend
	 * script fills with the remaining seconds.
	 *
	 * @return string
	 */
	public function faz_optout_success_subtext() {
		return isset( $this->contents['optoutPopup']['elements']['optoutSuccess']['elements']['subtext'] ) ? $this->contents['optoutPopup']['elements']['optoutSuccess']['elements']['subtext'] : '';
	}

	/**
	 * Callback for the shortcode [faz_category_toggle_label]
	 *
	 * @return string
	 */
	public function faz_category_toggle_label() {
		$shortcode_data = faz_array_search( $this->shortcodes, 'uiTag', 'detail-category-toggle' );
		return isset( $shortcode_data['content']['container'] ) ? $shortcode_data['content']['container'] : '';
	}

	/**
	 * Callback for the shortcode [faz_video_placeholder]
	 *
	 * @return string
	 */
	public function faz_video_placeholder() {
		$shortcode_data = faz_array_search( $this->shortcodes, 'uiTag', 'video-placeholder' );
		return do_shortcode( isset( $shortcode_data['content']['container'] ) ? $shortcode_data['content']['container'] : '' );
	}

	/**
	 * Callback for the shortcode [faz_video_placeholder_title]
	 *
	 * @return string
	 */
	public function faz_video_placeholder_title() {
		return isset( $this->contents['videoPlaceholder']['elements']['title'] ) ? $this->contents['videoPlaceholder']['elements']['title'] : '';

	}

	/**
	 * Populate audit table.
	 *
	 * @return string
	 */
	public function faz_outside_audit_table() {
		$html           = '';
		$shortcode_data = faz_array_search( $this->shortcodes, 'uiTag', 'outside-audit-table' );
		$container      = isset( $shortcode_data['content']['container'] ) ? $shortcode_data['content']['container'] : '';
		$categories     = Category_Controller::get_instance()->get_items();

		if ( empty( $categories ) ) {
			return $html;
		}

		foreach ( $categories as $category ) {
			$category = new \FazCookie\Admin\Modules\Cookies\Includes\Cookie_Categories( $category );
			if ( false === $category->get_visibility() ) {
				continue;
			}
			// Never show WordPress internal cookies in the frontend banner.
			if ( 'wordpress-internal' === $category->get_slug() ) {
				continue;
			}
			if ( empty( $category->get_cookies() ) ) {
				continue;
			}
			$audit_table = $this->faz_audit_table_by_category( $category );
			$name        = $category->get_name( $this->language );
			$html       .= str_replace(
				array(
					'[faz_preference_{{category_slug}}_title]',
					'[CONTENT]',
				),
				array(
					esc_html( $name ),
					wp_kses( $audit_table, faz_allowed_html() ),
				),
				$container
			);
		}
		return do_shortcode( $html );
	}

	/**
	 * "Local storage" / "Session storage" in the banner language for a Web
	 * Storage row the scan declared; '' for a cookie (every row that predates
	 * the field). Already escaped.
	 *
	 * @param array $cookie Prepared cookie data (Cookie::get_prepared_data()).
	 * @return string
	 */
	private function render_storage_label( $cookie ) {
		$kind = isset( $cookie['storage'] ) ? (string) $cookie['storage'] : 'cookie';
		if ( 'local' !== $kind && 'session' !== $kind ) {
			return '';
		}
		$switched = $this->switch_to_banner_locale();
		$label    = 'local' === $kind
			? esc_html__( 'Local storage', 'faz-cookie-manager' )
			: esc_html__( 'Session storage', 'faz-cookie-manager' );
		$this->restore_banner_locale( $switched );
		return $label;
	}

	/**
	 * Create audit-table for each category.
	 *
	 * @param object $category Category object.
	 * @return string
	 */
	public function faz_audit_table_by_category( $category ) {
		$cookies = $category->get_cookies();
		if ( empty( $cookies ) ) {
			return '';
		}
		$contents   = isset( $this->contents['auditTable']['elements'] ) ? $this->contents['auditTable']['elements'] : '';
		$html       = '';
		$table_head = '<thead><tr>
		<th>' . esc_html( $this->translate_header( $contents, 'id', 'Cookie' ) ) . '</th>
		<th>' . esc_html( $this->translate_header( $contents, 'duration', 'Duration' ) ) . '</th>
		<th>' . esc_html( $this->translate_header( $contents, 'description', 'Description' ) ) . '</th>
		</tr></thead>';
		$table_body = '<tbody>';
		foreach ( $cookies as $cookie ) {
			// Skip WordPress-internal cookies — visitors never receive them.
			if ( \FazCookie\Frontend\Frontend::is_declaration_suppressed( $cookie['name'] ) ) {
				continue;
			}
			$description = $cookie['description'];
			$duration    = $cookie['duration'];
			$description = isset( $description[ $this->language ] ) ? $description[ $this->language ] : '';
			$duration    = isset( $duration[ $this->language ] ) ? $duration[ $this->language ] : '';

			// Append the third-country transfer disclosure inside the description
			// cell (keeps the fixed 3-column layout intact). Sits after the
			// is_wp_internal_cookie() guard above so admin-only cookies never leak.
			$desc_cell           = wp_kses( $description, faz_allowed_html() );
			$transfer_disclosure = $this->render_transfer_disclosure( $cookie );
			if ( '' !== $transfer_disclosure ) {
				$desc_cell .= '<div class="faz-audit-transfer">' . $transfer_disclosure . '</div>';
			}
			$policy_link = $this->render_policy_link( $cookie );
			if ( '' !== $policy_link ) {
				$desc_cell .= '<div class="faz-audit-policy">' . $policy_link . '</div>';
			}

			$table_body .= '<tr>';
			$storage_value = $this->render_storage_label( $cookie );
			$table_body   .= '<td>' . esc_html( $cookie['name'] ) . ( '' !== $storage_value ? ' <small class="faz-audit-storage">' . $storage_value . '</small>' : '' ) . '</td>';
			$table_body   .= '<td>' . esc_html( $duration ) . '</td>';
			$table_body .= '<td>' . $desc_cell . '</td>';
			$table_body .= '</tr>';
		}
		$table_body .= '</tbody>';
		$html        = $table_head . $table_body;
		return $html;
	}

	public function faz_optout_title() {
		return isset( $this->contents['optoutPopup']['elements']['title'] ) ? $this->contents['optoutPopup']['elements']['title'] : '';
	}
	public function faz_optout_description() {
		return isset( $this->contents['optoutPopup']['elements']['description'] ) ? $this->contents['optoutPopup']['elements']['description'] : '';
	}
	public function faz_optout_option_title() {
		return isset( $this->contents['optoutPopup']['elements']['optOption']['elements']['title'] ) ? $this->contents['optoutPopup']['elements']['optOption']['elements']['title'] : '';
	}
	public function faz_optout_gpc_description() {
		return isset( $this->contents['optoutPopup']['elements']['gpcOption']['elements']['description'] ) ? $this->contents['optoutPopup']['elements']['gpcOption']['elements']['description'] : '';
	}
	public function faz_enable_optout_label() {
		return isset( $this->contents['optoutPopup']['elements']['optOption']['elements']['enable'] ) ? $this->contents['optoutPopup']['elements']['optOption']['elements']['enable'] : '';
	}
	public function faz_disable_optout_label() {
		return isset( $this->contents['optoutPopup']['elements']['optOption']['elements']['disable'] ) ? $this->contents['optoutPopup']['elements']['optOption']['elements']['disable'] : '';
	}
	public function faz_optout_toggle_label() {
		$shortcode_data = faz_array_search( $this->shortcodes, 'uiTag', 'optout-option-toggle' );
		return isset( $shortcode_data['content']['container'] ) ? $shortcode_data['content']['container'] : '';
	}
	public function faz_optout_close_label() {
		return isset( $this->contents['optoutPopup']['elements']['closeButton'] ) ? $this->contents['optoutPopup']['elements']['closeButton'] : '';
	}

	/**
	 * Resolve a multilingual { <lang> => string } map to the active banner
	 * language with the same fallback chain the rest of the plugin uses:
	 *
	 *   active banner language → default language → first non-empty entry.
	 *
	 * @param mixed $map Multilingual value (array keyed by language, or scalar).
	 * @return string Resolved plain value ('' when nothing usable).
	 */
	private function resolve_transfer_text( $map ) {
		if ( is_string( $map ) ) {
			return trim( $map );
		}
		if ( ! is_array( $map ) ) {
			return '';
		}
		$lang = (string) $this->language;
		if ( '' !== $lang && isset( $map[ $lang ] ) && is_string( $map[ $lang ] ) && '' !== trim( $map[ $lang ] ) ) {
			return trim( $map[ $lang ] );
		}
		$default = faz_default_language();
		if ( isset( $map[ $default ] ) && is_string( $map[ $default ] ) && '' !== trim( $map[ $default ] ) ) {
			return trim( $map[ $default ] );
		}
		foreach ( $map as $value ) {
			if ( is_string( $value ) && '' !== trim( $value ) ) {
				return trim( $value );
			}
		}
		return '';
	}

	/**
	 * Build the neutral third-country (Schrems II) transfer disclosure for a
	 * single cookie's preference-center row.
	 *
	 * Purely informational (EDPB 03/2022): it names the fact that a service
	 * transfers personal data to a third country and surfaces the admin-described
	 * safeguard, so the visitor's existing category/service consent choice is
	 * better-informed. It NEVER asserts the transfer is legally valid, adds no
	 * friction to Reject/withdraw, gates no button and pre-ticks nothing.
	 *
	 * Returns '' unless transfer.enabled is set — so a fresh/existing install
	 * with no flagged cookie renders exactly as before (default-OFF). The value
	 * is a pure function of the cookie inventory (not the visitor's consent
	 * state), so it is invariant across consent and Cache-Compatibility-Mode safe.
	 *
	 * The fixed labels are resolved in the banner's active language via the same
	 * switch_to_locale( faz_wp_locale( $this->language ) ) mechanism the banner
	 * template generator (class-template::generate()) and the banner REST
	 * endpoint use, so they follow the banner language exactly like the
	 * multilingual country/safeguard values above — instead of resolving against
	 * whatever request locale happens to be active.
	 *
	 * @param array $cookie Prepared cookie data (must include the 'transfer' key
	 *                      from Cookie::get_prepared_data()).
	 * @return string HTML disclosure, or '' when not applicable.
	 */
	public function render_transfer_disclosure( $cookie ) {
		$transfer = ( isset( $cookie['transfer'] ) && is_array( $cookie['transfer'] ) ) ? $cookie['transfer'] : array();
		if ( empty( $transfer['enabled'] ) ) {
			return '';
		}
		$country   = $this->resolve_transfer_text( isset( $transfer['countries'] ) ? $transfer['countries'] : array() );
		$safeguard = $this->resolve_transfer_text( isset( $transfer['safeguard'] ) ? $transfer['safeguard'] : array() );

		// Resolve the fixed labels in the banner language (see method docblock).
		$switched = $this->switch_to_banner_locale();

		$parts = array();
		if ( '' !== $country ) {
			$parts[] = '<span class="faz-audit-transfer-country">'
				. esc_html__( 'This cookie may transfer personal data to:', 'faz-cookie-manager' )
				. ' <strong>' . esc_html( $country ) . '</strong></span>';
		} else {
			// enabled but no recipient country named → single neutral line, no
			// orphan "Label:" fragment (edge case in the design). "Without an EU
			// adequacy decision" is GDPR's concept: it is kept for a GDPR banner
			// and replaced by a regime-neutral line for every other law (CCPA,
			// POPIA, the GDPR+CCPA mix), whose visitors it would describe in a
			// framework that does not apply to them. When a geo ruleset was
			// applied, ITS family decides, not the banner's label: a match-all
			// GDPR banner served under the LGPD or UK ruleset must not speak of
			// EU adequacy.

			$parts[] = '<span class="faz-audit-transfer-country">'
				. ( ( '' === self::$transfer_regime ? 'gdpr' === $this->law : 'eu' === self::$transfer_regime )
					? esc_html__( 'This cookie may transfer personal data to a country without an EU adequacy decision.', 'faz-cookie-manager' )
					: esc_html__( 'This cookie may transfer personal data to another country.', 'faz-cookie-manager' ) )
				. '</span>';
		}
		if ( '' !== $safeguard ) {
			$parts[] = '<span class="faz-audit-transfer-safeguard">'
				. esc_html__( 'Safeguard:', 'faz-cookie-manager' ) . ' '
				. wp_kses( $safeguard, faz_allowed_html() ) . '</span>';
		}

		$this->restore_banner_locale( $switched );
		return implode( ' ', $parts );
	}

	/**
	 * Link to the provider's own privacy policy for one cookie row (#360).
	 *
	 * Lets the visitor read the third party's policy before deciding — the
	 * disclosure GDPR Art. 13(1)(e) asks for when a recipient is named. Pure
	 * function of the cookie inventory (not of the visitor), so it is invariant
	 * across consent states and Cache-Compatibility-Mode safe. Returns '' unless
	 * the operator entered a URL that survived Cookie::sanitize_policy_url_value()
	 * (absolute http(s) only), so a legacy row renders byte-identically.
	 *
	 * The anchor opens in a new tab with rel="noopener noreferrer": the target
	 * is a third-party site and the banner must not hand it a window reference
	 * or the visitor's referrer. The visible text is the fixed label in the
	 * banner language, not the URL, which may be long and is already in href.
	 *
	 * @param array $cookie Prepared cookie data (Cookie::get_prepared_data()).
	 * @return string HTML anchor, or '' when no URL is set.
	 */
	public function render_policy_link( $cookie ) {
		// Same contract as the generated policy and the cookie table (#365 review).
		$url = isset( $cookie['policy_url'] ) ? \FazCookie\Admin\Modules\Cookies\Includes\Cookie::sanitize_policy_url_value( $cookie['policy_url'] ) : '';
		if ( '' === $url ) {
			return '';
		}
		$switched = $this->switch_to_banner_locale();
		$label    = esc_html__( 'Read the provider\'s privacy policy', 'faz-cookie-manager' );
		$this->restore_banner_locale( $switched );
		return '<a class="faz-audit-policy-link" href="' . esc_url( $url ) . '" target="_blank" rel="noopener noreferrer">' . $label . '</a>';
	}

	/**
	 * Switch the WordPress locale to the banner's active language so fixed
	 * __()/esc_html__() plugin strings resolve in that language, mirroring
	 * class-template::generate() and the banner REST endpoint (single source of
	 * truth: faz_wp_locale()). No-op when the helpers are unavailable or the
	 * target locale already matches the active one — so the common case where
	 * the caller has already switched stays a byte-identical no-op.
	 *
	 * @return bool Whether a switch happened; pass it to restore_banner_locale().
	 */
	private function switch_to_banner_locale() {
		if ( ! function_exists( 'faz_wp_locale' ) || ! function_exists( 'switch_to_locale' ) ) {
			return false;
		}
		$target = faz_wp_locale( (string) $this->language );
		if ( '' === $target || ( function_exists( 'get_locale' ) && $target === get_locale() ) ) {
			return false;
		}
		return (bool) switch_to_locale( $target );
	}

	/**
	 * Pair switch_to_banner_locale(): restore the previous locale when a switch
	 * actually happened.
	 *
	 * @param bool $switched Return value of switch_to_banner_locale().
	 * @return void
	 */
	private function restore_banner_locale( $switched ) {
		if ( $switched && function_exists( 'restore_previous_locale' ) ) {
			restore_previous_locale();
		}
	}

}
