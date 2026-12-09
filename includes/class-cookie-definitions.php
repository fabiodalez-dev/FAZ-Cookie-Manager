<?php
/**
 * Open Cookie Database integration.
 *
 * Downloads and caches cookie definitions from the forked Open-Cookie-Database
 * repo on GitHub. Provides local lookup for auto-categorization — replaces the
 * cookie.is scraper with a fully offline, license-clean solution (Apache-2.0).
 *
 * @package FazCookie\Includes
 */

namespace FazCookie\Includes;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Cookie_Definitions {

	/**
	 * Raw GitHub URL for the JSON definitions file.
	 * Points to the user's fork so they can sync upstream updates.
	 *
	 * Deliberately a branch, not a commit: the point of the weekly opt-in
	 * refresh is to pick up new definitions between plugin releases, and a
	 * commit pin would freeze the data to the release that shipped it (the
	 * bundled snapshot already does that). What the branch can deliver is
	 * bounded instead: the body must carry a valid Ed25519 signature from a key
	 * pinned in $public_keys (SIGNATURE_URL), valid_definition() accepts only
	 * the known category values, the body is size-capped (MAX_RESPONSE_BYTES),
	 * and demote_unvouched_necessary() keeps a download from moving a cookie
	 * into the always-allowed category on its own say-so.
	 */
	// phpcs:ignore PluginCheck.CodeAnalysis.Offloading.OffloadedContent -- JSON cookie classification data, never executable code or a remotely hosted plugin asset.
	const SOURCE_URL = 'https://raw.githubusercontent.com/fabiodalez-dev/Open-Cookie-Database/master/open-cookie-database.json';

	/**
	 * Largest response body update_definitions() accepts, in bytes.
	 *
	 * The dataset is ~2.8 MB today. Without a cap the whole body of whatever
	 * the URL returned sat in memory and then went through json_decode();
	 * a body cut at this size is not valid JSON and the refresh is refused.
	 */
	const MAX_RESPONSE_BYTES = 16777216;

	/**
	 * Detached signature over the raw bytes of SOURCE_URL, base64-encoded.
	 *
	 * Issue #291. The size and category checks bound what a refresh can
	 * contain, not who wrote it: anyone able to push to the branch could ship a
	 * well-formed dataset that reclassifies a tracker as necessary, and the
	 * scanner would write that category into the catalogue the frontend
	 * enforces. The signature ties the download to a key that is not on GitHub.
	 */
	// phpcs:ignore PluginCheck.CodeAnalysis.Offloading.OffloadedContent -- detached signature for the JSON above, never executable code.
	const SIGNATURE_URL = 'https://raw.githubusercontent.com/fabiodalez-dev/Open-Cookie-Database/master/open-cookie-database.json.sig';

	/**
	 * Largest signature response accepted, in bytes (88 base64 chars + newline).
	 */
	const MAX_SIGNATURE_BYTES = 1024;

	/**
	 * Verification scheme recorded in META_KEY when a download is stored.
	 *
	 * A stored dataset whose metadata does not carry this value was saved by a
	 * version that did not verify anything, so it is not used (the bundled
	 * snapshot is) until the next verified refresh replaces it.
	 */
	const VERIFIED_SCHEME = 'ed25519-v1';

	/**
	 * Base64 Ed25519 public keys whose signatures a refresh accepts.
	 *
	 * A list so a key can be rotated: ship the new key next to the old one in a
	 * release, start signing with it, then drop the old one. The secret halves
	 * are kept off GitHub; scripts/sign-cookie-definitions.php signs with one.
	 *
	 * @var string[]
	 */
	private static $public_keys = array(
		'k6klkKxhlWrYdSAqbT1IjQZeDqTkARnnqRXYXl9uShg=',
	);

	/**
	 * Name of the Ed25519 detached-signature verifier.
	 *
	 * Always the sodium function in production. It is a property only so the
	 * unit suite, whose PHP has ext-sodium compiled in, can name a function
	 * that does not exist and exercise the sodium_compat fallback and the
	 * refusal without Ed25519 support.
	 *
	 * @var string
	 */
	private static $verify_function = 'sodium_crypto_sign_verify_detached';

	/**
	 * Bundled snapshot shipped with the plugin for first-run lookups.
	 */
	const BUNDLED_DATA_FILE = 'includes/data/open-cookie-database.json';

	/**
	 * When the bundled snapshot's DATA was captured, in UTC.
	 *
	 * Deliberately not derived from the file's mtime. An unzip sets mtime to
	 * whatever the extractor decides — usually the moment WordPress installed
	 * the update — so mtime answers "when was this file written here", not
	 * "how old is this data". The two differ by however long the release sat
	 * on wordpress.org before a site took it, and the second question is the
	 * one both the staleness check below and the admin screen are asking.
	 *
	 * MUST be updated whenever includes/data/open-cookie-database.json is
	 * regenerated. tests/unit/test-bundled-definitions-date-php.php fails if
	 * the file changes and this does not.
	 */
	const BUNDLED_DATA_DATE = '2026-08-14 09:36:46';

	/**
	 * WP option key where definitions are cached.
	 */
	const OPTION_KEY = 'faz_cookie_definitions';

	/**
	 * WP option key for metadata (last update time, count, version).
	 */
	const META_KEY = 'faz_cookie_definitions_meta';

	/**
	 * Option caching the bundled snapshot's metadata (count / date), keyed by
	 * the file's mtime+size. The bundled JSON is ~2.8 MB — decoding it just to
	 * render the "definitions available" admin notice cost 100+ ms and tens of
	 * MB of peak memory on every FAZ admin screen without a downloaded dataset.
	 */
	const BUNDLED_META_KEY = 'faz_cookie_definitions_bundled_meta';

	/**
	 * Map Open Cookie Database categories → FAZ category slugs.
	 *
	 * @var array
	 */
	private static $category_map = array(
		'necessary'       => 'necessary',
		'functional'      => 'functional',
		'analytics'       => 'analytics',
		'marketing'       => 'marketing',
		'security'        => 'necessary',
		// Google's taxonomy, not the GDPR one: personalization_storage is a
		// Consent Mode v2 signal, and gcm.js already drives it from the
		// functional category. Without this row the database's own
		// "Personalization" entries fell through to uncategorized, so the same
		// cookie was functional to Google and unclassified to the banner.
		'personalization' => 'functional',
	);

	/**
	 * Singleton instance.
	 *
	 * @var self|null
	 */
	private static $instance = null;

	/**
	 * In-memory cache of definitions keyed by lowercase cookie name.
	 *
	 * @var array|null
	 */
	private $lookup = null;

	/**
	 * Wildcard entries (wildcardMatch=1) for pattern matching.
	 *
	 * @var array|null
	 */
	private $wildcards = null;

	/**
	 * Cached bundled definitions payload.
	 *
	 * @var array|null
	 */
	private $bundled_data = null;

	/**
	 * Keys of the bundled definitions that map to necessary.
	 *
	 * @var array|null
	 */
	private $bundled_necessary = null;

	/**
	 * Get singleton instance.
	 *
	 * @return self
	 */
	public static function get_instance() {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}
		return self::$instance;
	}

	/**
	 * Download definitions from GitHub and store locally.
	 *
	 * @return array{success: bool, count: int, message: string}
	 */
	public function update_definitions() {
		$response = wp_remote_get(
			self::SOURCE_URL,
			array(
				'timeout'             => 30,
				'user-agent'          => 'FAZCookieManager/1.0 (WordPress)',
				'limit_response_size' => self::MAX_RESPONSE_BYTES,
			)
		);

		if ( is_wp_error( $response ) ) {
			return array(
				'success' => false,
				'count'   => 0,
				'message' => $response->get_error_message(),
			);
		}

		$code = wp_remote_retrieve_response_code( $response );
		if ( 200 !== $code ) {
			return array(
				'success' => false,
				'count'   => 0,
				/* translators: %d: HTTP status code returned by GitHub. */
				'message' => sprintf( __( 'HTTP %d from GitHub', 'faz-cookie-manager' ), $code ),
			);
		}

		$body = wp_remote_retrieve_body( $response );
		// A body that reached the cap was cut by limit_response_size.
		if ( strlen( $body ) >= self::MAX_RESPONSE_BYTES ) {
			return array(
				'success' => false,
				'count'   => 0,
				'message' => __( 'Invalid JSON or empty dataset', 'faz-cookie-manager' ),
			);
		}

		// Verify before decoding: nothing the body says is looked at until a
		// pinned key has vouched for every byte of it.
		$verified = $this->verify_signature( $body );
		if ( true !== $verified ) {
			return array(
				'success' => false,
				'count'   => 0,
				'message' => $verified,
			);
		}

		$data = json_decode( $body, true );

		if ( ! is_array( $data ) || empty( $data ) ) {
			return array(
				'success' => false,
				'count'   => 0,
				'message' => __( 'Invalid JSON or empty dataset', 'faz-cookie-manager' ),
			);
		}

		$total_cookies = $this->count_definitions( $data );
		if ( 0 === $total_cookies || ! $this->valid_definitions( $data ) ) {
			return array( 'success' => false, 'count' => 0, 'message' => __( 'No valid cookie definitions in response', 'faz-cookie-manager' ) );
		}

		$demoted = $this->demote_unvouched_necessary( $data );

		// Store raw definitions. update_option() answers false both when the
		// value is already identical and when the write failed; only the second
		// may stop here, because the metadata below would otherwise vouch for
		// whatever copy is still in the database, possibly an unverified one.
		if ( ! update_option( self::OPTION_KEY, $data, false ) && get_option( self::OPTION_KEY ) !== $data ) { // autoload=false (large)
			return array(
				'success' => false,
				'count'   => 0,
				'message' => __( 'Could not save the downloaded definitions. The existing definitions stay in use.', 'faz-cookie-manager' ),
			);
		}

		// Clear in-memory cache.
		$this->lookup    = null;
		$this->wildcards = null;
		// …and the cross-request memo of this tier's verdicts. The frontend
		// persists resolved name->category answers (misses included, stored as
		// '') in faz_server_cookie_definition_map_v2 for an hour so the 2.5 MB
		// dataset is not re-materialized on every render. That memo is derived
		// from the option just written, so leaving it in place would let a
		// freshly downloaded database sit behind stale verdicts — including
		// negative ones for names it can now classify — until the TTL expired.
		// The catalogue-tier sibling faz_server_cookie_category_map is busted on
		// every write to ITS source; this is the same rule applied to this one.
		delete_transient( 'faz_server_cookie_definition_map_v2' );

		$meta = array(
			// Local time for display — every admin screen shows local — and
			// the SAME instant in UTC for comparison. Storing only the local
			// string forced the reader to guess the offset that was in force
			// when it was written, which is unknowable across a DST change
			// and is the ambiguity that made the comparison fragile. This is
			// WordPress's own post_date / post_date_gmt convention.
			'updated_at'     => current_time( 'mysql' ),
			'updated_at_gmt' => current_time( 'mysql', true ),
			'count'          => $total_cookies,
			'source'         => self::SOURCE_URL,
			'verified'       => self::VERIFIED_SCHEME,
			'demoted'        => $demoted,
		);
		// The same rule for the metadata: it is what marks the dataset as
		// verified and what the admin screen reads the date and count from, so
		// a write that failed must not be reported as a success. The dataset
		// itself is already replaced at this point, so the message cannot say
		// the existing definitions stayed in use. What happens to the new copy
		// depends on the metadata left behind: under a legacy META_KEY without
		// 'verified' it stays unused and the bundle answers; under metadata an
		// earlier refresh marked verified it is live, described by the old
		// date and count. Both are safe (the copy is verified) and both are
		// cured by running the update again, which is what the message says.
		if ( ! update_option( self::META_KEY, $meta, false ) && get_option( self::META_KEY ) !== $meta ) { // autoload=false, matches OPTION_KEY
			return array(
				'success' => false,
				'count'   => 0,
				'message' => __( 'The downloaded definitions were saved, but their date and count could not be recorded. Run the update again.', 'faz-cookie-manager' ),
			);
		}

		return array(
			'success' => true,
			'count'   => $total_cookies,
			'message' => $demoted > 0
				? sprintf(
					/* translators: 1: number of cookie definitions downloaded, 2: number of them moved out of the Necessary category. */
					__( 'Downloaded %1$d cookie definitions (%2$d marked necessary by the download but not by the bundled database were left uncategorized)', 'faz-cookie-manager' ),
					$total_cookies,
					$demoted
				)
				/* translators: %d: number of cookie definitions downloaded. */
				: sprintf( __( 'Downloaded %d cookie definitions', 'faz-cookie-manager' ), $total_cookies ),
		);
	}

	/**
	 * Check the detached signature published next to SOURCE_URL.
	 *
	 * @param string $body Raw response body of SOURCE_URL.
	 * @return true|string True when a pinned key verifies the body, otherwise
	 *                     the reason the refresh is refused.
	 */
	private function verify_signature( $body ) {
		$verify = self::$verify_function;
		if ( ! function_exists( $verify ) && defined( 'ABSPATH' ) && defined( 'WPINC' ) ) {
			// WordPress 5.2+ bundles sodium_compat for hosts without ext-sodium.
			$compat = ABSPATH . WPINC . '/sodium_compat/autoload.php';
			if ( is_readable( $compat ) ) {
				require_once $compat;
			}
		}
		if ( ! function_exists( $verify ) ) {
			return __( 'Cannot verify the download: this server has no Ed25519 support (PHP sodium). The existing definitions stay in use.', 'faz-cookie-manager' );
		}

		$response = wp_remote_get(
			self::SIGNATURE_URL,
			array(
				'timeout'             => 15,
				'user-agent'          => 'FAZCookieManager/1.0 (WordPress)',
				'limit_response_size' => self::MAX_SIGNATURE_BYTES,
			)
		);
		if ( is_wp_error( $response ) || 200 !== wp_remote_retrieve_response_code( $response ) ) {
			return __( 'The definitions signature could not be downloaded. The existing definitions stay in use.', 'faz-cookie-manager' );
		}

		$signature = base64_decode( trim( (string) wp_remote_retrieve_body( $response ) ), true );
		if ( false === $signature || 64 !== strlen( $signature ) ) {
			return __( 'The definitions signature is malformed. The existing definitions stay in use.', 'faz-cookie-manager' );
		}

		foreach ( self::$public_keys as $encoded ) {
			$key = base64_decode( $encoded, true );
			if ( false === $key || 32 !== strlen( $key ) ) {
				continue;
			}
			try {
				if ( $verify( $signature, $body, $key ) ) {
					return true;
				}
			} catch ( \Throwable $e ) {
				continue;
			}
		}

		return __( 'The downloaded definitions do not match their signature. The existing definitions stay in use.', 'faz-cookie-manager' );
	}

	/**
	 * Keep a download from promoting cookies into the necessary category.
	 *
	 * Necessary is the one category the frontend never blocks, so it is the
	 * one a poisoned dataset would aim at. A signature proves the file came
	 * from the publishing key; it says nothing about upstream rows that were
	 * merged into it in good faith. So a download may confirm a cookie as
	 * necessary — the bundled snapshot, reviewed and shipped with the plugin,
	 * says so too (same name, same wildcard flag) — but may not make one
	 * necessary on its own. Those rows are stored as Uncategorized: the
	 * scanner still finds them and the administrator decides.
	 *
	 * @param array $data Decoded dataset, modified in place.
	 * @return int Number of entries demoted.
	 */
	private function demote_unvouched_necessary( array &$data ) {
		$vouched = $this->bundled_necessary_keys();

		$demoted = 0;
		foreach ( $data as $platform => $entries ) {
			if ( ! is_array( $entries ) || empty( $entries ) ) {
				continue;
			}
			$is_list = isset( $entries[0] );
			$list    = $is_list ? $entries : array( $entries );
			foreach ( $list as $i => $entry ) {
				if ( 'necessary' !== $this->map_category( isset( $entry['category'] ) ? $entry['category'] : '' ) ) {
					continue;
				}
				if ( isset( $vouched[ self::definition_key( $entry ) ] ) ) {
					continue;
				}
				$list[ $i ]['category'] = 'Uncategorized';
				++$demoted;
			}
			$data[ $platform ] = $is_list ? $list : $list[0];
		}

		return $demoted;
	}

	/**
	 * Keys of the definitions the bundled snapshot marks necessary.
	 *
	 * @return array definition_key() => true.
	 */
	private function bundled_necessary_keys() {
		if ( null !== $this->bundled_necessary ) {
			return $this->bundled_necessary;
		}
		$vouched = array();
		foreach ( $this->get_bundled_data() as $entries ) {
			if ( ! is_array( $entries ) ) {
				continue;
			}
			foreach ( isset( $entries[0] ) ? $entries : array( $entries ) as $entry ) {
				if ( $this->valid_definition( $entry ) && 'necessary' === $this->map_category( isset( $entry['category'] ) ? $entry['category'] : '' ) ) {
					$vouched[ self::definition_key( $entry ) ] = true;
				}
			}
		}
		$this->bundled_necessary = $vouched;
		return $vouched;
	}

	/**
	 * Whether the bundled snapshot marks a cookie name necessary.
	 *
	 * The same set demote_unvouched_necessary() checks a download against,
	 * applied to a concrete name the way lookup() matches one: the exact
	 * entry, or a wildcard entry whose name is a prefix of it.
	 *
	 * @param string $name Cookie name.
	 * @return bool
	 */
	public function bundled_vouches_necessary( $name ) {
		$name = strtolower( trim( (string) $name ) );
		if ( '' === $name ) {
			return false;
		}
		$vouched = $this->bundled_necessary_keys();
		if ( isset( $vouched[ $name . '|0' ] ) ) {
			return true;
		}
		foreach ( $vouched as $key => $unused ) {
			$key = (string) $key;
			if ( '|1' !== substr( $key, -2 ) ) {
				continue;
			}
			$prefix = substr( $key, 0, -2 );
			if ( '' !== $prefix && 0 === strpos( $name, $prefix ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Identity of a definition for the necessary-category comparison.
	 *
	 * @param array $entry Valid raw entry.
	 * @return string Lowercase cookie name plus wildcard flag.
	 */
	private static function definition_key( array $entry ) {
		$wildcard = ! empty( $entry['wildcardMatch'] ) && '0' !== $entry['wildcardMatch'];
		return strtolower( trim( $entry['cookie'] ) ) . '|' . ( $wildcard ? '1' : '0' );
	}

	/**
	 * Whether the downloaded copy in OPTION_KEY is the dataset to use.
	 *
	 * It must exist, have been verified when it was stored, and not be older
	 * than the bundled snapshot.
	 *
	 * @return bool
	 */
	private function stored_is_active() {
		$stored = get_option( self::OPTION_KEY, false );
		if ( ! is_array( $stored ) || empty( $stored ) ) {
			return false;
		}
		$meta = get_option( self::META_KEY, array() );
		if ( ! is_array( $meta ) || ! isset( $meta['verified'] ) || self::VERIFIED_SCHEME !== $meta['verified'] ) {
			return false;
		}
		return ! $this->bundle_supersedes_stored();
	}

	/** Schedule outbound updates only after the administrator opts in. */
	public static function schedule_updates() {
		$settings = get_option( 'faz_settings', array() );
		if ( empty( $settings['scanner']['auto_update_definitions'] ) ) {
			if ( wp_next_scheduled( 'faz_weekly_definitions_update' ) ) {
				wp_clear_scheduled_hook( 'faz_weekly_definitions_update' );
			}
			return;
		}
		if ( ! wp_next_scheduled( 'faz_weekly_definitions_update' ) ) {
			wp_schedule_event( time() + HOUR_IN_SECONDS, 'weekly', 'faz_weekly_definitions_update' );
		}
	}

	/** Recheck permission at execution time, including for queued events. */
	public static function cron_update() {
		$settings = get_option( 'faz_settings', array() );
		if ( empty( $settings['scanner']['auto_update_definitions'] ) ) {
			return;
		}
		$result = self::get_instance()->update_definitions();
		update_option( 'faz_definitions_refresh_status', array(
			'at' => time(),
			'success' => ! empty( $result['success'] ),
			'message' => $result['message'],
		), false );
	}

	/**
	 * Check if definitions have been downloaded.
	 *
	 * @return bool
	 */
	public function has_definitions() {
		if ( $this->stored_is_active() ) {
			return true;
		}

		// Answer from the cached bundled metadata when possible so admin
		// screens don't decode the 2.8 MB bundled JSON just for this check.
		$meta = $this->get_bundled_meta();
		return ! empty( $meta['count'] );
	}

	/**
	 * Get metadata about the stored definitions.
	 *
	 * @return array
	 */
	public function get_meta() {
		$stored = get_option( self::OPTION_KEY, false );
		// Report the dataset the lookup actually uses. Describing the stored
		// copy while get_runtime_data() answers from the bundle would put the
		// wrong date and the wrong source on the one screen an admin consults
		// to ask how old their definitions are.
		if ( $this->stored_is_active() ) {
			$meta = get_option( self::META_KEY, array() );
			// Normalize legacy META_KEY entries that predate the 'source'
			// field: without this, the UI branch that picks "downloaded"
			// vs. "bundled" datasets can fire on stale metadata even when
			// the active dataset is the downloaded one.
			$defaults = array(
				'updated_at' => '',
				'count'      => $this->count_definitions( $stored ),
				'source'     => self::SOURCE_URL,
			);
			if ( ! is_array( $meta ) ) {
				$meta = array();
			}
			return array_merge( $defaults, $meta );
		}
		return $this->get_bundled_meta();
	}

	/**
	 * Build in-memory lookup index from stored definitions.
	 */
	private function build_lookup() {
		if ( null !== $this->lookup ) {
			return;
		}

		$this->lookup    = array();
		$this->wildcards = array();

		$data = $this->get_runtime_data();
		if ( ! is_array( $data ) ) {
			return;
		}

		// The JSON is grouped by platform: { "Google Analytics": [{...}, ...], ... }
		foreach ( $data as $platform => $entries ) {
			// Handle both grouped format (array of arrays) and flat format (single entry).
			if ( ! is_array( $entries ) ) {
				continue;
			}
			// If the first key is numeric, it's a list of entries; otherwise treat as a single entry.
			$entry_list = isset( $entries[0] ) ? $entries : array( $entries );

			foreach ( $entry_list as $entry ) {
				if ( ! $this->valid_definition( $entry ) ) {
					continue;
				}
				$cookie_name = isset( $entry['cookie'] ) ? $entry['cookie'] : '';
				if ( empty( $cookie_name ) ) {
					continue;
				}

				$normalized = array(
					'name'            => $cookie_name,
					'category'        => $this->map_category( isset( $entry['category'] ) ? $entry['category'] : '' ),
					'description'     => isset( $entry['description'] ) ? $entry['description'] : '',
					'duration'        => isset( $entry['retentionPeriod'] ) ? $entry['retentionPeriod'] : '',
					'domain'          => isset( $entry['domain'] ) ? $entry['domain'] : '',
					'data_controller' => isset( $entry['dataController'] ) ? $entry['dataController'] : '',
					'wildcard'        => ! empty( $entry['wildcardMatch'] ) && '0' !== $entry['wildcardMatch'],
				);

				$key = strtolower( $cookie_name );

				if ( $normalized['wildcard'] ) {
					$this->wildcards[ $key ] = $normalized;
				} else {
					$this->lookup[ $key ] = $normalized;
				}
			}
		}
	}

	/**
	 * Map an Open Cookie Database category to a FAZ slug.
	 *
	 * @param string $category Category from the database.
	 * @return string FAZ category slug.
	 */
	private function map_category( $category ) {
		$lower = strtolower( trim( $category ) );
		return isset( self::$category_map[ $lower ] ) ? self::$category_map[ $lower ] : 'uncategorized';
	}

	/**
	 * Look up a single cookie by name.
	 *
	 * Tries exact match first, then wildcard (prefix) matching.
	 *
	 * @param string $name Cookie name.
	 * @return array|false Normalized definition or false if not found.
	 */
	public function lookup( $name ) {
		$this->build_lookup();

		$key = strtolower( trim( $name ) );

		// 1. Exact match.
		if ( isset( $this->lookup[ $key ] ) ) {
			return $this->lookup[ $key ];
		}

		// 2. Wildcard (prefix) match — the DB entry name is a prefix.
		foreach ( $this->wildcards as $pattern => $def ) {
			if ( 0 === strpos( $key, $pattern ) ) {
				return $def;
			}
		}

		return false;
	}

	/**
	 * Look up multiple cookies at once. Returns the same format as the
	 * old cookie.is scraper endpoint for backward compatibility.
	 *
	 * @param array $names Array of cookie name strings.
	 * @return array Array of result objects compatible with scraper response.
	 */
	public function lookup_batch( $names ) {
		$results = array();

		foreach ( $names as $name ) {
			// The caller matches the answer to its rows by name, and a Web Storage
			// key keeps its percent signs.
			$name = faz_sanitize_storage_key( trim( $name ) );
			if ( empty( $name ) ) {
				continue;
			}

			// Check built-in Cookie_Database first (curated WP cookies, etc.).
			$local = \FazCookie\Admin\Modules\Scanner\Includes\Cookie_Database::lookup( $name );
			if ( $local ) {
				$results[] = array(
					'name'        => $name,
					'category'    => $local['category'],
					'description' => isset( $local['description'] ) ? $local['description'] : '',
					'duration'    => isset( $local['duration'] ) ? $local['duration'] : '',
					'domain'      => '',
					'vendor'      => isset( $local['vendor'] ) ? $local['vendor'] : '',
					'found'       => true,
				);
				continue;
			}

			// Then check Open Cookie Database.
			$def = $this->lookup( $name );
			if ( $def ) {
				$results[] = array(
					'name'        => $name,
					'category'    => $def['category'],
					'description' => $def['description'],
					'duration'    => $def['duration'],
					'domain'      => $def['domain'],
					'vendor'      => $def['data_controller'],
					'found'       => true,
				);
			} else {
				$results[] = array(
					'name'        => $name,
					'category'    => 'uncategorized',
					'description' => '',
					'duration'    => '',
					'domain'      => '',
					'vendor'      => '',
					'found'       => false,
				);
			}
		}

		return $results;
	}

	/**
	 * Return the currently active definitions dataset.
	 *
	 * Updated definitions stored in the database take precedence over the
	 * bundled snapshot that ships with the plugin.
	 *
	 * @return array
	 */
	private function get_runtime_data() {
		// A copy stored by a version that verified nothing is not used: it may
		// be exactly what issue #291 describes, and the bundle is a safe answer
		// until the next verified refresh overwrites it.
		if ( $this->stored_is_active() ) {
			return get_option( self::OPTION_KEY, array() );
		}

		return $this->get_bundled_data();
	}

	/**
	 * Whether the bundled snapshot is newer than the downloaded copy.
	 *
	 * The stored option used to win unconditionally, and nothing ever revisited
	 * it — no version check, no clearing on upgrade. That split installs in two:
	 * a site that never pressed "Update definitions" got fresher data with every
	 * plugin update, because each release ships a newer bundle; a site that
	 * pressed it once was pinned to that instant forever, while newer bundles
	 * shipped past it unused. The button offered as the cure for stale data was
	 * the thing that made stale data permanent.
	 *
	 * Nothing is deleted. The verdict is taken at read time, so a later download
	 * of a genuinely newer dataset wins again on its own.
	 *
	 * @return bool
	 */
	private function bundle_supersedes_stored() {
		$meta       = get_option( self::META_KEY, array() );
		$downloaded = is_array( $meta ) && ! empty( $meta['updated_at'] ) ? (string) $meta['updated_at'] : '';

		// A stored copy with no date predates the versions that record one, so
		// it is older than any bundle we could be shipping today.
		if ( '' === $downloaded ) {
			return true;
		}

		// Prefer the UTC stamp when the metadata carries one: it needs no offset
		// applied, so no guess can be wrong. Only metadata written before that
		// field existed takes the legacy path below.
		$downloaded_gmt = is_array( $meta ) && ! empty( $meta['updated_at_gmt'] ) ? (string) $meta['updated_at_gmt'] : '';
		if ( '' !== $downloaded_gmt ) {
			$gmt_ts = strtotime( $downloaded_gmt . ' UTC' );
			if ( false !== $gmt_ts ) {
				return strtotime( self::BUNDLED_DATA_DATE . ' UTC' ) > $gmt_ts;
			}
		}

		$downloaded_ts = strtotime( $downloaded );
		if ( false === $downloaded_ts ) {
			return true;
		}

		// update_definitions() stamps with current_time( 'mysql' ), i.e. SITE
		// LOCAL time, while BUNDLED_DATA_DATE is UTC. Comparing them raw lets the
		// site's offset decide the winner: at UTC+13 a download would look 13
		// hours older than it is and lose to a bundle it actually postdates, and
		// at UTC-11 the reverse. I first wrote this off as "under a day and the
		// deltas are months", which is true of the common case and useless as an
		// argument — the whole point of the comparison is the close call.
		//
		// Normalise the stored stamp to UTC. The offset at write time is not
		// recorded, so the current one is the best available; being wrong by an
		// hour across a DST boundary is bounded, unlike being wrong by the whole
		// offset on every comparison.
		// LEGACY PATH: metadata without updated_at_gmt. The offset at write
		// time was never recorded, so the best available reconstruction is the
		// offset AT THE MOMENT THE DOWNLOAD WAS STAMPED, not today's. Using
		// the current one shifts a stamp written on the other side of a DST
		// change by an hour, which is enough to invert this comparison when the
		// two dates are close — and close is the only case that needs deciding.
		$offset        = function_exists( 'faz_site_utc_offset' )
			? faz_site_utc_offset( $downloaded_ts )
			: (int) round( (float) get_option( 'gmt_offset' ) * HOUR_IN_SECONDS );
		$downloaded_ts = $downloaded_ts - $offset;

		return strtotime( self::BUNDLED_DATA_DATE . ' UTC' ) > $downloaded_ts;
	}

	/**
	 * Return the absolute path to the bundled snapshot file.
	 *
	 * @return string
	 */
	private function get_bundled_file_path() {
		return FAZ_PLUGIN_BASEPATH . self::BUNDLED_DATA_FILE;
	}

	/**
	 * Load bundled definitions from disk once per request.
	 *
	 * @return array
	 */
	private function get_bundled_data() {
		if ( null !== $this->bundled_data ) {
			return $this->bundled_data;
		}

		$file = $this->get_bundled_file_path();
		if ( ! is_readable( $file ) ) {
			$this->bundled_data = array();
			return $this->bundled_data;
		}

		$json = file_get_contents( $file ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- local bundled JSON snapshot.
		$data = json_decode( (string) $json, true );
		if ( ! is_array( $data ) ) {
			$this->bundled_data = array();
			return $this->bundled_data;
		}

		$this->bundled_data = $data;
		return $this->bundled_data;
	}

	/**
	 * Return metadata for the bundled snapshot.
	 *
	 * @return array
	 */
	private function get_bundled_meta() {
		$file = $this->get_bundled_file_path();
		if ( ! is_readable( $file ) ) {
			return array();
		}

		// The snapshot only changes on plugin updates, so cache its metadata
		// keyed by mtime+size instead of re-decoding 2.8 MB per admin screen.
		$mtime       = (int) filemtime( $file );
		$size        = (int) filesize( $file );
		// The declared capture date is part of the key, not just the file's
		// mtime and size. Without it a site that already cached this meta keeps
		// serving the value computed by the previous code — which is how the
		// old, filemtime-derived date survived this very change on a test site
		// whose file rsync had left untouched. Any edit to BUNDLED_DATA_DATE
		// now invalidates the cache by construction.
		$fingerprint = $mtime . ':' . $size . ':' . self::BUNDLED_DATA_DATE;
		$cached      = get_option( self::BUNDLED_META_KEY, false );
		if (
			is_array( $cached )
			&& isset( $cached['fingerprint'], $cached['meta'] )
			&& $fingerprint === $cached['fingerprint']
			&& is_array( $cached['meta'] )
		) {
			return $cached['meta'];
		}

		$data = $this->get_bundled_data();
		if ( empty( $data ) ) {
			return array();
		}

		$meta = array(
			'count'      => $this->count_definitions( $data ),
			// The capture date, not filemtime(): mtime is when the unzip wrote
			// the file on this server, so the admin screen was reporting the
			// install date of the update as the age of the data.
			'updated_at' => self::BUNDLED_DATA_DATE,
			'source'     => 'bundled',
		);
		update_option(
			self::BUNDLED_META_KEY,
			array(
				'fingerprint' => $fingerprint,
				'meta'        => $meta,
			),
			false
		);
		return $meta;
	}

	/** Validate fields consumed by the lookup and admin display. */
	private function valid_definition( $entry ) {
		if ( ! is_array( $entry ) || ! isset( $entry['cookie'] ) || ! is_string( $entry['cookie'] ) || '' === trim( $entry['cookie'] ) ) {
			return false;
		}
		foreach ( array( 'category', 'description', 'retentionPeriod', 'domain', 'dataController' ) as $field ) {
			if ( isset( $entry[ $field ] ) && ! is_string( $entry[ $field ] ) ) {
				return false;
			}
		}
		// Only the categories the database is known to use. map_category()
		// already turns an unknown value into 'uncategorized', but a refresh
		// carrying values nobody has seen is not the dataset this code was
		// written against, and is refused whole like any other malformed one.
		if ( isset( $entry['category'] ) && ! self::is_known_category( $entry['category'] ) ) {
			return false;
		}
		return ! isset( $entry['wildcardMatch'] ) || is_scalar( $entry['wildcardMatch'] );
	}

	/**
	 * Whether a raw Open Cookie Database category is one of the known values.
	 *
	 * The known set is the keys of $category_map plus "Uncategorized" (and
	 * the empty string, which the database uses for "not stated"), compared
	 * case-insensitively as map_category() does.
	 *
	 * @param string $category Raw category.
	 * @return bool
	 */
	private static function is_known_category( $category ) {
		$lower = strtolower( trim( (string) $category ) );
		return '' === $lower || 'uncategorized' === $lower || isset( self::$category_map[ $lower ] );
	}

	/** Reject the whole refresh rather than save a partially malformed dataset. */
	private function valid_definitions( array $data ) {
		foreach ( $data as $entries ) {
			if ( ! is_array( $entries ) ) {
				return false;
			}
			if ( empty( $entries ) ) {
				continue;
			}
			foreach ( isset( $entries[0] ) ? $entries : array( $entries ) as $entry ) {
				if ( ! $this->valid_definition( $entry ) ) {
					return false;
				}
			}
		}
		return true;
	}

	/**
	 * Count individual cookie definitions in a raw dataset.
	 *
	 * @param array $data Raw OCD dataset.
	 * @return int
	 */
	private function count_definitions( array $data ) {
		$total_cookies = 0;
		foreach ( $data as $entries ) {
			if ( is_array( $entries ) ) {
				$entry_list = isset( $entries[0] ) ? $entries : array( $entries );
				foreach ( $entry_list as $entry ) {
					if ( is_array( $entry ) && isset( $entry['cookie'] ) && is_string( $entry['cookie'] ) && '' !== trim( $entry['cookie'] ) ) {
						++$total_cookies;
					}
				}
			}
		}

		return $total_cookies;
	}
}
