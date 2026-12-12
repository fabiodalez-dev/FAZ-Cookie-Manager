<?php
/**
 * Class Banner file.
 *
 * @link       https://fabiodalez.it/
 * @since      3.0.0
 * @package    FazCookie\Admin\Modules\Banners\Includes
 */

namespace FazCookie\Admin\Modules\Banners\Includes;

use FazCookie\Includes\Store;
use FazCookie\Admin\Modules\Banners\Includes\Controller;

if ( ! defined( 'ABSPATH' ) ) {
	exit; // Exit if accessed directly.
}

/**
 * Handles Cookies Operation
 *
 * @class       Banner
 * @version     3.0.0
 * @package     FazCookie
 */
class Banner extends Store {

	/** @var string[]|null Columns to save for a partial update. */
	private $update_columns = null;

	/**
	 * Limit the next model update to the columns sent by the caller.
	 *
	 * @param string[] $columns Database column names.
	 */
	public function set_update_columns( array $columns ) {
		$this->update_columns = $columns;
	}

	/** @return string[]|null */
	public function get_update_columns() {
		return $this->update_columns;
	}

	/**
	 * The notice button orders an admin may choose (#367).
	 *
	 * Only the orders that keep Accept All and Reject All next to each other:
	 * EDPB Guidelines 03/2022 and the Garante ask accepting and refusing to
	 * carry the same weight, and position is part of that weight. An order
	 * such as Accept → Customise → Reject would let a banner put Accept first
	 * and push Reject to the end, so it is not offered. Customise is not one
	 * of the compared options and may sit on either side of the pair. The
	 * first entry is the default and the order every template ships with.
	 *
	 * @var string[]
	 */
	const BUTTON_ORDERS = array(
		'settings-reject-accept',
		'settings-accept-reject',
		'reject-accept-settings',
		'accept-reject-settings',
	);

	/**
	 * Banner controller class.
	 *
	 * @var object
	 */
	private $controller;

	/**
	 * Runtime-only footer fallback flag; never part of the saved banner row.
	 *
	 * @var bool
	 */
	private $verified_withdrawal_alternative = false;

	/**
	 * Law this banner is rendered as for the current request, when it is not
	 * its own: see apply_runtime_law_rendition(). Never saved.
	 *
	 * @var string
	 */
	private $runtime_rendition = '';

	/**
	 * Data array, with defaults.
	 *
	 * @var array
	 */
	protected $data = array(
		'name'             => '',
		'slug'             => '',
		'status'           => false,
		'settings'         => '',
		'default'          => false,
		'contents'         => array(),
		'target_countries' => array(),
		'priority'         => 0,
		'date_created'     => '',
		'date_modified'    => '',
	);

	/**
	 * Constructor
	 *
	 * @param mixed $data ID or slug of the cookie.
	 */
	public function __construct( $data = '' ) {
		$this->controller = Controller::get_instance();
		parent::__construct( $data );
		if ( is_int( $data ) && 0 !== $data ) {
			$this->set_id( $data );
		}
		if ( isset( $data->banner_id ) ) {
			$this->set_id( $data->banner_id );
			$this->read_direct( $data );
		} else {
			$this->get_data_from_db();
		}
	}
	/**
	 * Read data directly from DB
	 *
	 * @return void
	 */
	public function get_data_from_db() {
		if ( $this->get_id() > 0 ) {
			$this->read( $this );
		} else {
			$this->set_settings( $this->controller->get_default_configs() );
			$this->set_contents( self::get_default_contents() );
		}
	}
	/**
	 * Read directly from the data object given.
	 * Used for assigning data to object if it is already fetched from API or DB.
	 *
	 * @param array|object $data Banner data.
	 * @return void
	 */
	public function read_direct( $data ) {
		$this->set_data( $data );
	}

	/**
	 * Assign data to objects
	 *
	 * @param array|object $data Array of data.
	 * @return void
	 */
	public function set_data( $data ) {
		if ( isset( $data->banner_id ) ) {
			$this->set_multi_item_data(
				array(
					'name'             => $data->name,
					'slug'             => $data->slug,
					'status'           => $data->status,
					'settings'         => $data->settings,
					'contents'         => $data->contents,
					'default'          => $data->banner_default,
					'target_countries' => isset( $data->target_countries ) ? $data->target_countries : array(),
					'priority'         => isset( $data->priority ) ? (int) $data->priority : 0,
				)
			);
			$this->set_loaded( true );
		}
	}
	/**
	 * Read cookie data from database
	 *
	 * @param object $banner Instance of Banner.
	 * @return void
	 */
	public function read( $banner ) {
		$banner->set_defaults();
		$data = $this->controller->get_item( $banner->get_id() );
		$this->set_data( $data );
	}

	/**
	 * Insert a new banner on the database.
	 *
	 * @param object $banner Consent banner object.
	 * @return void
	 */
	public function create( $banner ) {
		$this->controller->create_item( $banner );
	}
	/**
	 * Save a banner while propagating update failures to the REST API.
	 *
	 * @return int|false Banner ID on success.
	 */
	public function save() {
		if ( ! $this->get_id() ) {
			return parent::save();
		}
		if ( ! $this->get_loaded() || ! $this->update( $this ) ) {
			return false;
		}
		return $this->get_id();
	}

	/**
	 * Update banner data.
	 *
	 * @param Banner $banner Instance of Banner.
	 * @return bool Whether the database update succeeded.
	 */
	public function update( $banner ) {
		return $this->controller->update_item( $banner );
	}
	/**
	 * Set banner settings
	 *
	 * @since 3.0.0
	 * @param array $data Settings data.
	 * @return void
	 */
	public function set_settings( $data ) {
		$key = 'settings';
		if ( array_key_exists( $key, $this->data ) ) {
			$this->verified_withdrawal_alternative = ! empty( $data['config']['revisitConsent']['verifiedAlternative'] );
			$default_type       = self::get_default_config_type( $data );
			$data               = self::sanitize_settings( array( $this, 'sanitize_option' ), $data, $this->controller->get_default_configs( $default_type ) );
			$this->data[ $key ] = $data;
		}
	}
	/**
	 * Set contents for a banner
	 *
	 * @since 3.0.0
	 * @param array $data Banner contents of all selected languages.
	 * @return void
	 */
	public function set_contents( $data ) {
		$key = 'contents';
		if ( array_key_exists( $key, $this->data ) ) {
			$data      = $this->normalize_multilingual_data( $data );
			$contents  = array();
			$languages = faz_selected_languages();
			foreach ( $languages as $lang ) {
				$contents[ $lang ] = isset( $data[ $lang ] ) ? $this->sanitize_contents( $data[ $lang ], $this->get_translations( $lang ) ) : array();
			}
			$this->data[ $key ] = $contents;
		}
	}
	/**
	 * Set banner default status
	 *
	 * @since 3.0.0
	 * @param boolean $default Default status to be set.
	 * @return void
	 */
	public function set_default( $default = false ) {
		$key = 'default';
		if ( array_key_exists( $key, $this->data ) ) {
			$this->data[ $key ] = (bool) $default;
		}
	}

	/**
	 * Set the list of country codes this banner targets.
	 *
	 * Stored as a normalised array of ISO-3166 alpha-2 codes. An empty array
	 * means "match every visitor" (the pre-1.13.18 default behaviour).
	 *
	 * @since 1.14.0
	 * @param array|string $countries Array of country codes, or a JSON string.
	 * @return void
	 */
	public function set_target_countries( $countries ) {
		$key = 'target_countries';
		if ( ! array_key_exists( $key, $this->data ) ) {
			return;
		}
		if ( is_string( $countries ) ) {
			$decoded   = json_decode( $countries, true );
			$countries = is_array( $decoded ) ? $decoded : array();
		}
		$countries = is_array( $countries ) ? $countries : array();
		$normalised = array();
		foreach ( $countries as $code ) {
			if ( ! is_string( $code ) ) {
				continue;
			}
			$code = strtoupper( trim( $code ) );
			if ( 1 === preg_match( '/^[A-Z]{2}$/', $code ) && ! in_array( $code, $normalised, true ) ) {
				$normalised[] = $code;
			}
		}
		sort( $normalised );
		$this->data[ $key ] = $normalised;
	}

	/**
	 * Set the priority used to break ties when multiple banners target the
	 * same country. Higher wins.
	 *
	 * @since 1.14.0
	 * @param int $priority Non-negative integer; negative values are clamped to 0.
	 * @return void
	 */
	public function set_priority( $priority = 0 ) {
		$key = 'priority';
		if ( ! array_key_exists( $key, $this->data ) ) {
			return;
		}
		$priority = (int) $priority;
		$this->data[ $key ] = $priority < 0 ? 0 : $priority;
	}
	/**
	 * Set banner status
	 *
	 * @since 3.0.0
	 * @param boolean $status Default status to be set.
	 * @return void
	 */
	public function set_status( $status = false ) {
		$key = 'status';
		if ( array_key_exists( $key, $this->data ) ) {
			$this->data[ $key ] = (bool) $status;
		}
	}
	/**
	 * Get banner settings
	 *
	 * @since 3.0.0
	 * @return array
	 */
	public function get_settings() {
		$settings = array();
		$key      = 'settings';
		if ( array_key_exists( $key, $this->data ) ) {
			$settings = ( is_string( $this->data[ $key ] ) ) ? json_decode( $this->data[ $key ], true ) : $this->data[ $key ];
			if ( is_array( $settings ) ) {
				$default_type = self::get_default_config_type( $settings );
				$settings     = self::sanitize_settings( array( $this, 'sanitize_option' ), $settings, $this->controller->get_default_configs( $default_type ) );
				if ( $this->verified_withdrawal_alternative ) {
					$settings['config']['revisitConsent']['verifiedAlternative'] = true;
				}
			}
		}
		return $settings;
	}

	/**
	 * Apply non-persistent runtime fixes required for a working opt-out UI.
	 *
	 * Classic (including the banner+pushdown and box+pushdown combinations) has no
	 * opt-out popup. A CCPA banner, or a GDPR+CCPA banner with Do Not Sell
	 * enabled, must therefore render with a popup-capable layout. This changes
	 * only the in-memory Banner object used for frontend output; the editor
	 * remains responsible for migrating and saving the stored configuration.
	 *
	 * @return bool Whether the in-memory settings changed.
	 */
	public function apply_runtime_layout_compatibility() {
		$properties = $this->get_settings();
		if ( ! is_array( $properties ) ) {
			return false;
		}

		$settings = isset( $properties['settings'] ) && is_array( $properties['settings'] )
			? $properties['settings']
			: array();
		$config   = isset( $properties['config'] ) && is_array( $properties['config'] )
			? $properties['config']
			: array();

		$law        = isset( $settings['applicableLaw'] ) ? sanitize_key( $settings['applicableLaw'] ) : 'gdpr';
		$type       = isset( $settings['type'] ) ? sanitize_key( $settings['type'] ) : 'box';
		$ptype      = isset( $settings['preferenceCenterType'] ) ? sanitize_key( $settings['preferenceCenterType'] ) : 'popup';
		// The nested buttons.elements.donotSell branch is the canonical
		// Do-Not-Sell flag that survives sanitize_settings.
		$dns_status = isset( $config['notice']['elements']['buttons']['elements']['donotSell']['status'] )
			? (bool) $config['notice']['elements']['buttons']['elements']['donotSell']['status']
			: false;

		// Back-fill from the legacy direct key. Very old "Both" (GDPR + US) banners
		// stored Do-Not-Sell only at config.notice.elements.donotSell.status, which
		// sanitize_settings drops (it is absent from the default config). Read it
		// from the RAW stored settings so a legacy US opt-out is not silently lost
		// when such a banner renders — otherwise the button is never enabled and
		// the banner degrades to pure GDPR.
		if ( ! $dns_status && isset( $this->data['settings'] ) ) {
			$raw = is_string( $this->data['settings'] )
				? json_decode( $this->data['settings'], true )
				: $this->data['settings'];
			if ( is_array( $raw ) && ! empty( $raw['config']['notice']['elements']['donotSell']['status'] ) ) {
				$dns_status = true;
			}
		}
		$changed = false;

		// CCPA and "Both" (gdpr + Do-Not-Sell on) require the first-party opt-out
		// entry point; the block below enables the canonical nested button branch
		// when missing, covering both cases (a separate ccpa-only enable here
		// would be redundant — its write can never win over this one).
		$shows_do_not_sell = 'ccpa' === $law || $dns_status;
		if ( $shows_do_not_sell ) {
			if ( empty( $properties['config']['notice']['elements']['buttons']['elements']['donotSell']['status'] ) ) {
				if ( ! isset( $properties['config']['notice']['elements']['buttons']['elements']['donotSell'] )
					|| ! is_array( $properties['config']['notice']['elements']['buttons']['elements']['donotSell'] ) ) {
					$properties['config']['notice']['elements']['buttons']['elements']['donotSell'] = array();
				}
				$properties['config']['notice']['elements']['buttons']['elements']['donotSell']['status'] = true;
				$changed = true;
			}
		}
		if ( $shows_do_not_sell && empty( $config['optoutPopup']['status'] ) ) {
			if ( ! isset( $properties['config']['optoutPopup'] ) || ! is_array( $properties['config']['optoutPopup'] ) ) {
				$properties['config']['optoutPopup'] = array();
			}
			$properties['config']['optoutPopup']['status'] = true;
			$changed = true;
		}

		// Classic banners never have a soft cookie wall — enforce it regardless of
		// how the setting reached the database (REST bypass, import, legacy save).
		if ( 'classic' === $type && ! empty( $properties['settings']['softCookieWall'] ) ) {
			$properties['settings']['softCookieWall'] = false;
			$changed = true;
		}

		if ( $shows_do_not_sell && 'classic' === $type ) {
			$properties['settings']['type']                 = 'box';
			$properties['settings']['preferenceCenterType'] = 'popup';
			$position = isset( $settings['position'] ) ? sanitize_key( $settings['position'] ) : '';
			if ( ! in_array( $position, array( 'bottom-left', 'bottom-right' ), true ) ) {
				$properties['settings']['position'] = 'bottom-left';
			}
			if ( isset( $properties['config']['categoryPreview'] ) && is_array( $properties['config']['categoryPreview'] ) ) {
				$properties['config']['categoryPreview']['status'] = false;
			}
			$changed = true;
		} elseif ( $shows_do_not_sell && ( 'banner' === $type || 'box' === $type ) && 'pushdown' === $ptype ) {
			$properties['settings']['preferenceCenterType'] = 'popup';
			if ( isset( $properties['config']['categoryPreview'] ) && is_array( $properties['config']['categoryPreview'] ) ) {
				$properties['config']['categoryPreview']['status'] = false;
			}
			$changed = true;
		}

		if ( $changed ) {
			$this->data['settings'] = $properties;
		}

		return $changed;
	}

	/**
	 * Render an opt-out (CCPA) banner as an opt-in (GDPR) one, for this request.
	 *
	 * A visitor whose jurisdiction needs an opt-in banner, on a site whose
	 * active banners are all opt-out, used to get no banner at all: the
	 * opt-out notice would misstate their rules, so it was hidden and only the
	 * blocking stayed. Most such sites never meant it. Geo-Targeting is on by
	 * default, and switching the one banner to CCPA was enough to leave every
	 * European visitor, and on a site with no country source every visitor,
	 * with no way to consent.
	 *
	 * The banner keeps its look: type, position, theme, colours and every other
	 * style. What depends on the law takes the GDPR defaults: the buttons and
	 * panels the two default configurations switch differently (accept,
	 * reject, settings, preference centre, Do Not Sell, the opt-out popup...),
	 * no close button (X) next to Reject, whatever the banner allows its own
	 * visitors, a consent lifetime no longer than the GDPR default, and the default GDPR
	 * text of each language, since the banner's own text was written for an
	 * opt-out notice. Nothing is saved.
	 *
	 * @param string $law Law to render as. Only 'gdpr' is supported.
	 * @return bool Whether the banner was changed.
	 */
	public function apply_runtime_law_rendition( $law ) {
		if ( 'gdpr' !== $law || 'ccpa' !== $this->get_law() ) {
			return false;
		}
		$properties = $this->get_settings();
		if ( ! is_array( $properties ) ) {
			return false;
		}
		$gdpr = Controller::get_default_configs( 'gdpr' );
		$ccpa = Controller::get_default_configs( 'ccpa' );
		if ( ! is_array( $gdpr ) || ! is_array( $ccpa ) ) {
			return false;
		}

		$config               = isset( $properties['config'] ) && is_array( $properties['config'] ) ? $properties['config'] : array();
		$properties['config'] = self::apply_law_switches(
			$config,
			isset( $gdpr['config'] ) && is_array( $gdpr['config'] ) ? $gdpr['config'] : array(),
			isset( $ccpa['config'] ) && is_array( $ccpa['config'] ) ? $ccpa['config'] : array()
		);
		$properties['settings']['applicableLaw'] = 'gdpr';
		// "Allow Close (X) alongside Reject" is a non-EU option: the X beside a
		// labelled Reject is the double dismissal EDPB Guidelines 03/2022 and
		// the Garante count as a dark pattern, and Template::prepare_html()
		// keeps the X whenever this is on. It is a setting, not one of the
		// config switches apply_law_switches() carries, so it is reset here.
		$properties['settings']['allowCloseButtonWithReject'] = false;
		$gdpr_expiry = isset( $gdpr['settings']['consentExpiry']['value'] ) ? (int) $gdpr['settings']['consentExpiry']['value'] : 0;
		$expiry      = isset( $properties['settings']['consentExpiry']['value'] ) ? (int) $properties['settings']['consentExpiry']['value'] : 0;
		if ( $gdpr_expiry > 0 && ( $expiry <= 0 || $expiry > $gdpr_expiry ) ) {
			$properties['settings']['consentExpiry']['value'] = $gdpr_expiry;
		}

		$contents = $this->normalize_multilingual_data( $this->data['contents'] );
		$this->data['settings'] = $properties;
		$this->data['contents'] = array();
		// Policy URLs are site configuration, not law-specific notice copy.
		// Build a COMPLETE GDPR language slot before restoring its link: a
		// link-only slot would bypass get_contents()'s catalogue fallback and
		// leave the title, description and button labels empty.
		foreach ( $contents as $lang => $content ) {
			$content = is_string( $content ) ? json_decode( $content, true ) : $content;
			$link = isset( $content['notice']['elements']['privacyLink'] ) ? $content['notice']['elements']['privacyLink'] : '';
			if ( ! is_string( $link ) || '' === trim( $link ) ) {
				continue;
			}
			$translated = $this->get_translations( $lang );
			$translated['notice']['elements']['privacyLink'] = $link;
			$this->data['contents'][ $lang ] = $translated;
		}
		$this->runtime_rendition = 'gdpr';
		return true;
	}

	/**
	 * Law the banner is rendered as for this request, or '' for its own.
	 *
	 * The template cache keys on it, so the opt-in rendition and the banner's
	 * own opt-out markup never overwrite each other's stored copy.
	 *
	 * @return string
	 */
	public function get_runtime_rendition() {
		return $this->runtime_rendition;
	}

	/**
	 * Set every non-style value on which the two law defaults disagree to the
	 * target law's default, and leave the rest of the banner as it is.
	 *
	 * Derived from the two default files rather than listed here, so a switch
	 * added to them later is carried without touching this method.
	 *
	 * @param array $config Banner config.
	 * @param array $target Default config of the law to render as.
	 * @param array $source Default config of the banner's own law.
	 * @return array
	 */
	private static function apply_law_switches( $config, $target, $source ) {
		foreach ( $target as $key => $value ) {
			if ( 'styles' === $key ) {
				continue;
			}
			$from = array_key_exists( $key, $source ) ? $source[ $key ] : null;
			if ( is_array( $value ) ) {
				$current        = isset( $config[ $key ] ) && is_array( $config[ $key ] ) ? $config[ $key ] : array();
				$config[ $key ] = self::apply_law_switches( $current, $value, is_array( $from ) ? $from : array() );
			} elseif ( $value !== $from ) {
				$config[ $key ] = $value;
			}
		}
		return $config;
	}

	/**
	 * Repair untouched notice copy that belongs to the other law.
	 *
	 * This is deliberately non-persistent and only changes an empty description
	 * or one that still exactly matches the bundled default for the other law.
	 * Customised copy is never changed.
	 *
	 * @return bool Whether the in-memory contents changed.
	 */
	public function apply_runtime_law_content_compatibility() {
		if ( ! array_key_exists( 'contents', $this->data ) ) {
			return false;
		}

		$properties = $this->get_settings();
		$settings   = isset( $properties['settings'] ) && is_array( $properties['settings'] )
			? $properties['settings']
			: array();
		$law        = isset( $settings['applicableLaw'] ) ? sanitize_key( $settings['applicableLaw'] ) : 'gdpr';
		// "Both" is stored as applicableLaw='gdpr' (+ Do-Not-Sell on) and, like
		// pure GDPR, uses the neutral GDPR default copy — see fazLawToDescKey()
		// in banner.js for the mixed-audience rationale.
		$new_key    = 'ccpa' === $law ? 'ccpa' : 'gdpr';
		$old_key    = 'ccpa' === $new_key ? 'gdpr' : 'ccpa';
		$contents   = $this->normalize_multilingual_data( $this->data['contents'] );
		$changed    = false;

		foreach ( $contents as $lang => &$content ) {
			// A language entry may still be a JSON string (not yet decoded by
			// normalize_multilingual_data); decode it so its description is read
			// correctly instead of being treated as empty and wrongly repaired.
			if ( is_string( $content ) ) {
				$decoded = json_decode( $content, true );
				if ( is_array( $decoded ) ) {
					$content = $decoded;
				}
			}
			if ( ! is_array( $content ) ) {
				continue;
			}
			// Skip languages whose stored content is effectively blank. Such a
			// language is rendered entirely from its bundled {lang}.json
			// translation by get_contents()'s array_empty_assoc() fallback —
			// writing only the law-default description here would leave a
			// partial entry (description set, title/buttons still empty) that
			// makes the language look "non-blank", defeating that whole-language
			// fallback and blanking the title/labels on non-default locales.
			if ( empty( self::array_empty_assoc( $content ) ) ) {
				continue;
			}
			$defaults    = self::get_law_notice_descriptions( $lang );
			$current     = isset( $content['notice']['elements']['description'] )
				? $content['notice']['elements']['description']
				: '';
			$current     = self::normalize_notice_description( $current );
			$old_default = array( self::normalize_notice_description( $defaults[ $old_key ] ) );
			// A slot saved while its language had no catalogue holds the English
			// copy, so the previous law's default is the English one there; the
			// localised default alone no longer matches it once a catalogue ships.
			// Both the resolved English copy (a downloaded en catalogue may reword
			// it) and the shipped one, which is what such a slot was filled from.
			if ( 'en' !== $lang ) {
				$english       = self::get_law_notice_descriptions( 'en' );
				$shipped       = self::shipped_english_contents();
				$old_default[] = self::normalize_notice_description( $english[ $old_key ] );
				if ( isset( $shipped[ $old_key ]['notice']['elements']['description'] ) ) {
					$old_default[] = self::normalize_notice_description( $shipped[ $old_key ]['notice']['elements']['description'] );
				}
			}
			$new_default = isset( $defaults[ $new_key ] ) ? $defaults[ $new_key ] : '';

			if ( ( '' === $current || in_array( $current, $old_default, true ) )
				&& '' !== $new_default
				&& self::normalize_notice_description( $new_default ) !== $current ) {
				if ( ! isset( $content['notice'] ) || ! is_array( $content['notice'] ) ) {
					$content['notice'] = array();
				}
				if ( ! isset( $content['notice']['elements'] ) || ! is_array( $content['notice']['elements'] ) ) {
					$content['notice']['elements'] = array();
				}
				$content['notice']['elements']['description'] = $new_default;
				$changed = true;
			}
		}
		unset( $content );

		if ( $changed ) {
			$this->data['contents'] = $contents;
		}

		return $changed;
	}

	/**
	 * Normalize notice HTML for conservative default-copy comparisons.
	 *
	 * @param mixed $value Notice description.
	 * @return string
	 */
	private static function normalize_notice_description( $value ) {
		// The same folding the stored-copy repair uses, so both recognise the
		// whitespace an editor adds between paragraphs and neither ignores markup.
		return self::fold_text( $value );
	}

	/**
	 * Pick the matching default config tree for sanitization.
	 *
	 * Partial admin payloads must be backfilled from the correct law-specific
	 * defaults, otherwise CCPA banners can silently inherit GDPR-only flags.
	 *
	 * @param array $settings Banner settings payload.
	 * @return string
	 */
	private static function get_default_config_type( $settings ) {
		$law = isset( $settings['settings']['applicableLaw'] ) ? sanitize_key( $settings['settings']['applicableLaw'] ) : 'gdpr';
		return 'ccpa' === $law ? 'ccpa' : 'gdpr';
	}

	/**
	 * Excludes items from sanitizing multiple times.
	 *
	 * @return array
	 */
	public static function get_excludes() {
		return array(
			'selected',
			'headers',
			'locations',
			'regions',
			'country',
		);
	}
	/**
	 * Return type of the banner
	 *
	 * @return string
	 */
	public function get_type() {
		$config = $this->get_settings();
		return isset( $config['settings']['type'] ) ? $config['settings']['type'] : 'box';
	}

	/**
	 * Get the type of law used in the current banner.
	 *
	 * @return string
	 */
	public function get_law() {
		$config = $this->get_settings();
		return isset( $config['settings']['applicableLaw'] ) ? $config['settings']['applicableLaw'] : 'gdpr';
	}
	/**
	 * Get the default state of a banner.
	 *
	 * @return boolean
	 */
	public function get_default() {
		return (bool) $this->get_object_data( 'default' );
	}
	/**
	 * Get the default state of a banner.
	 *
	 * @return boolean
	 */
	public function get_status() {
		return (bool) $this->get_object_data( 'status' );
	}

	/**
	 * Get the list of ISO-3166 alpha-2 country codes this banner targets.
	 *
	 * An empty array means "match every visitor". The Controller's
	 * get_active_banner_for_country() consumes this to pick the right banner
	 * for the visitor's detected country.
	 *
	 * @since 1.14.0
	 * @return array
	 */
	public function get_target_countries() {
		$raw = $this->get_object_data( 'target_countries' );
		if ( is_string( $raw ) ) {
			$decoded = json_decode( $raw, true );
			return is_array( $decoded ) ? $decoded : array();
		}
		return is_array( $raw ) ? $raw : array();
	}

	/**
	 * Get the tie-break priority for this banner. Higher wins.
	 *
	 * @since 1.14.0
	 * @return int
	 */
	public function get_priority() {
		return (int) $this->get_object_data( 'priority' );
	}

	/**
	 * Get current language of the banner
	 *
	 * @return string|boolean
	 */
	public function get_language() {
		if ( '' === $this->language ) {
			return faz_default_language();
		}
		return is_string( $this->language ) ? sanitize_text_field( $this->language ) : false;
	}
	/**
	 * Get banner contents
	 *
	 * @param string $language Get language based content of each banner.
	 * @return array
	 */
	public function get_contents( $language = '' ) {
		$contents  = array();
		$key       = 'contents';
		$current   = $this->get_language();
		$languages = faz_selected_languages( $current );
		if ( array_key_exists( $key, $this->data ) ) {
			$data = $this->normalize_multilingual_data( $this->data[ $key ] );
			foreach ( $languages as $lang ) {
				$content           = isset( $data[ $lang ] ) ? $data[ $lang ] : array();
				$content           = empty( self::array_empty_assoc( $content ) ) ? $this->get_translations( $lang ) : $content;
				$content           = is_string( $content ) ? json_decode( $content, true ) : $content;
				$content           = self::translate_stored_defaults( $content, $lang, $this->get_law() );
				$contents[ $lang ] = $this->sanitize_contents( $content );
			}
		}
		if ( '' !== $language ) {
			return isset( $contents[ $language ] ) ? $contents[ $language ] : array();
		}
		return $contents;
	}

	/**
	 * Notice description for a SINGLE language, resolved cheaply.
	 *
	 * Unlike get_contents() this does not loop over and sanitize every selected
	 * language — it resolves only the requested language (with the same
	 * empty→get_translations() fallback) and returns its raw notice description.
	 * Used by the template cache signature so a cache-hit render does not
	 * re-sanitize the whole multilingual content tree on every page load. The
	 * raw value is a valid fingerprint: sanitize_contents() is deterministic, so
	 * the raw description changes iff the rendered one does.
	 *
	 * @param string $lang Language code; defaults to the current language.
	 * @return string
	 */
	public function get_notice_description( $lang = '' ) {
		if ( ! array_key_exists( 'contents', $this->data ) ) {
			return '';
		}
		$lang    = '' !== $lang ? $lang : $this->get_language();
		$data    = $this->normalize_multilingual_data( $this->data['contents'] );
		$content = isset( $data[ $lang ] ) ? $data[ $lang ] : array();
		if ( empty( self::array_empty_assoc( $content ) ) ) {
			$content = $this->get_translations( $lang );
		}
		if ( is_string( $content ) ) {
			$content = json_decode( $content, true );
		}
		if ( ! is_array( $content ) ) {
			return '';
		}
		$content = self::translate_stored_defaults( $content, $lang, $this->get_law() );
		return isset( $content['notice']['elements']['description'] )
			? (string) $content['notice']['elements']['description']
			: '';
	}
	/**
	 * Sanitize all the banner before insert or retrieval
	 *
	 * @since 3.0.0
	 * @param callable $function Callback function.
	 * @param array    $settings input array.
	 * @param array    $defaults Default settings of the banner.
	 * @return array
	 */
	public static function sanitize_settings( $function, $settings, $defaults ) {
		$result  = array();
		$excludes = self::get_excludes();
		foreach ( $defaults as $key => $data ) {
			$value = isset( $settings[ $key ] ) ? $settings[ $key ] : $data;
			if ( in_array( $key, $excludes, true ) ) {
				$result[ $key ] = $function( $key, $value );
			} elseif ( is_array( $data ) ) {
				$result[ $key ] = self::sanitize_settings( $function, is_array( $value ) ? $value : array(), $data );
			} elseif ( is_string( $key ) ) {
				$result[ $key ] = $function( $key, is_scalar( $value ) ? $value : $data );
			}
		}
		return $result;
	}

	/**
	 * Sanitize all the banner before insert or retrieval
	 *
	 * @param array      $contents input array.
	 * @param array|bool $defaults Default settings.
	 * @return array
	 */
	public function sanitize_contents( $contents, $defaults = false ) {
		$result   = array();
		$defaults = false === $defaults ? $this->get_default_contents() : $defaults;
		foreach ( $defaults as $key => $data ) {
			$value    = isset( $contents[ $key ] ) ? $contents[ $key ] : $data;
			$defaults = $data;

			if ( is_array( $value ) ) {
				$result[ $key ] = $this->sanitize_contents( $value, $defaults );
			} else {
				if ( is_string( $key ) ) {
					$result[ $key ] = $this->sanitize_content( $key, $value );
				}
			}
		}
		return $result;
	}

	/**
	 * Check if an array is associative or indexed
	 *
	 * @param array $array Input array.
	 * @return Boolean
	 */
	public static function array_has_key( $array ) {
		if ( count( array_filter( array_keys( $array ), 'is_string' ) ) === 0 ) {
			return false;
		}
		return true;
	}

	/**
	 * Generate the template HTML for a banner
	 *
	 * @since 3.0.0
	 * @return array
	 */
	public function get_template() {
		$object = $this->controller->get_template( $this );
		$data   = array(
			'html'   => '',
			'styles' => '',
		);
		if ( ! $object ) {
			return $data;
		}
		$data['html']   = $object->get_html();
		$data['styles'] = $object->get_styles();
		return $data;
	}

	/**
	 * Sanitize the option values
	 *
	 * @param string $option The name of the option.
	 * @param string $value  The unsanitised value.
	 * @return string Sanitized value.
	 */
	public static function sanitize_option( $option, $value ) {
		switch ( $option ) {
			case 'enableBanner':
			case 'enableConsentLog':
			case 'title':
			case 'enable':
			case 'isLink':
			case 'noFollow':
			case 'newTab':
			case 'minimizeOnClick':
			case 'categoryInNotice':
			case 'brandLogo':
			case 'fazLogo':
			case 'text':
			case 'activeText':
			case 'inActiveText':
			case 'alwaysEnabledText':
			case 'poweredByLogo':
			case 'noticeToggler':
			case 'reloadOnAccept':
			case 'enableCallbacks':
			case 'status':
			case 'softCookieWall':
				$value = faz_sanitize_bool( $value );
				break;
			case 'color':
			case 'border-color':
			case 'background-color':
			case 'hover-color':
			case 'hover-background-color':
			case 'hover-border-color':
			case 'custom-color':
			case 'custom-background-color':
			case 'custom-border-color':
				// Admin-set colour values are later emitted as CSS custom-property
				// values (class-template.php). esc_attr() at output does NOT strip
				// CSS metacharacters ({ } ;), so sanitise to a strict colour here
				// (hex / rgba / transparent) — a value like "red;}@import url(...)"
				// would otherwise break out of the custom-property declaration into
				// free-form CSS on every page.
				$value = faz_sanitize_color( $value );
				break;
			case 'borderRadius':
				// Emitted as a CSS custom-property value by class-template.php,
				// exactly like the colours above, so it needs the same strict
				// shape check here — esc_attr() at output does not stop a value
				// from closing the declaration and injecting free-form CSS.
				$value = faz_sanitize_css_length( $value );
				break;
			case 'noticeOpacity':
				// Becomes the alpha of the notice background colour, emitted
				// as a custom-property value like borderRadius above.
				$value = faz_sanitize_opacity_percent( $value );
				break;
			case 'textAlign':
				$value = faz_sanitize_text_align( $value );
				break;
			case 'widgetSize':
				// Revisit widget side, written into a CSS rule by class-template.php.
				$value = faz_sanitize_pixel_size( $value, 30, 100 );
				break;
			case 'imageSize':
				// Revisit icon or image side, written into a CSS rule like widgetSize.
				$value = faz_sanitize_pixel_size( $value, 12, 100 );
				break;
			case 'placement':
				$value = faz_sanitize_logo_placement( $value );
				break;
			case 'url':
				// A link or image address, '#' when unset. It reaches the visitor's
				// page in the banner config, so a dangerous scheme is dropped here.
				$value = is_string( $value ) ? esc_url_raw( $value ) : '';
				break;
			case 'customCSS':
				// customCSS field removed from the admin UI in 1.13.11 for
				// wp.org compliance ("plugins must not allow arbitrary code
				// insertion"). The case is kept so legacy DB rows survive
				// sanitize_meta_field() unchanged, but the value is never
				// rendered (see frontend/class-frontend.php and
				// admin/modules/banners/api/class-api.php for the inert
				// render path).
				$value = is_scalar( $value ) ? wp_strip_all_tags( (string) $value ) : '';
				break;
			case 'buttonOrder':
				$value = self::sanitize_button_order( $value );
				break;
			default:
				$value = faz_sanitize_text( $value );
				break;
		}
		return $value;
	}

	/**
	 * Resolve a stored notice button order to one of BUTTON_ORDERS.
	 *
	 * A whitelist, not a text filter: the value decides the markup order of
	 * the consent choices, so anything that is not one of the allowed orders
	 * (a REST write, an import, an order that separates Accept from Reject)
	 * falls back to the default instead of being passed through.
	 *
	 * @param mixed $value Stored or submitted value.
	 * @return string One of BUTTON_ORDERS.
	 */
	public static function sanitize_button_order( $value ) {
		$value = is_string( $value ) ? strtolower( trim( $value ) ) : '';
		return in_array( $value, self::BUTTON_ORDERS, true ) ? $value : self::BUTTON_ORDERS[0];
	}

	/**
	 * Rewrite the notice button shortcodes of a template into the given order.
	 *
	 * Every shipped template writes the three choices as one run of shortcodes
	 * inside the notice-buttons wrapper, `[faz_settings] [faz_reject]
	 * [faz_accept]`, followed by `[faz_donot_sell]` where the law needs it.
	 * Reordering the shortcodes before they render puts the buttons in the
	 * chosen order in the markup itself, so focus order and visual order stay
	 * the same (WCAG 2.4.3) — CSS `order` would only move what is seen. Do Not
	 * Sell is not touched and stays last. A template without that exact run
	 * (a custom one) is returned unchanged.
	 *
	 * @param string $html  Template HTML with shortcodes.
	 * @param string $order One of BUTTON_ORDERS.
	 * @return string
	 */
	public static function apply_button_order( $html, $order ) {
		$html  = is_string( $html ) ? $html : '';
		$order = self::sanitize_button_order( $order );
		if ( self::BUTTON_ORDERS[0] === $order ) {
			return $html;
		}
		$shortcodes = array(
			'settings' => '[faz_settings]',
			'reject'   => '[faz_reject]',
			'accept'   => '[faz_accept]',
		);
		$ordered = array();
		foreach ( explode( '-', $order ) as $button ) {
			$ordered[] = $shortcodes[ $button ];
		}
		$pattern = '/\[faz_settings\](\s*)\[faz_reject\](\s*)\[faz_accept\]/';
		return (string) preg_replace_callback(
			$pattern,
			static function ( $m ) use ( $ordered ) {
				return $ordered[0] . $m[1] . $ordered[1] . $m[2] . $ordered[2];
			},
			$html
		);
	}

	/**
	 * Sanitize the contents
	 *
	 * @param string $option The name of the option.
	 * @param string $value  The unsanitised value.
	 * @return string Sanitized value.
	 */
	public function sanitize_content( $option, $value ) {
		switch ( $option ) {
			case 'description':
				$value = faz_sanitize_content( $value );
				break;
			default:
				$value = faz_sanitize_text( $value );
				break;
		}
		return $value;
	}

	/**
	 * Returns default contents to be loaded while creating the banner.
	 *
	 * @return array
	 */
	public static function get_default_contents() {
		$contents = wp_cache_get( 'faz_contents_default', 'faz_banner_contents' );
		if ( ! $contents ) {
			$contents = faz_read_json_file( dirname( __FILE__ ) . '/contents/default.json' );
			wp_cache_set( 'faz_contents_default', $contents, 'faz_banner_contents', 12 * HOUR_IN_SECONDS );
		}
		return $contents;
	}

	/**
	 * Default notice description text for each law, in a given language.
	 *
	 * Used by the banner editor so that switching the law dropdown can re-load
	 * the law-appropriate copy. The CCPA description names the "Do Not Sell"
	 * link and the consent-preferences icon; the GDPR description does not.
	 * Without this, changing the law updates donotSell.status but leaves the
	 * old copy in place, so a CCPA description can survive on a GDPR banner and
	 * promise a link the layout no longer renders.
	 *
	 * @param string $lang Language code (falls back to the bundled en.json).
	 * @return array { gdpr: string, ccpa: string }
	 */
	public static function get_law_notice_descriptions( $lang = 'en' ) {
		$safe_lang = sanitize_file_name( (string) $lang );
		$cache_key = 'faz_law_notice_desc_' . ( '' !== $safe_lang ? $safe_lang : 'en' );
		// Object-cached: this is called per language on every frontend render
		// (the runtime law-content compatibility pass) and on the banner-editor
		// page load, so avoid re-reading the JSON files each time.
		$cached = wp_cache_get( $cache_key, 'faz_banner_contents' );
		if ( is_array( $cached ) ) {
			return $cached;
		}

		// Resolved through the same merge the frontend renders from, so the
		// untouched-default baseline this method reports cannot disagree with
		// what a visitor actually sees. It used to assemble its own, differently
		// gated, view of the same files.
		$data = self::resolve_bundled_contents( $safe_lang );
		$out = array(
			'gdpr' => '',
			'ccpa' => '',
		);
		foreach ( array( 'gdpr', 'ccpa' ) as $law ) {
			if ( isset( $data[ $law ]['notice']['elements']['description'] ) && is_string( $data[ $law ]['notice']['elements']['description'] ) ) {
				$out[ $law ] = $data[ $law ]['notice']['elements']['description'];
			}
		}
		wp_cache_set( $cache_key, $out, 'faz_banner_contents', 12 * HOUR_IN_SECONDS );
		return $out;
	}

	/**
	 * Get contents by language.
	 *
	 * @param string $lang Language code.
	 * @param string $key Specific key if any.
	 * @return array
	 */
	public function get_translations( $lang = '', $key = '' ) {
		$contents = self::resolve_bundled_contents( $lang );
		$law      = $this->get_law();
		return isset( $contents[ $law ] ) && is_array( $contents[ $law ] ) ? $contents[ $law ] : array();
	}

	/**
	 * The shipped banner copy for one language, both laws, fully resolved.
	 *
	 * English is the base and every other source is laid over it FIELD BY FIELD.
	 * The previous shape took one whole catalogue or another, which meant a
	 * downloaded translation covering half the banner silently dropped the
	 * bundled wording for the other half, and a language whose downloaded file
	 * was missing never consulted its bundled catalogue at all — that second
	 * branch sat behind is_faz_translated(), a hard-coded list of 41 codes, so a
	 * site on any other locale could not reach a catalogue however complete.
	 *
	 * A value equal to the English default is skipped for a non-English target:
	 * downloaded catalogues carry untranslated strings verbatim, and letting one
	 * through would overwrite a bundled translation with the English it fell back
	 * from.
	 *
	 * @param string $lang Language code.
	 * @return array Full contents tree keyed by law.
	 */
	public static function resolve_bundled_contents( $lang = '' ) {
		$safe_lang = sanitize_file_name( (string) $lang );
		$cache_key = 'faz_contents_v2_' . ( '' !== $safe_lang ? $safe_lang : 'en' );
		$contents  = wp_cache_get( $cache_key, 'faz_banner_contents' );
		// Not `! $contents`: a legitimately empty result would be recomputed on
		// every request, and the read is four JSON files.
		if ( false === $contents ) {
			$english     = faz_read_json_file( __DIR__ . '/contents/en.json' );
			$english     = is_array( $english ) ? $english : array();
			$bundled     = faz_read_json_file( __DIR__ . '/contents/' . $safe_lang . '.json' );
			$upload_dir  = wp_upload_dir();
			$translation = faz_read_json_file( trailingslashit( $upload_dir['basedir'] ) . 'fazcookie/languages/banners/' . $safe_lang . '.json' );
			$downloaded  = isset( $translation['banner_data'] ) && is_array( $translation['banner_data'] ) ? $translation['banner_data'] : array();

			$contents = $english;
			foreach ( array( $bundled, $downloaded ) as $catalogue ) {
				if ( is_array( $catalogue ) ) {
					$contents = self::overlay_contents( $contents, $catalogue, $english, 'en' !== $safe_lang );
				}
			}
			wp_cache_set( $cache_key, $contents, 'faz_banner_contents', 12 * HOUR_IN_SECONDS );
		}
		return is_array( $contents ) ? $contents : array();
	}

	/**
	 * Discard every cached view of one language's shipped copy.
	 *
	 * Two caches derive from the same downloaded file and both go stale when it is
	 * replaced: the resolved contents tree, and the law-notice baseline the banner
	 * editor compares against. Clearing only the first leaves the editor reporting
	 * a default that no longer matches what the frontend renders — the precise
	 * disagreement that folding both onto one resolver was meant to end.
	 *
	 * @param string $lang Language code.
	 * @return void
	 */
	public static function flush_translation_cache( $lang ) {
		$safe_lang = sanitize_file_name( (string) $lang );
		if ( '' === $safe_lang ) {
			return;
		}
		wp_cache_delete( 'faz_contents_v2_' . $safe_lang, 'faz_banner_contents' );
		wp_cache_delete( 'faz_law_notice_desc_' . $safe_lang, 'faz_banner_contents' );
	}

	/**
	 * Replace English defaults previously stored in a non-English slot.
	 *
	 * Saving the banner writes the copy of every selected language, and for a
	 * language with no catalogue that copy is the English fallback. Once stored
	 * the slot is no longer empty, so get_contents() never falls back to the
	 * catalogue again: shipping one later (Croatian, in 1.36.1) changed nothing
	 * on a site that had already saved its banner. The same repair already runs
	 * for category names in Cookie_Categories::translate_stored_value().
	 *
	 * A leaf is replaced only while it still equals the shipped English default
	 * at the same path, with whitespace and case folded so an editor reflow
	 * still matches. Markup is compared as it is: a link or emphasis the
	 * administrator added to the default sentence makes it their wording, and
	 * it stays. The cost is the case the categories
	 * accept too: English chosen on purpose in a non-English slot cannot be told
	 * apart from English inherited, and is translated.
	 *
	 * @param mixed  $content Stored contents of one language.
	 * @param string $lang    Language of that slot.
	 * @param string $law     Banner law (gdpr, ccpa).
	 * @return mixed The contents, with untouched English defaults translated.
	 */
	public static function translate_stored_defaults( $content, $lang, $law ) {
		if ( 'en' === $lang || ! is_array( $content ) ) {
			return $content;
		}
		$english = self::shipped_english_contents();
		$local   = self::resolve_bundled_contents( $lang );
		if ( ! isset( $english[ $law ], $local[ $law ] ) || ! is_array( $english[ $law ] ) || ! is_array( $local[ $law ] ) ) {
			return $content;
		}
		return self::replace_english_leaves( $content, $english[ $law ], $local[ $law ] );
	}

	/**
	 * The English copy as shipped in contents/en.json, without any downloaded
	 * catalogue laid over it: the copy a slot without a catalogue was saved from.
	 *
	 * @return array
	 */
	private static function shipped_english_contents() {
		static $english = null;
		if ( null === $english ) {
			$english = faz_read_json_file( __DIR__ . '/contents/en.json' );
			$english = is_array( $english ) ? $english : array();
		}
		return $english;
	}

	/**
	 * Walk translate_stored_defaults() over one subtree.
	 *
	 * @param array $stored  Stored subtree.
	 * @param array $english Same subtree of the English catalogue.
	 * @param array $local   Same subtree of the resolved catalogue for the slot's language.
	 * @return array
	 */
	private static function replace_english_leaves( $stored, $english, $local ) {
		foreach ( $stored as $k => $value ) {
			if ( is_array( $value ) ) {
				if ( isset( $english[ $k ], $local[ $k ] ) && is_array( $english[ $k ] ) && is_array( $local[ $k ] ) ) {
					$stored[ $k ] = self::replace_english_leaves( $value, $english[ $k ], $local[ $k ] );
				}
				continue;
			}
			if ( ! is_string( $value ) || '' === trim( $value ) || ! isset( $english[ $k ], $local[ $k ] ) ) {
				continue;
			}
			if ( ! is_string( $english[ $k ] ) || ! is_string( $local[ $k ] ) || $local[ $k ] === $english[ $k ] ) {
				continue;
			}
			if ( self::fold_text( $value ) === self::fold_text( $english[ $k ] ) ) {
				$stored[ $k ] = $local[ $k ];
			}
		}
		return $stored;
	}

	/**
	 * Comparable form of a copy string: whitespace and case folded, markup kept.
	 *
	 * @param string $text Text to fold.
	 * @return string
	 */
	private static function fold_text( $text ) {
		// Whitespace around a paragraph tag is layout an editor adds; anywhere
		// else a space between two inline elements is part of the text.
		$plain = trim( (string) preg_replace( array( '/\s+/u', '/\s*(<\/?p\b[^>]*>)\s*/u' ), array( ' ', '$1' ), (string) $text ) );
		return function_exists( 'mb_strtolower' ) ? mb_strtolower( $plain, 'UTF-8' ) : strtolower( $plain );
	}

	/**
	 * Lay one catalogue over another, leaf by leaf.
	 *
	 * @param array $base         Tree to write into.
	 * @param array $catalogue    Tree to read from.
	 * @param array $english      Same subtree of the English catalogue, for the skip test.
	 * @param bool  $skip_english Whether a value equal to the English default is ignored.
	 * @return array
	 */
	private static function overlay_contents( $base, $catalogue, $english, $skip_english ) {
		foreach ( $catalogue as $k => $value ) {
			if ( is_array( $value ) ) {
				$base[ $k ] = self::overlay_contents(
					isset( $base[ $k ] ) && is_array( $base[ $k ] ) ? $base[ $k ] : array(),
					$value,
					isset( $english[ $k ] ) && is_array( $english[ $k ] ) ? $english[ $k ] : array(),
					$skip_english
				);
				continue;
			}
			if ( ! is_string( $value ) || '' === trim( $value ) ) {
				continue;
			}
			if ( $skip_english && isset( $english[ $k ] ) && is_string( $english[ $k ] ) && $value === $english[ $k ] ) {
				continue;
			}
			$base[ $k ] = $value;
		}
		return $base;
	}
	/**
	 * Get selected languages for the banner.
	 *
	 * @return array
	 */
	public function get_selected_languages() {
		$settings = $this->get_settings();
		return isset( $settings['settings']['languages']['selected'] ) ? $settings['settings']['languages']['selected'] : array();
	}

	/**
	 * Check if an associative array is empty.
	 *
	 * @param array $array Array to be checked.
	 * @return array
	 */
	public function array_empty_assoc( $array = array() ) {
		return array_filter( self::compare( $array ) );
	}

	/**
	 * Compare two deeply neseted array.
	 *
	 * @param array   $contents Array of contents.
	 * @param boolean $defaults Default items in an array.
	 * @param array   $result Final result.
	 * @return array
	 */
	public static function compare( $contents = array(), $defaults = false, $result = array() ) {
		$defaults = false === $defaults ? self::get_default_contents() : $defaults;
		foreach ( $defaults as $key => $data ) {
			$value    = isset( $contents[ $key ] ) ? $contents[ $key ] : $data;
			$defaults = $data;
			if ( is_array( $value ) ) {
				$result = self::compare( $value, $defaults, $result );
			} else {
				$result[] = $value;
			}
		}
		return $result;
	}
}
