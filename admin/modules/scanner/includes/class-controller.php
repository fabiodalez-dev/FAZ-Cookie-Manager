<?php
/**
 * Local cookie scanner controller.
 *
 * Replaces the cloud-based scanner with a local PHP crawler
 * that fetches pages via wp_remote_get() and parses Set-Cookie headers.
 *
 * @package FazCookie
 */

namespace FazCookie\Admin\Modules\Scanner\Includes;

use FazCookie\Admin\Modules\Scanner\Includes\Cookie_Database;
use FazCookie\Admin\Modules\Cookies\Includes\Cookie;
use FazCookie\Admin\Modules\Cookies\Includes\Cookie_Controller;
use FazCookie\Admin\Modules\Cookies\Includes\Category_Controller;
use FazCookie\Includes\Cookie_Definitions;
use FazCookie\Admin\Modules\Scanner\Includes\Scanner_Logger;

if ( ! defined( 'ABSPATH' ) ) {
	exit; // Exit if accessed directly.
}

/**
 * Local cookie scanner controller.
 *
 * @class       Controller
 * @version     3.0.0
 * @package     FazCookie
 */
class Controller {

	/**
	 * Instance of the current class
	 *
	 * @var object
	 */
	private static $instance;

	/**
	 * Default scan data
	 *
	 * @var array
	 */
	private static $default = array(
		'id'            => 0,
		'status'        => '',
		'type'          => 'local',
		'date'          => '',
		'total_cookies' => 0,
		'new_cookies'   => 0,
		'pages_scanned' => 0,
	);

	/**
	 * Embed/script src URLs harvested from page HTML during a server crawl.
	 *
	 * Accumulated across pages by scan_page() and turned into inferred
	 * Known_Providers cookies in run_scan(), so a provider embedded as an
	 * <iframe>/<script> (e.g. a blocked YouTube video) becomes a scanner-
	 * detected service even when its cookie is never set on a block-first
	 * site — which is what surfaces its per-service toggle (#134/#146).
	 *
	 * @var string[]
	 */
	private $scanned_embed_urls = array();

	/** Anonymous cookie jar shared across pages in one server replay worker. */
	private $server_cookie_jar = array();

	/**
	 * WP-Cron action name for async scanning.
	 */
	const CRON_HOOK = 'faz_async_cookie_scan';

	/**
	 * WP-Cron action name for async httpOnly cookie checks.
	 */
	const HTTPONLY_CRON_HOOK = 'faz_async_httponly_cookie_check';

	/** Queue of browser-visited URLs awaiting server header enrichment. */
	const HTTPONLY_URLS_OPTION = 'faz_httponly_scan_urls';

	/** Atomic option lock protecting the shared enrichment queue. */
	const HTTPONLY_LOCK_OPTION = 'faz_httponly_scan_lock';

	/**
	 * Serialises the read-modify-write of VISITOR_CHECK_OPTION. Same add_option()
	 * idiom as HTTPONLY_LOCK_OPTION: atomic on the option_name unique key.
	 */
	const VISITOR_CHECK_LOCK_OPTION = 'faz_visitor_check_lock';

	/**
	 * Per-scan visitor-check ledgers, keyed by numeric scan id.
	 *
	 * Each entry persists what the browser pass classified at import time (the
	 * imported names and the jar/admin-context bucket that previously lived
	 * only in the transient REST response) and accumulates what the anonymous
	 * header replay actually observes, so the two vantage points can be
	 * diffed once the replay queue drains.
	 */
	const VISITOR_CHECK_OPTION = 'faz_scan_visitor_check';

	/** Numeric scan id whose import queued the replay currently being observed. */
	const VISITOR_CHECK_TARGET_OPTION = 'faz_httponly_scan_target';

	/** Ledger entries kept — pruned exactly like the 50-entry faz_scan_history. */
	const VISITOR_CHECK_HISTORY_LIMIT = 50;

	/**
	 * Observations the last import set aside: seen in the administrator's own
	 * browser, never attributed to a scanned page, therefore reported and not
	 * declared.
	 *
	 * The names alone already reached the admin (`jar_only_cookies` in the
	 * import response). What did not survive were the ATTRIBUTES the scan had
	 * measured — domain and lifetime — so the only offer the product could make
	 * was "add it by hand with Add Cookie", which asks someone to retype
	 * evidence the scanner is already holding. Keeping the rows is what turns
	 * that dead end into a one-click decision.
	 *
	 * Replaced wholesale by each import: this describes the LAST scan, not a
	 * history. Values are never present here — the capture never stores them.
	 */
	const SET_ASIDE_OPTION = 'faz_scan_set_aside_cookies';

	/** Rows kept in SET_ASIDE_OPTION. A bucket, not a log. */
	const SET_ASIDE_LIMIT = 100;

	/**
	 * How many consecutive FULL scans a discovered cookie has gone unobserved.
	 *
	 * Keyed "name|domain". A single scan missing a cookie proves nothing: a site
	 * using delay-JS-until-interaction never fires its trackers inside a passive
	 * scan iframe, and flow-only cookies (checkout, login) are never reached at
	 * all — yet both are set for every real visitor. Deleting on one miss
	 * removes live entries from the public cookie declaration.
	 *
	 * @var string
	 */
	const MISSED_SCANS_OPTION = 'faz_cookie_missed_scans';

	/**
	 * Consecutive full scans a cookie must be missing before deletion is offered.
	 *
	 * @var int
	 */
	const MISSED_SCANS_THRESHOLD = 2;

	/** Short-lived marker used only while an administrator runs a browser scan. */
	const BROWSER_SCAN_COOKIE = 'faz_scan_session';

	/** Per-user append-only observations captured from outgoing Set-Cookie headers. */
	const BROWSER_SCAN_META = '_faz_scan_cookie_observation';

	/**
	 * Browser scan capture lifetime in seconds.
	 *
	 * This is an IDLE timeout, not a total budget. It is opened by
	 * scans/discover and slid forward by touch_browser_scan_session() on every
	 * scan-tagged page load (and by the scans/heartbeat fallback), so a crawl of
	 * any length stays importable while an abandoned tab still releases the lock.
	 * It was a fixed wall clock until the per-page settle cost roughly tripled,
	 * at which point an ordinary 500-page scan spent longer crawling than the
	 * window allowed and lost 100% of its work to a 409 at import.
	 */
	const BROWSER_SCAN_TTL = 900;

	/**
	 * Hard ceiling on how long one capture session may be kept alive.
	 *
	 * A sliding idle timeout with no ceiling turns a wedged tab into a permanent
	 * scan lock — worse than the fifteen-minute lockout it replaces. Six hours is
	 * far beyond any legitimate crawl and still bounded.
	 *
	 * @var int
	 */
	const BROWSER_SCAN_MAX_AGE = 21600; // 6 * HOUR_IN_SECONDS.

	/** Maximum unique Set-Cookie observations retained for one browser scan. */
	const BROWSER_SCAN_OBSERVATION_LIMIT = 2000;

	/** Maximum pages accepted by every browser, REST, cron and CLI scan path. */
	const MAX_SCAN_PAGES = 2000;

	/** Whether the most recently collected browser capture reached its safety cap. */
	private $browser_scan_capture_truncated = false;

	/**
	 * Last scan info.
	 *
	 * @var array|null
	 */
	protected $last_scan_info;

	/**
	 * Clamp a requested scan depth to the product safety envelope.
	 *
	 * @param mixed $value Requested number of pages.
	 * @return int Value between 1 and MAX_SCAN_PAGES.
	 */
	public static function normalize_max_pages( $value ) {
		$value = is_numeric( $value ) ? (int) $value : 0;
		return max( 1, min( self::MAX_SCAN_PAGES, $value ) );
	}

	/**
	 * Return the current instance of the class
	 *
	 * @return object
	 */
	public static function get_instance() {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}
		return self::$instance;
	}

	/**
	 * Whether register_cron_hook() has already attached its callbacks in this
	 * request.
	 *
	 * @var bool
	 */
	private static $cron_hooks_registered = false;

	/**
	 * Register the WP-Cron hook for async scanning.
	 *
	 * The closures keep registration cheap on the frontend: the controller is
	 * only autoloaded and instantiated when a scan cron event actually fires,
	 * not on every request that merely registers the callbacks. That laziness
	 * is why they stay closures rather than becoming array callbacks — an
	 * `array( self::get_instance(), … )` callback would have to build the
	 * controller on every request just to name the handler.
	 *
	 * The price of a closure is that it cannot be de-duplicated: WordPress keys
	 * its callback table by _wp_filter_build_unique_id(), which spl_object_hash
	 * -es a Closure, and two syntactically identical closures are two distinct
	 * objects with two distinct hashes. Both therefore stay attached and the
	 * scan runs TWICE. This is not hypothetical: register_cron_hook() is called
	 * once from the plugin bootstrap (so wp-cron.php, which never loads the
	 * admin modules, still has a handler) and once from the scanner module's
	 * init(), and both fire in the same admin/REST request. Hence the guard —
	 * it belongs here rather than at the callsites, because the reason the two
	 * callsites exist is precisely that neither can know about the other.
	 */
	public static function register_cron_hook() {
		if ( self::$cron_hooks_registered ) {
			return;
		}
		self::$cron_hooks_registered = true;

		add_action(
			self::CRON_HOOK,
			static function () {
				self::get_instance()->run_scan_async();
			}
		);
		add_action(
			self::HTTPONLY_CRON_HOOK,
			static function () {
				$controller = self::get_instance();
				try {
					$controller->run_httponly_check();
				} catch ( \Throwable $e ) {
					$controller->record_scan_failure( 'httponly', $e->getMessage(), 1 );
					error_log( 'FAZ: httpOnly scan failed: ' . $e->getMessage() ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log -- cron has no response channel.
				}
			}
		);
	}

	/**
	 * Observe Set-Cookie headers emitted by scan-tagged same-origin requests.
	 *
	 * The marker is HttpOnly and created only by the authenticated discover
	 * endpoint. Resource, REST and admin-ajax requests made by scanned pages
	 * carry it automatically, which lets PHP record cookie metadata that browser
	 * JavaScript is forbidden to read. Values are never persisted.
	 *
	 * Deliberately NOT gated on a matching `faz_scan_id`: the requests worth
	 * capturing are the sub-resource, AJAX and REST calls a scanned page makes,
	 * and those structurally cannot carry the scan id. The cost is that the
	 * administrator's OWN wp-admin browsing, in the same browser, for the life
	 * of the session, is observed too. That is handled by classification rather
	 * than exclusion: each observation records whether it came from an admin
	 * context (see request_is_admin_context()), and the import reports those
	 * instead of declaring them.
	 *
	 * @return void
	 */
	public static function register_browser_scan_observer() {
		if ( empty( $_COOKIE[ self::BROWSER_SCAN_COOKIE ] ) ) {
			return;
		}

		$token = sanitize_key( wp_unslash( (string) $_COOKIE[ self::BROWSER_SCAN_COOKIE ] ) );
		if ( ! preg_match( '/^[a-f0-9]{32}$/', $token ) ) {
			return;
		}

		// Slide the capture window forward on every scan-tagged page load. The
		// session is opened once by scans/discover; without this it expires on a
		// fixed wall clock the client cannot see or extend, and a long crawl is
		// discarded wholesale by the 409 at scans/import.
		//
		// Deferred to `init` because this runs while plugins are still loading,
		// before pluggable.php defines wp_get_current_user() — and because the
		// cookie has to be re-issued before headers go out, which rules out the
		// shutdown hook used for the observation capture below.
		//
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- read-only marker read; renewal is refused unless the httpOnly session cookie resolves to a live session owned by the current user whose scan_id matches.
		$scan_id = isset( $_GET['faz_scan_id'] ) ? sanitize_key( wp_unslash( (string) $_GET['faz_scan_id'] ) ) : '';
		if ( '' !== $scan_id ) {
			add_action(
				'init',
				static function () use ( $token, $scan_id ) {
					self::get_instance()->touch_browser_scan_session( $token, $scan_id );
				},
				1
			);
		}

		// Use WordPress' composable shutdown hook instead of PHP's single global
		// header_register_callback(), which would replace (or be replaced by) a
		// callback installed by another plugin. headers_list() remains available
		// during shutdown and contains the final outgoing header set.
		add_action(
			'shutdown',
			static function () use ( $token ) {
				$session = self::browser_scan_session_record( $token );
				$user_id = get_current_user_id();
				if ( ! is_array( $session ) || empty( $session['user_id'] ) || $user_id !== absint( $session['user_id'] ) ) {
					return;
				}

				$controller    = self::get_instance();
				$admin_context = self::request_is_admin_context();
				$existing      = (array) get_user_meta( $user_id, self::BROWSER_SCAN_META, false );
				$seen          = array();
				$stored_by_key = array();
				$stored        = 0;
				$truncated     = false;
				foreach ( $existing as $row ) {
					if ( ! is_array( $row ) || ! hash_equals( $token, isset( $row['token'] ) ? (string) $row['token'] : '' ) ) {
						continue;
					}
					if ( ! empty( $row['truncated'] ) ) {
						$truncated = true;
						continue;
					}
					// The admin flag is part of the key on purpose: the same cookie
					// seen once from wp-admin and once from a scanned front-end
					// page must not be collapsed into whichever was observed
					// first, or a genuine site cookie stays bucketed as the
					// administrator's own.
					$request_url = $controller->observation_url( isset( $row['request_path'] ) ? (string) $row['request_path'] : '/' );
					$key         = $controller->set_cookie_identity( $row, $request_url ) . '|' . ( empty( $row['admin_context'] ) ? '0' : '1' );
					if ( $controller->set_cookie_is_deletion( $row, $controller->observation_reference_time( $row ) ) ) {
						foreach ( isset( $stored_by_key[ $key ] ) ? $stored_by_key[ $key ] : array() as $stored_row ) {
							delete_user_meta( $user_id, self::BROWSER_SCAN_META, $stored_row );
							$stored = max( 0, $stored - 1 );
						}
						// Older plugin versions persisted the clearing directive itself.
						// Remove it while rebuilding the ordered active set.
						delete_user_meta( $user_id, self::BROWSER_SCAN_META, $row );
						unset( $seen[ $key ], $stored_by_key[ $key ] );
						continue;
					}
					$seen[ $key ] = true;
					$stored_by_key[ $key ][] = $row;
					++$stored;
				}
				$request_path = isset( $_SERVER['REQUEST_URI'] )
					? (string) wp_parse_url( wp_unslash( $_SERVER['REQUEST_URI'] ), PHP_URL_PATH )
					: '/';
				$request_url  = $controller->observation_url( $request_path );
				foreach ( headers_list() as $header_line ) {
					if ( 0 !== stripos( $header_line, 'Set-Cookie:' ) ) {
						continue;
					}
					$parsed = $controller->parse_set_cookie( trim( substr( $header_line, strlen( 'Set-Cookie:' ) ) ) );
					if ( empty( $parsed['name'] ) || self::BROWSER_SCAN_COOKIE === $parsed['name'] ) {
						continue;
					}
					$key = $controller->set_cookie_identity( $parsed, $request_url ) . '|' . ( $admin_context ? '1' : '0' );
					if ( $controller->set_cookie_is_deletion( $parsed ) ) {
						// Set-Cookie is an ordered mutation stream. A deletion removes a
						// prior sighting of the same effective name/domain/path instead
						// of becoming a fictitious session cookie. Remove every legacy
						// duplicate too, then allow a later header in this response to
						// set the identity again.
						foreach ( isset( $stored_by_key[ $key ] ) ? $stored_by_key[ $key ] : array() as $stored_row ) {
							delete_user_meta( $user_id, self::BROWSER_SCAN_META, $stored_row );
							$stored = max( 0, $stored - 1 );
						}
						unset( $seen[ $key ], $stored_by_key[ $key ] );
						continue;
					}
					if ( isset( $seen[ $key ] ) ) {
						continue;
					}
					if ( $stored >= self::BROWSER_SCAN_OBSERVATION_LIMIT ) {
						if ( ! $truncated ) {
							add_user_meta( $user_id, self::BROWSER_SCAN_META, array( 'token' => $token, 'observed_at' => time(), 'truncated' => true ), false );
							$truncated = true;
						}
						break;
					}

					$scope       = $controller->set_cookie_scope( $parsed, $request_url );
					$observation = array(
						'token'         => $token,
						'observed_at'   => time(),
						'admin_context' => $admin_context,
						'request_path' => sanitize_text_field( $request_path ),
						'name'         => sanitize_text_field( $parsed['name'] ),
						'domain'       => sanitize_text_field( $scope['domain'] ),
						'path'         => sanitize_text_field( $scope['path'] ),
						'expires'      => sanitize_text_field( $parsed['expires'] ),
						'max-age'      => sanitize_text_field( $parsed['max-age'] ),
						'secure'       => ! empty( $parsed['secure'] ),
						'httponly'     => ! empty( $parsed['httponly'] ),
						'samesite'     => sanitize_text_field( $parsed['samesite'] ),
					);
					add_user_meta( $user_id, self::BROWSER_SCAN_META, $observation, false );
					$seen[ $key ] = true;
					$stored_by_key[ $key ][] = $observation;
					++$stored;
				}
			},
			PHP_INT_MAX
		);
	}

	/**
	 * Whether this request is the administrator's own wp-admin traffic rather
	 * than something a scanned front-end page caused.
	 *
	 * The capture session is deliberately not scoped to a single scan_id (see
	 * register_browser_scan_observer()), so everything the administrator's
	 * browser does same-origin while the window is open is observed. This is the
	 * test that decides whether an observation may be DECLARED as a site cookie
	 * or only REPORTED — the same reported-not-imported bucket the request-cookie
	 * path already uses for the admin's jar.
	 *
	 * Three request shapes have to be told apart, and no single signal does it:
	 *
	 * - A wp-admin screen rendering itself: is_admin() is true. Admin.
	 * - admin-ajax.php and admin-post.php: is_admin() is true NO MATTER who
	 *   called them, and their path is under wp-admin either way, yet scanned
	 *   front-end pages legitimately call them (that is a large part of why the
	 *   observer exists). is_admin() alone would throw those away, so these two
	 *   are excluded from both the is_admin() and the path branch and decided by
	 *   their Referer alone.
	 * - REST: is_admin() is false even when the block editor is the caller, so
	 *   the Referer is again what separates an editor autosave from a scanned
	 *   page's fetch().
	 *
	 * The Referer is sent by the browser on same-origin subresource, AJAX and
	 * fetch requests, which is exactly the traffic in question; when it is
	 * absent the request is treated as non-admin, keeping the failure in the
	 * direction of declaring rather than silently discarding.
	 *
	 * @return bool
	 */
	public static function request_is_admin_context() {
		$admin_path = function_exists( 'admin_url' ) ? (string) wp_parse_url( admin_url( '/' ), PHP_URL_PATH ) : '';
		$admin_path = rtrim( $admin_path, '/' );

		$doing_ajax = wp_doing_ajax();

		$request_path = isset( $_SERVER['REQUEST_URI'] )
			? (string) wp_parse_url( wp_unslash( $_SERVER['REQUEST_URI'] ), PHP_URL_PATH )
			: '';

		// admin-ajax.php and admin-post.php are the two wp-admin endpoints
		// WordPress intends FRONT-END pages to call, and both define WP_ADMIN —
		// so is_admin() and the request path each say "admin" about a request a
		// scanned page made. For those two the Referer is the only honest
		// signal, and both other branches stand aside for it.
		$front_end_callable = in_array(
			'' === $request_path ? '' : basename( $request_path ),
			array( 'admin-ajax.php', 'admin-post.php' ),
			true
		);

		if ( ! $front_end_callable && function_exists( 'is_admin' ) && is_admin() && ! $doing_ajax ) {
			return true;
		}

		if ( '' === $admin_path ) {
			return false;
		}

		$under_admin = static function ( $path ) use ( $admin_path ) {
			if ( ! is_string( $path ) || '' === $path ) {
				return false;
			}
			return $path === $admin_path || 0 === strpos( $path, $admin_path . '/' );
		};

		// The scanner dispatches every page it crawls through an iframe embedded
		// in its own wp-admin screen, so the Referer of a legitimately scanned
		// front-end page is ALWAYS a wp-admin URL. Reading that as "the admin
		// was browsing" is what the referer branch below would do, and it
		// misclassified the entire crawl: each observation was stamped
		// admin_context, import routed it to the reported-never-imported bucket,
		// and — because that bucket is also excluded from $attributable — the
		// request-cookie path dropped the same names a second time. The net
		// effect was that a cookie a scanned page sets through its own
		// Set-Cookie header, which is precisely what the server-side capture
		// exists to find, could never be imported by a browser scan.
		//
		// Two conditions, because either alone is too broad. The faz_scanning
		// marker is what the engine appends to the URLs it dispatches, so it
		// separates a page the scanner loaded from one the administrator merely
		// visited while a session happened to be open — that browsing must stay
		// classified as admin. And is_browser_scan_request() resolves the
		// capture token against the live transient AND the current user, so the
		// query parameter alone cannot be used to launder an observation.
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- classification only; no state is changed on the strength of this read.
		$scan_marked = isset( $_GET['faz_scanning'] ) && '1' === $_GET['faz_scanning'];
		if ( $scan_marked && ! $under_admin( $request_path ) && self::is_browser_scan_request() ) {
			return false;
		}

		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- classification only; no state is changed on the strength of this read.
		$referer = isset( $_SERVER['HTTP_REFERER'] ) ? (string) wp_unslash( $_SERVER['HTTP_REFERER'] ) : '';
		if ( '' !== $referer && $under_admin( wp_parse_url( $referer, PHP_URL_PATH ) ) ) {
			return true;
		}

		// A wp-admin file reached without WP_ADMIN being defined for it (an
		// admin asset endpoint, a direct hit on an admin script).
		return ! $front_end_callable && $under_admin( $request_path );
	}

	/**
	 * Whether this request belongs to a live authenticated browser scan.
	 *
	 * Used by the optional outgoing-cookie guard so scanner AJAX/REST requests
	 * can observe the original Set-Cookie header. A marker value alone never
	 * bypasses blocking: it must resolve to a live transient owned by the current
	 * authenticated user.
	 *
	 * @return bool
	 */
	public static function is_browser_scan_request() {
		if ( empty( $_COOKIE[ self::BROWSER_SCAN_COOKIE ] ) ) {
			return false;
		}
		$token = sanitize_key( wp_unslash( (string) $_COOKIE[ self::BROWSER_SCAN_COOKIE ] ) );
		if ( ! preg_match( '/^[a-f0-9]{32}$/', $token ) ) {
			return false;
		}
		$session = self::browser_scan_session_record( $token );
		return is_array( $session )
			&& ! empty( $session['user_id'] )
			&& get_current_user_id() === absint( $session['user_id'] );
	}

	/** Short-lived replacement payload for a closed session. */
	const BROWSER_SCAN_TOMBSTONE_TTL = 60;

	/**
	 * Read concurrency-sensitive transients without a request-local snapshot.
	 * Transients backed by options otherwise keep both values and negative
	 * lookups in the options cache for the remainder of an in-flight request.
	 */
	private static function read_browser_scan_transient( $key ) {
		if ( function_exists( 'wp_using_ext_object_cache' ) && wp_using_ext_object_cache() ) {
			return wp_cache_get( $key, 'transient', true );
		}
		if ( function_exists( 'wp_cache_delete' ) ) {
			wp_cache_delete( '_transient_' . $key, 'options' );
			wp_cache_delete( '_transient_timeout_' . $key, 'options' );
			wp_cache_delete( 'notoptions', 'options' );
		}
		return get_transient( $key );
	}

	/** A close record is token-specific and never overwritten by a renewal. */
	private static function browser_scan_session_record( $token ) {
		$key = self::browser_scan_transient_key( $token );
		$session = self::read_browser_scan_transient( $key );
		if ( ! is_array( $session ) || empty( $session['user_id'] )
			|| self::read_browser_scan_transient( $key . '_closed' )
			|| ( ! empty( $session['created_at'] ) && time() - absint( $session['created_at'] ) > self::BROWSER_SCAN_MAX_AGE ) ) {
			return false;
		}
		return $session;
	}

	/** The per-user slot is an index; only its live session can hold the scan. */
	private static function browser_scan_active_record( $user_id ) {
		$active = self::read_browser_scan_transient( self::browser_scan_active_transient_key( $user_id ) );
		if ( ! is_array( $active ) || empty( $active['token'] ) || empty( $active['scan_id'] ) ) {
			return false;
		}
		$session = self::browser_scan_session_record( $active['token'] );
		if ( ! $session || (int) $user_id !== absint( $session['user_id'] )
			|| ! isset( $session['scan_id'] ) || ! hash_equals( (string) $active['scan_id'], (string) $session['scan_id'] ) ) {
			return false;
		}
		$state = self::read_browser_scan_transient( self::browser_scan_transient_key( $active['token'] ) . '_held' );
		if ( 'held' === $state || 'live' === $state ) {
			$active['state'] = $state;
		}
		return $active;
	}

	/** Close only this token; never clear a successor's per-user index. */
	private static function tombstone_browser_scan_session( $token, $user_id ) {
		$key = self::browser_scan_transient_key( $token );
		$marker = array( 'faz_closed_at' => time() );
		// This separate record survives every possible renewal of the old
		// payload, including a teardown between the last read and the write.
		// Once it expires, the original created_at already exceeds MAX_AGE.
		set_transient( $key . '_closed', $marker, self::BROWSER_SCAN_MAX_AGE + self::BROWSER_SCAN_TTL );
		set_transient( $key, $marker, self::BROWSER_SCAN_TOMBSTONE_TTL );
	}

	/**
	 * Start a short-lived browser scan capture session and set its marker.
	 *
	 * @param string $scan_id Client-generated identifier used to isolate retries/tabs.
	 * @return string|\WP_Error Opaque session token, or a conflict response.
	 */
	public function start_browser_scan_session( $scan_id = '' ) {
		$user_id = get_current_user_id();
		if ( $user_id <= 0 ) {
			return '';
		}
		$scan_id = sanitize_key( (string) $scan_id );
		if ( ! preg_match( '/^[a-f0-9]{32}$/', $scan_id ) ) {
			return new \WP_Error( 'faz_invalid_browser_scan_id', __( 'Invalid browser scan identifier.', 'faz-cookie-manager' ), array( 'status' => 400 ) );
		}

		// Connection-scoped MySQL/MariaDB lock: atomic across PHP requests and
		// independent of the transient backend. No lease can expire while its
		// owner is still writing; a terminated connection releases it automatically.
		global $wpdb;
		$lock_name = 'faz_scan_' . substr( hash( 'sha256', DB_NAME . ':' . $wpdb->options . ':' . $user_id ), 0, 55 );
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- synchronization must reach the database.
		$acquired = $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK(%s, 0)', $lock_name ) );
		if ( '1' !== (string) $acquired ) {
			return new \WP_Error( 'faz_browser_scan_in_progress', __( 'Another browser scan is already in progress for this administrator.', 'faz-cookie-manager' ), array( 'status' => 409 ) );
		}
		try {
			$active_key = self::browser_scan_active_transient_key( $user_id );
			$active     = self::browser_scan_active_record( $user_id );
			if ( is_array( $active ) && ! empty( $active['token'] ) && ! empty( $active['scan_id'] ) ) {
				if ( ! hash_equals( (string) $active['scan_id'], $scan_id ) ) {
					// A HELD session is evidence kept for a retry after an import
					// failed; nothing is driving it. Refusing a new scan because one
					// exists would trade the old bug (evidence destroyed on failure)
					// for a worse one: an administrator locked out of scanning until
					// the idle window lapses, with no way to clear it from the UI.
					// Starting a fresh scan is an unambiguous statement that the held
					// evidence is no longer wanted, so reclaim it and continue.
					//
					// A LIVE session still gets the 409 — a second tab really is a
					// conflict, and taking its capture away mid-crawl would silently
					// corrupt a scan someone is watching.
					if ( 'held' !== ( isset( $active['state'] ) ? $active['state'] : '' ) ) {
						return new \WP_Error( 'faz_browser_scan_in_progress', __( 'Another browser scan is already in progress for this administrator.', 'faz-cookie-manager' ), array( 'status' => 409 ) );
					}
					$this->discard_browser_scan_session_record( $active );
					$active = false;
				}
			}
			if ( is_array( $active ) && ! empty( $active['token'] ) && ! empty( $active['scan_id'] ) ) {
				$token = sanitize_key( (string) $active['token'] );
			} else {
				$token = str_replace( '-', '', wp_generate_uuid4() );
			}

			// created_at is the ABSOLUTE-age ceiling: touch_browser_scan_session()
			// slides the idle window but refuses once the session is older than
			// BROWSER_SCAN_MAX_AGE, which is what stops a wedged tab holding the
			// capture lock indefinitely. Writing time() unconditionally here reset
			// that ceiling on the REUSE branch too, so any caller re-entering with
			// the same scan_id renewed the guarantee — and could revive a session
			// that had already idled out. Carry the original forward; only a
			// genuinely new session starts its clock now.
			$existing_session = self::browser_scan_session_record( $token );
			if ( $active && ! $existing_session ) {
				return new \WP_Error( 'faz_browser_scan_expired', __( 'The browser scan session has expired.', 'faz-cookie-manager' ), array( 'status' => 409 ) );
			}
			$created_at       = ( is_array( $existing_session ) && ! empty( $existing_session['created_at'] ) )
				? absint( $existing_session['created_at'] )
				: time();

			set_transient(
				self::browser_scan_transient_key( $token ),
				array( 'user_id' => $user_id, 'scan_id' => $scan_id, 'created_at' => $created_at, 'touched_at' => time() ),
				self::BROWSER_SCAN_TTL
			);

			if ( ! self::browser_scan_session_record( $token ) ) {
				return new \WP_Error( 'faz_browser_scan_expired', __( 'The browser scan session has expired.', 'faz-cookie-manager' ), array( 'status' => 409 ) );
			}
			if ( ! $active ) {
				set_transient(
					$active_key,
					array( 'token' => $token, 'scan_id' => $scan_id, 'created_at' => $created_at ),
					self::BROWSER_SCAN_MAX_AGE + self::BROWSER_SCAN_TTL
				);
			}
			set_transient( self::browser_scan_transient_key( $token ) . '_held', 'live', self::BROWSER_SCAN_MAX_AGE + self::BROWSER_SCAN_TTL );

			// Remove abandoned observations from expired scans without touching a
			// still-live parallel session owned by the same administrator.
			foreach ( (array) get_user_meta( $user_id, self::BROWSER_SCAN_META, false ) as $old ) {
				if ( ! is_array( $old ) || empty( $old['observed_at'] ) || (int) $old['observed_at'] < time() - self::BROWSER_SCAN_TTL ) {
					delete_user_meta( $user_id, self::BROWSER_SCAN_META, $old );
				}
			}

			$this->issue_browser_scan_cookie( $token );

			return $token;
		} finally {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- release on success, conflict and exception.
			$wpdb->get_var( $wpdb->prepare( 'SELECT RELEASE_LOCK(%s)', $lock_name ) );
		}
	}

	/**
	 * Issue the marker at start, bounded by the absolute capture lifetime.
	 *
	 * Kept in one place so the attributes — httpOnly, Secure on TLS,
	 * SameSite=Strict, path=/ — stay byte-for-byte identical everywhere the
	 * cookie is written. A change that quietly widened the scope or dropped
	 * SameSite would be a silent security regression.
	 *
	 * @param string $token Session token to write.
	 * @return void
	 */
	private function issue_browser_scan_cookie( $token ) {
		if ( headers_sent() ) {
			return;
		}
		setcookie(
			self::BROWSER_SCAN_COOKIE,
			$token,
			array(
				'expires'  => time() + self::BROWSER_SCAN_MAX_AGE,
				'path'     => '/',
				'secure'   => is_ssl(),
				'httponly' => true,
				'samesite' => 'Strict',
			)
		);
	}

	/**
	 * Slide an existing capture session forward by another idle window.
	 *
	 * Called from the capture path on every scan-tagged page load, and from the
	 * scans/heartbeat route — which exists because a fully page-cached site
	 * serves scanned pages straight off disk without booting PHP, so the capture
	 * path can silently never fire on exactly the large sites whose crawls
	 * outlast the window.
	 *
	 * Renewal is refused unless the presented scan_id matches the one the
	 * session was opened with, so two tabs still collide instead of one
	 * indefinitely renewing the other's lock. `created_at` is carried forward
	 * untouched and compared against BROWSER_SCAN_MAX_AGE, which is what stops
	 * a wedged tab from holding the lock forever.
	 *
	 * @param string $token   Session token; empty reads the httpOnly marker.
	 * @param string $scan_id Client scan identifier that must own the session.
	 * @return bool Whether the window was extended.
	 */
	public function touch_browser_scan_session( $token = '', $scan_id = '' ) {
		if ( '' === $token ) {
			if ( empty( $_COOKIE[ self::BROWSER_SCAN_COOKIE ] ) ) {
				return false;
			}
			$token = sanitize_key( wp_unslash( (string) $_COOKIE[ self::BROWSER_SCAN_COOKIE ] ) );
		} else {
			$token = sanitize_key( (string) $token );
		}
		$scan_id = sanitize_key( (string) $scan_id );
		if ( ! preg_match( '/^[a-f0-9]{32}$/', $token ) || ! preg_match( '/^[a-f0-9]{32}$/', $scan_id ) ) {
			return false;
		}

		$session_key = self::browser_scan_transient_key( $token );
		$session     = self::browser_scan_session_record( $token );
		$user_id     = get_current_user_id();
		if ( ! is_array( $session )
			|| empty( $session['user_id'] )
			|| $user_id !== absint( $session['user_id'] )
			|| ! isset( $session['scan_id'] )
			|| ! hash_equals( (string) $session['scan_id'], $scan_id ) ) {
			return false;
		}

		// Absolute-age ceiling. Sliding indefinitely would replace a bounded
		// fifteen-minute lockout with an unbounded one.
		$created_at = isset( $session['created_at'] ) ? absint( $session['created_at'] ) : 0;
		if ( $created_at > 0 && ( time() - $created_at ) > self::BROWSER_SCAN_MAX_AGE ) {
			return false;
		}

		// Liveness breadcrumb, not authorization: every successful renewal stamps
		// the session, so describe_browser_scan_session() can honestly tell a
		// crawl some tab is still driving from one nobody is. Written only after
		// every ownership check above has passed.
		$session['touched_at'] = time();

		$active = self::browser_scan_active_record( $user_id );
		if ( ! $active || ! hash_equals( (string) $active['token'], $token )
			|| ! self::browser_scan_session_record( $token ) ) {
			return false;
		}
		set_transient( $session_key, $session, self::BROWSER_SCAN_TTL );
		// A concurrent close can follow the last read. Its independent marker
		// still wins, and this heartbeat never writes a successor's index.
		if ( ! self::browser_scan_session_record( $token ) ) {
			return false;
		}

		return true;
	}

	/**
	 * Why a presented scan_id did not match the live session.
	 *
	 * "Expired" and "another tab is scanning" are the same 409 to the client but
	 * completely different problems for the administrator: one says the crawl
	 * outlived its window, the other says to close the other tab. Reporting them
	 * as one message is what let a fifteen-minute limit hide behind a
	 * conflict-shaped error.
	 *
	 * @param string $scan_id Client scan identifier.
	 * @return string 'match', 'conflict' or 'expired'.
	 */
	public function browser_scan_session_failure_reason( $scan_id ) {
		if ( $this->browser_scan_session_matches( $scan_id ) ) {
			return 'match';
		}
		$scan_id = sanitize_key( (string) $scan_id );
		$active  = self::browser_scan_active_record( get_current_user_id() );
		if ( is_array( $active ) && ! empty( $active['scan_id'] ) && ! hash_equals( (string) $active['scan_id'], $scan_id ) ) {
			return 'conflict';
		}
		return 'expired';
	}

	/**
	 * Read cookie metadata captured from scan-tagged runtime responses.
	 *
	 * Each row carries `admin_context`: true when the only sighting of that name
	 * was on the administrator's own wp-admin traffic, which the capture window
	 * necessarily also observes. The caller must report those rather than import
	 * them — see Api::import_cookies().
	 *
	 * This method is deliberately non-destructive. Api::import_cookies() may still
	 * fail while persisting the inventory, and the same scan id must remain
	 * retryable with the same server-captured evidence in that case. The caller
	 * closes the session explicitly with finish_browser_scan_session() only after
	 * the save commits.
	 *
	 * @param string $scan_id Client scan identifier.
	 * @return array[] Cookie inventory rows, without cookie values.
	 */
	public function collect_browser_scan_session( $scan_id = '' ) {
		$this->browser_scan_capture_truncated = false;
		if ( ! $this->browser_scan_session_matches( $scan_id ) ) {
			return array();
		}
		$token   = sanitize_key( wp_unslash( (string) $_COOKIE[ self::BROWSER_SCAN_COOKIE ] ) );
		$user_id = get_current_user_id();

		$cookies            = array();
		$active_observations = array();
		foreach ( (array) get_user_meta( $user_id, self::BROWSER_SCAN_META, false ) as $observation ) {
			if ( ! is_array( $observation ) || ! hash_equals( $token, isset( $observation['token'] ) ? (string) $observation['token'] : '' ) ) {
				continue;
			}
			if ( ! empty( $observation['truncated'] ) ) {
				$this->browser_scan_capture_truncated = true;
				continue;
			}
			$request_url = $this->observation_url( isset( $observation['request_path'] ) ? (string) $observation['request_path'] : '/' );
			$identity    = $this->set_cookie_identity( $observation, $request_url ) . '|' . ( empty( $observation['admin_context'] ) ? '0' : '1' );
			if ( $this->set_cookie_is_deletion( $observation, $this->observation_reference_time( $observation ) ) ) {
				unset( $active_observations[ $identity ] );
				continue;
			}
			$active_observations[ $identity ] = $observation;
		}

		foreach ( $active_observations as $observation ) {
			$name = isset( $observation['name'] ) ? sanitize_text_field( $observation['name'] ) : '';
			if ( '' === $name ) {
				continue;
			}
			$admin_context = ! empty( $observation['admin_context'] );
			if ( isset( $cookies[ $name ] ) ) {
				// One row per name, but a name seen from BOTH sides belongs to
				// the site: a front-end sighting always wins over an admin one,
				// whichever arrived first.
				if ( $admin_context || empty( $cookies[ $name ]['admin_context'] ) ) {
					continue;
				}
			}
			$duration = 'session';
			// Same Max-Age validator as set_cookie_is_deletion(): unparseable
			// text is ignored so a valid Expires can still supply the lifetime.
			$raw_max_age = isset( $observation['max-age'] ) ? trim( (string) $observation['max-age'] ) : '';
			if ( '' !== $raw_max_age && preg_match( '/^-?[0-9]+$/', $raw_max_age ) ) {
				$max_age = (int) $raw_max_age;
				if ( $max_age > 0 ) {
					$duration = $this->seconds_to_human( $max_age );
				}
			} elseif ( ! empty( $observation['expires'] ) ) {
				// Expires is absolute, so it means what it meant when the header
				// was seen — the same reasoning that gave set_cookie_is_deletion()
				// its reference-time argument. Judging it against the current
				// clock here would undo half of that: a cookie whose expiry fell
				// inside the crawl window now correctly survives the deletion
				// check, only to be reported as 'session' instead of its real
				// lifetime.
				$expires   = strtotime( $observation['expires'] );
				$seen_at   = $this->observation_reference_time( $observation );
				if ( false !== $expires && $expires > $seen_at ) {
					$duration = $this->seconds_to_human( $expires - $seen_at );
				}
			}
			$cookies[ $name ] = array(
				'name'          => $name,
				'domain'        => ! empty( $observation['domain'] ) ? sanitize_text_field( $observation['domain'] ) : wp_parse_url( home_url(), PHP_URL_HOST ),
				'duration'      => $duration,
				'description'   => '',
				'category'      => 'uncategorized',
				'source'        => $admin_context ? 'admin-runtime' : 'server-runtime',
				'admin_context' => $admin_context,
			);
		}
		return array_values( $cookies );
	}

	/**
	 * Permanently close a browser capture after a successful import or abort.
	 *
	 * Every destructive session operation lives here so the import failure path
	 * cannot consume observations, transients or the marker by accident.
	 *
	 * @param string $scan_id Client scan identifier.
	 * @return bool Whether a matching session was closed.
	 */
	public function finish_browser_scan_session( $scan_id = '' ) {
		if ( ! $this->browser_scan_session_matches( $scan_id ) ) {
			return false;
		}
		$token   = sanitize_key( wp_unslash( (string) $_COOKIE[ self::BROWSER_SCAN_COOKIE ] ) );
		$user_id = get_current_user_id();
		foreach ( (array) get_user_meta( $user_id, self::BROWSER_SCAN_META, false ) as $observation ) {
			if ( is_array( $observation ) && hash_equals( $token, isset( $observation['token'] ) ? (string) $observation['token'] : '' ) ) {
				delete_user_meta( $user_id, self::BROWSER_SCAN_META, $observation );
			}
		}
		// Revoke the token before replacing its renewable payload.
		self::tombstone_browser_scan_session( $token, $user_id );
		// Leave the cookie to expire: a delayed teardown response must not
		// clear the marker a newer discover response has already installed.
		// The revoked token cannot authorize capture or import.

		return true;
	}

	/**
	 * Verify that an import belongs to the active marker/session pair.
	 *
	 * @param string $scan_id Client scan identifier.
	 * @return bool
	 */
	public function browser_scan_session_matches( $scan_id ) {
		if ( empty( $_COOKIE[ self::BROWSER_SCAN_COOKIE ] ) ) {
			return false;
		}
		$token   = sanitize_key( wp_unslash( (string) $_COOKIE[ self::BROWSER_SCAN_COOKIE ] ) );
		$scan_id = sanitize_key( (string) $scan_id );
		$session = self::browser_scan_session_record( $token );
		return preg_match( '/^[a-f0-9]{32}$/', $token )
			&& preg_match( '/^[a-f0-9]{32}$/', $scan_id )
			&& is_array( $session )
			&& isset( $session['user_id'] )
			&& get_current_user_id() === absint( $session['user_id'] )
			&& isset( $session['scan_id'] )
			&& hash_equals( (string) $session['scan_id'], $scan_id );
	}

	/**
	 * Release a failed/cancelled browser scan without importing observations.
	 *
	 * Two paths, tried in order. The marker-cookie path is the normal one: the
	 * tab that ran the scan still carries the httpOnly token, so the session is
	 * matched exactly as an import would match it. The fallback exists because
	 * the marker belongs to the REQUEST while the session belongs to the
	 * ADMINISTRATOR: after a reload, a new tab, or a different browser, the
	 * request may carry a stale token or none at all, yet the stuck session is
	 * still that administrator's own to end. In that case the session is looked
	 * up through the user-keyed active record instead — which can only ever
	 * name the CURRENT user's session, and only releases it when the caller
	 * presents that session's own scan_id (obtainable only by having started it
	 * or via the equally capability-gated scans/session route). Nothing here is
	 * automatic: the server never ends a live session on its own; some request
	 * this user made asked for it by id.
	 *
	 * @param string $scan_id Client scan identifier.
	 * @return bool
	 */
	public function abort_browser_scan_session( $scan_id ) {
		if ( $this->finish_browser_scan_session( $scan_id ) ) {
			return true;
		}

		$user_id = get_current_user_id();
		$scan_id = sanitize_key( (string) $scan_id );
		if ( $user_id <= 0 || ! preg_match( '/^[a-f0-9]{32}$/', $scan_id ) ) {
			return false;
		}
		// Cleanup may release an expired token too. The raw index belongs to
		// this user; discard revokes only its token and never edits the index.
		$active = self::read_browser_scan_transient( self::browser_scan_active_transient_key( $user_id ) );
		if ( ! is_array( $active )
			|| empty( $active['token'] )
			|| empty( $active['scan_id'] )
			|| ! hash_equals( (string) $active['scan_id'], $scan_id ) ) {
			return false;
		}
		$this->discard_browser_scan_session_record( $active );
		return true;
	}

	/**
	 * What the server knows about the current administrator's capture session.
	 *
	 * Exists so the Cookies page can SHOW an already-open session after a
	 * reload instead of letting the administrator collide with it blindly as a
	 * bare 409. Everything reported is genuinely server-side state: the client
	 * counter that drove the progress bar died with the tab, so the only honest
	 * signals left are when the session started, when a scan-tagged request or
	 * heartbeat last renewed it (touched_at), when a Set-Cookie observation
	 * last arrived, and how many observations exist. `last_activity` is the
	 * max of those; the caller decides how to present a session nothing has
	 * touched in a while. The scan_id is included deliberately — it is the
	 * handle abort_browser_scan_session() needs, it names the caller's OWN
	 * session, and this method never reaches across users.
	 *
	 * @return array{active:bool}|array{active:bool,state:string,scan_id:string,started_at:int,last_activity:int,observations:int,server_time:int}
	 */
	public function describe_browser_scan_session() {
		$inactive = array( 'active' => false );
		$user_id  = get_current_user_id();
		if ( $user_id <= 0 ) {
			return $inactive;
		}
		$active = self::browser_scan_active_record( $user_id );
		if ( ! is_array( $active ) || empty( $active['token'] ) || empty( $active['scan_id'] ) ) {
			return $inactive;
		}
		$token   = sanitize_key( (string) $active['token'] );
		$session = self::browser_scan_session_record( $token );
		if ( ! is_array( $session ) || empty( $session['user_id'] ) || $user_id !== absint( $session['user_id'] ) ) {
			// An active record whose session transient is gone blocks nothing
			// (start_browser_scan_session would mint a fresh session), so
			// reporting it would invite an administrator to "end" a ghost.
			return $inactive;
		}

		$observations  = 0;
		$last_observed = 0;
		foreach ( (array) get_user_meta( $user_id, self::BROWSER_SCAN_META, false ) as $observation ) {
			if ( ! is_array( $observation ) || ! hash_equals( $token, isset( $observation['token'] ) ? (string) $observation['token'] : '' ) ) {
				continue;
			}
			// The sentinel row written when BROWSER_SCAN_OBSERVATION_LIMIT is hit
			// is not a cookie sighting; collect_browser_scan_session() skips it
			// and this count must agree, or the panel reports one observation
			// more than the import will ever see.
			if ( ! empty( $observation['truncated'] ) ) {
				continue;
			}
			$observations++;
			$observed_at = isset( $observation['observed_at'] ) ? absint( $observation['observed_at'] ) : 0;
			if ( $observed_at > $last_observed ) {
				$last_observed = $observed_at;
			}
		}

		$started_at = isset( $session['created_at'] ) ? absint( $session['created_at'] ) : 0;
		$touched_at = isset( $session['touched_at'] ) ? absint( $session['touched_at'] ) : 0;

		return array(
			'active'        => true,
			'state'         => ( isset( $active['state'] ) && 'held' === $active['state'] ) ? 'held' : 'live',
			'scan_id'       => sanitize_key( (string) $active['scan_id'] ),
			'started_at'    => $started_at,
			'last_activity' => max( $started_at, $touched_at, $last_observed ),
			'observations'  => $observations,
			'server_time'   => time(),
		);
	}

	/** @return bool */
	public function browser_scan_capture_was_truncated() {
		return $this->browser_scan_capture_truncated;
	}

	/**
	 * Extract cookie names from an HTTP Cookie header and parsed cookie map.
	 *
	 * @param string $header Raw Cookie request header.
	 * @param array  $parsed Parsed request cookies (normally $_COOKIE).
	 * @return string[]
	 */
	public function extract_request_cookie_names( $header, $parsed = array() ) {
		$names = array();
		foreach ( explode( ';', (string) $header ) as $pair ) {
			$equals = strpos( $pair, '=' );
			$name   = trim( false === $equals ? $pair : substr( $pair, 0, $equals ) );
			if ( '' !== $name ) {
				$names[ $name ] = true;
			}
		}
		// PHP normalizes dots and spaces in $_COOKIE keys. Prefer the raw header
		// whenever available so `foo.bar` never becomes a second `foo_bar` row.
		if ( empty( $names ) ) {
			foreach ( array_keys( (array) $parsed ) as $name ) {
				$names[ (string) $name ] = true;
			}
		}

		$result = array();
		foreach ( array_keys( $names ) as $name ) {
			if ( strlen( $name ) <= 200 && ! preg_match( '/[=;,\s\x00-\x1F\x7F]/', $name ) ) {
				$result[] = sanitize_text_field( $name );
			}
		}
		return array_values( array_unique( $result ) );
	}

	/** @return string */
	private static function browser_scan_transient_key( $token ) {
		return 'faz_scan_session_' . hash( 'sha256', (string) $token );
	}

	/** @return string */
	private static function browser_scan_active_transient_key( $user_id ) {
		return 'faz_scan_active_' . absint( $user_id );
	}

	/**
	 * Where a completed import's response is remembered, keyed by scan id.
	 *
	 * @param int    $user_id Owner.
	 * @param string $scan_id Scan identifier.
	 * @return string
	 */
	private static function browser_scan_result_transient_key( $user_id, $scan_id ) {
		return 'faz_scan_done_' . absint( $user_id ) . '_' . hash( 'sha256', (string) $scan_id );
	}

	/**
	 * Keep a failed import's evidence so the same scan can be retried.
	 *
	 * Persistence failing is the one case where throwing the capture away costs
	 * the administrator the whole crawl: the observations are the only record of
	 * cookies set before consent, and a browser scan can take many minutes to
	 * reproduce. The session, its observations and the marker cookie all stay.
	 *
	 * The session is marked `held` rather than merely left alone, because those
	 * are different states to everyone who looks at it. A live session is being
	 * driven by a tab that is still crawling; a held one is being kept for a
	 * retry that may never come. start_browser_scan_session() reclaims the
	 * second and refuses the first — without that distinction, holding the
	 * evidence would lock this administrator out of scanning for the whole idle
	 * window, which is precisely what the client's abort-on-failure existed to
	 * prevent.
	 *
	 * @param string $scan_id Scan identifier whose session should be held.
	 * @return bool True when a session was held.
	 */
	public function hold_browser_scan_session( $scan_id ) {
		if ( ! $this->browser_scan_session_matches( $scan_id ) ) {
			return false;
		}

		$user_id = get_current_user_id();
		$token = sanitize_key( wp_unslash( (string) $_COOKIE[ self::BROWSER_SCAN_COOKIE ] ) );
		$active = self::browser_scan_active_record( $user_id );
		if ( ! $active || ! hash_equals( (string) $active['token'], $token ) ) {
			return false;
		}
		$key = self::browser_scan_transient_key( $token );
		// A late hold must neither mark a successor held nor lose its state to
		// an in-flight heartbeat's older copy of the session.
		set_transient( $key . '_held', 'held', self::BROWSER_SCAN_MAX_AGE + self::BROWSER_SCAN_TTL );
		if ( ! $this->touch_browser_scan_session( $token, $scan_id ) ) {
			return false;
		}

		return true;
	}

	/**
	 * Drop a session's evidence by its active record, without the marker cookie.
	 *
	 * Two callers, both of which have already decided the session must go: the
	 * held-session reclaim in start_browser_scan_session(), and the owner-keyed
	 * fallback in abort_browser_scan_session() (an administrator explicitly
	 * ending their own stuck session from a request that no longer carries the
	 * marker). Neither can reuse finish_browser_scan_session(), which reads the
	 * marker cookie of the CURRENT request — the calling tab may carry a
	 * different token, or none — so the token is taken from the active record
	 * instead. The record is user-keyed, so this only ever tears down the
	 * current user's own session.
	 *
	 * @param array $active The active-session record being discarded.
	 * @return void
	 */
	private function discard_browser_scan_session_record( $active ) {
		$user_id = get_current_user_id();
		$token   = sanitize_key( isset( $active['token'] ) ? (string) $active['token'] : '' );
		if ( '' !== $token ) {
			foreach ( (array) get_user_meta( $user_id, self::BROWSER_SCAN_META, false ) as $observation ) {
				if ( is_array( $observation ) && hash_equals( $token, isset( $observation['token'] ) ? (string) $observation['token'] : '' ) ) {
					delete_user_meta( $user_id, self::BROWSER_SCAN_META, $observation );
				}
			}
			self::tombstone_browser_scan_session( $token, $user_id );
		}
	}

	/**
	 * Remember a completed import's response so a resubmit can be answered.
	 *
	 * An import is not idempotent on its own: the session is finished as part of
	 * a successful save, so a second submission of the same payload finds no
	 * session and is rejected as expired. That is the wrong answer when the
	 * first attempt actually succeeded and only its RESPONSE was lost — a
	 * dropped connection, a closed laptop, a proxy timeout. The client cannot
	 * tell that case apart from a genuine failure, so it retries, and the
	 * administrator is told a scan failed that in fact imported.
	 *
	 * Storing the response makes the resubmit answerable. Callers must write
	 * this BEFORE finishing the session: if the request dies between the two, a
	 * retry finds the record and reports the success that really happened. In
	 * the other order it would find nothing and report a failure that did not.
	 *
	 * @param string $scan_id Scan identifier.
	 * @param array  $result  The response body that was returned.
	 * @return void
	 */
	public function remember_browser_scan_result( $scan_id, $result ) {
		$user_id = get_current_user_id();
		if ( $user_id <= 0 || ! is_array( $result ) ) {
			return;
		}
		set_transient(
			self::browser_scan_result_transient_key( $user_id, sanitize_key( (string) $scan_id ) ),
			$result,
			self::BROWSER_SCAN_TTL
		);
	}

	/**
	 * The response a previous import for this scan id already returned, if any.
	 *
	 * @param string $scan_id Scan identifier.
	 * @return array|null Stored response, or null when this scan has not completed.
	 */
	public function recall_browser_scan_result( $scan_id ) {
		$user_id = get_current_user_id();
		if ( $user_id <= 0 ) {
			return null;
		}
		$stored = get_transient(
			self::browser_scan_result_transient_key( $user_id, sanitize_key( (string) $scan_id ) )
		);

		return is_array( $stored ) ? $stored : null;
	}

	/**
	 * Schedule an async scan.
	 *
	 * Web SAPIs (PHP-FPM/Apache/CGI) hand the scan to WP-Cron plus a
	 * non-blocking loopback nudge — a child spawned with exec('… &') would be
	 * reaped when the FastCGI request ends. The detached PHP-CLI/WP-CLI exec
	 * spawn is the fast path only under the CLI SAPI (long-lived parent), and
	 * a best-effort fallback when DISABLE_WP_CRON leaves cron unable to
	 * self-trigger.
	 *
	 * @param int $max_pages Maximum pages to scan.
	 * @return array Current scan info.
	 */
	public function schedule_scan( $max_pages = 20 ) {
		$max_pages = self::normalize_max_pages( $max_pages );

		// A background process spawned with exec( '… &' ) only survives when the
		// parent is a long-lived CLI process (WP-CLI, real cron). Under a web
		// SAPI (PHP-FPM/Apache/CGI) the detached child is tied to the FastCGI
		// request worker and gets reaped when the request ends, so the scan dies
		// silently mid-crawl. Only take the exec fast-path when we ARE the CLI
		// SAPI; every web request goes through WP-Cron, which runs the scan in a
		// separate loopback worker that outlives the triggering request.
		if ( 'cli' === PHP_SAPI ) {
			$cmd = $this->build_exec_scan_command( $max_pages );
			if ( null !== $cmd ) {
				// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.system_calls_exec -- Required for background scan.
				exec( $cmd ); // nosemgrep: php.lang.security.exec-use
				return $this->get_info();
			}
		}

		// Web request path: hand the scan to WP-Cron.
		update_option( 'faz_scan_max_pages', $max_pages, false );

		// WP-Cron disabled — it will never self-trigger. Try a detached CLI
		// spawn (best effort; may still be reaped under FPM), else run inline as
		// the last resort so the scan is not lost.
		if ( defined( 'DISABLE_WP_CRON' ) && DISABLE_WP_CRON ) {
			$cmd = $this->build_exec_scan_command( $max_pages );
			if ( null !== $cmd ) {
				// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.system_calls_exec -- Required for background scan.
				exec( $cmd ); // nosemgrep: php.lang.security.exec-use
				return $this->get_info();
			}
			$this->run_scan( $max_pages );
			return $this->get_info();
		}

		wp_clear_scheduled_hook( self::CRON_HOOK );
		wp_schedule_single_event( time() + 1, self::CRON_HOOK );

		// Nudge WP-Cron with a non-blocking loopback so the scan starts now
		// instead of waiting for the next polling request to tick cron.
		$this->spawn_scan_cron();

		return $this->get_info();
	}

	/**
	 * Build the shell command that runs a scan in a detached background process,
	 * or null when no usable CLI spawn exists on this host.
	 *
	 * Not usable when exec() is disabled, no WP-CLI is in PATH, the run-scan.php
	 * bootstrap is absent (it is stripped from the wp.org ZIP), or no CLI PHP
	 * interpreter can be resolved. Callers fall back to WP-Cron in those cases.
	 *
	 * @param int $max_pages Maximum number of pages to crawl (already absint'd by caller).
	 * @return string|null Shell command ending in ' &', or null.
	 */
	private function build_exec_scan_command( $max_pages ) {
		if ( ! $this->can_spawn_background_process() ) {
			return null;
		}

		$abspath = ABSPATH;

		// Prefer WP-CLI (most reliable when present).
		$wp_cli = $this->find_wp_cli();
		if ( $wp_cli ) {
			// Build safe eval string — max_pages is already absint'd.
			$eval_code = 'FazCookie\\Admin\\Modules\\Scanner\\Includes\\Controller::get_instance()->run_scan(' . $max_pages . ');';
			$cmd_parts = array(
				escapeshellarg( $wp_cli ),
				'eval',
				escapeshellarg( $eval_code ),
				'--path=' . escapeshellarg( $abspath ),
			);
			return implode( ' ', $cmd_parts ) . ' > /dev/null 2>&1 &';
		}

		// Fallback: spawn PHP-CLI with the bootstrap script.
		$runner = ( defined( 'FAZ_PLUGIN_BASEPATH' ) ? FAZ_PLUGIN_BASEPATH : plugin_dir_path( __DIR__ ) . '../../../' ) . 'admin/modules/scanner/run-scan.php';
		$runner = realpath( $runner );
		$php    = $this->find_php_cli();
		if ( false !== $runner && 0 === strpos( $runner, realpath( FAZ_PLUGIN_BASEPATH ) ) && '' !== $php ) {
			return sprintf(
				'%s %s %s %d > /dev/null 2>&1 &',
				escapeshellarg( $php ),
				escapeshellarg( $runner ),
				escapeshellarg( $abspath ),
				$max_pages
			);
		}

		return null;
	}

	/**
	 * Fire a non-blocking loopback request to wp-cron.php so a scheduled scan
	 * event runs immediately in a fresh worker, rather than waiting for the next
	 * front-end/admin request to tick WP-Cron. Best-effort: failure is harmless
	 * because the polling requests will trigger the due event anyway.
	 *
	 * @return void
	 */
	private function spawn_scan_cron() {
		$cron_url = site_url( '/wp-cron.php?doing_wp_cron=' . rawurlencode( sprintf( '%.22F', microtime( true ) ) ) );
		wp_remote_post(
			$cron_url,
			array(
				'timeout'   => 0.01,
				'blocking'  => false,
				'sslverify' => apply_filters( 'https_local_ssl_verify', false ),
			)
		);
	}

	/**
	 * Schedule a background server-side check of browser-visited URLs to detect
	 * Set-Cookie headers that JavaScript cannot read via document.cookie.
	 *
	 * Uses WP-Cron plus a non-blocking loopback nudge. Starting a detached shell
	 * process from PHP-FPM is not reliably detached on every host: inherited file
	 * descriptors can keep the REST import request open until the worker exits.
	 * Cron gives the queue a durable execution boundary and never makes the UI
	 * wait for the replay crawl.
	 *
	 * @param string[] $urls URLs actually visited by the browser scanner.
	 * @return int Number of URLs pending enrichment.
	 */
	public function schedule_httponly_check( $urls = array() ) {
		$safe_urls = $this->sanitize_scanned_urls( $urls );
		if ( empty( $safe_urls ) ) {
			$safe_urls = array( home_url( '/' ) );
		}
		$queued = $this->sanitize_scanned_urls( get_option( self::HTTPONLY_URLS_OPTION, array() ) );
		$queued = array_slice( array_values( array_unique( array_merge( $queued, $safe_urls ) ) ), 0, 2000 );
		update_option( self::HTTPONLY_URLS_OPTION, $queued, false );
		wp_clear_scheduled_hook( self::HTTPONLY_CRON_HOOK );
		wp_schedule_single_event( time() + 1, self::HTTPONLY_CRON_HOOK );
		$cron_spawn = wp_remote_post(
			site_url( '/wp-cron.php?doing_wp_cron=' . rawurlencode( sprintf( '%.22F', microtime( true ) ) ) ),
			array(
				'timeout'   => 0.01,
				'blocking'  => false,
				'sslverify' => apply_filters( 'https_local_ssl_verify', false ),
			)
		);
		if ( is_wp_error( $cron_spawn ) ) {
			// The event stays scheduled for the next normal/external cron tick.
			// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
			error_log( '[FAZ Scanner] Unable to nudge wp-cron for httpOnly check: ' . $cron_spawn->get_error_message() );
		}
		return count( $queued );
	}

	/**
	 * Run a server-side check for Set-Cookie headers on browser-visited URLs.
	 *
	 * Called as a background process so broad/deep scans do not hold the REST
	 * import open while each page is fetched again.
	 *
	 * @return void
	 */
	public function run_httponly_check() {
		// Captured BEFORE the queue drains. finalize_visitor_check() used to
		// re-read this option after the finally block, so an import landing in
		// that window — which opens a ledger of its own — had its brand-new
		// ledger frozen as complete with nothing observed, while the worker that
		// should have filled it found the target already deleted and recorded
		// nothing at all. One scan silently lost its whole visitor check.
		$visitor_target = sanitize_key( (string) get_option( self::VISITOR_CHECK_TARGET_OPTION, '' ) );
		$lock_time      = absint( get_option( self::HTTPONLY_LOCK_OPTION, 0 ) );
		if ( $lock_time > 0 && $lock_time < time() - 600 ) {
			delete_option( self::HTTPONLY_LOCK_OPTION );
		}
		if ( ! add_option( self::HTTPONLY_LOCK_OPTION, time(), '', false ) ) {
			return;
		}

		$logger       = Scanner_Logger::get_instance();
		$logger->start( 'httpOnly cookie check' );
		$this->server_cookie_jar = array();
		$remaining = array();

		try {
			// phpcs:ignore Squiz.PHP.DiscouragedFunctions.Discouraged,WordPress.PHP.NoSilencedErrors -- background enrichment may revisit many admin-selected pages.
			@set_time_limit( 300 );
			$queued = $this->sanitize_scanned_urls( get_option( self::HTTPONLY_URLS_OPTION, array() ) );
			if ( empty( $queued ) ) {
				$queued = array( home_url( '/' ) );
			}
			$urls      = array_slice( $queued, 0, 20 );
			// Do not dequeue a batch before it is processed. A fatal/timeout must
			// leave the current and all following URLs available to recovery cron.
			if ( ! wp_next_scheduled( self::HTTPONLY_CRON_HOOK ) ) {
				wp_schedule_single_event( time() + 60, self::HTTPONLY_CRON_HOOK );
			}

			$logger->log( 'Checking ' . count( $urls ) . ' browser-visited URLs for Set-Cookie headers' );
			$cookies = array();
			foreach ( $urls as $url ) {
				$page_cookies = $this->scan_page( $url );
				$logger->log( 'Header enrichment: ' . $url . ' → ' . count( $page_cookies ) . ' cookies' );
				foreach ( $page_cookies as $cookie ) {
					if ( ! empty( $cookie['name'] ) && ! isset( $cookies[ $cookie['name'] ] ) ) {
						$cookies[ $cookie['name'] ] = $cookie;
					}
				}
				if ( ! empty( $page_cookies ) ) {
					// Checkpoint results before advancing the durable queue. If this
					// worker dies on a later URL, earlier findings remain persisted.
					$this->save_cookies( $page_cookies );
					// Saving the row was never the whole job. A cookie only this
					// replay ever sees — a first-visit session cookie issued to
					// this worker's private jar and to nobody else —
					// was being written to the catalogue on every run while its
					// consecutive-miss tally climbed toward deletion in parallel.
					// Checkpointed alongside the save for the same reason: a
					// worker that dies on a later URL must keep what it proved.
					$replayed_names = array();
					foreach ( $page_cookies as $page_cookie ) {
						if ( is_array( $page_cookie ) && ! empty( $page_cookie['name'] ) ) {
							$replayed_names[] = $page_cookie['name'];
						}
					}
					$this->clear_scan_observations( $replayed_names );
					// Ledger, beside the other checkpoints and for the same
					// reason: a worker that dies on a later URL must keep what
					// this one proved. Append-only, positive observations only —
					// a URL yielding no Set-Cookie writes nothing, so a cached
					// page degrades the diff toward "no finding", never toward
					// a demotion.
					$this->record_visitor_observations( $page_cookies, $visitor_target );
				}
				$latest = $this->sanitize_scanned_urls( get_option( self::HTTPONLY_URLS_OPTION, array() ) );
				$latest = array_values( array_diff( $latest, array( $url ) ) );
				if ( empty( $latest ) ) {
					delete_option( self::HTTPONLY_URLS_OPTION );
				} else {
					update_option( self::HTTPONLY_URLS_OPTION, $latest, false );
				}
			}

			$logger->log( 'Found ' . count( $cookies ) . ' unique cookies from Set-Cookie headers' );
			$remaining = $this->sanitize_scanned_urls( get_option( self::HTTPONLY_URLS_OPTION, array() ) );
		} finally {
			delete_option( self::HTTPONLY_LOCK_OPTION );
			$logger->finish();
		}

		if ( ! empty( $remaining ) ) {
			$this->schedule_httponly_check( $remaining );
		} else {
			wp_clear_scheduled_hook( self::HTTPONLY_CRON_HOOK );
			// The queue drained: every URL the browser visited has been
			// re-fetched anonymously. Freeze the ledger into the three-bucket
			// diff. Pure bookkeeping — it writes only its own option, never
			// the missed-scan tally and never a catalogue row.
			$this->finalize_visitor_check( $visitor_target );
		}
	}

	/**
	 * Validate browser-reported URLs before any server-side replay.
	 *
	 * @param array $urls Candidate URLs.
	 * @return string[] Same-site HTTP(S) URLs, capped to the scanner limit.
	 */
	public function sanitize_scanned_urls( $urls ) {
		$site_url    = wp_parse_url( home_url() );
		$site_host   = is_array( $site_url ) && ! empty( $site_url['host'] ) ? self::canonical_scan_host( $site_url['host'] ) : '';
		$site_scheme = is_array( $site_url ) && ! empty( $site_url['scheme'] ) ? strtolower( $site_url['scheme'] ) : 'https';
		$site_port   = is_array( $site_url ) && isset( $site_url['port'] ) ? absint( $site_url['port'] ) : ( 'https' === $site_scheme ? 443 : 80 );
		$result       = array();
		foreach ( (array) $urls as $url ) {
			$parsed = wp_parse_url( (string) $url );
			if ( ! is_array( $parsed ) || empty( $parsed['host'] ) || empty( $parsed['scheme'] ) ) {
				continue;
			}
			$scheme      = strtolower( $parsed['scheme'] );
			$host        = self::canonical_scan_host( $parsed['host'] );
			$port        = isset( $parsed['port'] ) ? absint( $parsed['port'] ) : ( 'https' === $scheme ? 443 : 80 );
			$hosts_match = self::scan_hosts_match( $host, $site_host );
			if ( $scheme !== $site_scheme || $port !== $site_port || ! $hosts_match || isset( $parsed['user'] ) || isset( $parsed['pass'] ) ) {
				continue;
			}
			$normalized = esc_url_raw( $this->normalize_url( (string) $url ) );
			if ( '' !== $normalized ) {
				$result[ $normalized ] = true;
			}
			if ( count( $result ) >= 2000 ) {
				break;
			}
		}
		return array_keys( $result );
	}

	/**
	 * Find WP-CLI binary path.
	 *
	 * @return string|false Path to wp binary, or false if not found.
	 */
	private function find_wp_cli() {
		if ( ! $this->can_spawn_background_process() ) {
			return false;
		}

		$output = array();
		$code   = 0;
		// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.system_calls_exec
		exec( 'which wp 2>/dev/null', $output, $code ); // nosemgrep: php.lang.security.exec-use
		if ( 0 === $code && ! empty( $output[0] ) ) {
			return trim( $output[0] );
		}
		// Common paths.
		$paths = array( '/usr/local/bin/wp', '/opt/homebrew/bin/wp' );
		foreach ( $paths as $path ) {
			if ( file_exists( $path ) && is_executable( $path ) ) {
				return $path;
			}
		}
		return false;
	}

	/**
	 * Resolve a PHP *CLI* interpreter for spawning the background scan.
	 *
	 * PHP_BINARY points at the current SAPI's executable, so under PHP-FPM/CGI
	 * it is the php-fpm binary — running `php-fpm run-scan.php` does nothing.
	 * Only trust PHP_BINARY when we are actually the CLI SAPI; otherwise derive
	 * the CLI interpreter from PHP_BINDIR (compile-time, shared with FPM) and
	 * common locations, then finally the shell PATH.
	 *
	 * @return string Absolute path to a PHP CLI binary, or '' when none is
	 *                resolvable — callers (build_exec_scan_command) treat ''
	 *                as "no usable CLI spawn" and fall back to WP-Cron.
	 */
	private function find_php_cli() {
		if ( 'cli' === PHP_SAPI && defined( 'PHP_BINARY' ) && '' !== PHP_BINARY ) {
			return PHP_BINARY;
		}

		$candidates = array();
		if ( defined( 'PHP_BINDIR' ) && '' !== PHP_BINDIR ) {
			$candidates[] = rtrim( PHP_BINDIR, '/\\' ) . '/php';
		}
		$candidates[] = '/usr/local/bin/php';
		$candidates[] = '/opt/homebrew/bin/php';
		$candidates[] = '/usr/bin/php';
		foreach ( $candidates as $candidate ) {
			if ( @is_executable( $candidate ) ) { // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- open_basedir may block the stat; treat as "not found".
				return $candidate;
			}
		}

		// Last resort: resolve from the shell PATH.
		$output = array();
		$code   = 0;
		// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.system_calls_exec
		exec( 'command -v php 2>/dev/null', $output, $code ); // nosemgrep: php.lang.security.exec-use
		if ( 0 === $code && ! empty( $output[0] ) ) {
			return trim( $output[0] );
		}

		// Nothing resolvable. Return '' — NOT a blind 'php' literal, which
		// would exec() an interpreter we never proved exists and make
		// build_exec_scan_command()'s "no CLI → WP-Cron fallback" contract
		// unreachable dead code.
		return '';
	}

	/**
	 * Check if shell process spawning is available on this host.
	 *
	 * @return bool
	 */
	private function can_spawn_background_process() {
		if ( ! function_exists( 'exec' ) ) {
			return false;
		}

		$disabled = (string) ini_get( 'disable_functions' );
		if ( '' === trim( $disabled ) ) {
			return true;
		}

		$list = array_map( 'trim', explode( ',', $disabled ) );
		return ! in_array( 'exec', $list, true );
	}

	/**
	 * WP-Cron callback — runs the actual scan. The PRIMARY path for every
	 * web-SAPI-triggered scan (schedule_scan schedules this event and nudges
	 * wp-cron.php); the CLI exec spawn is the exception, not the rule.
	 */
	public function run_scan_async() {
		$max_pages = self::normalize_max_pages( get_option( 'faz_scan_max_pages', 20 ) );
		try {
			$this->run_scan( $max_pages );
		} catch ( \Throwable $e ) {
			$this->record_scan_failure( 'local', $e->getMessage() );
			error_log( 'FAZ: scheduled scan failed: ' . $e->getMessage() ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log -- cron has no response channel.
		}
	}

	/**
	 * Run a full local cookie scan.
	 *
	 * @param int $max_pages Maximum number of pages to crawl.
	 * @return array Scan results summary.
	 */
	public function run_scan( $max_pages = 20 ) {
		$max_pages = self::normalize_max_pages( $max_pages );
		// Scanning makes many HTTP requests; prevent PHP timeout.
		// phpcs:ignore Squiz.PHP.DiscouragedFunctions.Discouraged,WordPress.PHP.NoSilencedErrors -- scanner crawls 20-1000 URLs over wp_remote_get; PHP default max_execution_time (30s) consistently truncates the run on medium-sized sites. 5-minute window is the standard pattern for long-running plugin batch jobs (importers, scanners). Suppressed @ — read-only access on hardened hosts where set_time_limit is disabled returns false silently rather than emitting a warning.
		@set_time_limit( 300 );

		$logger = Scanner_Logger::get_instance();
		$logger->start( 'Server-side scan (run_scan)' );

		try {
			$this->scanned_embed_urls = array();
			$this->server_cookie_jar  = array();
			$logger->log( 'Max pages: ' . $max_pages );

			$site_url = home_url( '/' );
			$pages    = $this->discover_pages( $site_url, $max_pages );
			$logger->log( 'Discovered ' . count( $pages ) . ' pages to scan' );
			$cookies  = array();

			foreach ( $pages as $url ) {
				$page_cookies = $this->scan_page( $url );
				$logger->log( 'Scanned: ' . $url . ' → ' . count( $page_cookies ) . ' cookies' );
				foreach ( $page_cookies as $cookie_data ) {
					$name = $cookie_data['name'];
					// Deduplicate by cookie name, keeping first occurrence.
					if ( ! isset( $cookies[ $name ] ) ) {
						$cookies[ $name ] = $cookie_data;
					}
				}
			}

			// Infer Known_Providers cookies from embedded scripts/iframes seen
			// across the crawl, so a provider present only as an embed (e.g. a
			// blocked YouTube video) becomes a detected per-service even when its
			// cookie is never set on a block-first site (#134/#146).
			//
			// extract_embed_urls() harvests every `*src`-shaped attribute on a
			// <script>/<iframe>, which includes lazy-loader thumbnails
			// (data-thumb-src="…/hqdefault.jpg"). Those are passive assets that
			// set nothing, but they still contain provider tokens — so they go
			// through the same import-boundary filter the browser-scan path uses
			// before they are allowed near the pattern matchers (F019).
			if ( ! empty( $this->scanned_embed_urls ) ) {
				$embed_urls     = self::filter_inferable_script_urls( array_values( array_unique( $this->scanned_embed_urls ) ) );
				$embed_inferred = $this->infer_cookies_from_scripts( $embed_urls );
				$embed_added    = 0;
				foreach ( $embed_inferred as $inf ) {
					if ( empty( $inf['name'] ) || isset( $cookies[ $inf['name'] ] ) ) {
						continue;
					}
					$cookies[ $inf['name'] ] = $inf;
					++$embed_added;
				}
				$logger->log( 'Embed inference: +' . $embed_added . ' cookies from ' . count( $embed_urls ) . ' inferable embed URLs (' . count( $this->scanned_embed_urls ) . ' seen)' );
			}

			$total_cookies = count( $cookies );
			$logger->log( 'Total unique cookies discovered: ' . $total_cookies );
			// new_cookies = rows actually ADDED to the catalogue this run.
			// total_cookies counts every unique cookie this scan observed, so on
			// a re-scan the two diverge — the wizard reports both to stay honest
			// ("57 detected, none new" instead of a bare "57 found").
			$new_cookies = $this->save_cookies( $cookies );

			$scan_id = absint( get_option( 'faz_scan_counter', 0 ) ) + 1;
			update_option( 'faz_scan_counter', $scan_id, false );

			$this->update_info(
				array(
					'id'            => $scan_id,
					'status'        => 'completed',
					'type'          => 'local',
					'date'          => current_time( 'mysql' ),
					'total_cookies' => $total_cookies,
					'new_cookies'   => $new_cookies,
					'pages_scanned' => count( $pages ),
				)
			);

			// Store scan history entry.
			$history   = get_option( 'faz_scan_history', array() );
			$history[] = array(
				'id'            => $scan_id,
				'status'        => 'completed',
				'type'          => 'local',
				'date'          => current_time( 'mysql' ),
				'total_cookies' => $total_cookies,
				'pages_scanned' => count( $pages ),
			);
			// Keep only last 50 entries.
			if ( count( $history ) > 50 ) {
				$history = array_slice( $history, -50 );
			}
			update_option( 'faz_scan_history', $history, false );

			$logger->log( 'Server-side scan result: scan_id=' . $scan_id . ', total_cookies=' . $total_cookies . ', pages=' . count( $pages ) );

			// The same pre-consent report the browser scan offers, on the first
			// pages this run reached. A failure here must not turn a saved scan
			// into a failed one: the inventory above is already persisted.
			try {
				$preconsent = new Preconsent_Check( $this );
				$preconsent->run( array_slice( $pages, 0, Preconsent_Check::MAX_PAGES ) );
			} catch ( \Throwable $e ) {
				$logger->log( 'Pre-consent check failed: ' . $e->getMessage() );
			}

			return $this->get_info();
		} finally {
			$logger->finish();
		}
	}

	/**
	 * Normalize a URL for deduplication: remove fragment, preserve query string,
	 * and enforce trailing slash consistency.
	 *
	 * No additional URL encoding/decoding is performed. The query string is
	 * preserved as parsed and re-appended when present.
	 *
	 * @param string $url URL to normalize for deduplication.
	 * @return string URL with normalized trailing slash, preserved query string, and no fragment.
	 */
	public function normalize_url( $url ) {
		$parsed = wp_parse_url( $url );
		if ( ! $parsed || empty( $parsed['host'] ) ) {
			return trailingslashit( $url );
		}
		$scheme = isset( $parsed['scheme'] ) ? $parsed['scheme'] : 'http';
		$host   = $parsed['host'];
		$port   = isset( $parsed['port'] ) ? ':' . $parsed['port'] : '';
		$path   = isset( $parsed['path'] ) ? $parsed['path'] : '/';
		$query  = isset( $parsed['query'] ) && '' !== $parsed['query'] ? '?' . $parsed['query'] : '';

		$last_segment = basename( $path );
		$is_file_path = '/' !== substr( $path, -1 )
			&& false !== strpos( $last_segment, '.' )
			&& 0 !== strpos( $last_segment, '.' );
		$normalized_path = $is_file_path ? $path : trailingslashit( $path );

		return $scheme . '://' . $host . $port . $normalized_path . $query;
	}

	/**
	 * Collect normalized, deduplicated permalink URLs from an array of post IDs.
	 *
	 * @param int[]  $post_ids Post IDs to resolve permalinks for.
	 * @param array  &$pages   Pages array to append to (passed by reference).
	 * @param array  &$seen    Seen-URL hash map (passed by reference).
	 * @param int    $max      Maximum total pages to collect.
	 * @return void
	 */
	private function collect_post_urls( $post_ids, &$pages, &$seen, $max ) {
		foreach ( $post_ids as $post_id ) {
			$url = get_permalink( $post_id );
			if ( ! $url ) {
				continue;
			}
			$normalized = $this->normalize_url( $url );
			if ( ! isset( $seen[ $normalized ] ) ) {
				$seen[ $normalized ] = true;
				$pages[]             = $normalized;
				if ( count( $pages ) >= $max ) {
					break;
				}
			}
		}
	}

	/**
	 * Discover pages using WordPress database queries (no HTTP requests).
	 *
	 * Used by the browser-based scanner's discover endpoint to avoid
	 * loopback deadlocks on single-threaded dev servers. Queries
	 * published posts, pages, and custom post types directly.
	 *
	 * @param int $max Maximum number of pages.
	 * @return array List of URLs.
	 */
	public function discover_pages_from_db( $max ) {
		$max = absint( $max );
		if ( $max < 1 ) {
			return array();
		}

		$home    = $this->normalize_url( home_url( '/' ) );
		$pages   = array( $home );
		$seen    = array( $home => true );

		// Get published posts and pages.
		$post_types = get_post_types( array( 'public' => true ), 'names' );
		$posts      = get_posts(
			array(
				'post_type'              => array_values( $post_types ),
				'post_status'            => 'publish',
				'posts_per_page'         => $max,
				'orderby'                => 'date',
				'order'                  => 'DESC',
				'fields'                 => 'ids',
				'no_found_rows'          => true,
				'update_post_meta_cache' => false,
				'update_post_term_cache' => false,
			)
		);

		$this->collect_post_urls( $posts, $pages, $seen, $max );

		// Add category/tag archive pages if we still have room.
		if ( count( $pages ) < $max ) {
			$taxonomies = get_taxonomies( array( 'public' => true ), 'names' );
			$terms      = get_terms(
				array(
					'taxonomy'   => array_values( $taxonomies ),
					'hide_empty' => true,
					'number'     => $max - count( $pages ),
				)
			);
			if ( ! is_wp_error( $terms ) ) {
				foreach ( $terms as $term ) {
					$url = get_term_link( $term );
					if ( is_wp_error( $url ) ) {
						continue;
					}
					$normalized = $this->normalize_url( $url );
					if ( ! isset( $seen[ $normalized ] ) ) {
						$seen[ $normalized ] = true;
						$pages[]             = $normalized;
						if ( count( $pages ) >= $max ) {
							break;
						}
					}
				}
			}
		}

		return array_slice( $pages, 0, $max );
	}

	/**
	 * Discover pages to scan from sitemap.xml and homepage links.
	 *
	 * @param string $site_url The site URL.
	 * @param int    $max      Maximum number of pages.
	 * @return array List of URLs.
	 */
	public function discover_pages( $site_url, $max ) {
		$pages = array( $site_url );

		// Try sitemap.xml.
		$sitemap_url = trailingslashit( $site_url ) . 'sitemap.xml';
		$response    = $this->remote_get_same_site(
			$sitemap_url,
			array(
				'timeout'   => 15,
				'sslverify' => (bool) apply_filters( 'faz_scanner_sslverify', true, $sitemap_url ),
			)
		);

		if ( ! is_wp_error( $response ) && 200 === wp_remote_retrieve_response_code( $response ) ) {
			$body = wp_remote_retrieve_body( $response );
			if ( ! empty( $body ) ) {
				// Suppress XML errors and parse.
				$previous = libxml_use_internal_errors( true );
				$xml      = simplexml_load_string( $body, 'SimpleXMLElement', LIBXML_NONET );
				libxml_use_internal_errors( $previous );

				if ( false !== $xml ) {
					// Handle sitemap index (contains other sitemaps).
					if ( isset( $xml->sitemap ) ) {
						foreach ( $xml->sitemap as $sitemap ) {
							if ( isset( $sitemap->loc ) ) {
								// Same scheme, host AND port as the site, no
								// userinfo: the check every other scanner fetch
								// uses. A bare host comparison let a sitemap
								// index point the scanner at the site host on
								// any port, and core's wp_http_validate_url()
								// exempts the site host from its port and
								// private-address checks.
								$safe_sub = $this->sanitize_scanned_urls( array( (string) $sitemap->loc ) );
								if ( empty( $safe_sub ) ) {
									continue;
								}
								$sub_url      = $safe_sub[0];
								$sub_response = $this->remote_get_same_site(
									$sub_url,
									array(
										'timeout'   => 15,
										'sslverify' => (bool) apply_filters( 'faz_scanner_sslverify', true, $sub_url ),
									)
								);
								if ( ! is_wp_error( $sub_response ) && 200 === wp_remote_retrieve_response_code( $sub_response ) ) {
									$sub_body = wp_remote_retrieve_body( $sub_response );
									$previous = libxml_use_internal_errors( true );
									$sub_xml  = simplexml_load_string( $sub_body, 'SimpleXMLElement', LIBXML_NONET );
									libxml_use_internal_errors( $previous );
									if ( false !== $sub_xml && isset( $sub_xml->url ) ) {
										foreach ( $sub_xml->url as $url_entry ) {
											if ( isset( $url_entry->loc ) ) {
												$pages[] = (string) $url_entry->loc;
												if ( count( $pages ) >= $max ) {
													break 2;
												}
											}
										}
									}
								}
							}
							if ( count( $pages ) >= $max ) {
								break;
							}
						}
					}
					// Handle regular URL sitemap.
					if ( isset( $xml->url ) ) {
						foreach ( $xml->url as $url_entry ) {
							if ( isset( $url_entry->loc ) ) {
								$pages[] = (string) $url_entry->loc;
								if ( count( $pages ) >= $max ) {
									break;
								}
							}
						}
					}
				}
			}
		}

		// If sitemap didn't yield enough pages, parse homepage links.
		if ( count( $pages ) < $max ) {
			$homepage_response = $this->remote_get_same_site(
				$site_url,
				array(
					'timeout'   => 15,
					'sslverify' => (bool) apply_filters( 'faz_scanner_sslverify', true, $site_url ),
				)
			);
			if ( ! is_wp_error( $homepage_response ) && 200 === wp_remote_retrieve_response_code( $homepage_response ) ) {
				$html = wp_remote_retrieve_body( $homepage_response );
				$host = wp_parse_url( $site_url, PHP_URL_HOST );
				if ( preg_match_all( '/<a\s[^>]*href=["\']([^"\']+)["\'][^>]*>/i', $html, $matches ) ) {
					foreach ( $matches[1] as $href ) {
						$parsed = wp_parse_url( $href );
						// Only follow internal links.
						if ( isset( $parsed['host'] ) && $parsed['host'] !== $host ) {
							continue;
						}
						// Build absolute URL for relative links.
						if ( ! isset( $parsed['host'] ) ) {
							$href = trailingslashit( $site_url ) . ltrim( $href, '/' );
						}
						// Skip anchors, mailto, tel, javascript.
						if ( preg_match( '/^(#|mailto:|tel:|javascript:)/i', $href ) ) {
							continue;
						}
						// Skip non-page resources.
						if ( preg_match( '/\.(jpg|jpeg|png|gif|svg|css|js|pdf|zip|xml)(\?|$)/i', $href ) ) {
							continue;
						}
						if ( ! in_array( $href, $pages, true ) ) {
							$pages[] = $href;
							if ( count( $pages ) >= $max ) {
								break;
							}
						}
					}
				}
			}
		}

		return array_unique( array_slice( $pages, 0, $max ) );
	}

	/**
	 * GET a URL of this site, following redirects only within the site.
	 *
	 * Core's automatic redirect following validates only the first URL, so
	 * discover_pages() used to follow a sitemap or homepage redirect to any
	 * public host. Here every hop is fetched with 'redirection' => 0 and the
	 * next Location goes through sanitize_scanned_urls() first, the same
	 * manual loop scan_page() and the server-side scan use. A redirect that
	 * leaves the site ends the walk and its 3xx response is returned, which
	 * the callers treat as "no sitemap" / "no homepage links".
	 *
	 * @param string $url  First URL (the caller builds it from the site URL).
	 * @param array  $args WordPress HTTP arguments; 'redirection' is forced to 0.
	 * @return array|\WP_Error
	 */
	private function remote_get_same_site( $url, $args = array() ) {
		$args['redirection'] = 0;
		$current             = (string) $url;
		$response            = new \WP_Error( 'faz_scanner_no_request', 'No request was made.' );
		for ( $hop = 0; $hop < 5; ++$hop ) {
			$response = $this->remote_get( $current, $args );
			if ( is_wp_error( $response ) ) {
				return $response;
			}
			$status = (int) wp_remote_retrieve_response_code( $response );
			if ( $status < 300 || $status >= 400 ) {
				return $response;
			}
			$location = wp_remote_retrieve_header( $response, 'location' );
			if ( is_array( $location ) ) {
				$location = end( $location );
			}
			if ( empty( $location ) ) {
				return $response;
			}
			$safe = $this->sanitize_scanned_urls( array( \WP_Http::make_absolute_url( (string) $location, $current ) ) );
			if ( empty( $safe ) ) {
				return $response;
			}
			$current = $safe[0];
		}
		return $response;
	}

	/**
	 * Scan a single page for cookies via Set-Cookie headers.
	 *
	 * @param string $url URL to scan.
	 * @return array Array of discovered cookie data.
	 */
	public function scan_page( $url ) {
		$cookies      = array();
		$raw_cookies  = array();
		$safe_initial = $this->sanitize_scanned_urls( array( $url ) );
		if ( empty( $safe_initial ) ) {
			return $cookies;
		}

		$current   = $safe_initial[0];
		$site_host = self::canonical_scan_host( wp_parse_url( home_url(), PHP_URL_HOST ) );

		// Follow redirects manually. Automatic redirects validate only the first
		// URL and also hide Set-Cookie headers emitted by intermediate hops.
		for ( $hop = 0; $hop < 4; ++$hop ) {
			$parsed       = wp_parse_url( $current );
			$current_host = is_array( $parsed ) && isset( $parsed['host'] ) ? self::canonical_scan_host( $parsed['host'] ) : '';
			$is_loopback  = self::is_loopback_scan_host( $site_host )
				&& self::is_loopback_scan_host( $current_host )
				&& self::scan_hosts_match( $current_host, $site_host );
			$response = $this->remote_get(
				$current,
				array(
					'timeout'            => 15,
					'sslverify'          => (bool) apply_filters( 'faz_scanner_sslverify', ! $is_loopback, $current ),
					'redirection'        => 0,
					'reject_unsafe_urls' => ! $is_loopback,
					'cookies'            => array_values( $this->server_cookie_jar ),
				)
			);
			if ( is_wp_error( $response ) ) {
				break;
			}

			$response_set_cookie_headers = $this->get_set_cookie_headers( $response );
			foreach ( $response_set_cookie_headers as $set_cookie_header ) {
				$raw_cookies[] = array(
					'header'      => $set_cookie_header,
					'request_url' => $current,
				);
			}
			foreach ( (array) wp_remote_retrieve_cookies( $response ) as $response_cookie ) {
				if ( ! is_object( $response_cookie ) || empty( $response_cookie->name ) ) {
					continue;
				}
				$jar_key = $this->set_cookie_identity(
					array(
						'name'   => (string) $response_cookie->name,
						'domain' => isset( $response_cookie->domain ) ? (string) $response_cookie->domain : '',
						'path'   => isset( $response_cookie->path ) ? (string) $response_cookie->path : '',
					),
					$current
				);
				$this->server_cookie_jar[ $jar_key ] = $response_cookie;
			}
			// Requests may expose an already-expired cookie object. Apply the raw
			// mutation stream last so a clearing directive cannot be resurrected
			// and sent to a redirect target as an active jar entry.
			foreach ( $response_set_cookie_headers as $set_cookie_header ) {
				$parsed_set_cookie = $this->parse_set_cookie( $set_cookie_header );
				if ( ! empty( $parsed_set_cookie['name'] ) && $this->set_cookie_is_deletion( $parsed_set_cookie ) ) {
					unset( $this->server_cookie_jar[ $this->set_cookie_identity( $parsed_set_cookie, $current ) ] );
				}
			}
			foreach ( $this->extract_embed_urls( wp_remote_retrieve_body( $response ) ) as $embed_url ) {
				$this->scanned_embed_urls[] = $embed_url;
			}

			$status = wp_remote_retrieve_response_code( $response );
			if ( $status < 300 || $status >= 400 ) {
				break;
			}
			$location = wp_remote_retrieve_header( $response, 'location' );
			if ( is_array( $location ) ) {
				$location = end( $location );
			}
			if ( empty( $location ) ) {
				break;
			}
			$next = \WP_Http::make_absolute_url( (string) $location, $current );
			$safe = $this->sanitize_scanned_urls( array( $next ) );
			if ( empty( $safe ) ) {
				break;
			}
			$current = $safe[0];
		}

		$site_domain = wp_parse_url( home_url(), PHP_URL_HOST );

		foreach ( $raw_cookies as $cookie_directive ) {
			$cookie_string = is_array( $cookie_directive ) && isset( $cookie_directive['header'] ) ? $cookie_directive['header'] : $cookie_directive;
			$request_url   = is_array( $cookie_directive ) && isset( $cookie_directive['request_url'] ) ? $cookie_directive['request_url'] : $url;
			$parsed        = $this->parse_set_cookie( $cookie_string );
			if ( empty( $parsed['name'] ) ) {
				continue;
			}

			$name     = $parsed['name'];
			$scope    = $this->set_cookie_scope( $parsed, $request_url );
			$domain   = $scope['domain'] ? $scope['domain'] : $site_domain;
			$identity = $this->set_cookie_identity( $parsed, $request_url );

			// Set-Cookie is ordered. A clearing directive removes only the
			// matching name/domain/path observation and must be handled before a
			// known-cookie lookup can turn it back into a catalogue declaration.
			if ( $this->set_cookie_is_deletion( $parsed ) ) {
				unset( $cookies[ $identity ] );
				continue;
			}

			// Look up in known cookies database.
			$known = Cookie_Database::lookup( $name );

			if ( $known ) {
				$cookies[ $identity ] = array(
					'name'        => $name,
					'domain'      => $domain,
					'duration'    => $known['duration'],
					'description' => $known['description'],
					'category'    => $known['category'],
					'trigger'     => 'load',
				);
				continue;
			}

			// Fallback: Open Cookie Database (1400+ cookie definitions).
			$ocd = Cookie_Definitions::get_instance()->lookup( $name );
			if ( $ocd ) {
				$cookies[ $identity ] = array(
					'name'        => $name,
					'domain'      => $domain,
					'duration'    => ! empty( $ocd['duration'] ) ? $ocd['duration'] : 'session',
					'description' => ! empty( $ocd['description'] ) ? $ocd['description'] : '',
					'category'    => ! empty( $ocd['category'] ) ? $ocd['category'] : 'uncategorized',
					'trigger'     => 'load',
				);
				continue;
			}

			// Unknown active cookie — extract its positive lifetime from headers.
			// Same Max-Age validator as set_cookie_is_deletion(): a remote server
			// can send unparseable text, which must defer to Expires rather than
			// cast to 0 and declare a multi-year cookie session-scoped.
			$duration    = 'session';
			$raw_max_age = isset( $parsed['max-age'] ) ? trim( (string) $parsed['max-age'] ) : '';
			if ( '' !== $raw_max_age && preg_match( '/^-?[0-9]+$/', $raw_max_age ) ) {
				$max_age = (int) $raw_max_age;
				if ( $max_age > 0 ) {
					$duration = $this->seconds_to_human( $max_age );
				}
			} elseif ( ! empty( $parsed['expires'] ) ) {
				$expires_time = strtotime( $parsed['expires'] );
				if ( false !== $expires_time && $expires_time > time() ) {
					$duration = $this->seconds_to_human( $expires_time - time() );
				}
			}

			$cookies[ $identity ] = array(
				'name'        => $name,
				'domain'      => $domain,
				'duration'    => $duration,
				'description' => '',
				'category'    => 'uncategorized',
				// A Set-Cookie on the page response itself: set on load, by
				// definition. The server pass never interacts with a page.
				'trigger'     => 'load',
			);
		}

		return array_values( $cookies );
	}

	/**
	 * Return every Set-Cookie header from a WordPress HTTP response.
	 *
	 * @param array|\WP_Error $response HTTP response.
	 * @return string[]
	 */
	public function get_set_cookie_headers( $response ) {
		$headers = wp_remote_retrieve_headers( $response );
		if ( $headers instanceof \WpOrg\Requests\Utility\CaseInsensitiveDictionary || ( class_exists( '\Requests_Utility_CaseInsensitiveDictionary' ) && $headers instanceof \Requests_Utility_CaseInsensitiveDictionary ) ) {
			$all = $headers->getAll();
			return isset( $all['set-cookie'] ) ? (array) $all['set-cookie'] : array();
		}
		if ( is_array( $headers ) && isset( $headers['set-cookie'] ) ) {
			return (array) $headers['set-cookie'];
		}
		return array();
	}

	/**
	 * Absolute URL for a path taken from REQUEST_URI.
	 *
	 * REQUEST_URI already carries the subdirectory a site may be installed in,
	 * so home_url() would prefix it a second time ('/blog/shop' becoming
	 * '/blog/blog/shop') and hand set_cookie_scope() a wrong RFC 6265
	 * default-path. Build the URL from the site root instead.
	 *
	 * @param string $request_path Path component of the observed request.
	 * @return string
	 */
	public function observation_url( $request_path ) {
		$path = (string) $request_path;
		// Collapse a leading '//' too, not just a missing slash: a path of
		// '//evil.com/x' would otherwise survive the guard and yield
		// 'https://site//evil.com/x', from which set_cookie_scope() derives a
		// default-path of '//evil.com'. The host is taken from home_url() and
		// the URL is never fetched, so this is a malformed capture key rather
		// than a request-forgery hole — but a malformed key still splits one
		// cookie into two rows.
		if ( '' === $path || '/' !== substr( $path, 0, 1 ) || 0 === strpos( $path, '//' ) ) {
			$path = '/' . ltrim( $path, '/' );
		}

		$home   = (array) wp_parse_url( home_url( '/' ) );
		$scheme = ! empty( $home['scheme'] ) ? $home['scheme'] : 'http';
		$host   = ! empty( $home['host'] ) ? $home['host'] : '';
		$port   = ! empty( $home['port'] ) ? ':' . $home['port'] : '';

		return $scheme . '://' . $host . $port . $path;
	}

	/**
	 * The moment a persisted observation was seen, for judging absolute times.
	 *
	 * `Set-Cookie` attributes that carry an absolute instant — `Expires` — mean
	 * what they meant when the header arrived, not what they mean now. Rows sit
	 * in user meta for the length of a crawl, so anything comparing them to the
	 * clock has to say WHICH clock.
	 *
	 * A row missing `observed_at`, or carrying a non-positive one, falls back to
	 * the current time. `isset()` alone is not enough: a corrupt `0` would read
	 * as the epoch, every `Expires` would look like the future, and a genuine
	 * clearing directive would survive as a phantom active cookie — the exact
	 * inverse of the bug the reference time was introduced to fix.
	 *
	 * @param array $observation Persisted observation row.
	 * @return int Unix timestamp to judge absolute cookie attributes against.
	 */
	public function observation_reference_time( $observation ) {
		$observed_at = isset( $observation['observed_at'] ) ? (int) $observation['observed_at'] : 0;

		return $observed_at > 0 ? $observed_at : time();
	}

	/**
	 * Resolve the effective cookie scope used by the browser.
	 *
	 * Domain defaults to the response host. Path follows RFC 6265's
	 * default-path algorithm rather than assuming '/', because a clearing header
	 * only removes a prior cookie when all three identity coordinates match.
	 *
	 * @param array  $parsed      Parsed Set-Cookie attributes.
	 * @param string $request_url URL that emitted the header.
	 * @return array{domain:string,path:string}
	 */
	public function set_cookie_scope( $parsed, $request_url = '' ) {
		$domain = isset( $parsed['domain'] ) ? strtolower( ltrim( trim( (string) $parsed['domain'] ), '.' ) ) : '';
		if ( '' === $domain ) {
			$domain = strtolower( (string) wp_parse_url( $request_url ? $request_url : home_url(), PHP_URL_HOST ) );
		}

		$path = isset( $parsed['path'] ) ? trim( (string) $parsed['path'] ) : '';
		if ( '' === $path || '/' !== substr( $path, 0, 1 ) ) {
			$request_path = (string) wp_parse_url( $request_url ? $request_url : home_url(), PHP_URL_PATH );
			if ( '' === $request_path || '/' !== substr( $request_path, 0, 1 ) ) {
				$path = '/';
			} else {
				$last_slash = strrpos( $request_path, '/' );
				$path       = false === $last_slash || 0 === $last_slash ? '/' : substr( $request_path, 0, $last_slash );
			}
		}

		return array(
			'domain' => $domain,
			'path'   => $path,
		);
	}

	/**
	 * Canonical identity for ordered Set-Cookie mutation handling.
	 *
	 * @param array  $parsed      Parsed Set-Cookie attributes.
	 * @param string $request_url URL that emitted the header.
	 * @return string
	 */
	public function set_cookie_identity( $parsed, $request_url = '' ) {
		$scope = $this->set_cookie_scope( $parsed, $request_url );
		return strtolower( trim( isset( $parsed['name'] ) ? (string) $parsed['name'] : '' ) ) . '|' . $scope['domain'] . '|' . $scope['path'];
	}

	/**
	 * Whether a Set-Cookie directive expires its identity immediately.
	 *
	 * A syntactically valid Max-Age takes precedence over Expires. Invalid
	 * Max-Age text is ignored, allowing a valid Expires attribute to decide.
	 *
	 * Expires is absolute, so it has to be judged against the moment the header
	 * was seen. A persisted observation carries its own observed_at and must
	 * pass it: re-reading a row minutes later against the current clock would
	 * reclassify a short-lived cookie as a clearing directive and drop it.
	 *
	 * @param array    $parsed         Parsed Set-Cookie attributes.
	 * @param int|null $reference_time Moment the header was observed. Defaults to now.
	 * @return bool
	 */
	public function set_cookie_is_deletion( $parsed, $reference_time = null ) {
		$max_age = isset( $parsed['max-age'] ) ? trim( (string) $parsed['max-age'] ) : '';
		if ( '' !== $max_age && preg_match( '/^-?[0-9]+$/', $max_age ) ) {
			return (int) $max_age <= 0;
		}
		$expires = isset( $parsed['expires'] ) ? trim( (string) $parsed['expires'] ) : '';
		if ( '' === $expires ) {
			return false;
		}
		$observed_at  = null === $reference_time ? time() : (int) $reference_time;
		$expires_time = strtotime( $expires );
		return false !== $expires_time && $expires_time <= $observed_at;
	}

	/**
	 * Fetch a scanner URL, optionally pinning the site's hostname to a public IP.
	 *
	 * CURLOPT_RESOLVE preserves the original URL, Host header, TLS SNI and
	 * certificate validation. Rewriting an HTTPS URL to the numeric address (the
	 * old implementation) breaks certificate-name validation and was applied to
	 * scan_page() only, so sitemap discovery silently used different DNS.
	 * When a static IP is configured we fail closed if WordPress does not use its
	 * cURL transport; silently falling back to DNS would make the setting lie.
	 *
	 * @param string $url  Same-site URL.
	 * @param array  $args WordPress HTTP arguments.
	 * @return array|\WP_Error
	 */
	public function remote_get( $url, $args = array() ) {
		$request_host          = strtolower( trim( (string) wp_parse_url( $url, PHP_URL_HOST ), '[]' ) );
		$url_host              = self::canonical_scan_host( $request_host );
		$site_host             = self::canonical_scan_host( wp_parse_url( home_url(), PHP_URL_HOST ) );
		$is_validated_loopback = self::is_loopback_scan_host( $url_host )
			&& self::is_loopback_scan_host( $site_host )
			&& self::scan_hosts_match( $url_host, $site_host );

		// Reject unsafe targets by default. The only exception is the current
		// site's validated loopback alias. Never trust a caller-supplied false for
		// another host, and never follow redirects while core URL validation is
		// disabled: a loopback response could otherwise pivot to an internal URL.
		$reject_unsafe_urls = array_key_exists( 'reject_unsafe_urls', $args )
			? (bool) $args['reject_unsafe_urls']
			: ! $is_validated_loopback;
		if ( ! $reject_unsafe_urls && ! $is_validated_loopback ) {
			$reject_unsafe_urls = true;
		}
		$args['reject_unsafe_urls'] = $reject_unsafe_urls;
		if ( ! $reject_unsafe_urls ) {
			$args['redirection'] = 0;
		}

		$settings  = \FazCookie\Admin\Modules\Settings\Includes\Settings::get_instance();
		$static_ip = $settings->get( 'scanner', 'static_ip' );
		$entry     = self::build_static_resolve_entry( $url, $static_ip );
		$pin_kind  = 'static';
		if ( '' === $entry ) {
			if ( $is_validated_loopback || ! $this->site_ip_check_required( $url_host, $site_host ) ) {
				return wp_remote_get( $url, $args );
			}
			// Check every address the host has, then connect to one of the
			// checked ones: checking and letting cURL resolve again would leave
			// the DNS free to change in between.
			$addresses = $this->resolve_scan_host( $request_host );
			if ( empty( $addresses ) ) {
				return new \WP_Error( 'faz_scanner_unresolved_host', __( 'The site hostname could not be resolved, so the scanner did not fetch it.', 'faz-cookie-manager' ) );
			}
			foreach ( $addresses as $address ) {
				if ( ! faz_ip_is_globally_routable( $address ) ) {
					return new \WP_Error( 'faz_scanner_internal_address', __( 'The site hostname resolves to a private or reserved address, so the scanner did not fetch it.', 'faz-cookie-manager' ) );
				}
			}
			$entry    = self::build_static_resolve_entry( $url, self::preferred_pin_address( $addresses ) );
			$pin_kind = 'resolved';
			if ( '' === $entry ) {
				return new \WP_Error( 'faz_scanner_internal_address', __( 'The site hostname resolves to a private or reserved address, so the scanner did not fetch it.', 'faz-cookie-manager' ) );
			}
		}

		if ( '' === $url_host || ! self::scan_hosts_match( $url_host, $site_host ) ) {
			return new \WP_Error( 'faz_scanner_static_ip_host', __( 'Static IP pinning is limited to this site hostname.', 'faz-cookie-manager' ) );
		}

		$no_transport = 'static' === $pin_kind
			? new \WP_Error( 'faz_scanner_static_ip_transport', __( 'Static IP pinning requires the WordPress cURL HTTP transport.', 'faz-cookie-manager' ) )
			: new \WP_Error( 'faz_scanner_pin_transport', __( 'Checking the site hostname address requires the WordPress cURL HTTP transport.', 'faz-cookie-manager' ) );
		// Refuse before sending anything when the pin cannot be applied.
		if ( ! $this->curl_resolve_available() ) {
			return $no_transport;
		}
		if ( $this->pin_would_use_proxy( $url ) ) {
			return new \WP_Error( 'faz_scanner_pin_proxy', __( 'Scanner IP pinning requires a direct HTTP connection. Check your outgoing proxy settings.', 'faz-cookie-manager' ) );
		}

		// The caller validates redirect hops. A shared cURL handle must never
		// follow a redirect that has no pin of its own.
		$args['redirection'] = 0;
		$applied             = false;
		$pin_failed          = new \RuntimeException( 'Scanner HTTP pin unavailable.' );
		$resolver = function ( $handle, $parsed_args, $request_url ) use ( $entry, $url, $pin_failed, &$applied ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed
			if ( $url !== $request_url ) {
				return;
			}
			$applied = $this->apply_curl_resolve( $handle, $entry );
			if ( ! $applied ) {
				throw $pin_failed;
			}
		};
		$reject_streams = static function () use ( $pin_failed ) {
			throw $pin_failed;
		};
		add_action( 'http_api_curl', $resolver, PHP_INT_MAX, 3 );
		add_action( 'requests-fsockopen.before_request', $reject_streams, 10, 0 );
		try {
			$response = wp_remote_get( $url, $args );
		} catch ( \RuntimeException $error ) {
			if ( $pin_failed !== $error ) {
				throw $error;
			}
			return $no_transport;
		} finally {
			remove_action( 'http_api_curl', $resolver, PHP_INT_MAX );
			remove_action( 'requests-fsockopen.before_request', $reject_streams, 10 );
		}

		// Backstop: another transport answered despite cURL being available.
		if ( ! $applied ) {
			return $no_transport;
		}
		return $response;
	}

	/**
	 * Whether an outgoing proxy is configured for this pinned request.
	 *
	 * A proxy resolves the hostname independently of CURLOPT_RESOLVE. Respect
	 * WordPress proxy exclusions and decline pinned requests when libcurl has
	 * an ambient proxy configured, so the scanner cannot bypass egress policy.
	 *
	 * @param string $url Requested URL.
	 * @return bool
	 */
	private function pin_would_use_proxy( $url ) {
		if ( class_exists( '\\WP_HTTP_Proxy' ) ) {
			$proxy = new \WP_HTTP_Proxy();
			if ( $proxy->is_enabled() && $proxy->send_through_proxy( $url ) ) {
				return true;
			}
		}
		$variables = 'https' === strtolower( (string) wp_parse_url( $url, PHP_URL_SCHEME ) )
			? array( 'https_proxy', 'HTTPS_PROXY', 'all_proxy', 'ALL_PROXY' )
			: array( 'http_proxy', 'all_proxy', 'ALL_PROXY' );
		foreach ( $variables as $variable ) {
			$value = getenv( $variable );
			if ( false !== $value && '' !== $value ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Whether this PHP can pin a connection with CURLOPT_RESOLVE.
	 *
	 * @return bool
	 */
	protected function curl_resolve_available() {
		return function_exists( 'curl_init' ) && function_exists( 'curl_exec' )
			&& function_exists( 'curl_setopt' ) && defined( 'CURLOPT_RESOLVE' );
	}

	/**
	 * Pin one host:port to an address on a cURL handle.
	 *
	 * @param mixed  $handle cURL handle from http_api_curl.
	 * @param string $entry  CURLOPT_RESOLVE entry (host:port:address).
	 * @return bool Whether the option was set.
	 */
	protected function apply_curl_resolve( $handle, $entry ) {
		if ( ! defined( 'CURLOPT_RESOLVE' ) || ! function_exists( 'curl_setopt' ) ) {
			return false;
		}
		// phpcs:ignore WordPress.WP.AlternativeFunctions.curl_curl_setopt -- WordPress exposes this transport-specific hook precisely for cURL options.
		return (bool) curl_setopt( $handle, CURLOPT_RESOLVE, array( $entry ) );
	}

	/**
	 * The checked address to connect to: IPv4 first, since a server without
	 * IPv6 connectivity would fail on a v6 pin the system resolver avoided.
	 *
	 * @param string[] $addresses Checked addresses.
	 * @return string
	 */
	private static function preferred_pin_address( $addresses ) {
		foreach ( $addresses as $address ) {
			if ( false === strpos( $address, ':' ) ) {
				return $address;
			}
		}
		return (string) reset( $addresses );
	}

	/**
	 * Whether the site's own host must resolve only to public addresses, on
	 * the installs where its DNS is not necessarily the administrator's.
	 *
	 * wp_http_validate_url() exempts the home host from its private-address
	 * check, so reject_unsafe_urls protects every host except the one the
	 * scanner fetches. On multisite with mapped domains the DNS of a subsite
	 * host may belong to the subsite owner, who could point it at an internal
	 * address and have the server fetch it. The check is therefore on by
	 * default on multisite only; a single-site administrator already controls
	 * both the DNS and the server, and split-horizon DNS (the site host
	 * resolving to 10.x inside its own network) is common there. Filter
	 * `faz_scanner_require_public_site_ip` to change the default either way.
	 * When the check applies, remote_get() refuses a host that does not
	 * resolve or has any non-public A/AAAA record, and connects to a checked
	 * address through CURLOPT_RESOLVE so the DNS cannot change in between.
	 * Pinning a static IP (Settings > Scanner) bypasses this: that address is
	 * validated on its own.
	 *
	 * @param string $url_host  Canonical host being fetched.
	 * @param string $site_host Canonical site host.
	 * @return bool Whether the check applies.
	 */
	private function site_ip_check_required( $url_host, $site_host ) {
		if ( '' === $url_host || ! self::scan_hosts_match( $url_host, $site_host ) ) {
			// Any other host keeps core's own validation (reject_unsafe_urls).
			return false;
		}
		if ( ! function_exists( 'faz_ip_is_globally_routable' ) ) {
			return false;
		}
		return (bool) apply_filters( 'faz_scanner_require_public_site_ip', function_exists( 'is_multisite' ) && is_multisite(), $url_host );
	}

	/**
	 * Addresses a scan host resolves to: A and AAAA records, gethostbynamel()
	 * as the fallback for A, an IP literal as is.
	 *
	 * @param string $host Canonical host.
	 * @return string[]
	 */
	protected function resolve_scan_host( $host ) {
		if ( filter_var( $host, FILTER_VALIDATE_IP ) ) {
			return array( $host );
		}
		$addresses = array();
		if ( function_exists( 'dns_get_record' ) && defined( 'DNS_A' ) && defined( 'DNS_AAAA' ) ) {
			// phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- dns_get_record() warns on a failed lookup; a failure is handled as "no records".
			$records = @dns_get_record( $host, DNS_A | DNS_AAAA );
			foreach ( is_array( $records ) ? $records : array() as $record ) {
				if ( ! empty( $record['ip'] ) ) {
					$addresses[] = (string) $record['ip'];
				} elseif ( ! empty( $record['ipv6'] ) ) {
					$addresses[] = (string) $record['ipv6'];
				}
			}
		}
		$has_v4 = false;
		foreach ( $addresses as $address ) {
			$has_v4 = $has_v4 || false === strpos( $address, ':' );
		}
		if ( ! $has_v4 && function_exists( 'gethostbynamel' ) ) {
			$v4 = gethostbynamel( $host );
			if ( is_array( $v4 ) ) {
				$addresses = array_merge( $addresses, $v4 );
			}
		}
		return array_values( array_unique( $addresses ) );
	}

	/**
	 * Canonical host shape shared by static-IP validation and its cURL hook.
	 *
	 * @param mixed $host Parsed URL host.
	 * @return string
	 */
	public static function canonical_scan_host( $host ) {
		$host = strtolower( trim( (string) $host ) );
		if ( strlen( $host ) >= 2 && '[' === $host[0] && ']' === substr( $host, -1 ) ) {
			$host = substr( $host, 1, -1 );
		}
		return (string) preg_replace( '/^www\./i', '', $host );
	}

	/**
	 * Whether a canonical scanner host is a loopback alias.
	 *
	 * @param string $host Hostname or IP literal.
	 * @return bool
	 */
	public static function is_loopback_scan_host( $host ) {
		return in_array( self::canonical_scan_host( $host ), array( 'localhost', '127.0.0.1', '::1' ), true );
	}

	/**
	 * Compare canonical site hosts, including the validated loopback aliases.
	 *
	 * @param string $left  First host.
	 * @param string $right Second host.
	 * @return bool
	 */
	public static function scan_hosts_match( $left, $right ) {
		$left  = self::canonical_scan_host( $left );
		$right = self::canonical_scan_host( $right );
		return $left === $right
			|| ( self::is_loopback_scan_host( $left ) && self::is_loopback_scan_host( $right ) );
	}

	/**
	 * Build a CURLOPT_RESOLVE entry for a public IP, or an empty string.
	 *
	 * @param string $url URL whose hostname and port should be pinned.
	 * @param string $ip  Configured IP address.
	 * @return string
	 */
	public static function build_static_resolve_entry( $url, $ip ) {
		$ip = trim( (string) $ip );
		// Re-checked at use time: a value stored by an older release passed
		// only the private/reserved flags (see faz_ip_is_globally_routable()).
		if ( ! function_exists( 'faz_ip_is_globally_routable' ) || ! faz_ip_is_globally_routable( $ip ) ) {
			return '';
		}
		$parsed = wp_parse_url( $url );
		if ( ! is_array( $parsed ) || empty( $parsed['host'] ) ) {
			return '';
		}
		$scheme = isset( $parsed['scheme'] ) ? strtolower( (string) $parsed['scheme'] ) : 'https';
		if ( ! in_array( $scheme, array( 'http', 'https' ), true ) ) {
			return '';
		}
		$port = isset( $parsed['port'] ) ? absint( $parsed['port'] ) : ( 'https' === $scheme ? 443 : 80 );
		$address = false !== strpos( $ip, ':' ) ? '[' . $ip . ']' : $ip;
		return strtolower( (string) $parsed['host'] ) . ':' . $port . ':' . $address;
	}

	/**
	 * Parse a Set-Cookie header string.
	 *
	 * @param string $cookie_string The raw Set-Cookie header value.
	 * @return array Parsed cookie attributes.
	 */
	public function parse_set_cookie( $cookie_string ) {
		$result = array(
			'name'     => '',
			'value'    => '',
			'domain'   => '',
			'path'     => '',
			'expires'  => '',
			'max-age'  => '',
			'secure'   => false,
			'httponly' => false,
			'samesite' => '',
		);

		$parts = explode( ';', $cookie_string );

		// First part is name=value.
		$name_value = trim( $parts[0] );
		$eq_pos     = strpos( $name_value, '=' );
		if ( false === $eq_pos ) {
			return $result;
		}

		$result['name']  = trim( substr( $name_value, 0, $eq_pos ) );
		$result['value'] = trim( substr( $name_value, $eq_pos + 1 ) );

		// Parse remaining attributes.
		for ( $i = 1; $i < count( $parts ); $i++ ) {
			$part = trim( $parts[ $i ] );
			if ( empty( $part ) ) {
				continue;
			}
			$eq_pos = strpos( $part, '=' );
			if ( false !== $eq_pos ) {
				$attr_name  = strtolower( trim( substr( $part, 0, $eq_pos ) ) );
				$attr_value = trim( substr( $part, $eq_pos + 1 ) );
				if ( isset( $result[ $attr_name ] ) ) {
					$result[ $attr_name ] = $attr_value;
				}
			} else {
				$attr_name = strtolower( $part );
				if ( 'secure' === $attr_name ) {
					$result['secure'] = true;
				} elseif ( 'httponly' === $attr_name ) {
					$result['httponly'] = true;
				}
			}
		}

		return $result;
	}

	/**
	 * Convert seconds to a human-readable duration string.
	 *
	 * @param int $seconds Number of seconds.
	 * @return string Human-readable duration.
	 */
	public function seconds_to_human( $seconds ) {
		if ( $seconds <= 0 ) {
			return 'session';
		}

		$years  = floor( $seconds / ( 365 * DAY_IN_SECONDS ) );
		$months = floor( $seconds / ( 30.44 * DAY_IN_SECONDS ) );
		$days   = floor( $seconds / DAY_IN_SECONDS );
		$hours  = floor( $seconds / HOUR_IN_SECONDS );
		$mins   = floor( $seconds / MINUTE_IN_SECONDS );

		if ( $years >= 1 ) {
			return 1 === (int) $years ? '1 year' : $years . ' years';
		}
		if ( $months >= 1 ) {
			return 1 === (int) $months ? '1 month' : $months . ' months';
		}
		if ( $days >= 1 ) {
			return 1 === (int) $days ? '1 day' : $days . ' days';
		}
		if ( $hours >= 1 ) {
			return 1 === (int) $hours ? '1 hour' : $hours . ' hours';
		}
		if ( $mins >= 1 ) {
			return 1 === (int) $mins ? '1 minute' : $mins . ' minutes';
		}

		return $seconds . ' seconds';
	}

	/**
	 * Save scan results from the browser-based scanner.
	 *
	 * Receives cookies discovered by the client-side iframe scanner,
	 * merges inferred cookies from script analysis, saves everything,
	 * and updates scan history.
	 *
	 * @param array $cookies       Array of cookie data arrays.
	 * @param int   $pages_scanned Number of pages scanned.
	 * @param array $scripts       Array of detected script URLs (for inference).
	 * @param array $metrics       Optional scan metrics from the client.
	 * @return array Scan result summary.
	 */
	/**
	 * Update the consecutive-miss tally after a COMPLETE scan.
	 *
	 * Only a full, healthy scan may increment: an incremental run or one that
	 * stopped early has not looked everywhere, so its silence is not evidence.
	 *
	 * @param string[] $observed_names Cookie names this scan actually saw.
	 * @param bool     $is_complete    Whether the scan covered the whole site.
	 * @return array<string,int> Updated tally, keyed "name|domain".
	 */
	public function record_scan_observations( $observed_names, $is_complete ) {
		$counts = self::canonical_missed_scan_counts( get_option( self::MISSED_SCANS_OPTION, array() ) );

		if ( ! $is_complete ) {
			return $counts;
		}

		// Observed names arrive without a domain (save_scan_result() returns the
		// merged name list, and script-inferred entries never had one), so the
		// reset is — and already was — a NAME comparison against a bare-name
		// index, and it did match. What it was not is case-insensitive: a `_GA`
		// catalogue row was never cleared by an observed `_ga`, so its tally
		// accrued a miss on every complete scan until the row crossed
		// MISSED_SCANS_THRESHOLD and was offered for deletion on a site where
		// the cookie was in fact still being set. Folding both sides through
		// canonical_name() — the same canonicaliser the tally keys use — is
		// what closes that.
		$observed = array();
		foreach ( (array) $observed_names as $observed_name ) {
			$observed_name = self::canonical_name( sanitize_text_field( (string) $observed_name ) );
			if ( '' !== $observed_name ) {
				$observed[ $observed_name ] = true;
			}
		}

		$existing = Cookie_Controller::get_instance()->get_item_from_db();
		$updated  = array();
		foreach ( (array) $existing as $cookie ) {
			if ( empty( $cookie->name ) || empty( $cookie->discovered ) ) {
				continue; // Hand-added cookies are never judged by a scan.
			}
			if ( 'cookie' !== self::row_storage_kind( $cookie ) ) {
				// A Web Storage key is observed when a page writes a new value.
				// One the scanning browser already holds unchanged (a write-once
				// visitor id, a feature flag) is not reported again although the
				// site still writes it for every new visitor, so a scan's silence
				// about it is not evidence that it is gone.
				continue;
			}
			$key = self::canonical_key( $cookie->name, isset( $cookie->domain ) ? $cookie->domain : '' );
			if ( '' === $key ) {
				continue;
			}
			if ( isset( $observed[ self::canonical_name( $cookie->name ) ] ) ) {
				continue; // Seen again: the tally resets by omission.
			}
			$previous        = isset( $counts[ $key ] ) ? absint( $counts[ $key ] ) : 0;
			$updated[ $key ] = $previous + 1;
		}

		update_option( self::MISSED_SCANS_OPTION, $updated, false );
		return $updated;
	}

	/**
	 * Decide whether one scan's silence about a cookie is evidence of absence.
	 *
	 * The single place that answers "did this run actually look everywhere?".
	 * It lives here, next to the tally it guards, because the tally is the only
	 * thing the answer feeds and a second copy of this rule elsewhere is how the
	 * two ends drift apart.
	 *
	 * Depth is the term that was missing. `incremental`, `earlyStopReason` and
	 * `stoppedReason` describe a run that did not finish what it set out to do;
	 * none of them describes a run that set out to do 20 pages of a 500-page
	 * site and finished. That run is not evidence of anything, and the client's
	 * own gate has always agreed — scanCoverageIsComplete() in
	 * admin/assets/js/pages/cookies.js requires `maxPages === 0`. Requiring the
	 * same fact here is what stops the two gates disagreeing about the word
	 * "complete".
	 *
	 * Every unknown fails CLOSED. A client that does not send the depth at all
	 * (an older cached admin bundle) yields false, so the tally simply stops
	 * advancing: no deletion is ever offered from evidence nobody described.
	 * The opposite default would keep the pre-existing bug and call it
	 * backwards compatibility.
	 *
	 * @param array $metrics           Client-reported scan metrics.
	 * @param int   $pages_scanned     Pages the browser actually visited.
	 * @param bool  $capture_truncated Whether the server's Set-Cookie capture
	 *                                 hit its per-session cap and dropped
	 *                                 observations.
	 * @return bool
	 */
	public static function scan_coverage_is_complete( $metrics, $pages_scanned, $capture_truncated = false ) {
		$metrics = is_array( $metrics ) ? $metrics : array();

		if ( absint( $pages_scanned ) < 1 ) {
			return false;
		}
		// Observations were dropped on the floor by the capture cap. The import
		// already reports this to the administrator; letting it also silence the
		// tally is the difference between reporting a degraded run and acting on
		// one. It was computed and then ignored.
		if ( ! empty( $capture_truncated ) ) {
			return false;
		}
		if ( ! empty( $metrics['incremental'] ) ) {
			return false;
		}
		if ( ! empty( $metrics['earlyStopReason'] ) ) {
			return false;
		}
		// Set only by an explicit administrator cancel.
		if ( ! empty( $metrics['stoppedReason'] ) ) {
			return false;
		}
		// The administrator's own choice, and its derived flag. Both must agree
		// and both must be present: a payload claiming a full scan while naming
		// a page cap is describing two different runs, and the safe reading of a
		// contradiction is the narrower one.
		if ( ! array_key_exists( 'maxPages', $metrics ) || 0 !== (int) $metrics['maxPages'] ) {
			return false;
		}
		if ( empty( $metrics['isFullScan'] ) ) {
			return false;
		}
		// Degraded capture is a way to be incomplete, and until this term
		// existed only the CLIENT gate knew it. scanCoverageIsComplete() in
		// pages/cookies.js has always required diagnostics.totalIssues === 0;
		// the payload carried no such field, so a crawl with timed-out iframes,
		// a cross-origin refusal, a failed server-scan or a hit resource cap
		// read here as full-site evidence. That verdict is not cosmetic: it
		// feeds record_scan_observations(), which advances the consecutive-miss
		// tally for every catalogue row the degraded run failed to observe, and
		// MISSED_SCANS_THRESHOLD is 2 — two such runs are enough to offer a
		// live cookie for deletion.
		//
		// Fail CLOSED on absence, exactly as the maxPages term above does: an
		// older client that does not send the field must not be read as
		// "no issues", or the gap re-opens for every un-upgraded browser tab.
		if ( ! array_key_exists( 'diagnosticsIssues', $metrics )
			|| ! is_numeric( $metrics['diagnosticsIssues'] )
			|| 0 !== (int) $metrics['diagnosticsIssues'] ) {
			return false;
		}

		return true;
	}

	/**
	 * Clear the miss tally for cookies re-confirmed outside a browser scan.
	 *
	 * CLEAR-ONLY, and that restriction is the whole design. The background
	 * header-replay pass (run_httponly_check()) starts each worker with an empty
	 * jar and then shares that jar across its 20-URL batch. A first-visit session
	 * cookie is therefore seen on the first URL that issues it, but may never be
	 * seen by the administrator's browser, which already holds it. Its name can
	 * remain absent from record_scan_observations()'s browser-import set while
	 * its tally climbs forever and this worker keeps watching the site set it.
	 *
	 * Reusing record_scan_observations() here would be worse than the bug: it
	 * increments every catalogue row absent from the set it is handed, and this
	 * worker's set is 20 URLs of an arbitrarily large site. One false positive
	 * would become a site-wide one. So this method can only ever REMOVE keys —
	 * it never adds one, never increments one, and leaves every entry the batch
	 * did not touch exactly as it found it.
	 *
	 * @param string[] $observed_names Cookie names re-observed being set.
	 * @return array<string,int> The tally after clearing.
	 */
	public function clear_scan_observations( $observed_names ) {
		$counts = self::canonical_missed_scan_counts( get_option( self::MISSED_SCANS_OPTION, array() ) );
		if ( empty( $counts ) ) {
			return $counts;
		}

		$observed = array();
		foreach ( (array) $observed_names as $observed_name ) {
			$observed_name = self::canonical_name( sanitize_text_field( (string) $observed_name ) );
			if ( '' !== $observed_name ) {
				$observed[ $observed_name ] = true;
			}
		}
		if ( empty( $observed ) ) {
			return $counts;
		}

		// Name-only comparison, matching record_scan_observations(): the tally is
		// keyed "name|domain" but a replay observes the name, and a Set-Cookie
		// domain routinely differs in its leading dot from the catalogue row.
		$updated = $counts;
		foreach ( $counts as $key => $count ) {
			$parts = explode( '|', (string) $key, 2 );
			if ( isset( $observed[ self::canonical_name( $parts[0] ) ] ) ) {
				unset( $updated[ $key ] );
			}
		}

		if ( count( $updated ) !== count( $counts ) ) {
			update_option( self::MISSED_SCANS_OPTION, $updated, false );
		}
		return $updated;
	}

	/**
	 * Entries that have been missing long enough for deletion to be offered.
	 *
	 * @return string[] Canonical keys — see canonical_key().
	 */
	public function deletable_stale_keys() {
		$counts = self::canonical_missed_scan_counts( get_option( self::MISSED_SCANS_OPTION, array() ) );
		$keys   = array();
		foreach ( $counts as $key => $count ) {
			if ( absint( $count ) >= self::MISSED_SCANS_THRESHOLD ) {
				$keys[] = (string) $key;
			}
		}
		return $keys;
	}

	/**
	 * Open a visitor-check ledger for one imported browser scan.
	 *
	 * Persists the browser pass's classification at the only moment it exists:
	 * the imported set (the names the scan declared) and the jar/admin-context
	 * bucket, which until now lived solely in the REST response and evaporated
	 * with it. The anonymous header replay that import just scheduled will
	 * append its own observations to this ledger, and the diff between the two
	 * vantage points is computed when the replay queue drains.
	 *
	 * Keys are canonical_key() — lowercased name plus domain stripped of
	 * leading dots and port. Deliberately NOT set_cookie_identity(): the
	 * JS-visible cookies of the browser pass carry no trustworthy path, so
	 * keying on path would fabricate diffs. A missing domain defaults to the
	 * site host on BOTH sides for the same reason.
	 *
	 * @param int      $scan_id        Numeric scan id from save_scan_result().
	 * @param array    $imported_cookies Sanitized cookies the import received (name/domain pairs).
	 * @param string[] $imported_names   Merged persisted names from save_scan_result().
	 * @param array    $jar_cookies      Reported-not-imported jar/admin-context bucket.
	 * @return void
	 */
	public function begin_visitor_check( $scan_id, $imported_cookies, $imported_names, $jar_cookies ) {
		// A scan id is a 32-char hex STRING (start_browser_scan_session enforces
		// /^[a-f0-9]{32}$/). absint() on one of those is 0, so the guard below
		// used to reject every real id and return before writing anything: the
		// ledger was never opened and the anonymous pass measured nothing, on
		// every install, silently. Key it as the string it is.
		$scan_id = sanitize_key( (string) $scan_id );
		// '0' is the historic no-id sentinel and sanitize_key() keeps it as a
		// non-empty string, so it has to be refused by name.
		if ( '' === $scan_id || '0' === $scan_id ) {
			return;
		}
		$site_host = (string) wp_parse_url( home_url(), PHP_URL_HOST );

		$imported_keys = array();
		foreach ( (array) $imported_cookies as $cookie ) {
			if ( ! is_array( $cookie ) || empty( $cookie['name'] ) ) {
				continue;
			}
			$domain = isset( $cookie['domain'] ) && '' !== $cookie['domain'] ? (string) $cookie['domain'] : $site_host;
			$key    = self::canonical_key( sanitize_text_field( (string) $cookie['name'] ), $domain );
			if ( '' !== $key ) {
				$imported_keys[ $key ] = true;
			}
		}

		$names = array();
		foreach ( (array) $imported_names as $imported_name ) {
			$imported_name = self::canonical_name( sanitize_text_field( (string) $imported_name ) );
			if ( '' !== $imported_name ) {
				$names[ $imported_name ] = true;
			}
		}

		$jar = array();
		foreach ( (array) $jar_cookies as $cookie ) {
			if ( ! is_array( $cookie ) || empty( $cookie['name'] ) ) {
				continue;
			}
			$display = sanitize_text_field( (string) $cookie['name'] );
			$domain  = isset( $cookie['domain'] ) && '' !== $cookie['domain'] ? (string) $cookie['domain'] : $site_host;
			$key     = self::canonical_key( $display, $domain );
			if ( '' !== $key && ! isset( $jar[ $key ] ) ) {
				$jar[ $key ] = $display;
			}
		}

		$this->with_visitor_check_lock( function () use ( $scan_id, $imported_keys, $names, $jar ) {
			$this->write_new_visitor_ledger( $scan_id, $imported_keys, $names, $jar );
		} );
	}

	/**
	 * The locked half of begin_visitor_check(): open the ledger and point the
	 * target at it, on a freshly read option so a concurrent worker's write
	 * cannot be clobbered by a stale snapshot.
	 *
	 * @param string $scan_id       Ledger key.
	 * @param array  $imported_keys Canonical keys declared by the browser pass.
	 * @param array  $names         Canonical names declared by the browser pass.
	 * @param array  $jar           Reported-but-not-declared bucket.
	 * @return void
	 */
	private function write_new_visitor_ledger( $scan_id, $imported_keys, $names, $jar ) {
		$checks = get_option( self::VISITOR_CHECK_OPTION, array() );
		if ( ! is_array( $checks ) ) {
			$checks = array();
		}
		// A ledger still pending when a newer scan arrives will never be
		// finalized — its replay queue was merged into the new one. Name that
		// state instead of leaving a 'pending' that quietly means 'abandoned'.
		foreach ( $checks as $existing_id => $existing_entry ) {
			if ( is_array( $existing_entry ) && isset( $existing_entry['status'] ) && 'pending' === $existing_entry['status'] ) {
				$checks[ $existing_id ]['status'] = 'superseded';
			}
		}
		$checks[ (string) $scan_id ] = array(
			'status'         => 'pending',
			'date'           => current_time( 'mysql' ),
			'imported_keys'  => array_keys( $imported_keys ),
			'imported_names' => array_keys( $names ),
			'jar'            => $jar,
			'observed'       => array(),
		);
		// Pruned the way faz_scan_history is: newest entries win, 50 kept.
		if ( count( $checks ) > self::VISITOR_CHECK_HISTORY_LIMIT ) {
			$checks = array_slice( $checks, -self::VISITOR_CHECK_HISTORY_LIMIT, null, true );
		}
		update_option( self::VISITOR_CHECK_OPTION, $checks, false );
		update_option( self::VISITOR_CHECK_TARGET_OPTION, $scan_id, false );
	}

	/**
	 * Append anonymously observed Set-Cookie identities to the open ledger.
	 *
	 * Called by run_httponly_check() beside its existing checkpoint writes, so
	 * a worker that dies on a later URL keeps what it proved. Append-only and
	 * bounded: it records positive observations and nothing else, which is the
	 * asymmetry the whole feature rests on — a page cache can suppress a
	 * Set-Cookie, it cannot invent one.
	 *
	 * @param array $observed_cookies Cookie rows as returned by scan_page().
	 * @return void
	 */
	/**
	 * Run a ledger read-modify-write under a lock.
	 *
	 * begin_visitor_check(), record_visitor_observations() and
	 * finalize_visitor_check() all rewrite the WHOLE option. Without this, a
	 * worker that read the array before an import opened a new ledger would
	 * write its stale snapshot back and delete that ledger outright, leaving
	 * VISITOR_CHECK_TARGET_OPTION pointing at an entry that no longer exists.
	 *
	 * add_option() is the atomic primitive: the option_name column is unique, so
	 * exactly one caller can create the row. A lock older than 30 seconds is
	 * treated as abandoned — these are three option writes, not a crawl, and a
	 * worker killed mid-write must not wedge the feature forever.
	 *
	 * Contention is brief, so a bounded wait is enough. On failure the callback
	 * still runs: every caller re-reads inside the callback and merges only its
	 * own entry, so the unlocked path can lose a concurrent update to the SAME
	 * ledger but can never delete a different one. Refusing to run would drop
	 * observations outright, which is worse.
	 *
	 * @param callable $fn Receives nothing; must re-read the option itself.
	 * @return mixed Whatever $fn returns.
	 */
	private function with_visitor_check_lock( $fn ) {
		$acquired  = false;
		$lock_time = absint( get_option( self::VISITOR_CHECK_LOCK_OPTION, 0 ) );
		if ( $lock_time > 0 && $lock_time < time() - 30 ) {
			delete_option( self::VISITOR_CHECK_LOCK_OPTION );
		}
		for ( $attempt = 0; $attempt < 10; $attempt++ ) {
			if ( add_option( self::VISITOR_CHECK_LOCK_OPTION, time(), '', false ) ) {
				$acquired = true;
				break;
			}
			usleep( 50000 );
		}
		try {
			return call_user_func( $fn );
		} finally {
			if ( $acquired ) {
				delete_option( self::VISITOR_CHECK_LOCK_OPTION );
			}
		}
	}

	public function record_visitor_observations( $observed_cookies, $expected_target = null ) {
		$target = sanitize_key( (string) get_option( self::VISITOR_CHECK_TARGET_OPTION, '' ) );
		if ( '' === $target ) {
			return;
		}
		// The worker passes the target it captured at startup. Without this an
		// import opening ledger B mid-batch would have worker A appending ITS
		// observations to B — silently attributing one scan's anonymous pass to
		// another, which corrupts exactly the visitor_only/jar_promoted buckets
		// the whole feature is for. Guarding the close was not enough; the
		// writes need the same check.
		// `null` and `''` are different answers. `null` is "the caller said
		// nothing", which keeps the permissive legacy behaviour; `''` is the
		// caller stating there was NO open ledger when it captured one, and that
		// has to mean "write nowhere" rather than "write anywhere". Production
		// always passes the captured value (run_httponly_check, lines ~1444 and
		// ~1470), so an empty capture used to let a ledger opened mid-batch by an
		// unrelated import receive this scan's observations — the exact
		// misattribution the comment above describes, arriving through the guard
		// meant to prevent it.
		if ( null === $expected_target ) {
			$expected_target = $target;
		}
		$expected_target = sanitize_key( (string) $expected_target );
		if ( $expected_target !== $target ) {
			return;
		}
		$this->with_visitor_check_lock( function () use ( $observed_cookies, $target ) {
			$this->write_visitor_observations( $observed_cookies, $target );
		} );
	}

	/**
	 * The locked half of record_visitor_observations().
	 *
	 * Re-reads the option and writes back ONLY this ledger's entry, so a
	 * concurrently opened ledger survives even if the lock was not obtained.
	 *
	 * @param array  $observed_cookies Cookie rows as returned by scan_page().
	 * @param string $target           Ledger key to append to.
	 * @return void
	 */
	private function write_visitor_observations( $observed_cookies, $target ) {
		$checks = get_option( self::VISITOR_CHECK_OPTION, array() );
		if ( ! is_array( $checks ) || ! isset( $checks[ (string) $target ] ) || ! is_array( $checks[ (string) $target ] ) ) {
			return;
		}
		$entry = $checks[ (string) $target ];
		if ( ! isset( $entry['status'] ) || 'pending' !== $entry['status'] ) {
			return;
		}
		$observed  = isset( $entry['observed'] ) && is_array( $entry['observed'] ) ? $entry['observed'] : array();
		$site_host = (string) wp_parse_url( home_url(), PHP_URL_HOST );
		$changed   = false;
		foreach ( (array) $observed_cookies as $cookie ) {
			if ( count( $observed ) >= self::BROWSER_SCAN_OBSERVATION_LIMIT ) {
				break;
			}
			if ( ! is_array( $cookie ) || empty( $cookie['name'] ) ) {
				continue;
			}
			$display = sanitize_text_field( (string) $cookie['name'] );
			$domain  = isset( $cookie['domain'] ) && '' !== $cookie['domain'] ? (string) $cookie['domain'] : $site_host;
			$key     = self::canonical_key( $display, $domain );
			if ( '' === $key || isset( $observed[ $key ] ) ) {
				continue;
			}
			$observed[ $key ] = $display;
			$changed          = true;
		}
		if ( $changed ) {
			// Re-read: between the read above and here another process may have
			// opened a ledger. Writing the stale $checks back would delete it.
			// Only this entry is ours to touch.
			$fresh = get_option( self::VISITOR_CHECK_OPTION, array() );
			if ( ! is_array( $fresh ) || ! isset( $fresh[ (string) $target ] ) ) {
				return;
			}
			$entry['observed']          = $observed;
			$fresh[ (string) $target ]  = $entry;
			update_option( self::VISITOR_CHECK_OPTION, $fresh, false );
		}
	}

	/**
	 * Freeze the open ledger into the three-bucket diff when the replay drains.
	 *
	 * The buckets, and what happens to each:
	 *
	 * - visitor_only: the anonymous pass saw a Set-Cookie the browser pass
	 *   never imported. The row is already declared — run_httponly_check()'s
	 *   save_cookies() checkpoint did that on positive observation — so this
	 *   records the provenance the catalogue merge used to swallow silently.
	 * - jar_promoted: the name sat in the browser scan's jar/admin-context
	 *   bucket AND the anonymous pass observed the site setting it. A measured
	 *   Set-Cookie outranks a request-shape inference, so the name is declared
	 *   (again, by the existing checkpoint) and noted here.
	 * - admin_only: the browser pass saw it, the anonymous pass did not.
	 *   UNCHANGED — still reported, never declared, never deleted.
	 *
	 * The safety rule this method must never weaken: anonymous PRESENCE may
	 * promote, anonymous ABSENCE may never demote. This method writes exactly
	 * one option — its own — and in particular never touches
	 * MISSED_SCANS_OPTION, never calls record_scan_observations(), and never
	 * removes a catalogue row. A fully cached site therefore degrades to
	 * today's behaviour, not below it.
	 *
	 * @return array|null The completed ledger entry, or null when none is open.
	 */
	public function finalize_visitor_check( $expected_target = null ) {
		return $this->with_visitor_check_lock(
			function () use ( $expected_target ) {
				return $this->finalize_visitor_check_locked( $expected_target );
			}
		);
	}

	/**
	 * Locked half of finalize_visitor_check().
	 *
	 * The target pointer and ledger must be read, validated, and closed while
	 * holding the same lock as begin_visitor_check(). Otherwise a new import can
	 * replace the target after this worker reads it but before it deletes it,
	 * causing the old worker to erase the new scan's pointer.
	 *
	 * @param string $expected_target Target captured when the replay worker began.
	 * @return array|null The completed ledger entry, or null when the target moved.
	 */
	private function finalize_visitor_check_locked( $expected_target = null ) {
		$target = sanitize_key( (string) get_option( self::VISITOR_CHECK_TARGET_OPTION, '' ) );
		if ( '' === $target ) {
			return null;
		}
		// A ledger opened after this worker started belongs to a replay that has
		// not run yet. Closing it here would freeze it empty and leave its own
		// worker with nothing to write into.
		// `null` and `''` are different answers. `null` is "the caller said
		// nothing", which keeps the permissive legacy behaviour; `''` is the
		// caller stating there was NO open ledger when it captured one, and that
		// has to mean "write nowhere" rather than "write anywhere". Production
		// always passes the captured value (run_httponly_check, lines ~1444 and
		// ~1470), so an empty capture used to let a ledger opened mid-batch by an
		// unrelated import receive this scan's observations — the exact
		// misattribution the comment above describes, arriving through the guard
		// meant to prevent it.
		if ( null === $expected_target ) {
			$expected_target = $target;
		}
		$expected_target = sanitize_key( (string) $expected_target );
		if ( $expected_target !== $target ) {
			return null;
		}
		delete_option( self::VISITOR_CHECK_TARGET_OPTION );

		$checks = get_option( self::VISITOR_CHECK_OPTION, array() );
		if ( ! is_array( $checks ) || ! isset( $checks[ (string) $target ] ) || ! is_array( $checks[ (string) $target ] ) ) {
			return null;
		}
		$entry = $checks[ (string) $target ];
		if ( ! isset( $entry['status'] ) || 'pending' !== $entry['status'] ) {
			return null;
		}

		$imported_keys  = array_flip( isset( $entry['imported_keys'] ) && is_array( $entry['imported_keys'] ) ? $entry['imported_keys'] : array() );
		$imported_names = array_flip( isset( $entry['imported_names'] ) && is_array( $entry['imported_names'] ) ? $entry['imported_names'] : array() );
		$jar            = isset( $entry['jar'] ) && is_array( $entry['jar'] ) ? $entry['jar'] : array();
		$observed       = isset( $entry['observed'] ) && is_array( $entry['observed'] ) ? $entry['observed'] : array();

		// Names observed anonymously, for jar promotion. The jar's domains are
		// fabricated (the request-cookie header carries none), so promotion
		// matches on the canonical NAME: the claim being tested is "the site
		// sets this name for visitors", not a domain equality.
		$observed_names = array();
		foreach ( $observed as $observed_key => $observed_display ) {
			$parts                        = explode( '|', (string) $observed_key, 2 );
			$observed_names[ $parts[0] ] = true;
		}
		$jar_names = array();
		foreach ( $jar as $jar_key => $jar_display ) {
			$parts               = explode( '|', (string) $jar_key, 2 );
			$jar_names[ $parts[0] ] = true;
		}

		$jar_promoted = array();
		$admin_only   = array();
		foreach ( $jar as $jar_key => $jar_display ) {
			$parts = explode( '|', (string) $jar_key, 2 );
			if ( isset( $observed_names[ $parts[0] ] ) ) {
				$jar_promoted[ $jar_display ] = true;
			} else {
				$admin_only[ $jar_display ] = true;
			}
		}

		$visitor_only = array();
		foreach ( $observed as $observed_key => $observed_display ) {
			$parts = explode( '|', (string) $observed_key, 2 );
			if ( isset( $jar_names[ $parts[0] ] ) ) {
				continue; // Counted as a promotion above.
			}
			// Imported under the same key, or under the same name with a
			// different domain spelling (script-inferred rows carry provider
			// domains): either way the browser pass already declared it, so
			// claiming it as visitor-only would overstate the finding.
			if ( isset( $imported_keys[ $observed_key ] ) || isset( $imported_names[ $parts[0] ] ) ) {
				continue;
			}
			$visitor_only[ $observed_display ] = true;
		}

		// Keep the diff, drop the working sets: fifty ledgers each holding up
		// to 2000 observation keys is not an option payload, a diff is.
		$completed = array(
			'status'       => 'complete',
			'date'         => isset( $entry['date'] ) ? $entry['date'] : '',
			'completed_at' => current_time( 'mysql' ),
			'diff'         => array(
				'visitor_only' => array_slice( array_keys( $visitor_only ), 0, 200 ),
				'jar_promoted' => array_slice( array_keys( $jar_promoted ), 0, 200 ),
				'admin_only'   => array_slice( array_keys( $admin_only ), 0, 200 ),
			),
		);
		// Same re-read as the observation write: freeze OUR entry into whatever
		// the option holds now, never a snapshot taken before the diff was
		// computed. A ledger opened meanwhile must survive this write.
		$fresh = get_option( self::VISITOR_CHECK_OPTION, array() );
		if ( ! is_array( $fresh ) ) {
			$fresh = $checks;
		}
		$fresh[ (string) $target ] = $completed;
		update_option( self::VISITOR_CHECK_OPTION, $fresh, false );

		$completed['scan_id'] = $target;
		return $completed;
	}

	/**
	 * The most recent completed visitor check, sanitized for REST/UI use.
	 *
	 * @return array|null
	 */
	public function latest_visitor_check() {
		$checks = get_option( self::VISITOR_CHECK_OPTION, array() );
		if ( ! is_array( $checks ) || empty( $checks ) ) {
			return null;
		}
		// Scan ids are 32-char hex strings, so absint() is 0 for every one of
		// them and the old `absint($check_id) > $best_id` comparison never
		// selected anything: this returned null even with a complete ledger
		// sitting in the option. The ledger is appended newest-last (and pruned
		// with array_slice, which preserves order), so insertion order IS
		// chronological — take the last complete entry.
		$best      = null;
		$best_id   = '';
		$best_when = '';
		foreach ( $checks as $check_id => $entry ) {
			if ( ! is_array( $entry ) || ! isset( $entry['status'] ) || 'complete' !== $entry['status'] ) {
				continue;
			}
			// Newest completed_at wins; iteration order breaks ties (the option
			// is appended newest-last and array_slice preserves that). Ordering
			// on the KEY is what broke this — absint() of a hex id is 0, so the
			// old `> $best_id` never fired and a complete ledger read as absent.
			$when = isset( $entry['completed_at'] ) ? (string) $entry['completed_at'] : '';
			if ( null !== $best && $when < $best_when ) {
				continue;
			}
			$best_when = $when;
			$best_id   = (string) $check_id;
			$best      = $entry;
		}
		if ( null === $best ) {
			return null;
		}
		$diff = isset( $best['diff'] ) && is_array( $best['diff'] ) ? $best['diff'] : array();
		$out  = array(
			'scan_id'      => sanitize_key( $best_id ),
			'completed_at' => isset( $best['completed_at'] ) ? sanitize_text_field( (string) $best['completed_at'] ) : '',
		);
		foreach ( array( 'visitor_only', 'jar_promoted', 'admin_only' ) as $bucket ) {
			$names = array();
			foreach ( ( isset( $diff[ $bucket ] ) && is_array( $diff[ $bucket ] ) ? $diff[ $bucket ] : array() ) as $name ) {
				$name = sanitize_text_field( (string) $name );
				if ( '' !== $name ) {
					$names[] = $name;
				}
			}
			$out[ $bucket ] = $names;
		}
		return $out;
	}

	/**
	 * Keep the rows the import set aside, not just their names.
	 *
	 * The names already reached the administrator as `jar_only_cookies`, with
	 * copy inviting them to "add it manually with Add Cookie" — that is, to
	 * retype a domain and a lifetime the scan had already measured and then
	 * thrown away. Retyping evidence is how a judgement never gets made, and
	 * issue #243 turns on a judgement only the administrator can make: whether
	 * a cookie the scan saw in the admin's browser also reaches visitors.
	 *
	 * Structural WordPress cookies are dropped here rather than stored and
	 * refused later. An offer that cannot be accepted is worse than no offer:
	 * it invites a decision and then overrules it.
	 *
	 * @param array[] $rows Set-aside observation rows.
	 * @return void
	 */
	public function remember_set_aside_cookies( $rows ) {
		$kept = array();
		foreach ( (array) $rows as $row ) {
			if ( ! is_array( $row ) || empty( $row['name'] ) ) {
				continue;
			}
			$name = sanitize_text_field( (string) $row['name'] );
			if ( '' === $name || isset( $kept[ $name ] ) ) {
				continue;
			}
			if ( class_exists( '\FazCookie\Frontend\Frontend' )
				&& \FazCookie\Frontend\Frontend::internal_cookie_is_structural( $name ) ) {
				continue;
			}
			$kept[ $name ] = array(
				'name'     => $name,
				'domain'   => isset( $row['domain'] ) ? sanitize_text_field( (string) $row['domain'] ) : '',
				'duration' => isset( $row['duration'] ) ? sanitize_text_field( (string) $row['duration'] ) : 'session',
				'source'   => isset( $row['source'] ) ? sanitize_text_field( (string) $row['source'] ) : '',
			);
			if ( count( $kept ) >= self::SET_ASIDE_LIMIT ) {
				break;
			}
		}
		if ( empty( $kept ) ) {
			delete_option( self::SET_ASIDE_OPTION );
			return;
		}
		update_option( self::SET_ASIDE_OPTION, array_values( $kept ), false );
	}

	/**
	 * The set-aside rows still awaiting a decision, sanitized for REST/UI use.
	 *
	 * Each row carries `suppressed`: true when declaring it would additionally
	 * have to lift the name-based display guard. The UI needs that to say what
	 * the button will actually do, because for those names "declare" means two
	 * things at once and the administrator should be told which.
	 *
	 * @return array[]
	 */
	public function set_aside_cookies() {
		$stored = get_option( self::SET_ASIDE_OPTION, array() );
		$out    = array();
		foreach ( (array) $stored as $row ) {
			if ( ! is_array( $row ) || empty( $row['name'] ) ) {
				continue;
			}
			$name = sanitize_text_field( (string) $row['name'] );
			if ( '' === $name ) {
				continue;
			}
			$suppressed = class_exists( '\FazCookie\Frontend\Frontend' )
				&& \FazCookie\Frontend\Frontend::is_wp_internal_cookie( $name );
			$out[] = array(
				'name'       => $name,
				'domain'     => isset( $row['domain'] ) ? sanitize_text_field( (string) $row['domain'] ) : '',
				'duration'   => isset( $row['duration'] ) ? sanitize_text_field( (string) $row['duration'] ) : 'session',
				'suppressed' => (bool) $suppressed,
			);
		}
		return $out;
	}

	/**
	 * Promote one set-aside observation into the declaration.
	 *
	 * Two things have to happen together, and doing only the first is the trap
	 * this method exists to avoid. Writing the catalogue row is not enough for
	 * a name the display guard hides: `_lscache_vary` — the cookie the issue is
	 * actually about — is on Frontend::is_wp_internal_cookie()'s exact list, so
	 * a row declared without lifting that guard would be stored, reported as
	 * declared, and shown to nobody.
	 *
	 * What is NOT lifted is the shredder. is_always_allowed_cookie_name() still
	 * consults the unmodified is_wp_internal_cookie(), so a declared cache-vary
	 * cookie is described to visitors and still never deleted. Declaring adds
	 * transparency and can never arm a deletion.
	 *
	 * @param string $name Cookie name to declare.
	 * @return array{status:string,name:string}
	 */
	public function declare_set_aside_cookie( $name ) {
		$name = sanitize_text_field( (string) $name );
		if ( '' === $name ) {
			return array( 'status' => 'invalid', 'name' => '' );
		}
		if ( class_exists( '\FazCookie\Frontend\Frontend' )
			&& \FazCookie\Frontend\Frontend::internal_cookie_is_structural( $name ) ) {
			// Unreachable through the UI — remember_set_aside_cookies() never
			// offers these — but the route is addressable directly, and the
			// refusal belongs where the write is, not only where the list is.
			return array( 'status' => 'structural', 'name' => $name );
		}

		$stored    = (array) get_option( self::SET_ASIDE_OPTION, array() );
		$row       = null;
		$remaining = array();
		foreach ( $stored as $candidate ) {
			if ( is_array( $candidate ) && isset( $candidate['name'] ) && $name === (string) $candidate['name'] ) {
				$row = $candidate;
				continue;
			}
			$remaining[] = $candidate;
		}
		if ( null === $row ) {
			return array( 'status' => 'unknown', 'name' => $name );
		}

		$this->save_cookies(
			array(
				array(
					'name'       => $name,
					'domain'     => isset( $row['domain'] ) ? (string) $row['domain'] : '',
					'duration'   => isset( $row['duration'] ) ? (string) $row['duration'] : 'session',
					'category'   => 'uncategorized',
					'discovered' => false,
				),
			)
		);

		if ( class_exists( '\FazCookie\Frontend\Frontend' )
			&& \FazCookie\Frontend\Frontend::is_wp_internal_cookie( $name ) ) {
			$declared = (array) get_option( \FazCookie\Frontend\Frontend::DECLARED_INTERNAL_OPTION, array() );
			$declared = array_values( array_unique( array_merge( $declared, array( $name ) ) ) );
			update_option( \FazCookie\Frontend\Frontend::DECLARED_INTERNAL_OPTION, $declared, false );
			\FazCookie\Frontend\Frontend::flush_declared_internal_cache();
		}

		// This is a manual declaration, including when the catalogue already
		// contained the name. Old scan misses must no longer offer its deletion.
		$this->clear_scan_observations( array( $name ) );
		if ( class_exists( '\FazCookie\Admin\Modules\Cookie_Policy_Generator\Includes\Renderer' ) ) {
			\FazCookie\Admin\Modules\Cookie_Policy_Generator\Includes\Renderer::clear_cookie_declaration_cache();
		}
		// Purge after the visibility override is stored, even without an INSERT.
		do_action( 'faz_clear_cache' );

		if ( empty( $remaining ) ) {
			delete_option( self::SET_ASIDE_OPTION );
		} else {
			update_option( self::SET_ASIDE_OPTION, array_values( $remaining ), false );
		}
		return array( 'status' => 'declared', 'name' => $name );
	}

	/**
	 * The one canonical form of a cookie identity, shared by client and server.
	 *
	 * This MUST stay byte-identical to getStaleKey()/normalizeDomain() in
	 * admin/assets/js/pages/cookies.js: lowercase trimmed name, then lowercase
	 * domain with leading dots and any `:port` suffix removed. The tally used to
	 * be keyed on the raw name and the raw domain while the browser keyed on the
	 * normalized pair, and because cookie domains routinely carry a leading dot
	 * the two sets could never intersect. Wiring them together without this
	 * would have produced a stale bar that shows zero forever — inert, but
	 * looking wired, which is worse than an obviously dead field.
	 *
	 * Public rather than private because the cookies bulk-delete endpoint has to
	 * derive the same key to enforce the threshold on a scoped stale purge; one
	 * shared builder is the entire point.
	 *
	 * @param string $name   Cookie name.
	 * @param string $domain Cookie domain.
	 * @return string Canonical "name|domain" key, or '' for a nameless row.
	 */
	public static function canonical_key( $name, $domain ) {
		$name = self::canonical_name( $name );
		if ( '' === $name ) {
			return '';
		}
		$domain = strtolower( trim( (string) $domain ) );
		$domain = ltrim( $domain, '.' );
		$domain = preg_replace( '/:\d+$/', '', $domain );
		return $name . '|' . $domain;
	}

	/**
	 * Canonical form of a cookie name alone.
	 *
	 * @param string $name Cookie name.
	 * @return string
	 */
	public static function canonical_name( $name ) {
		return strtolower( trim( (string) $name ) );
	}

	/**
	 * Re-key a stored tally into canonical form.
	 *
	 * Applied on every read so tallies written before the canonicalization are
	 * carried across instead of orphaned. Dropping them would silently reset
	 * every site's counters and delay every deletion offer by two extra complete
	 * scans — the migration is the difference between a fix and a regression.
	 * Where two legacy keys collapse onto one canonical key the higher count
	 * wins: the entry has demonstrably been missed that many times.
	 *
	 * @param mixed $counts Stored option value.
	 * @return array<string,int>
	 */
	private static function canonical_missed_scan_counts( $counts ) {
		$canonical = array();
		foreach ( (array) $counts as $key => $count ) {
			$parts = explode( '|', (string) $key, 2 );
			$item  = self::canonical_key( $parts[0], isset( $parts[1] ) ? $parts[1] : '' );
			if ( '' === $item ) {
				continue;
			}
			$count = absint( $count );
			if ( ! isset( $canonical[ $item ] ) || $count > $canonical[ $item ] ) {
				$canonical[ $item ] = $count;
			}
		}
		return $canonical;
	}

	public function save_scan_result( $cookies, $pages_scanned, $scripts = array(), $metrics = array() ) {
		$logger = Scanner_Logger::get_instance();
		$logger->start( 'Browser scan import' );

		try {
			$logger->log( 'Received ' . count( $cookies ) . ' cookies, ' . count( $scripts ) . ' scripts from client' );
			$logger->log( 'Pages scanned: ' . $pages_scanned );

			// Deduplicate by name and kind (single pass, also used for merge
			// check). $seen: name => storage kinds seen under it.
			$unique = array();
			$seen   = array();
			foreach ( $cookies as $c ) {
				if ( ! is_array( $c ) || empty( $c['name'] ) ) {
					continue;
				}
				$name = self::observation_name( $c );
				$kind = self::normalize_storage_kind( isset( $c['storage'] ) ? $c['storage'] : '' );
				if ( isset( $seen[ $name ] ) && '' !== self::covering_kind( $seen[ $name ], $kind ) ) {
					continue;
				}
				$seen[ $name ][ $kind ] = true;
				$c['name']              = $name;
				$unique[]               = $c;
			}
			$logger->log( 'Deduplicating: ' . count( $unique ) . ' unique cookies from client data' );

			// Merge inferred cookies from script patterns. The client is not
			// authoritative about what counts as a "script": filter at this trust
			// boundary so a stale cached admin bundle — or any future writer of
			// the array — cannot feed a passive asset to the pattern matchers.
			$inferable = self::filter_inferable_script_urls( $scripts );
			$dropped   = count( $scripts ) - count( $inferable );
			if ( $dropped > 0 ) {
				$logger->log( 'Dropped ' . $dropped . ' non-code asset URL(s) before inference (images/CSS/fonts/media never set cookies)' );
			}
			if ( ! empty( $inferable ) ) {
				$logger->log( 'Script inference from ' . count( $inferable ) . ' scripts (Cookie_Database)...' );
				$inferred = Cookie_Database::lookup_scripts( $inferable );
				$logger->log( 'Cookie_Database::lookup_scripts returned ' . count( $inferred ) . ' inferred cookies' );
				foreach ( $inferred as $inf ) {
					if ( ! is_array( $inf ) || empty( $inf['name'] ) ) {
						continue;
					}
					$name = sanitize_text_field( $inf['name'] );
					if ( isset( $seen[ $name ] ) ) {
						$logger->log( '  Script-inferred cookie "' . $name . '" already seen, skipping' );
						continue;
					}
					$inf_cat = isset( $inf['category'] ) ? $inf['category'] : 'unknown';
					$logger->log( '  Script-inferred: "' . $name . '" → category=' . $inf_cat );
					$inf['name']             = $name;
					$seen[ $name ]['cookie'] = true;
					$unique[]                = $inf;
				}

				// Also infer cookies from Known Providers based on detected scripts.
				$logger->log( 'Script inference from Known Providers...' );
				$kp_inferred = $this->infer_cookies_from_scripts( $inferable );
				$logger->log( 'Known Providers returned ' . count( $kp_inferred ) . ' inferred cookies' );
				foreach ( $kp_inferred as $inf ) {
					$name = sanitize_text_field( $inf['name'] );
					if ( isset( $seen[ $name ] ) ) {
						$logger->log( '  KP-inferred cookie "' . $name . '" already seen, skipping' );
						continue;
					}
					$kp_cat = isset( $inf['category'] ) ? $inf['category'] : 'unknown';
					$logger->log( '  KP-inferred: "' . $name . '" → category=' . $kp_cat );
					$seen[ $name ]['cookie'] = true;
					$unique[]                = $inf;
				}
			}

			$total_cookies = count( $unique );
			$logger->log( 'Total unique cookies to save: ' . $total_cookies );
			$this->save_cookies( $unique );
			$cookie_names = array();
			foreach ( $unique as $item ) {
				if ( isset( $item['name'] ) && '' !== $item['name'] ) {
					$cookie_names[] = self::observation_name( $item );
				}
			}

			$scan_id = absint( get_option( 'faz_scan_counter', 0 ) ) + 1;
			update_option( 'faz_scan_counter', $scan_id, false );

			$this->update_info(
				array(
					'id'            => $scan_id,
					'status'        => 'completed',
					'type'          => 'browser',
					'date'          => current_time( 'mysql' ),
					'total_cookies' => $total_cookies,
					'pages_scanned' => $pages_scanned,
				)
			);

			$clean_metrics = $this->sanitize_scan_metrics( $metrics );

			// Store scan history entry.
			$history       = get_option( 'faz_scan_history', array() );
			$history_entry = array(
				'id'            => $scan_id,
				'status'        => 'completed',
				'type'          => 'browser',
				'date'          => current_time( 'mysql' ),
				'total_cookies' => $total_cookies,
				'pages_scanned' => $pages_scanned,
			);
			if ( ! empty( $clean_metrics ) ) {
				$history_entry['metrics'] = $clean_metrics;
			}
			$history[] = $history_entry;
			if ( count( $history ) > 50 ) {
				$history = array_slice( $history, -50 );
			}
			update_option( 'faz_scan_history', $history, false );

			$logger->log( 'Scan result: scan_id=' . $scan_id . ', total_cookies=' . $total_cookies . ', pages_scanned=' . $pages_scanned );

			return array(
				'scan_id'       => $scan_id,
				'total_cookies' => $total_cookies,
				'pages_scanned' => $pages_scanned,
				'cookie_names'  => array_values( array_unique( $cookie_names ) ),
			);
		} catch ( \Throwable $e ) {
			$this->record_scan_failure( 'browser', $e->getMessage(), $pages_scanned );
			throw $e;
		} finally {
			$logger->finish();
		}
	}

	/**
	 * Persist a failed scan result at an execution boundary.
	 *
	 * @param string $type          Scan type (local, browser, or httponly).
	 * @param string $message       Diagnostic failure message.
	 * @param int    $pages_scanned Number of pages completed before failure.
	 * @return array Failure record.
	 */
	public function record_scan_failure( $type, $message, $pages_scanned = 0 ) {
		$scan_id = absint( get_option( 'faz_scan_counter', 0 ) ) + 1;
		update_option( 'faz_scan_counter', $scan_id, false );

		$failure = array(
			'id'            => $scan_id,
			'status'        => 'failed',
			'type'          => sanitize_key( $type ),
			'date'          => current_time( 'mysql' ),
			'total_cookies' => 0,
			'pages_scanned' => absint( $pages_scanned ),
			'error'         => substr( sanitize_text_field( $message ), 0, 500 ),
		);
		$this->update_info( $failure );

		$history   = get_option( 'faz_scan_history', array() );
		$history   = is_array( $history ) ? $history : array();
		$history[] = $failure;
		if ( count( $history ) > 50 ) {
			$history = array_slice( $history, -50 );
		}
		update_option( 'faz_scan_history', $history, false );
		return $failure;
	}

	/**
	 * Map any input onto a known trigger ('load' / 'after_load'), or ''.
	 *
	 * Mirrors Cookie::normalize_trigger(). Kept here as well so the scanner's
	 * REST boundary does not depend on the cookie model being loaded.
	 *
	 * @param mixed $value Raw value.
	 * @return string
	 */
	public static function normalize_trigger( $value ) {
		$value = is_string( $value ) ? strtolower( trim( $value ) ) : '';
		return in_array( $value, array( 'load', 'after_load' ), true ) ? $value : '';
	}

	/**
	 * Map any input onto 'cookie', 'local' or 'session'. Mirrors
	 * Cookie::normalize_storage_kind().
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
		return in_array( $value, array( 'cookie', 'local', 'session' ), true ) ? $value : 'cookie';
	}

	/**
	 * A catalogue row's `meta` as an array, whether it arrives decoded or as JSON.
	 *
	 * @param object $row Row as Cookie_Controller::get_item_from_db() returns it.
	 * @return array
	 */
	private static function row_meta( $row ) {
		$meta = isset( $row->meta ) ? $row->meta : '';
		if ( is_string( $meta ) ) {
			$meta = json_decode( $meta, true );
		}
		return is_array( $meta ) ? $meta : array();
	}

	/**
	 * Storage kind of a catalogue row, read from its `meta`.
	 *
	 * @param object $row Row as Cookie_Controller::get_item_from_db() returns it.
	 * @return string 'cookie', 'local' or 'session'.
	 */
	private static function row_storage_kind( $row ) {
		$meta = self::row_meta( $row );
		return self::normalize_storage_kind( isset( $meta['storage'] ) ? $meta['storage'] : '' );
	}

	/**
	 * Name under which an observation is catalogued. A Web Storage key is not
	 * cleaned like a cookie name, see faz_sanitize_storage_key().
	 *
	 * @param array $item Observation with a `name` and, for a storage key, `storage`.
	 * @return string
	 */
	private static function observation_name( $item ) {
		$kind = self::normalize_storage_kind( isset( $item['storage'] ) ? $item['storage'] : '' );
		return 'cookie' === $kind ? sanitize_text_field( $item['name'] ) : faz_sanitize_storage_key( $item['name'] );
	}

	/**
	 * Which of the entries one name already has stands for an observation.
	 *
	 * localStorage and sessionStorage are separate places with their own
	 * lifetimes, so a key found in both is two entries. A cookie stands for a
	 * storage key of its name, and a name known only as storage gets no cookie
	 * entry: the cookie may be no more than a guess from a script URL.
	 *
	 * @param array  $entries Storage kind => anything, for one name.
	 * @param string $kind    Kind of the observation.
	 * @return string A key of $entries, or '' when the observation is new.
	 */
	private static function covering_kind( $entries, $kind ) {
		if ( isset( $entries[ $kind ] ) ) {
			return $kind;
		}
		if ( isset( $entries['cookie'] ) ) {
			return 'cookie';
		}
		return 'cookie' === $kind && $entries ? (string) key( $entries ) : '';
	}

	/**
	 * Most Web Storage keys one browser import may carry.
	 */
	const MAX_STORAGE_OBSERVATIONS = 500;

	/**
	 * Turn the browser engine's `storage` list into import rows.
	 *
	 * The client is not trusted about shape or volume: only local/session
	 * kinds survive, names are cut to the catalogue column (190), keys this
	 * plugin or wp-admin keep are dropped again (the engine filters them, a
	 * stale cached admin bundle might not), and the list is bounded. Durations
	 * are set here rather than taken from the client: a localStorage key has no
	 * expiry, a sessionStorage key ends with the tab.
	 *
	 * @param mixed $raw Decoded `storage` field of the import body.
	 * @return array[] Rows in save_scan_result()'s shape, with `storage`.
	 */
	public static function sanitize_storage_observations( $raw ) {
		$rows = array();
		if ( ! is_array( $raw ) ) {
			return $rows;
		}
		$seen = array();
		foreach ( $raw as $item ) {
			if ( count( $rows ) >= self::MAX_STORAGE_OBSERVATIONS ) {
				break;
			}
			if ( ! is_array( $item ) || empty( $item['name'] ) || ! is_scalar( $item['name'] ) ) {
				continue;
			}
			$kind = self::normalize_storage_kind( isset( $item['kind'] ) ? $item['kind'] : '' );
			if ( 'cookie' === $kind ) {
				continue;
			}
			// Characters, as the column counts them: a cut in the middle of a
			// multibyte character is a string the database refuses, and one
			// refused row fails the whole import. WordPress supplies mb_substr()
			// where the extension is missing.
			$name = mb_substr( faz_sanitize_storage_key( $item['name'] ), 0, 190, 'UTF-8' );
			if ( '' === $name || preg_match( '/^(?:faz[_-]|fazcookie|WP_DATA_USER_|wp-autosave-|wp-saving-post|wp-preferences|wp-notes-)/i', $name ) ) {
				continue;
			}
			if ( isset( $seen[ $kind . ':' . $name ] ) ) {
				continue;
			}
			$seen[ $kind . ':' . $name ] = true;
			$rows[] = array(
				'name'        => $name,
				'domain'      => isset( $item['domain'] ) && is_scalar( $item['domain'] ) ? sanitize_text_field( (string) $item['domain'] ) : '',
				'duration'    => 'local' === $kind ? 'persistent' : 'session',
				'description' => '',
				'category'    => 'uncategorized',
				'source'      => 'browser-storage',
				'storage'     => $kind,
				'trigger'     => isset( $item['trigger'] ) ? self::normalize_trigger( $item['trigger'] ) : '',
			);
		}
		return $rows;
	}

	/**
	 * Bring an existing row's scan trigger up to date, and nothing else.
	 *
	 * Existing rows are otherwise never touched by a scan (curated category,
	 * text and attributes win). The trigger is the exception because it is a
	 * fact about the latest observation: a row first seen only after the page
	 * had loaded that a later scan sees on load is a load-time item, and
	 * a row that predates the field gets one. It never moves the other way,
	 * and only when the observation is of the same kind (a localStorage key
	 * named like a cookie says nothing about the cookie). Not a review: the
	 * review stamp is left as it is.
	 *
	 * The row is the one read when the import started. It only decides whether
	 * a write is worth attempting; what is written is settled against the row as
	 * it is now, in Cookie_Controller::advance_scan_trigger().
	 *
	 * @param object|mixed $row         Existing DB row, or true for a row this batch created.
	 * @param array        $cookie_data Observation.
	 * @return void
	 */
	private function refresh_scan_trigger( $row, $cookie_data ) {
		if ( ! is_object( $row ) || ! isset( $row->cookie_id ) ) {
			return;
		}
		$trigger = isset( $cookie_data['trigger'] ) ? self::normalize_trigger( $cookie_data['trigger'] ) : '';
		if ( '' === $trigger ) {
			return;
		}
		$kind = isset( $cookie_data['storage'] ) ? self::normalize_storage_kind( $cookie_data['storage'] ) : 'cookie';
		if ( self::row_storage_kind( $row ) !== $kind ) {
			return;
		}
		$meta    = self::row_meta( $row );
		$current = self::normalize_trigger( isset( $meta['trigger'] ) ? $meta['trigger'] : '' );
		if ( $current === $trigger || 'load' === $current ) {
			return;
		}
		if ( false === Cookie_Controller::get_instance()->advance_scan_trigger( $row->cookie_id, $kind, $trigger ) ) {
			throw new \RuntimeException( 'FAZ: failed to record the scan trigger of cookie row ' . absint( $row->cookie_id ) . '.' );
		}
	}

	/**
	 * Save discovered cookies to the database using the Cookie model.
	 *
	 * @param array $cookies Cookie data arrays; discovered=false marks an explicit declaration.
	 * @return int Number of NEW cookie rows created (existing names are skipped,
	 *             except for promotion to manual; curated attributes are preserved).
	 */
	public function save_cookies( $cookies ) {
		$created = 0;
		$logger = Scanner_Logger::get_instance();

		$category_controller = Category_Controller::get_instance();
		$categories          = $category_controller->get_items();
		$category_map        = array();
		foreach ( $categories as $cat ) {
			$category_map[ $cat->slug ] = $cat->category_id;
		}

		$logger->log( 'Category map', $category_map );

		// Get existing cookies to avoid duplicates (hash map for O(1) lookup):
		// name => storage kind => row.
		$existing_cookies = Cookie_Controller::get_instance()->get_item_from_db();
		$existing_names   = array();
		if ( ! empty( $existing_cookies ) && is_array( $existing_cookies ) ) {
			foreach ( $existing_cookies as $ec ) {
				$existing_names[ $ec->name ][ self::row_storage_kind( $ec ) ] = $ec;
			}
		}

		$existing_list = array_keys( $existing_names );
		$logger->log( 'Existing cookies in DB: ' . count( $existing_list ), $existing_list );

		$default_lang = function_exists( 'faz_default_language' ) ? faz_default_language() : 'en';

		// Default fallback category for unknown cookies — prefer uncategorized.
		$default_cat_id = isset( $category_map['uncategorized'] )
			? $category_map['uncategorized']
			: ( isset( $category_map['necessary'] ) ? $category_map['necessary'] : 1 );

		// Bulk mode: one cache invalidation + one faz_after_create_cookie at
		// the end of the loop instead of per inserted cookie (each per-item
		// flush cost a wp_options LIKE scan and a full-table vendor re-check).
		\FazCookie\Includes\Base_Controller::suspend_cache_invalidation();
		try {
			foreach ( $cookies as $cookie_data ) {
				if ( ! is_array( $cookie_data ) || empty( $cookie_data['name'] ) ) {
					continue;
				}
				$cookie_data = wp_parse_args(
					$cookie_data,
					array(
						'description' => '',
						'duration'    => 'session',
						'domain'      => '',
						'category'    => '',
					)
				);
				$name        = self::observation_name( $cookie_data );
				// Where the browser keeps it. Only the browser pass knows; a row
				// without it is a cookie.
				$storage_kind  = self::normalize_storage_kind( isset( $cookie_data['storage'] ) ? $cookie_data['storage'] : '' );
				$existing_kind = isset( $existing_names[ $name ] ) ? self::covering_kind( $existing_names[ $name ], $storage_kind ) : '';

				$logger->log( 'Processing: "' . $name . '"' );

				if ( '' !== $existing_kind ) {
					$existing_row = $existing_names[ $name ][ $existing_kind ];
					// A deliberate declaration promotes an existing discovery without
					// overwriting its category, translations or measured attributes.
					if ( isset( $cookie_data['discovered'] ) && false === $cookie_data['discovered']
						&& ! empty( $existing_row->discovered ) ) {
						$declared_cookie = new Cookie( $existing_row );
						$declared_cookie->set_discovered( false );
						if ( false === Cookie_Controller::get_instance()->update_item( $declared_cookie ) ) {
							throw new \RuntimeException( 'FAZ: failed to persist declared cookie "' . $name . '".' );
						}
					}
					$this->refresh_scan_trigger( $existing_row, $cookie_data );
					$logger->log( '  SKIPPED: already exists in DB' );
					continue; // Don't overwrite existing cookies.
				}

				// When the scan saw it; '' is a moment that is not known.
				$trigger_value = isset( $cookie_data['trigger'] ) ? self::normalize_trigger( $cookie_data['trigger'] ) : '';
				// A cookie's lifetime is taken from the databases when the scan only
				// knows "session", which is also what it says when it cannot read
				// one. A storage key's lifetime is set by where it is kept, whatever
				// the cookie of the same name does.
				$fill_duration = 'cookie' === $storage_kind && ( empty( $cookie_data['duration'] ) || 'session' === $cookie_data['duration'] );

				// Try known cookies database first (handles WP admin cookies, etc.).
				$known = Cookie_Database::lookup( $name );
				if ( $known ) {
					$cat_slug = $known['category'];
					$logger->log( '  Cookie_Database lookup: FOUND → category=' . $known['category'] . ', description="' . substr( $known['description'], 0, 60 ) . '..."' );
					if ( ! empty( $known['description'] ) && empty( $cookie_data['description'] ) ) {
						$cookie_data['description'] = $known['description'];
					}
					if ( ! empty( $known['duration'] ) && $fill_duration ) {
						$cookie_data['duration'] = $known['duration'];
					}
				} else {
					$logger->log( '  Cookie_Database lookup: not found' );
					// Fallback 2: Known Providers cookie map.
					$provider_cat = $this->match_cookie_to_provider( $name );
					if ( $provider_cat ) {
						$cat_slug = $provider_cat;
						$logger->log( '  Known_Providers match: FOUND → category=' . $provider_cat );
						// Known Providers only gives category — try OCD for description/duration.
						if ( empty( $cookie_data['description'] ) || $fill_duration ) {
							$ocd_extra = Cookie_Definitions::get_instance()->lookup( $name );
							if ( $ocd_extra ) {
								$logger->log( '  OCD lookup (for description/duration): FOUND' );
								if ( ! empty( $ocd_extra['description'] ) && empty( $cookie_data['description'] ) ) {
									$cookie_data['description'] = $ocd_extra['description'];
								}
								if ( ! empty( $ocd_extra['duration'] ) && $fill_duration ) {
									$cookie_data['duration'] = $ocd_extra['duration'];
								}
							} else {
								$logger->log( '  OCD lookup (for description/duration): not found' );
							}
						}
					} else {
						$logger->log( '  Known_Providers match: not found' );
						// Fallback 3: Open Cookie Database (1400+ definitions).
						$ocd = Cookie_Definitions::get_instance()->lookup( $name );
						if ( $ocd ) {
							$cat_slug = ! empty( $ocd['category'] ) ? $ocd['category'] : 'uncategorized';
							$logger->log( '  OCD lookup: FOUND → category=' . $cat_slug . ', description="' . substr( isset( $ocd['description'] ) ? $ocd['description'] : '', 0, 60 ) . '..."' );
							if ( ! empty( $ocd['description'] ) && empty( $cookie_data['description'] ) ) {
								$cookie_data['description'] = $ocd['description'];
							}
							if ( ! empty( $ocd['duration'] ) && $fill_duration ) {
								$cookie_data['duration'] = $ocd['duration'];
							}
						} else {
							$cat_slug = isset( $cookie_data['category'] ) ? $cookie_data['category'] : 'uncategorized';
							$logger->log( '  OCD lookup: not found' );
							$logger->log( '  Using client-provided category: ' . $cat_slug );
						}
					}
				}
				$category_id = isset( $category_map[ $cat_slug ] ) ? $category_map[ $cat_slug ] : $default_cat_id;

				$logger->log( '  Final category: ' . $cat_slug . ' (id=' . $category_id . ')' );
				$logger->log( '  Description: "' . substr( $cookie_data['description'], 0, 80 ) . '"' );
				$logger->log( '  Duration: ' . $cookie_data['duration'] );

				$cookie = new Cookie();
				// Before the name, which is cleaned by the kind of the row.
				if ( 'cookie' !== $storage_kind || '' !== $trigger_value ) {
					$cookie->set_scan_provenance( $storage_kind, $trigger_value );
				}
				$cookie->set_name( $name );
				$cookie->set_slug( sanitize_title( $name ) );
				$cookie->set_description( array( $default_lang => sanitize_text_field( $cookie_data['description'] ) ) );
				$cookie->set_duration( array( $default_lang => sanitize_text_field( $cookie_data['duration'] ) ) );
				$cookie->set_domain( sanitize_text_field( $cookie_data['domain'] ) );
				$cookie->set_category( $category_id );
				$cookie->set_type( 1 );
				$cookie->set_discovered( ! isset( $cookie_data['discovered'] ) || false !== $cookie_data['discovered'] );

				$result = Cookie_Controller::get_instance()->create_item( $cookie );
				if ( false === $result ) {
					// Do not report or count a row the database rejected. Throwing also
					// drives the finally block, which restores invalidation and flushes
					// any rows that were inserted earlier in this batch.
					throw new \RuntimeException( 'FAZ: failed to persist scanned cookie "' . $name . '".' );
				}
				$logger->log( '  CREATED: "' . $name . '"' );
				$existing_names[ $name ][ $storage_kind ] = true;
				++$created;
			}
		} finally {
			\FazCookie\Includes\Base_Controller::resume_cache_invalidation();

			// The flush belongs in the finally too, not after it. Suspending
			// invalidation trades one purge per inserted row for a single purge
			// at the end; if create_item() throws mid-loop, the rows already
			// written stay in the database while the caches keep serving the
			// previous contents. Before bulk mode existed each insert invalidated
			// immediately, so a partial failure still left the caches coherent —
			// this restores that guarantee.
			Cookie_Controller::get_instance()->delete_cache();
			Category_Controller::get_instance()->delete_cache();
			if ( $created > 0 ) {
				do_action( 'faz_after_create_cookie' );
			}
		}

		return $created;
	}

	/**
	 * Extract embeddable provider URLs (<script src> / <iframe src>) from HTML.
	 *
	 * Feeds infer_cookies_from_scripts() so a provider present only as an embed
	 * (e.g. a blocked YouTube <iframe>) is detected even when it never sets a
	 * cookie on a block-first site — which is what surfaces its per-service
	 * toggle (#134/#146). Returns raw URLs (deduplication happens at the caller).
	 *
	 * @param string $html Raw page HTML.
	 * @return string[] Embed src URLs.
	 */
	private function extract_embed_urls( $html ) {
		if ( ! is_string( $html ) || '' === $html ) {
			return array();
		}
		$urls = array();
		if ( preg_match_all( '/<(?:script|iframe)\b[^>]*\b(?:src|data-src|data-litespeed-src|data-rocket-src|data-wpr-src|data-lazy-src)\s*=\s*(["\'])(.*?)\1/i', $html, $matches ) ) {
			foreach ( $matches[2] as $url ) {
				$url = trim( html_entity_decode( $url, ENT_QUOTES ) );
				if ( '' !== $url ) {
					$urls[] = $url;
				}
			}
		}
		return $urls;
	}

	/**
	 * Drop passive asset URLs before provider-pattern inference.
	 *
	 * Both matchers (Cookie_Database::lookup_scripts and
	 * infer_cookies_from_scripts) do an unanchored substring match of provider
	 * patterns against the whole URL, and whatever they return is written to the
	 * catalogue — which is the FIRST authority for a cookie's category, drives
	 * server-side cookie deletion, and is shown to visitors as a cookie this site
	 * sets. Provider patterns include image CDNs (ytimg.com, i.vimeocdn.com,
	 * snap.licdn.com) and short tokens that occur in ordinary paths, so an image
	 * or stylesheet URL reaching the matchers fabricates declarations: an
	 * i.ytimg.com thumbnail yields YSC/VISITOR_INFO1_LIVE/LOGIN_INFO even on a
	 * page that only renders a privacy facade.
	 *
	 * The guard lives here, on the URLs, rather than inside the matchers,
	 * because the patterns cannot be anchored without losing real detections.
	 * Roughly a quarter of the shipped patterns are bare tokens, script
	 * filenames and inline-code signatures ("yotuwp", "gtag(", "matomo.js")
	 * that exist precisely to catch SELF-HOSTED trackers, where the provider's
	 * host never appears in the URL at all; host-anchoring the lists deletes
	 * those. Under-declaration is the dangerous direction, so the shape of the
	 * URL is filtered instead of the shape of the pattern, at every point where
	 * a match is allowed to MINT a cookie declaration.
	 *
	 * (The frontend blocker does not consume these matchers unanchored: it runs
	 * its own boundary-checked matcher — Frontend::has_provider_boundary(),
	 * mirrored in frontend/js/script.js — so nothing here constrains it.)
	 *
	 * Static because both scanner entry points need it: the browser-scan import
	 * on this class, and the server-scan REST route in the scanner Api.
	 *
	 * @param array $scripts Candidate script URLs.
	 * @return array Only the URLs that can execute or beacon.
	 */
	public static function filter_inferable_script_urls( $scripts ) {
		if ( ! is_array( $scripts ) || empty( $scripts ) ) {
			return array();
		}

		$filtered = array();
		foreach ( $scripts as $url ) {
			if ( ! is_string( $url ) || '' === trim( $url ) ) {
				continue;
			}
			$path = wp_parse_url( $url, PHP_URL_PATH );
			if ( ! is_string( $path ) || '' === $path ) {
				// No path component (e.g. "https://pixel.example.com") — an
				// extension-less endpoint, which is exactly the tracking-pixel
				// shape that must stay importable.
				$filtered[] = $url;
				continue;
			}
			// Mirrors NON_CODE_ASSET_PATH in admin/assets/js/modules/scan-engine.js.
			if ( preg_match( '/\.(?:png|jpe?g|gif|webp|avif|bmp|ico|cur|svgz?|tiff?|heic|heif|css|less|sass|scss|woff2?|ttf|otf|eot|mp4|m4v|mov|avi|mkv|webm|ogv|mp3|m4a|wav|flac|aac|oga|ogg|opus|vtt|srt|pdf|zip|gz|tgz|bz2|xz|rar|7z|map)$/i', $path ) ) {
				continue;
			}
			$filtered[] = $url;
		}

		return $filtered;
	}

	/**
	 * Infer cookies from detected scripts using Known Providers.
	 *
	 * When a script URL matches a Known Provider, return that provider's
	 * cookie names so they can be pre-registered in the database.
	 *
	 * @param array $scripts Array of script URL strings.
	 * @return array Array of cookie data arrays.
	 */
	private function infer_cookies_from_scripts( $scripts ) {
		$all      = \FazCookie\Includes\Known_Providers::get_all();
		$inferred = array();
		$seen     = array();

		foreach ( $scripts as $script_url ) {
			if ( ! is_string( $script_url ) ) {
				continue;
			}
			foreach ( $all as $service ) {
				if ( empty( $service['cookies'] ) ) {
					continue;
				}
				$matched = false;
				foreach ( $service['patterns'] as $pattern ) {
					if ( false !== stripos( $script_url, $pattern ) ) {
						$matched = true;
						break;
					}
				}
				if ( ! $matched ) {
					continue;
				}
				foreach ( $service['cookies'] as $cookie_name ) {
					// Skip wildcard-only patterns for inference.
					if ( false !== strpos( $cookie_name, '*' ) ) {
						continue;
					}
					if ( isset( $seen[ $cookie_name ] ) ) {
						continue;
					}
					$seen[ $cookie_name ] = true;
					$inferred[] = array(
						'name'        => $cookie_name,
						'category'    => $service['category'],
						'description' => sprintf( 'Set by %s', $service['label'] ),
						'domain'      => '',
						'duration'    => '',
					);
				}
			}
		}
		return $inferred;
	}

	/**
	 * Match a cookie name against Known Providers' cookie map.
	 *
	 * Supports exact match and wildcard patterns (e.g. '_ga_*').
	 *
	 * @param string $name Cookie name.
	 * @return string|false Category slug or false.
	 */
	private function match_cookie_to_provider( $name ) {
		$cookie_map = \FazCookie\Includes\Known_Providers::get_cookie_map();
		foreach ( $cookie_map as $pattern => $category ) {
			if ( $pattern === $name ) {
				return $category;
			}
			// Wildcard: '_ga_*' matches '_ga_ABC123'.
			if ( false !== strpos( $pattern, '*' ) ) {
				$regex = '/^' . str_replace( '\\*', '.*', preg_quote( $pattern, '/' ) ) . '$/';
				if ( preg_match( $regex, $name ) ) {
					return $category;
				}
			}
		}
		return false;
	}

	/**
	 * Sanitize client-side scan metrics for safe storage.
	 *
	 * @param array $metrics Raw metrics from the client.
	 * @return array Sanitized metrics, or empty array if input is empty.
	 */
	private function sanitize_scan_metrics( $metrics ) {
		if ( empty( $metrics ) || ! is_array( $metrics ) ) {
			return array();
		}

		$int_keys = array( 'discoverMs', 'scanMs', 'importMs', 'urlsDiscovered', 'cookiesFound', 'scriptsFound', 'pagesScanned' );
		$clean    = array();
		foreach ( $int_keys as $key ) {
			$clean[ $key ] = isset( $metrics[ $key ] ) ? absint( $metrics[ $key ] ) : 0;
		}
		$clean['earlyStopReason'] = isset( $metrics['earlyStopReason'] ) ? sanitize_text_field( $metrics['earlyStopReason'] ) : '';
		$clean['incremental']     = ! empty( $metrics['incremental'] );

		return $clean;
	}

	/**
	 * Get the last scan info.
	 *
	 * @return array
	 */
	public function get_info() {
		if ( ! $this->last_scan_info ) {
			$data = get_option( 'faz_scan_details', self::$default );
			$data = wp_parse_args( $data, self::$default );

			$formatted = '';
			if ( ! empty( $data['date'] ) ) {
				$timestamp = strtotime( sanitize_text_field( $data['date'] ) );
				$formatted = $timestamp ? gmdate( 'd F Y H:i:s', $timestamp ) : '';
			}

			$this->last_scan_info = array(
				'id'            => absint( $data['id'] ),
				'status'        => sanitize_text_field( $data['status'] ),
				'type'          => sanitize_text_field( $data['type'] ),
				'date'          => sanitize_text_field( $formatted ),
				'total_cookies' => absint( $data['total_cookies'] ),
				'pages_scanned' => absint( $data['pages_scanned'] ),
			);
		}
		return $this->last_scan_info;
	}

	/**
	 * Update the last scan info in the options table.
	 *
	 * @param array $data Scan data.
	 * @return void
	 */
	public function update_info( $data = array() ) {
		$scan_data = get_option( 'faz_scan_details', self::$default );
		$scan_data = wp_parse_args( $scan_data, self::$default );
		$data      = wp_parse_args( $data, $scan_data );

		$sanitized = array(
			'id'            => absint( $data['id'] ),
			'status'        => sanitize_text_field( $data['status'] ),
			'type'          => sanitize_text_field( $data['type'] ),
			'date'          => sanitize_text_field( $data['date'] ),
			'total_cookies' => absint( $data['total_cookies'] ),
			// Rows actually added by the last scan — run_scan() passes it and
			// scans/info surfaces it; without this whitelist entry the value
			// was silently dropped before update_option.
			'new_cookies'   => absint( $data['new_cookies'] ),
			'pages_scanned' => absint( $data['pages_scanned'] ),
		);

		update_option( 'faz_scan_details', $sanitized, false );
		$this->last_scan_info = null; // Reset cached info.
	}

	/**
	 * Generate a fingerprint of the site's content state.
	 *
	 * Used for incremental scanning — if the fingerprint hasn't changed,
	 * only priority URLs (home + recently modified) need re-scanning.
	 *
	 * @param int $max The max_pages parameter for context.
	 * @return string MD5 fingerprint.
	 */
	public function get_scan_fingerprint( $max ) {
		global $wpdb;

		$post_types = get_post_types( array( 'public' => true ), 'names' );
		if ( empty( $post_types ) ) {
			return ''; // Unknown state — forces full scan.
		}

		$post_types_values = array_values( $post_types );
		$placeholders      = implode( ',', array_fill( 0, count( $post_types_values ), '%s' ) );

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare,PluginCheck.Security.DirectDB.UnescapedDBParameter -- {$wpdb->posts} is the WP-core posts table; {$placeholders} is a server-built string of "%s,%s,..." matching count($post_types_values), all bound by prepare(). Scanner fingerprint must reflect live post state, so caching defeats its purpose.
		$row = $wpdb->get_row(
			$wpdb->prepare(
				"SELECT COUNT(*) as cnt, MAX(post_modified_gmt) as latest FROM {$wpdb->posts} WHERE post_status = 'publish' AND post_type IN ({$placeholders})", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare
				$post_types_values
			)
		);

		if ( null === $row || ! empty( $wpdb->last_error ) ) {
			return ''; // DB error — forces full scan.
		}

		// Include taxonomy state so archive page changes also invalidate the fingerprint.
		// Uses term slugs (not just counts) to detect renames/slug changes.
		$tax_part = '';
		$taxonomies = get_taxonomies( array( 'public' => true ), 'names' );
		if ( ! empty( $taxonomies ) ) {
			$tax_entries = array();
			foreach ( $taxonomies as $tax ) {
				$terms = get_terms( array( 'taxonomy' => $tax, 'hide_empty' => true, 'fields' => 'slugs' ) );
				if ( is_wp_error( $terms ) ) {
					$terms = array();
				}
				sort( $terms );
				$tax_entries[] = $tax . ':' . count( $terms ) . ':' . implode( '|', $terms );
			}
			sort( $tax_entries );
			$tax_part = implode( ',', $tax_entries );
		}

		return md5( $row->cnt . '|' . $row->latest . '|' . $max . '|' . $tax_part );
	}

	/**
	 * Get priority URLs for incremental scanning.
	 *
	 * Returns homepage + posts modified in the last 7 days.
	 *
	 * @param int $max Maximum URLs to return.
	 * @return array List of URLs.
	 */
	public function get_priority_urls( $max ) {
		$max = absint( $max );
		if ( $max < 1 ) {
			return array();
		}

		$home  = $this->normalize_url( home_url( '/' ) );
		$pages = array( $home );
		$seen  = array( $home => true );

		$post_types = get_post_types( array( 'public' => true ), 'names' );
		$recent     = get_posts(
			array(
				'post_type'              => array_values( $post_types ),
				'post_status'            => 'publish',
				'posts_per_page'         => max( 0, $max - 1 ),
				'orderby'                => 'modified',
				'order'                  => 'DESC',
				'fields'                 => 'ids',
				'no_found_rows'          => true,
				'update_post_meta_cache' => false,
				'update_post_term_cache' => false,
				'date_query'             => array(
					array(
						'column' => 'post_modified_gmt',
						'after'  => '7 days ago',
					),
				),
			)
		);

		$this->collect_post_urls( $recent, $pages, $seen, $max );

		return array_slice( $pages, 0, $max );
	}

	/**
	 * Discover WooCommerce-specific URLs that are likely to load
	 * tracking pixels, payment SDKs, and analytics cookies.
	 *
	 * These URLs are returned as "priority" so the scanner does not
	 * skip them via early stop — they often set unique cookies that
	 * generic pages never trigger.
	 *
	 * @return array List of normalized WooCommerce URLs.
	 */
	public function discover_woocommerce_urls() {
		if ( ! class_exists( 'WooCommerce' ) ) {
			return array();
		}

		$wc_urls = array();
		$seen    = array();

		// Shop page — loads analytics, pixel tracking.
		$shop_id = wc_get_page_id( 'shop' );
		if ( $shop_id > 0 ) {
			$url = get_permalink( $shop_id );
			if ( $url ) {
				$normalized = $this->normalize_url( $url );
				if ( ! isset( $seen[ $normalized ] ) ) {
					$seen[ $normalized ] = true;
					$wc_urls[]           = $normalized;
				}
			}
		}

		// First published product — loads retargeting pixels (FB, TikTok).
		$products = get_posts(
			array(
				'post_type'              => 'product',
				'post_status'            => 'publish',
				'numberposts'            => 1,
				'fields'                 => 'ids',
				'no_found_rows'          => true,
				'update_post_meta_cache' => false,
				'update_post_term_cache' => false,
			)
		);
		if ( ! empty( $products ) ) {
			$url = get_permalink( $products[0] );
			if ( $url ) {
				$normalized = $this->normalize_url( $url );
				if ( ! isset( $seen[ $normalized ] ) ) {
					$seen[ $normalized ] = true;
					$wc_urls[]           = $normalized;
				}
			}
		}

		// Cart page — loads payment SDKs (even when empty).
		$cart_id = wc_get_page_id( 'cart' );
		if ( $cart_id > 0 ) {
			$url = get_permalink( $cart_id );
			if ( $url ) {
				$normalized = $this->normalize_url( $url );
				if ( ! isset( $seen[ $normalized ] ) ) {
					$seen[ $normalized ] = true;
					$wc_urls[]           = $normalized;
				}
			}
		}

		// Checkout page — loads full payment gateways (PayPal, Stripe).
		$checkout_id = wc_get_page_id( 'checkout' );
		if ( $checkout_id > 0 ) {
			$url = get_permalink( $checkout_id );
			if ( $url ) {
				$normalized = $this->normalize_url( $url );
				if ( ! isset( $seen[ $normalized ] ) ) {
					$seen[ $normalized ] = true;
					$wc_urls[]           = $normalized;
				}
			}
		}

		// My Account page — loads reCAPTCHA, login tracking.
		$account_id = wc_get_page_id( 'myaccount' );
		if ( $account_id > 0 ) {
			$url = get_permalink( $account_id );
			if ( $url ) {
				$normalized = $this->normalize_url( $url );
				if ( ! isset( $seen[ $normalized ] ) ) {
					$seen[ $normalized ] = true;
					$wc_urls[]           = $normalized;
				}
			}
		}

		return array_values( $wc_urls );
	}

	/**
	 * Load scanner configs into WordPress localization function.
	 *
	 * @return array
	 */
	public function load_scanner_config() {
		return $this->get_info();
	}
}
