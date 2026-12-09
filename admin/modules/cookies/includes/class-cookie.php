<?php
/**
 * Class Cookie file.
 *
 * @package FazCookie
 */

namespace FazCookie\Admin\Modules\Cookies\Includes;

use FazCookie\Includes\Store;
use FazCookie\Includes\Cookie_Content_I18n;
use FazCookie\Admin\Modules\Cookies\Includes\Cookie_Controller;

if ( ! defined( 'ABSPATH' ) ) {
	exit; // Exit if accessed directly.
}

// This model is also loaded directly by standalone tests and CLI utilities,
// where the plugin autoloader is intentionally unavailable.
require_once dirname( __DIR__, 4 ) . '/includes/class-cookie-content-i18n.php';

/**
 * Handles Cookies Operation
 *
 * @class       Cookie
 * @version     3.0.0
 * @package     FazCookie
 */
class Cookie extends Store {

	/**
	 * Where a catalogued item lives in the browser. 'cookie' is the default and
	 * is never written to meta, so every row that predates the field reads as a
	 * cookie.
	 */
	const STORAGE_KINDS = array( 'cookie', 'local', 'session' );

	/**
	 * When the browser scan first observed an item: already there when the page
	 * finished loading, or only afterwards. The second says nothing about the
	 * cause: the scan simulates an interaction at that point, but a timer or a
	 * slow request ends there too.
	 */
	const TRIGGERS = array( 'load', 'after_load' );

	/**
	 * Cached result of get_meta() to avoid repeated json_decode calls.
	 *
	 * @var array|null
	 */
	private $decoded_meta = null;

	/**
	 * Data array, with defaults.
	 *
	 * @var array
	 */
	protected $data = array(
		'name'          => '',
		'slug'          => '',
		'description'   => array(),
		'duration'      => array(),
		'domain'        => '',
		'category'      => '',
		'type'          => '',
		'discovered'    => false,
		'url_pattern'   => '',
		'meta'          => '',
		'date_created'  => null,
		'date_modified' => null,
	);

	/**
	 * Constructor
	 *
	 * @param mixed $data ID or slug of the cookie.
	 */
	public function __construct( $data = '' ) {
		parent::__construct( $data );
		if ( is_int( $data ) && 0 !== $data ) {
			$this->set_id( $data );
		}
		if ( isset( $data->cookie_id ) ) {
			$this->set_id( $data->cookie_id );
			$this->read_direct( $data );
		} else {
			$this->get_data_from_db();
		}
	}

	/**
	 * Create a new cookie
	 *
	 * @param object $object instance of Cookie_Categories.
	 * @return void
	 */
	public function create( $object ) {
		Cookie_Controller::get_instance()->create_item( $object );
	}

	/**
	 * Read cookie data from database
	 *
	 * @param object $cookie instance of Cookie_Categories.
	 * @return void
	 */
	public function read( $cookie ) {
		$this->set_defaults();
		$data = Cookie_Controller::get_instance()->get_item( $cookie->get_id() );
		$this->set_data( $data );
	}

	/**
	 * Assign data to objects
	 *
	 * @param array|object $data Array of data.
	 * @return void
	 */
	public function set_data( $data ) {
		$this->decoded_meta = null;
		if ( isset( $data->cookie_id ) ) {
			// The stored meta is loaded as it is, not through set_meta(): that
			// setter strips the script keys for a user without unfiltered_html,
			// and doing so on READ removed an administrator's opt-in/opt-out
			// scripts from memory, so any later save by that user (a
			// description edit, a bulk category move) persisted the loss. What
			// the user writes is still gated, in set_meta(). It comes first
			// because set_name() cleans a name by the kind of the row.
			$this->set_object_data( 'meta', $data->meta );
			$this->set_multi_item_data(
				array(
					'name'          => $data->name,
					'slug'          => $data->slug,
					'description'   => $data->description,
					'domain'        => $data->domain,
					'duration'      => $data->duration,
					'category'      => $data->category,
					'type'          => $data->type,
					'discovered'    => $data->discovered,
					'url_pattern'   => $data->url_pattern,
					'date_created'  => $data->date_created,
					'date_modified' => $data->date_modified,
				)
			);
			$this->decoded_meta = null;
			$this->set_loaded( true );
		}
	}

	/**
	 * Read directly from the data object given.
	 * Used for assigning data to object if it is already fetched from API or DB.
	 *
	 * @param array|object $data Category data.
	 * @return void
	 */
	public function read_direct( $data ) {
		$this->set_data( $data );
	}

	/**
	 * Get an array of data required for APIs.
	 *
	 * Note: Script fields (opt_in_script, opt_out_script) are intentionally
	 * excluded here because they are admin-only and only valid in the REST
	 * 'edit' context. Use get_script_data() to retrieve them, and merge the
	 * result in REST callers that should expose the scripts.
	 *
	 * Note: 'id' here is the row IDENTITY, not a settable field — and it is
	 * named 'id', NOT 'cookie_id' as the database column is. Any caller that
	 * replays this array back through setters (the recycle-bin restore does)
	 * must drop it: handing it to set_id() sends Store::save() down the UPDATE
	 * branch, which for a deleted row matches nothing, and for a reused id
	 * overwrites an unrelated cookie. Prefer an explicit allowlist of fields
	 * over a blind set_{key} dispatch over these keys.
	 *
	 * @return array
	 */
	public function get_prepared_data() {
		return array(
			'id'            => $this->get_id(),
			'name'          => $this->get_name(),
			'slug'          => $this->get_slug(),
			'description'   => $this->get_description(),
			'duration'      => $this->get_duration(),
			'type'          => $this->get_type(),
			'domain'        => $this->get_domain(),
			'discovered'    => $this->is_discovered(),
			'url_pattern'   => $this->get_url_pattern(),
			'category'      => $this->get_category(),
			'transfer'      => $this->get_transfer(),
			// Public, non-script metadata (#360). The service id is the stable key
			// under which window.getFazConsent().services reports this cookie; the
			// policy URL is shown under the cookie row in every declaration surface;
			// the flag only decides WHEN the opt-in script runs, never what it is,
			// so none of the three needs the unfiltered_html gate. The service id is
			// the one the runtime actually exposes, '' for a row it does not
			// (scanner-discovered, necessary, a provider's own cookie, a cross-
			// category clash): showing a key that getFazConsent().services never
			// answers would send an integrator to gate on undefined.
			'service_id'    => $this->get_exposed_service_id(),
			'policy_url'    => $this->get_policy_url(),
			'opt_in_run_each_load' => $this->get_opt_in_run_each_load(),
			// Scan provenance and review state. Read-only through REST except
			// the review stamp, which only the `reviewed` flag writes.
			'storage'       => $this->get_storage(),
			'trigger'       => $this->get_trigger(),
			'last_reviewed' => $this->get_last_reviewed(),
			'date_created'  => $this->get_date_created(),
			'date_modified' => $this->get_date_modified(),
		);
	}

	/**
	 * Get the admin-only script fields for this cookie.
	 *
	 * These fields are kept separate from get_prepared_data() so that callers
	 * which do not run inside the REST 'edit' context (and therefore must not
	 * leak raw JS) do not receive them by default.
	 *
	 * @return array
	 */
	public function get_script_data() {
		return array(
			'opt_in_script'  => $this->get_opt_in_script(),
			'opt_out_script' => $this->get_opt_out_script(),
		);
	}

	/**
	 * What the controller answered for the last update(): false when the
	 * write failed, 0 when no row changed, null before any update.
	 *
	 * @var int|false|null
	 */
	private $last_update_result = null;

	/**
	 * Update cookie category data
	 *
	 * @param object $object Instance of Cookie.
	 * @return void
	 */
	public function update( $object ) {
		$this->last_update_result = Cookie_Controller::get_instance()->update_item( $object );
	}

	/**
	 * Whether the last update() was refused by the database.
	 *
	 * save() returns the id either way, so this is the only place a caller
	 * can tell a stored row from one that was not written.
	 *
	 * @return bool
	 */
	public function update_failed() {
		return false === $this->last_update_result;
	}

	/**
	 * Delete a cookie category from database
	 *
	 * @param object $object Cookie object.
	 * @return void
	 */
	public function remove( $object ) {
		Cookie_Controller::get_instance()->delete_item( $object );
	}

	/**
	 * Get the type of a cookie
	 *
	 * @return int
	 */
	public function get_type() {
		return absint( $this->get_object_data( 'type' ) );
	}

	/**
	 * Get the cookie duration
	 *
	 * @return array
	 */
	public function get_duration() {
		$contents        = array();
		$prop            = 'duration';
		$data            = $this->normalize_multilingual_data( $this->get_object_data( $prop ) );
		$default         = faz_default_language();
		$languages       = faz_selected_languages();
		$default_content = isset( $data[ $default ] ) ? $data[ $default ] : '';
		foreach ( $languages as $lang ) {
			$content           = isset( $data[ $lang ] ) ? $data[ $lang ] : '';
			if ( empty( $content ) ) {
				$content = $this->get_translations( $lang, $prop );
			} else {
				// A non-empty value is not automatically a localised one. Scanners and
				// imports write the same English string into every language slot, so
				// the Italian column held "2 years" and was skipped here for being
				// non-empty — the mixed-language declaration issue #214 is about,
				// surviving inside the fix for it.
				//
				// Safe to attempt because the resolver refuses anything it does not
				// recognise: duration() parses a strict "<number> <english unit>" or a
				// named special and returns '' otherwise, so an already-Italian "2 anni"
				// and a free-form "1 year or longer" both fall through untouched. It is
				// the resolver's refusal, not this branch, that protects authored text.
				$translated = $this->translate_stored_value( $lang, $prop, $content );
				$content    = '' !== $translated ? $translated : $content;
			}
			$content           = empty( $content ) && 'view' === $this->get_context() ? $default_content : $content;
			$contents[ $lang ] = is_string( $content ) ? wp_kses_post( self::unslash_legacy( $content ) ) : '';
		}
		// Preserve extra language keys beyond faz_selected_languages().
		foreach ( $data as $lang => $content ) {
			if ( ! isset( $contents[ $lang ] ) && is_string( $content ) ) {
				$contents[ $lang ] = wp_kses_post( self::unslash_legacy( $content ) );
			}
		}
		return $contents;
	}

	/**
	 * Return the cookie domain
	 *
	 * @return string
	 */
	public function get_domain() {
		return sanitize_text_field( $this->get_object_data( 'domain' ) );
	}

	/**
	 * Get cookie category id
	 *
	 * @return int
	 */
	public function get_category() {
		return absint( $this->get_object_data( 'category' ) );
	}

	/**
	 * Check whether the cookie is added manually or not.
	 *
	 * @return boolean
	 */
	public function is_discovered() {
		return (bool) $this->get_object_data( 'discovered' );
	}

	/**
	 * Get URL patterns for script blocking purposes.
	 *
	 * @return string
	 */
	public function get_url_pattern() {
		return $this->get_object_data( 'url_pattern' );
	}

	/**
	 * Whether a script URL pattern is too broad to act on.
	 *
	 * The pattern is matched as a substring of every script and iframe URL on
	 * the page, and it also feeds the category map: a row whose pattern is
	 * "/" or "js" in a non-necessary category would hold back nearly every
	 * script on the site until that category is accepted. A pattern needs at
	 * least four letters or digits to name something specific; an empty one
	 * means "no pattern" and is not too broad.
	 *
	 * A named call such as `fbq(`, `ga(` or Adobe's `s.t(` is the exception.
	 * The same map judges inline scripts, where a pattern without a URL shape
	 * is a code signature (Frontend::code_signature_in()), and a call names
	 * the tracker's own entry point however short its name is. Treating such
	 * a row as patternless would let the inline snippet it held back on 1.40.0
	 * run before consent. A global whose name starts with `_` or `$`, the
	 * command-queue convention of `_paq`, `_gaq`, `_kmq` or `_cio` (shipped
	 * blocker templates use some of these), is code for the same reason: no
	 * host or file name looks like it. Both still need two letters or digits,
	 * so `a(`, `$(` or `_a` is refused. A bare three-letter name such as
	 * `ttq` or `www` cannot be told from a word of a URL by its shape, so it
	 * stays refused: write it as the call, `ttq(`.
	 *
	 * @param string $pattern Pattern as stored.
	 * @return boolean
	 */
	public static function is_too_broad_url_pattern( $pattern ) {
		$pattern = trim( (string) $pattern );
		if ( '' === $pattern ) {
			return false;
		}
		$alnum = preg_match_all( '/[a-z0-9]/i', $pattern );
		// A file name is judged without its extension and a `.min` before
		// it: `n.js`, `in.js` or `ab.min.js` is one or two letters followed
		// by an extension every script URL has, so it is a fragment of
		// countless names (`*.min.js`, `main.js`), not a file of its own.
		// A query or fragment after it adds nothing specific: WordPress puts
		// `?ver=` on almost every enqueued script, so `n.js?ver=` is as broad
		// as `n.js`. The name is read up to the first `?` or `#`.
		$path = preg_replace( '/[?#].*$/s', '', $pattern );
		if ( preg_match( '/^(.*?)(?:\.min)?\.(?:js|mjs|cjs|css|map|json|php|html?)$/i', $path, $file ) && preg_match_all( '/[a-z0-9]/i', $file[1] ) < 3 ) {
			return true;
		}
		if ( $alnum >= 4 ) {
			return self::is_generic_url_pattern( $pattern );
		}
		// A host as short as `t.co` names one provider: a label, a dot and a
		// top-level domain of two letters or more, three letters or digits
		// in all (`a.b` and `.js` stay refused).
		if ( $alnum >= 3 && preg_match( '/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i', $pattern ) ) {
			return self::is_generic_url_pattern( $pattern );
		}
		$is_named_call    = 1 === preg_match( '/^[A-Za-z_$][A-Za-z0-9_$]*(?:\s*\.\s*[A-Za-z_$][A-Za-z0-9_$]*)*\s*\(/', $pattern );
		$is_queue_global  = 1 === preg_match( '/^[_$][A-Za-z0-9_$]*$/', $pattern );
		return ! ( ( $is_named_call || $is_queue_global ) && $alnum >= 2 );
	}

	/**
	 * Whether a pattern only spells parts that nearly every script URL shares.
	 *
	 * Four letters are not enough on their own: `https`, `wp-content`,
	 * `wp-includes/js` or `jquery.min.js` count enough of them, yet every
	 * script of a WordPress site matches one, and in a non-necessary category
	 * the row would hold back the whole site. The pattern is split on `/`,
	 * `.`, `:` and `?`; when every part is a generic one (a scheme, `www`,
	 * WordPress's own folders, generic asset folders and file names) or the
	 * site's own host, it names no script in particular.
	 *
	 * @param string $pattern Pattern, trimmed.
	 * @return boolean
	 */
	private static function is_generic_url_pattern( $pattern ) {
		$pattern = strtolower( $pattern );
		$own     = array();
		foreach ( array( 'home_url', 'site_url' ) as $address ) {
			if ( function_exists( $address ) && function_exists( 'wp_parse_url' ) ) {
				$host = wp_parse_url( (string) call_user_func( $address ), PHP_URL_HOST );
				if ( is_string( $host ) && '' !== $host ) {
					$host        = strtolower( $host );
					$own[ $host ] = true;
					$own[ preg_replace( '/^www\./', '', $host ) ] = true;
				}
			}
		}
		// The site's own host names every first-party script, alone or
		// followed only by generic parts (`mysite.example/wp-content/`). It is
		// taken off the front, with any scheme and `www.`, and what follows is
		// judged like any other pattern; a distinctive path after it
		// (`mysite.example/wp-content/plugins/chat-loader`) still passes.
		$bare = preg_replace( '#^(?:[a-z]+:)?//#', '', trim( $pattern, " \t/" ) );
		$bare = preg_replace( '/^www\./', '', $bare );
		foreach ( array_keys( $own ) as $host ) {
			if ( $bare === $host || 0 === strpos( $bare, $host . '/' ) || 0 === strpos( $bare, $host . ':' ) || 0 === strpos( $bare, $host . '?' ) ) {
				$pattern = (string) substr( $bare, strlen( $host ) );
				break;
			}
		}
		$generic = array_flip(
			array(
				'http', 'https', 'www', 'com', 'net', 'org',
				'wp', 'wp-content', 'wp-includes', 'wp-admin', 'wp-json', 'plugins', 'themes', 'uploads', 'mu-plugins',
				'js', 'css', 'min', 'map', 'json', 'php', 'html', 'ver',
				'jquery', 'jquery-migrate', 'script', 'scripts', 'assets', 'asset', 'static', 'dist', 'build', 'lib', 'libs',
				'vendor', 'vendors', 'cdn', 'src', 'public', 'files', 'file', 'main', 'app', 'index', 'bundle', 'frontend',
				'admin-ajax', 'ajax', 'api', 'v1', 'v2', 'v3',
			)
		);
		$parts = preg_split( '#[/.:?=&*\s]+#', $pattern, -1, PREG_SPLIT_NO_EMPTY );
		if ( ! $parts ) {
			return true;
		}
		foreach ( $parts as $part ) {
			if ( ! isset( $generic[ $part ] ) && ! isset( $own[ $part ] ) ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * Return cookie meta data.
	 *
	 * Three key classes are handled distinctly on read:
	 *   - Script keys (opt_in_script, opt_out_script) are preserved as-is
	 *     because sanitize_textarea_field() strips HTML tags, which would
	 *     corrupt JS code. These keys are admin-only and are JSON-encoded
	 *     before reaching the browser.
	 *   - Structured keys (transfer) hold an associative array, not a scalar.
	 *     Running sanitize_textarea_field() over an array returns '' (PHP casts
	 *     the array to an empty string), which would silently blank the whole
	 *     third-country-transfer sub-object on every read/persist cycle. They
	 *     are routed to a dedicated structural sanitiser instead.
	 *   - Everything else is a scalar and is sanitised with
	 *     sanitize_textarea_field() as before.
	 *
	 * @return array
	 */
	public function get_meta() {
		if ( null !== $this->decoded_meta ) {
			return $this->decoded_meta;
		}
		$meta            = array();
		$raw             = $this->get_object_data( 'meta' );
		$data            = is_string( $raw ) ? json_decode( $raw, true ) : ( is_array( $raw ) ? $raw : array() );
		$script_keys     = array( 'opt_in_script', 'opt_out_script' );
		$structured_keys = array( 'transfer' );
		if ( ! is_array( $data ) ) {
			$this->decoded_meta = $meta;
			return $meta;
		}
		foreach ( $data as $key => $item ) {
			if ( in_array( $key, $script_keys, true ) ) {
				$meta[ $key ] = (string) $item;
			} elseif ( in_array( $key, $structured_keys, true ) ) {
				$meta[ $key ] = $this->sanitize_transfer_meta( $item );
			} elseif ( 'policy_url' === $key ) {
				// A URL, not free text: sanitize_textarea_field() would keep a
				// javascript: scheme and mangle nothing useful. The dedicated
				// sanitiser keeps http(s) only.
				$meta[ $key ] = self::sanitize_policy_url_value( $item );
			} elseif ( 'service_id' === $key ) {
				// The frozen public key: the same alphabet derive_service_id()
				// produces, so a hand-edited value cannot smuggle anything else in.
				$meta[ $key ] = is_string( $item ) ? sanitize_key( $item ) : '';
			} elseif ( 'opt_in_run_each_load' === $key ) {
				// Strict bool: sanitize_textarea_field() would turn `true` into
				// the string "1" and `false` into "", and a later `! empty()`
				// read would then treat the string "false" as on.
				$meta[ $key ] = self::sanitize_bool_value( $item );
			} else {
				$meta[ $key ] = sanitize_textarea_field( $item );
			}
		}
		$this->decoded_meta = $meta;
		return $meta;
	}

	/**
	 * Return the opt-in script for this cookie (raw JS, admin-only).
	 *
	 * @return string
	 */
	public function get_opt_in_script() {
		$meta = $this->get_meta();
		return isset( $meta['opt_in_script'] ) ? (string) $meta['opt_in_script'] : '';
	}

	/**
	 * Return the opt-out script for this cookie (raw JS, admin-only).
	 *
	 * @return string
	 */
	public function get_opt_out_script() {
		$meta = $this->get_meta();
		return isset( $meta['opt_out_script'] ) ? (string) $meta['opt_out_script'] : '';
	}

	/**
	 * Set the opt-in script, merging into the existing meta JSON.
	 *
	 * Routes through set_meta() so the
	 * sanitize_meta_for_current_user capability gate (unfiltered_html
	 * required) applies on this write path too — set_meta is documented as
	 * the single source of truth for every wp_faz_cookies.meta write, and
	 * this setter must honour that invariant rather than reach for
	 * set_object_data directly.
	 *
	 * @param string $script JavaScript to execute when this cookie's category is accepted.
	 * @return void
	 */
	public function set_opt_in_script( $script ) {
		$meta                   = $this->get_meta();
		$meta['opt_in_script']  = (string) $script;
		$this->set_meta( $meta );
	}

	/**
	 * Set the opt-out script, merging into the existing meta JSON.
	 *
	 * Routes through set_meta() — same rationale as set_opt_in_script
	 * above.
	 *
	 * @param string $script JavaScript to execute when this cookie's category is rejected or revoked.
	 * @return void
	 */
	public function set_opt_out_script( $script ) {
		$meta                    = $this->get_meta();
		$meta['opt_out_script']  = (string) $script;
		$this->set_meta( $meta );
	}

	/**
	 * Stable public identifier of this cookie as a consent "service".
	 *
	 * This is the key under which window.getFazConsent().services reports the
	 * cookie's effective consent, and the id of its per-service toggle when
	 * per-service consent is on (#360). It derives from the slug, falling back
	 * to the cookie name — the admin "Add cookie" form never sets a slug, so
	 * most hand-declared rows only have a name. sanitize_title() turns
	 * "Booking Widget" into "booking-widget" before sanitize_key() enforces the
	 * same [a-z0-9_-] alphabet every Known_Providers id already lives in.
	 *
	 * @return string '' when neither slug nor name yields a usable key.
	 */
	public function get_service_id() {
		return self::service_id_for_row( $this->get_slug(), $this->get_name(), $this->get_meta() );
	}

	/**
	 * The key window.getFazConsent().services reports this cookie under, or ''
	 * when the runtime does not expose it as a declared service.
	 *
	 * Read from the same inventory map the frontend builds the services from,
	 * so the REST client and the admin dialog can never disagree with it.
	 *
	 * @return string
	 */
	public function get_exposed_service_id() {
		$id = (int) $this->get_id();
		if ( $id < 1 || $this->is_discovered() || ! class_exists( __NAMESPACE__ . '\\Cookie_Controller' ) ) {
			return '';
		}
		$map = Cookie_Controller::get_instance()->get_declared_service_map();
		return isset( $map['by_cookie'][ $id ] ) ? (string) $map['by_cookie'][ $id ] : '';
	}

	/**
	 * Carry a frozen service id into this row — the recycle-bin restore and a
	 * settings import replay it from the snapshot, so a cookie that was renamed
	 * after its first save, or got a -2 suffix, comes back under the key
	 * integrators and returning visitors' svc.<id> tokens already use (#365
	 * review). An empty value is a no-op: save() then freezes a fresh id, and
	 * a restored key now held by another category is re-resolved there.
	 *
	 * Not a REST field: the schema marks service_id readonly, so neither the
	 * single-item nor the bulk endpoint dispatches to this setter.
	 *
	 * @param string $service_id Key from a snapshot.
	 * @return void
	 */
	public function set_service_id( $service_id ) {
		$service_id = is_string( $service_id ) ? sanitize_key( $service_id ) : '';
		if ( '' === $service_id ) {
			return;
		}
		$meta               = $this->get_meta();
		$meta['service_id'] = $service_id;
		// set_object_data(), not set_meta(), for the reason documented on save().
		$this->set_object_data( 'meta', $meta );
		$this->decoded_meta = null;
	}

	/**
	 * The service id of a raw row: the one frozen in its meta when it was saved,
	 * else the derivation from slug or name.
	 *
	 * The frozen copy is what makes the id stable (#365 review). Derived on every
	 * read, it changed when the operator fixed a typo in the cookie name, or when
	 * a later release added a Known_Providers entry with the same key — and the
	 * integrator's getFazConsent().services[id] check, plus every returning
	 * visitor's svc.<id> token, silently stopped matching. Rows saved before the
	 * id was frozen still derive, exactly as before.
	 *
	 * @param string       $slug Row slug (may be '').
	 * @param string       $name Row name.
	 * @param array|string $meta Decoded meta array, or the raw JSON column.
	 * @return string
	 */
	public static function service_id_for_row( $slug, $name, $meta ) {
		if ( is_string( $meta ) && '' !== $meta ) {
			$meta = json_decode( $meta, true );
		}
		if ( is_array( $meta ) && isset( $meta['service_id'] ) && is_string( $meta['service_id'] ) ) {
			$stored = sanitize_key( $meta['service_id'] );
			if ( '' !== $stored ) {
				return $stored;
			}
		}
		return self::derive_service_id( $slug, $name );
	}

	/**
	 * Save the cookie, freezing its service id on the first save of a declared row.
	 *
	 * Only hand-declared rows get one: a scanner-discovered row is never a
	 * service of its own (its provider is). The id must not collide with a
	 * declared cookie in ANOTHER category, which the runtime could not expose
	 * (one key cannot answer for two categories): it gets a -2, -3… suffix
	 * instead. A same-category match keeps the shared key on purpose — two rows
	 * whose names collapse to one key are one declared thing to the visitor.
	 *
	 * The check runs on every save, not only the first (#365 review): moving a
	 * row whose key it shares with a sibling into another category would
	 * otherwise leave one key in two categories, and the runtime would drop
	 * whichever row came second — possibly the sibling nobody touched. The row
	 * being saved is the one that moves; an id nothing contests is never
	 * rewritten.
	 *
	 * Written through set_object_data(), not set_meta(): the latter strips the
	 * script keys for a user without unfiltered_html, and assigning an id must
	 * never cost a row the scripts an administrator gave it.
	 *
	 * @return int
	 */
	public function save() {
		if ( ! $this->is_discovered() ) {
			$meta       = $this->get_meta();
			$stored     = isset( $meta['service_id'] ) ? (string) $meta['service_id'] : '';
			$service_id = '' !== $stored ? $stored : self::derive_service_id( $this->get_slug(), $this->get_name() );
			if ( '' !== $service_id && class_exists( __NAMESPACE__ . '\\Cookie_Controller' ) ) {
				$service_id = Cookie_Controller::get_instance()->unique_declared_service_id( $service_id, (int) $this->get_category(), (int) $this->get_id() );
			}
			if ( '' !== $service_id && $service_id !== $stored ) {
				$this->write_service_id( $service_id );
			}
		}
		$saved = parent::save();
		// The REST handlers build their response before the faz_after_update_cookie
		// action busts the caches, so drop the map here: the response must already
		// carry the key this save just exposed.
		if ( ! $this->is_discovered() && class_exists( __NAMESPACE__ . '\\Cookie_Controller' ) ) {
			Cookie_Controller::get_instance()->forget_declared_service_map();
		}
		return $saved;
	}

	/**
	 * Write meta.service_id without set_meta()'s script stripping.
	 *
	 * @param string $service_id Sanitised id.
	 * @return void
	 */
	private function write_service_id( $service_id ) {
		$meta               = $this->get_meta();
		$meta['service_id'] = $service_id;
		$this->set_object_data( 'meta', $meta );
		$this->decoded_meta = null;
	}

	/**
	 * Whether a cookie name belongs to a Known_Providers service.
	 *
	 * Such a cookie already has an owner — the provider's toggle and key — so a
	 * hand-declared row for it (an operator adding `_ga` because the scanner
	 * missed it) must not become a second service for the same cookie: the
	 * preference centre would show two toggles, and the most-restrictive
	 * shredder rule would delete `_ga` for a visitor who granted Google
	 * Analytics but left the duplicate off (#365 review). Exact names and
	 * trailing-wildcard patterns (`_ga_*`), the same matching the shredder uses.
	 *
	 * @param string $name Cookie name.
	 * @return bool
	 */
	public static function is_provider_cookie_name( $name ) {
		$name = (string) $name;
		if ( '' === $name || ! class_exists( '\\FazCookie\\Includes\\Known_Providers' ) ) {
			return false;
		}
		foreach ( \FazCookie\Includes\Known_Providers::get_all() as $provider ) {
			if ( empty( $provider['cookies'] ) || ! is_array( $provider['cookies'] ) ) {
				continue;
			}
			foreach ( $provider['cookies'] as $pattern ) {
				$pattern = (string) $pattern;
				if ( $pattern === $name ) {
					return true;
				}
				if ( false !== strpos( $pattern, '*' ) && preg_match( '/^' . str_replace( '\\*', '.*', preg_quote( $pattern, '/' ) ) . '$/', $name ) ) {
					return true;
				}
			}
		}
		return false;
	}

	/**
	 * The service-id derivation behind get_service_id(), callable on raw row
	 * values so the frontend scripts map (which reads wp_faz_cookies directly,
	 * without building a Cookie per row) tags each script with the same key the
	 * per-service toggle and getFazConsent().services use.
	 *
	 * @param string $slug Row slug (may be '').
	 * @param string $name Row name.
	 * @return string '' when neither yields a usable key.
	 */
	public static function derive_service_id( $slug, $name ) {
		$base = is_string( $slug ) ? trim( $slug ) : '';
		if ( '' === $base ) {
			$base = is_string( $name ) ? sanitize_text_field( $name ) : '';
		}
		if ( '' === $base ) {
			return '';
		}
		$title = function_exists( 'sanitize_title' ) ? sanitize_title( $base ) : strtolower( preg_replace( '/\s+/', '-', $base ) );
		$id    = sanitize_key( $title );
		if ( '' === $id ) {
			return '';
		}
		// The Known_Providers ids are reserved: a cookie an operator happened to
		// name "google-analytics" must not share a key with the provider
		// toggle, or getFazConsent().services[id] would answer with the
		// provider's consent and the declared cookie would vanish from the per-
		// service lists (first id wins there). The suffix is deterministic and
		// applied here, at the one derivation every surface (REST, admin dialog,
		// store, scripts map) goes through, so they keep agreeing.
		if ( class_exists( '\\FazCookie\\Includes\\Known_Providers' ) ) {
			$providers = \FazCookie\Includes\Known_Providers::get_all();
			if ( is_array( $providers ) && isset( $providers[ $id ] ) ) {
				$id .= '-cookie';
			}
		}
		return $id;
	}

	/**
	 * Return the provider's privacy-policy URL for this cookie ('' when unset).
	 *
	 * Shown under the cookie row in the banner preference centre, the generated
	 * policy and the [faz_cookie_table] shortcode so the visitor can read the
	 * third party's own policy before deciding (#360).
	 *
	 * @return string
	 */
	public function get_policy_url() {
		$meta = $this->get_meta();
		return isset( $meta['policy_url'] ) ? (string) $meta['policy_url'] : '';
	}

	/**
	 * Set the provider's privacy-policy URL, merging into the existing meta.
	 *
	 * Routes through set_meta() like every other meta write. Reachable from the
	 * REST single-item update, the bulk endpoint and settings import via the
	 * generic set_{key}() dispatch, because `policy_url` is a schema property.
	 *
	 * @param string $url Raw URL.
	 * @return void
	 */
	public function set_policy_url( $url ) {
		$meta               = $this->get_meta();
		$meta['policy_url'] = self::sanitize_policy_url_value( $url );
		$this->set_meta( $meta );
	}

	/**
	 * Whether the opt-in script must ALSO run on every later page load while
	 * the cookie's category stays accepted — not only at the moment of the
	 * accept click (#360).
	 *
	 * @return bool
	 */
	public function get_opt_in_run_each_load() {
		$meta = $this->get_meta();
		return isset( $meta['opt_in_run_each_load'] ) && true === $meta['opt_in_run_each_load'];
	}

	/**
	 * Set the "run the opt-in script on every page load" flag.
	 *
	 * @param mixed $flag Anything the strict bool allowlist recognises.
	 * @return void
	 */
	public function set_opt_in_run_each_load( $flag ) {
		$meta                         = $this->get_meta();
		$meta['opt_in_run_each_load'] = self::sanitize_bool_value( $flag );
		$this->set_meta( $meta );
	}

	/**
	 * Where the browser keeps this item: a cookie, or a Web Storage key.
	 *
	 * The catalogue began as a list of cookies, but what ePrivacy art. 5(3)
	 * regulates is storing or reading information on the visitor's device, and
	 * localStorage / sessionStorage keys written by a third-party script are
	 * that just as much as a cookie is. The browser scan imports them into the
	 * same table so they are categorised, declared and consented to like a
	 * cookie; this field is what lets every surface say "Local storage"
	 * instead of presenting the key as a cookie. Rows without it are cookies.
	 *
	 * @return string One of self::STORAGE_KINDS.
	 */
	public function get_storage() {
		$meta = $this->get_meta();
		return self::normalize_storage_kind( isset( $meta['storage'] ) ? $meta['storage'] : '' );
	}

	/**
	 * When the scan first saw this item: there when the page had loaded, or
	 * only afterwards (see TRIGGERS). '' when unknown: rows declared by hand or
	 * inferred from a script URL, and items the scan could not time because two
	 * pages were running at once.
	 *
	 * @return string 'load', 'after_load' or ''.
	 */
	public function get_trigger() {
		$meta = $this->get_meta();
		return self::normalize_trigger( isset( $meta['trigger'] ) ? $meta['trigger'] : '' );
	}

	/**
	 * When an administrator last saved this row from the edit dialog, as a
	 * UTC 'Y-m-d H:i:s' string; '' when nobody ever has. Scanner writes,
	 * automatic categorisation and bulk moves never touch it: the point is to
	 * tell a reviewed declaration from one nobody has looked at.
	 *
	 * @return string
	 */
	public function get_last_reviewed() {
		$meta = $this->get_meta();
		return self::normalize_reviewed_at( isset( $meta['last_reviewed'] ) ? $meta['last_reviewed'] : '' );
	}

	/**
	 * Record that an administrator reviewed this row now.
	 *
	 * Reached only through the REST `reviewed` flag, which the cookie dialog
	 * sends and nothing automatic does. Written through set_object_data(), not
	 * set_meta(), for the reason documented on save(): a timestamp must never
	 * cost a row the scripts an administrator gave it.
	 *
	 * @param mixed $flag Truthy to stamp; anything else is a no-op.
	 * @return void
	 */
	public function set_reviewed( $flag ) {
		if ( true !== self::sanitize_bool_value( $flag ) ) {
			return;
		}
		$this->write_plain_meta( 'last_reviewed', function_exists( 'current_time' ) ? current_time( 'mysql', true ) : gmdate( 'Y-m-d H:i:s' ) );
	}

	/**
	 * Store the storage kind on a row ('cookie' removes the key).
	 *
	 * Written directly, not through set_meta(): the scanner runs without a
	 * user, and the recycle-bin restore must put back what the row had.
	 *
	 * @param mixed $storage Storage kind.
	 * @return void
	 */
	public function set_storage( $storage ) {
		$this->write_plain_meta( 'storage', 'cookie' === self::normalize_storage_kind( $storage ) ? '' : self::normalize_storage_kind( $storage ) );
	}

	/**
	 * Store the scan trigger on a row ('' removes the key).
	 *
	 * @param mixed $trigger 'load', 'after_load' or ''.
	 * @return void
	 */
	public function set_trigger( $trigger ) {
		$this->write_plain_meta( 'trigger', self::normalize_trigger( $trigger ) );
	}

	/**
	 * Put back a review timestamp exactly as it was (recycle-bin restore).
	 *
	 * Not reachable from REST: the schema marks last_reviewed read-only.
	 *
	 * @param mixed $value 'Y-m-d H:i:s' or ''.
	 * @return void
	 */
	public function set_last_reviewed( $value ) {
		$this->write_plain_meta( 'last_reviewed', self::normalize_reviewed_at( $value ) );
	}

	/**
	 * Get the name. A Web Storage key keeps its backslashes: without them the
	 * stored name is not the one the next scan reports.
	 *
	 * @return string
	 */
	public function get_name() {
		return 'cookie' === $this->get_storage() ? parent::get_name() : (string) $this->get_object_data( 'name' );
	}

	/**
	 * Set the name. A Web Storage key keeps its percent signs, so the kind of
	 * a new row has to be set before its name.
	 *
	 * @param string $name Cookie name or storage key.
	 * @return void
	 */
	public function set_name( $name ) {
		if ( 'cookie' === $this->get_storage() ) {
			parent::set_name( $name );
			return;
		}
		$this->set_object_data( 'name', faz_sanitize_storage_key( $name ) );
	}

	/**
	 * Storage kind of a catalogue row that is not a Cookie object: a database
	 * row (`meta` as JSON or decoded) or get_prepared_data() (`storage`).
	 *
	 * @param object|array $row Row.
	 * @return string One of self::STORAGE_KINDS.
	 */
	public static function storage_kind_of_row( $row ) {
		$row = (array) $row;
		if ( isset( $row['storage'] ) ) {
			return self::normalize_storage_kind( $row['storage'] );
		}
		$meta = isset( $row['meta'] ) ? $row['meta'] : '';
		if ( is_string( $meta ) ) {
			$meta = json_decode( $meta, true );
		}
		$meta = (array) $meta;
		return self::normalize_storage_kind( isset( $meta['storage'] ) ? $meta['storage'] : '' );
	}

	/**
	 * Store the scan provenance (storage kind and trigger) on a row.
	 *
	 * @param string $storage One of self::STORAGE_KINDS.
	 * @param string $trigger 'load', 'after_load' or '' to leave it unchanged.
	 * @return void
	 */
	public function set_scan_provenance( $storage, $trigger ) {
		$this->set_storage( $storage );
		if ( '' !== self::normalize_trigger( $trigger ) ) {
			$this->set_trigger( $trigger );
		}
	}

	/**
	 * Write one scalar meta key without set_meta()'s per-user gate; an empty
	 * value removes the key.
	 *
	 * @param string $key   Meta key.
	 * @param string $value Already-normalised value.
	 * @return void
	 */
	private function write_plain_meta( $key, $value ) {
		$meta = $this->get_meta();
		if ( '' === $value ) {
			unset( $meta[ $key ] );
		} else {
			$meta[ $key ] = $value;
		}
		$this->set_object_data( 'meta', $meta );
		$this->decoded_meta = null;
	}

	/**
	 * Map any input onto a known storage kind; unknown values are cookies.
	 *
	 * @param mixed $value Raw value.
	 * @return string
	 */
	public static function normalize_storage_kind( $value ) {
		$value = is_string( $value ) ? strtolower( trim( $value ) ) : '';
		if ( 'localstorage' === $value ) {
			$value = 'local';
		} elseif ( 'sessionstorage' === $value ) {
			$value = 'session';
		}
		return in_array( $value, self::STORAGE_KINDS, true ) ? $value : 'cookie';
	}

	/**
	 * Map any input onto a known trigger, or ''.
	 *
	 * @param mixed $value Raw value.
	 * @return string
	 */
	public static function normalize_trigger( $value ) {
		$value = is_string( $value ) ? strtolower( trim( $value ) ) : '';
		return in_array( $value, self::TRIGGERS, true ) ? $value : '';
	}

	/**
	 * Keep a 'Y-m-d H:i:s' timestamp, or ''.
	 *
	 * @param mixed $value Raw value.
	 * @return string
	 */
	public static function normalize_reviewed_at( $value ) {
		$value = is_string( $value ) ? trim( $value ) : '';
		return preg_match( '/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/', $value ) ? $value : '';
	}

	/**
	 * Keep only an absolute http(s) URL; anything else becomes ''.
	 *
	 * Public so the REST schema boundary (Cookies_API::sanitize_policy_url_field)
	 * and the model setter normalise identically. esc_url_raw() is used when WP
	 * is loaded (it also strips a stray javascript: scheme); the standalone
	 * fallback keeps the same contract for CLI/unit contexts.
	 *
	 * @param mixed $value Raw value.
	 * @return string
	 */
	public static function sanitize_policy_url_value( $value ) {
		if ( ! is_scalar( $value ) ) {
			return '';
		}
		$url = trim( (string) $value );
		if ( '' === $url || strlen( $url ) > 2048 ) {
			return '';
		}
		// Judge the operator's OWN input first: esc_url_raw() would prepend
		// "http://" to a scheme-less host and encode a space as %20, turning a
		// value this contract says to refuse into one that passes the check
		// below. Absolute http(s), no whitespace or control characters.
		if ( ! preg_match( '#^https?://[^\x00-\x20\x7f]+$#i', $url ) ) {
			return '';
		}
		if ( function_exists( 'esc_url_raw' ) ) {
			$url = esc_url_raw( $url, array( 'http', 'https' ) );
		}
		if ( ! preg_match( '#^https?://[^\s/$.?\#][^\s]*$#i', $url ) ) {
			return '';
		}
		return $url;
	}

	/**
	 * Strict bool allowlist shared by the flag setter and get_meta().
	 *
	 * Only an explicit truthy token turns the flag on — the same rule
	 * sanitize_transfer_value() applies to `enabled`, so an unrecognised value
	 * (including the string "false" a form may post) resolves to off.
	 *
	 * @param mixed $value Raw value.
	 * @return bool
	 */
	public static function sanitize_bool_value( $value ) {
		if ( is_string( $value ) ) {
			$value = strtolower( trim( $value ) );
		}
		return in_array( $value, array( true, 1, '1', 'true', 'yes', 'on' ), true );
	}

	/**
	 * The disabled-by-default third-country transfer sub-object.
	 *
	 * A legacy cookie row whose meta JSON has no `transfer` key resolves to
	 * this shape, so every downstream surface treats it as "no disclosure" and
	 * renders byte-identically to a pre-feature install.
	 *
	 * @return array{enabled:bool,countries:array,safeguard:array}
	 */
	private function default_transfer() {
		return self::sanitize_transfer_value( array() );
	}

	/**
	 * Return the third-country (Schrems II) transfer disclosure for this cookie.
	 *
	 * Reads meta['transfer'] through the capability-aware get_meta() pipeline
	 * (which routes the key through sanitize_transfer_meta() so its array value
	 * is never corrupted). Any legacy / malformed value degrades to the disabled
	 * default — never a fatal.
	 *
	 * Shape:
	 *   [
	 *     'enabled'   => bool,                 // the opt-in gate; default false
	 *     'countries' => [ <lang> => string ], // e.g. ['en' => 'United States']
	 *     'safeguard' => [ <lang> => string ], // e.g. ['en' => 'EU-US DPF']
	 *   ]
	 *
	 * @return array
	 */
	public function get_transfer() {
		$meta = $this->get_meta();
		return isset( $meta['transfer'] ) && is_array( $meta['transfer'] )
			? $meta['transfer']
			: $this->default_transfer();
	}

	/**
	 * Set the third-country transfer disclosure, merging into the existing meta.
	 *
	 * Routes through set_meta() — same single-source-of-truth invariant as
	 * set_opt_in_script()/set_opt_out_script(). The value is structurally
	 * cleaned by sanitize_transfer_meta() before it is stored.
	 *
	 * Reachable from the REST single-item update, the bulk-update endpoint and
	 * settings import via the generic set_{key}() dispatch, because `transfer`
	 * is a (non-readonly) schema property.
	 *
	 * @param array|string $data Transfer sub-object (or JSON-encoded string).
	 * @return void
	 */
	public function set_transfer( $data ) {
		if ( is_string( $data ) ) {
			$decoded = json_decode( $data, true );
			$data    = is_array( $decoded ) ? $decoded : array();
		}
		$meta             = $this->get_meta();
		$meta['transfer'] = $this->sanitize_transfer_meta( $data );
		$this->set_meta( $meta );
	}

	/**
	 * Structurally sanitise the transfer sub-object.
	 *
	 * Idempotent: safe to run both on write (raw REST input) and on read (an
	 * already-normalised array coming back through get_meta()). Coerces:
	 *   - enabled   → strict bool (accepts "true"/"1"/1/true; everything else false)
	 *   - countries → multilingual map of plain text (sanitize_text_field)
	 *   - safeguard → multilingual map of limited HTML (wp_kses, faz_allowed_html)
	 * A non-array input yields the disabled default so corrupt legacy JSON can
	 * never fatal or leak.
	 *
	 * Safeguard passes through wp_kses (not raw) precisely because it is NOT a
	 * script field: a low-privilege editor without unfiltered_html can still save
	 * a cookie, so its safeguard text must be markup-filtered here.
	 *
	 * @param mixed $data Raw transfer value.
	 * @return array{enabled:bool,countries:array,safeguard:array}
	 */
	private function sanitize_transfer_meta( $data ) {
		return self::sanitize_transfer_value( $data );
	}

	/**
	 * Shared pure coercion for the third-country transfer sub-object.
	 *
	 * This is public so the REST schema boundary and the model setter use the
	 * exact same normalisation while still applying it twice as defence in
	 * depth. Keeping the strict bool allowlist and multilingual-key rules here
	 * avoids the two write paths drifting apart.
	 *
	 * `enabled` is a legal disclosure flag (it gates whether
	 * render_transfer_disclosure() ever prints anything), so this deliberately
	 * uses a strict ALLOWLIST rather than a lenient denylist: only an explicit
	 * truthy value turns it on, everything else — including values we don't
	 * recognise — resolves to false. That is the safer default for something
	 * an admin must consciously opt into.
	 *
	 * @param mixed $data Raw transfer object or JSON string.
	 * @return array{enabled:bool,countries:array,safeguard:array}
	 */
	public static function sanitize_transfer_value( $data ) {
		if ( is_string( $data ) ) {
			$decoded = json_decode( $data, true );
			$data    = is_array( $decoded ) ? $decoded : array();
		}
		if ( ! is_array( $data ) ) {
			$data = array();
		}

		$enabled = false;
		if ( isset( $data['enabled'] ) ) {
			$raw     = is_string( $data['enabled'] ) ? strtolower( trim( $data['enabled'] ) ) : $data['enabled'];
			$enabled = in_array( $raw, array( true, 1, '1', 'true', 'yes', 'on' ), true );
		}

		return array(
			'enabled'   => (bool) $enabled,
			'countries' => self::sanitize_transfer_lang_map( isset( $data['countries'] ) ? $data['countries'] : array(), false ),
			'safeguard' => self::sanitize_transfer_lang_map( isset( $data['safeguard'] ) ? $data['safeguard'] : array(), true ),
		);
	}

	/**
	 * Normalise a multilingual { <lang> => string } map. Mirrors the
	 * shape/fallback contract of the existing description/duration fields.
	 *
	 * A bare string is wrapped under the default language so a single-language
	 * admin payload (or a legacy scalar) still round-trips.
	 *
	 * @param mixed $map  Raw value (array keyed by language, or a scalar).
	 * @param bool  $html Whether limited HTML is allowed in values.
	 * @return array
	 */
	private static function sanitize_transfer_lang_map( $map, $html ) {
		$out = array();
		if ( is_array( $map ) ) {
			foreach ( $map as $lang => $value ) {
				if ( ! is_string( $value ) ) {
					continue;
				}
				$lang_key = preg_replace( '/[^A-Za-z0-9_-]/', '', (string) $lang );
				if ( '' === $lang_key ) {
					continue;
				}
				$out[ $lang_key ] = $html ? wp_kses( $value, faz_allowed_html() ) : sanitize_text_field( $value );
			}
		} elseif ( is_string( $map ) && '' !== trim( $map ) ) {
			$out[ faz_default_language() ] = $html ? wp_kses( $map, faz_allowed_html() ) : sanitize_text_field( $map );
		}
		return $out;
	}

	/**
	 * Set the cookie type
	 *
	 * @param string|int $type Cookie type.
	 * @return void
	 */
	public function set_type( $type ) {
		$this->set_object_data( 'type', absint( $type ) );
	}

	/**
	 * Set the cookie duration
	 *
	 * @param string|array $data Cookie duration.
	 * @return void
	 */
	public function set_duration( $data ) {
		$data      = $this->normalize_multilingual_data( $data );
		$duration  = array();
		$languages = faz_selected_languages();
		// wp_kses_post(), not wp_filter_post_kses(): the latter slashes its output.
		// See Store::TEXT_UNSLASHED_OPTION.
		// Ensure selected languages are always present.
		foreach ( $languages as $lang ) {
			$duration[ $lang ] = isset( $data[ $lang ] ) && is_string( $data[ $lang ] ) ? wp_kses_post( $data[ $lang ] ) : '';
		}
		// Preserve extra language keys already in the payload so that
		// translations are not silently lost when a language is deselected.
		if ( is_array( $data ) ) {
			foreach ( $data as $lang => $value ) {
				if ( ! isset( $duration[ $lang ] ) && is_string( $value ) ) {
					$duration[ $lang ] = wp_kses_post( $value );
				}
			}
		}
		$this->set_object_data( 'duration', $duration );
	}

	/**
	 * Set cookie category id
	 *
	 * @param integer $category Cookie category ID.
	 * @return void
	 */
	public function set_category( $category ) {
		$this->set_object_data( 'category', absint( $category ) );
	}

	/**
	 * Set the status of a cookie if it is either added manually or automatically
	 *
	 * @param boolean $data True if cookie is added manually.
	 * @return void
	 */
	public function set_discovered( $data ) {
		$this->set_object_data( 'discovered', (bool) $data );
	}

	/**
	 * Set cookie domain
	 *
	 * @param string $data Cookie domain.
	 * @return void
	 */
	public function set_domain( $data ) {
		$this->set_object_data( 'domain', sanitize_text_field( $data ) );
	}

	/**
	 * Set URL pattern
	 *
	 * @param string $data URL pattern.
	 * @return void
	 */
	public function set_url_pattern( $data ) {
		$this->set_object_data( 'url_pattern', sanitize_text_field( $data ) );
	}

	/**
	 * Set meta data
	 *
	 * Defence-in-depth: routes through the capability-aware sanitiser
	 * (\FazCookie\Admin\Modules\Cookies\Api\Cookies_API::sanitize_meta_for_current_user)
	 * so any internal write path — including REST handlers, settings import,
	 * migrations — cannot silently smuggle raw JS into opt_in_script /
	 * opt_out_script for callers below the unfiltered_html capability gate.
	 *
	 * Skips when running outside a WordPress request context (e.g. unit tests
	 * before WP bootstrap) where capability functions are unavailable.
	 *
	 * @param array|string $data Meta data array (or JSON-encoded string).
	 * @return void
	 */
	public function set_meta( $data ) {
		if (
			is_callable( array( '\\FazCookie\\Admin\\Modules\\Cookies\\Api\\Cookies_API', 'sanitize_meta_for_current_user' ) )
			&& function_exists( 'current_user_can' )
		) {
			// Scripts this row already carries were stored by someone allowed
			// to store them. A user below the gate can neither change them nor,
			// by saving any other field, remove them: the incoming script keys
			// are stripped and the stored ones are put back.
			$kept = current_user_can( 'unfiltered_html' ) ? array() : $this->stored_script_meta();
			if ( ! empty( $kept ) ) {
				// The setters merge into get_meta(), so the stored scripts come
				// back in $data unchanged; they are not a write, and must not
				// be reported as a stripped one (faz_meta_script_keys_stripped).
				$data = self::drop_unchanged_script_meta( $data, $kept );
			}
			$data = \FazCookie\Admin\Modules\Cookies\Api\Cookies_API::sanitize_meta_for_current_user( $data );
			if ( ! empty( $kept ) ) {
				$data = self::merge_script_meta( $data, $kept );
			}
		}
		$this->set_object_data( 'meta', $data );
		$this->decoded_meta = null;
	}

	/**
	 * The non-empty script keys of the meta currently held by this object.
	 *
	 * @return array<string,string>
	 */
	private function stored_script_meta() {
		$meta = $this->get_meta();
		$kept = array();
		foreach ( array( 'opt_in_script', 'opt_out_script' ) as $key ) {
			if ( isset( $meta[ $key ] ) && '' !== (string) $meta[ $key ] ) {
				$kept[ $key ] = (string) $meta[ $key ];
			}
		}
		return $kept;
	}

	/**
	 * Remove the script keys of $data that equal the stored ones.
	 *
	 * @param array|string $data Incoming meta (array or JSON).
	 * @param array        $kept Stored script keys.
	 * @return array|string Same shape as $data.
	 */
	private static function drop_unchanged_script_meta( $data, $kept ) {
		$was_string = is_string( $data );
		$decoded    = $was_string ? json_decode( $data, true ) : $data;
		if ( ! is_array( $decoded ) ) {
			return $data;
		}
		foreach ( $kept as $key => $value ) {
			if ( isset( $decoded[ $key ] ) && (string) $decoded[ $key ] === $value ) {
				unset( $decoded[ $key ] );
			}
		}
		return $was_string ? wp_json_encode( $decoded ) : $decoded;
	}

	/**
	 * Put stored script keys back into a gated meta value.
	 *
	 * @param array|string $data Meta after the capability gate (array or JSON).
	 * @param array        $kept Script keys to restore.
	 * @return array|string Same shape as $data.
	 */
	private static function merge_script_meta( $data, $kept ) {
		if ( is_array( $data ) ) {
			return array_merge( $data, $kept );
		}
		if ( null === $data || '' === $data ) {
			return wp_json_encode( $kept );
		}
		if ( is_string( $data ) ) {
			$decoded = json_decode( $data, true );
			if ( is_array( $decoded ) ) {
				return wp_json_encode( array_merge( $decoded, $kept ) );
			}
		}
		return $data;
	}
	/**
	 * Get contents by language.
	 *
	 * @param string      $lang   Language code.
	 * @param string      $key    Specific key if any.
	 * @param string|null $source Stored value to resolve against. Null resolves it
	 *                            from the row; callers localising one specific
	 *                            string pass it, so the resolver judges that text
	 *                            instead of the row's default-language value.
	 * @return string
	 */
	public function get_translations( $lang = '', $key = '', $source = null ) {
		if ( ! in_array( $key, array( 'description', 'duration' ), true ) || '' === $lang ) {
			return '';
		}

		// Resolved for BOTH fields now. It used to be built only for duration, so
		// description reached translate() with an empty source — which is how the
		// catalogue came to outrank whatever the site owner had written. The
		// resolver needs the stored value to tell "stock text worth localising"
		// from "somebody's own copy that must be left alone".
		if ( is_string( $source ) && '' !== $source ) {
			return $this->translate_stored_value( $lang, $key, $source );
		}

		$source = '';
		$data    = $this->normalize_multilingual_data( $this->get_object_data( $key ) );
		$default = faz_default_language();
		// The '' !== guards matter: a row can carry an EMPTY string for the
		// default language while another language holds the real value. Without
		// them the empty default won, $source stayed blank, and nothing was
		// translated — the fallback loop below already got this right.
		if ( isset( $data[ $default ] ) && is_string( $data[ $default ] ) && '' !== $data[ $default ] ) {
			$source = $data[ $default ];
		} elseif ( isset( $data['en'] ) && is_string( $data['en'] ) && '' !== $data['en'] ) {
			$source = $data['en'];
		} else {
			foreach ( $data as $value ) {
				if ( is_string( $value ) && '' !== $value ) {
					$source = $value;
					break;
				}
			}
		}

		return Cookie_Content_I18n::translate( $this->get_slug(), $key, $source, $lang, $this->get_domain() );
	}

	/**
	 * Translate stock cookie text without touching administrator-authored copy.
	 *
	 * @param string $lang   Language code.
	 * @param string $key    description|duration.
	 * @param string $source Stored value.
	 * @return string
	 */
	protected function translate_stored_value( $lang, $key, $source ) {
		if ( ! in_array( $key, array( 'description', 'duration' ), true ) || '' === $lang ) {
			return '';
		}
		return Cookie_Content_I18n::translate( $this->get_slug(), $key, $source, $lang, $this->get_domain() );
	}
}
