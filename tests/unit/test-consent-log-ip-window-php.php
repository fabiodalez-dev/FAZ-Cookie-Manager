<?php
/**
 * A withdrawal seconds after an acceptance must survive the per-IP window too.
 *
 * The consent endpoint has two throttles: one per IP (10 s) and one per
 * consent_id (300 s). A status change bypassed the second — the register must
 * record the visitor's latest choice, not the first one — but the first ran
 * before it, unconditionally, and the handler returned `{throttled:true}` with
 * an HTTP 200 the fire-and-forget beacon never reads. So "accept by mistake,
 * open the preference centre, reject seconds later" — the very case the bypass
 * was written for — was dropped whenever the two clicks were within 10 s of
 * each other, and the surviving row said "accepted" for a visitor who had
 * withdrawn. The compliance suite's own TF14 performs that sequence in ~4 s.
 *
 * These cases drive the REAL handle_rest_consent() against doubles for the
 * WordPress surface it touches, with a fake clock on the throttle store, and
 * pin the narrow rule that fixes it: the IP gate yields only to a decision from
 * the SAME consent_id that the log already knows (a previous row exists) and
 * whose allowlisted status differs from that row's. Everything else the IP gate
 * refused before, it still refuses — a different consent_id from the same
 * address inside 10 s stays throttled (the ipBucketOnly E2E case), a replay of
 * the same status stays throttled, and sustained alternation is bounded by the
 * chg1/chgn caps.
 *
 * Run: php tests/unit/test-consent-log-ip-window-php.php
 *
 * @package FazCookie\Tests\Unit
 */

namespace FazCookie\Admin\Modules\Consentlogs\Includes {
	/**
	 * Stand-in for the controller: an in-memory log, newest row per id, and the
	 * write the handler performs when nothing refuses the request.
	 */
	class Controller {
		public static $rows     = array();
		private static $instance = null;
		public static function get_instance() {
			if ( null === self::$instance ) {
				self::$instance = new self();
			}
			return self::$instance;
		}
		public function get_log_by_consent_id( $consent_id ) {
			$best = null;
			foreach ( self::$rows as $row ) {
				if ( $row['consent_id'] === $consent_id ) {
					$best = $row;
				}
			}
			return $best;
		}
		/** The address hash a row written now would carry (log_consent() below stores it). */
		public function current_ip_hash() {
			return md5( 'ip|' . $GLOBALS['faz_client_ip'] );
		}
		/** Stands for the real one, pinned in test-consentlog-ck-key-encoding-php.php. */
		public function stored_decisions( $categories ) {
			$clean = array();
			foreach ( $categories as $key => $value ) {
				$key = (string) $key;
				if ( 0 === strpos( $key, 'ck.' ) ) {
					$key = preg_replace_callback( '/[^\x21-\x7E]+/', static function ( $run ) { return rawurlencode( $run[0] ); }, $key );
				}
				if ( count( $clean ) < 200 && in_array( $value, array( 'yes', 'no' ), true ) && preg_match( '/^[\x21-\x7E]+$/', $key ) ) {
					$clean[ $key ] = $value;
				}
			}
			return $clean;
		}
		public function log_consent( $data ) {
			$stored = $this->stored_decisions( is_array( $data['categories'] ) ? $data['categories'] : array() );
			$row = array(
				'ip_hash'    => $this->current_ip_hash(),
				'created_at' => gmdate( 'Y-m-d H:i:s', FAZ_TEST_EPOCH + $GLOBALS['faz_fake_now'] ),
				'log_id'     => count( self::$rows ) + 1,
				'consent_id' => (string) $data['consent_id'],
				'status'     => (string) $data['status'],
				'categories' => $stored,
				'at'         => $GLOBALS['faz_fake_now'],
				// Kept as handed over (or absent): the jurisdiction-bootstrap
				// verdict the controller reads to tell shell from live payload.
				'geo_bootstrap' => array_key_exists( 'geo_bootstrap', $data ) ? $data['geo_bootstrap'] : null,
			);
			self::$rows[] = $row;
			return $row;
		}
	}
}

namespace {
	if ( ! defined( 'ABSPATH' ) ) {
		define( 'ABSPATH', __DIR__ . '/' );
	}
	foreach ( array( 'HOUR_IN_SECONDS' => 3600, 'DAY_IN_SECONDS' => 86400, 'WEEK_IN_SECONDS' => 604800, 'MINUTE_IN_SECONDS' => 60 ) as $faz_const => $faz_value ) {
		if ( ! defined( $faz_const ) ) {
			define( $faz_const, $faz_value );
		}
	}
	// The refusal tally writes one line to the error log per hour; keep the
	// runner's output to its own assertions.
	ini_set( 'error_log', sys_get_temp_dir() . '/faz-consent-ip-window-test.log' );

	define( 'FAZ_TEST_EPOCH', 1760000000 );
	$GLOBALS['faz_fake_now']   = 0;
	$GLOBALS['faz_client_ip']  = '203.0.113.7';
	$GLOBALS['faz_throttles']  = array();
	// Consent logging on: the endpoint records nothing while it is off.
	$GLOBALS['faz_options']    = array( 'faz_settings' => array( 'consent_logs' => array( 'status' => true ) ) );
	$GLOBALS['faz_transients'] = array();

	/**
	 * The shipped faz_throttle_request(), modelled: keyed on prefix + the
	 * client address, armed on the first call, closed while the TTL has not
	 * elapsed. WordPress transients expire when `$timeout < time()`, so a 10 s
	 * window set at t=0 is still CLOSED at t=10 and opens at t=11; the model
	 * keeps that boundary so an advance of exactly the TTL cannot pass here
	 * while the real endpoint still refuses.
	 */
	function faz_throttle_request( $prefix = 'faz_throttle', $ttl = 1 ) {
		$key = $prefix . '_' . md5( $GLOBALS['faz_client_ip'] );
		$now = $GLOBALS['faz_fake_now'];
		if ( isset( $GLOBALS['faz_throttles'][ $key ] ) && $GLOBALS['faz_throttles'][ $key ] >= $now ) {
			return true;
		}
		$GLOBALS['faz_throttles'][ $key ] = $now + (int) $ttl;
		return false;
	}
	// The address the real helpers would resolve, and the clock log_consent()
	// stamps rows with: both follow the fake ones above.
	function faz_resolve_client_ip() { return $GLOBALS['faz_client_ip']; }
	function faz_ip_cache_key( $ip ) { return md5( (string) $ip ); }
	function current_time( $type, $gmt = 0 ) { return gmdate( 'Y-m-d H:i:s', FAZ_TEST_EPOCH + $GLOBALS['faz_fake_now'] ); }
	function faz_advance( $seconds ) {
		$GLOBALS['faz_fake_now'] += (int) $seconds;
	}
	function faz_reset() {
		$GLOBALS['faz_fake_now']   = 0;
		$GLOBALS['faz_throttles']  = array();
		$GLOBALS['faz_transients'] = array();
		\FazCookie\Admin\Modules\Consentlogs\Includes\Controller::$rows = array();
	}

	// WordPress doubles, one line each: the body is its own description.
	function wp_hash( $data, $scheme = 'auth' ) { return hash_hmac( 'md5', (string) $data, 'unit-salt' ); }
	function apply_filters( $hook, $value ) { return $value; }
	function get_option( $name, $default = false ) { return array_key_exists( $name, $GLOBALS['faz_options'] ) ? $GLOBALS['faz_options'][ $name ] : $default; }
	function update_option( $name, $value, $autoload = null ) { $GLOBALS['faz_options'][ $name ] = $value; return true; }
	function get_transient( $name ) { return array_key_exists( $name, $GLOBALS['faz_transients'] ) ? $GLOBALS['faz_transients'][ $name ] : false; }
	function set_transient( $name, $value, $ttl = 0 ) { $GLOBALS['faz_transients'][ $name ] = $value; return true; }
	function sanitize_key( $key ) { return strtolower( preg_replace( '/[^a-z0-9_-]/i', '', (string) $key ) ); }
	function sanitize_text_field( $value ) { return trim( preg_replace( '/[\x00-\x1F\x7F]/', '', strip_tags( (string) $value ) ) ); }
	function wp_unslash( $value ) { return is_string( $value ) ? stripslashes( $value ) : $value; }
	function home_url( $path = '' ) { return 'https://example.test' . $path; }
	function wp_parse_url( $url ) { return parse_url( (string) $url ); }
	function esc_url_raw( $url ) { return (string) $url; }
	function __( $text, $domain = 'default' ) { return (string) $text; } // phpcs:ignore
	function rest_ensure_response( $response ) { return $response; }

	/** The two REST types the handler returns or reads. */
	class WP_Error {
		public $code;
		public function __construct( $code = '', $message = '', $data = '' ) { $this->code = $code; }
		public function get_error_code() { return $this->code; }
	}
	class WP_REST_Request {
		private $params;
		public function __construct( array $params ) { $this->params = $params; }
		public function get_param( $key ) { return array_key_exists( $key, $this->params ) ? $this->params[ $key ] : null; }
	}

	// The same-origin gate lives in includes/class-utils.php
	// (faz_is_same_origin_request()); the doubles above win over its
	// function_exists()-guarded copies.
	require_once dirname( __DIR__, 2 ) . '/includes/class-utils.php';
	require_once dirname( __DIR__, 2 ) . '/frontend/modules/consent-logger/class-consent-logger.php';

	use FazCookie\Frontend\Modules\Consent_Logger\Consent_Logger;
	use FazCookie\Admin\Modules\Consentlogs\Includes\Controller;

	$passed = 0;
	$failed = 0;
	function ipw_check( $actual, $label ) {
		global $passed, $failed;
		if ( $actual ) { $passed++; echo "  [PASS] {$label}\n"; }
		else { $failed++; echo "  [FAIL] {$label}\n"; }
	}

	$logger = ( new \ReflectionClass( Consent_Logger::class ) )->newInstanceWithoutConstructor();
	$_SERVER['HTTP_SEC_FETCH_SITE'] = 'same-origin';

	/**
	 * POST one consent decision as the inline beacon would, from the current
	 * client address, at the current fake instant.
	 *
	 * @return string 'logged', 'throttled', or the WP_Error code.
	 */
	$post = function ( $consent_id, $status, array $categories = array( 'analytics' => 'yes' ), array $extra = array() ) use ( $logger ) {
		$request = new WP_REST_Request( array_merge( array(
			'token'      => Consent_Logger::current_token(),
			'consent_id' => $consent_id,
			'status'     => $status,
			'categories' => $categories,
			'url'        => 'https://example.test/',
		), $extra ) );
		$result = $logger->handle_rest_consent( $request );
		if ( $result instanceof WP_Error ) {
			return $result->get_error_code();
		}
		if ( is_array( $result ) && ! empty( $result['throttled'] ) ) {
			return 'throttled';
		}
		return 'logged';
	};
	$newest_status = function ( $consent_id ) {
		$row = Controller::get_instance()->get_log_by_consent_id( $consent_id );
		return is_array( $row ) ? $row['status'] : '';
	};

	$id = 'a0cwUGdtRzFHbllmRVJJMmx5clIwS3AwT0g5QXhtTFY';

	echo "\n== The per-IP window must not drop a same-visitor correction ==\n";

	// 1. The reported sequence, at TF14's pace: accept, then reject 6 s later
	//    from the same browser — same consent_id, same address, no transient
	//    cleared in between.
	faz_reset();
	ipw_check( 'logged' === $post( $id, 'accepted' ), 'the acceptance at t=0 is logged' );
	faz_advance( 6 );
	ipw_check( 'logged' === $post( $id, 'rejected' ), 'the withdrawal at t=6 from the same address is logged, not throttled' );
	ipw_check( 'rejected' === $newest_status( $id ), 'and the newest row for the visitor now says "rejected", not "accepted"' );

	// 2. The same for a partial save (accept, then Customize -> Save).
	faz_reset();
	$post( $id, 'accepted' );
	faz_advance( 4 );
	ipw_check( 'logged' === $post( $id, 'partial', array( 'analytics' => 'no', 'marketing' => 'no' ) ), 'accept then a partial save 4 s later is logged' );
	ipw_check( 'partial' === $newest_status( $id ), 'and the register carries the partial decision' );

	// 2b. Accept All under GPC, then "Turn them on anyway" in the notice, seconds
	//     later. With a category that needs its own opt-in both are "partial".
	$held     = array( 'necessary' => 'yes', 'analytics' => 'no', 'marketing' => 'no', 'profiling' => 'no' );
	$override = array( 'marketing' => 'yes', 'meta.gpc_override' => 'yes' ) + $held;
	faz_reset();
	$post( $id, 'partial', $held );
	faz_advance( 4 );
	ipw_check( 'logged' === $post( $id, 'partial', $override ), 'turning on what GPC closes 4 s after Accept All is logged' );
	$row = Controller::get_instance()->get_log_by_consent_id( $id );
	ipw_check( isset( $row['categories']['meta.gpc_override'] ) && 'yes' === $row['categories']['marketing'], 'and the register says so' );
	faz_advance( 4 );
	ipw_check( 'throttled' === $post( $id, 'partial', $override ), 'its replay is throttled' );
	ipw_check( 'throttled' === $post( 'another-visitor-id-0123456789abcdef', 'partial', $override ), 'and so is the same post under a consent_id not on record' );
	faz_advance( 20 );
	ipw_check( 'throttled' === $post( $id, 'partial', $override ), 'the replay is throttled past the IP window too' );
	ipw_check( 'logged' === $post( $id, 'partial', array( 'analytics' => 'yes' ) + $override ), 'one more category turned on in the same 300 s is logged' );

	// 2c. The same visitor turns it off again: still "partial", because another
	//     category stays on, and the register must not keep saying "yes".
	foreach ( array( 4 => 'seconds', 15 => '15 s' ) as $wait => $when ) {
		faz_reset();
		$post( $id, 'partial', $override );
		faz_advance( $wait );
		ipw_check( 'logged' === $post( $id, 'partial', $held ), "turning it off again {$when} later is logged" );
		$row = Controller::get_instance()->get_log_by_consent_id( $id );
		ipw_check( ! isset( $row['categories']['meta.gpc_override'] ) && 'no' === $row['categories']['marketing'], 'and the register says so' );
		faz_advance( 4 );
		ipw_check( 'throttled' === $post( $id, 'partial', $held ), 'its replay is throttled' );
	}
	$flips = 0;
	for ( $i = 0; $i < 20; $i++ ) {
		$flips += 'logged' === $post( $id, 'partial', $i % 2 ? $held : $override ) ? 1 : 0;
	}
	ipw_check( 0 === $flips, 'switching it on and off in the next ten seconds records nothing more' );
	faz_advance( 11 );
	ipw_check( 'logged' === $post( $id, 'partial', $override ), 'after them a change is recorded again' );
	faz_advance( 4 );
	ipw_check( 'throttled' === $post( $id, 'partial', $held ), 'and the next one waits' );

	// 2d. One of two services the visitor turned on is turned off. Status and
	//     categories stay the same, and its key is no longer sent.
	$maps = array( 'svc.maps' => 'yes', 'ck.maps.caffè' => 'no', 'meta.gpc_override' => 'yes' ) + $held;
	faz_reset();
	$post( $id, 'partial', array( 'svc.facebook' => 'yes' ) + $maps );
	faz_advance( 15 );
	ipw_check( 'logged' === $post( $id, 'partial', $maps ), 'a service turned off while another keeps the override is logged' );
	$row = Controller::get_instance()->get_log_by_consent_id( $id );
	ipw_check( ! isset( $row['categories']['svc.facebook'] ) && 'yes' === $row['categories']['svc.maps'], 'and the register says so' );
	faz_advance( 15 );
	ipw_check( 'throttled' === $post( $id, 'partial', $maps ), 'its replay is throttled, a cookie name stored encoded included' );

	// 2e. The same for one cookie of a service.
	foreach ( array(
		'turned on'             => array( 'ck.maps.caffè' => 'yes' ) + $maps,
		'turned off'            => $maps,
		'left to its service'   => array_diff_key( $maps, array( 'ck.maps.caffè' => 1 ) ),
	) as $what => $choices ) {
		faz_advance( 15 );
		ipw_check( 'logged' === $post( $id, 'partial', $choices ), "a single cookie {$what} is logged" );
		$row = Controller::get_instance()->get_log_by_consent_id( $id );
		ipw_check( ( $choices['ck.maps.caffè'] ?? null ) === ( $row['categories']['ck.maps.caff%C3%A8'] ?? null ), 'and the register says so' );
		faz_advance( 15 );
		ipw_check( 'throttled' === $post( $id, 'partial', $choices ), 'its replay is throttled' );
	}
	$odd = array( 'svc.bad key' => 'yes' ) + $maps;
	faz_advance( 15 );
	$post( $id, 'partial', $odd );
	faz_advance( 15 );
	ipw_check( 'throttled' === $post( $id, 'partial', $odd ), 'a key the log drops does not make a replay look new' );
	$junk = array( 'meta.gpc_override' => 'yes' );
	for ( $i = 0; $i < 199; $i++ ) { $junk[ "svc.bad key{$i}" ] = 'yes'; }
	$junk += $maps + array( 'svc.last' => 'yes' );
	faz_advance( 15 );
	ipw_check( 'logged' === $post( $id, 'partial', $junk ), 'a service posted after many dropped keys is still seen' );
	faz_advance( 15 );
	ipw_check( 'throttled' === $post( $id, 'partial', $junk ), 'nor do many of them' );

	// 3. What the IP gate is for is untouched: a DIFFERENT consent_id from the
	//    same address inside the window is still refused (the ipBucketOnly E2E
	//    decision, 6b4fa219).
	faz_reset();
	$post( $id, 'accepted' );
	faz_advance( 6 );
	ipw_check( 'throttled' === $post( 'another-visitor-id-0123456789abcdef', 'rejected' ), 'a different consent_id from the same address inside 10 s is still throttled' );
	ipw_check( '' === $newest_status( 'another-visitor-id-0123456789abcdef' ), 'and nothing was written for it' );
	faz_advance( 5 ); // t=11: the 10 s window has elapsed (WordPress opens it at TTL+1).
	ipw_check( 'logged' === $post( 'another-visitor-id-0123456789abcdef', 'rejected' ), 'once the window has passed the other id is logged — it is a window, not a wall' );

	// 4. A replay of the same status is not a correction and stays throttled by
	//    both gates.
	faz_reset();
	$post( $id, 'accepted' );
	faz_advance( 6 );
	ipw_check( 'throttled' === $post( $id, 'accepted' ), 'a replay of the same status 6 s later is throttled' );

	// 5. No previous row, no bypass. The first post for an id "differs" from
	//    nothing; letting that through would hand a flooder a fresh id per
	//    request and the IP gate would never close.
	faz_reset();
	$post( $id, 'accepted' );
	faz_advance( 6 );
	ipw_check( 'throttled' === $post( 'fresh-id-with-no-row-0123456789abcdef', 'accepted' ), 'a first-ever post for an id does not open the IP gate' );

	// 6. A status outside the allowlist is not a change either.
	faz_reset();
	$post( $id, 'accepted' );
	faz_advance( 6 );
	ipw_check( 'throttled' === $post( $id, 'not-a-real-status' ), 'junk status on a known id is not a change and stays throttled' );

	// 7. Sustained alternation is bounded: the chg1/chgn caps still apply, so
	//    the bypass cannot become an unthrottled write path. The first write
	//    arms chg1 (its status "differs" from no row at all), so inside the
	//    10 s chgn window exactly one correction is free — the same bound the
	//    withdrawal suite pins for the per-id gate (case 4c there).
	faz_reset();
	$post( $id, 'accepted' );                 // t=0, lands and arms chg1
	faz_advance( 2 );
	ipw_check( 'logged' === $post( $id, 'rejected' ), 'the correction (t=2) lands' );
	faz_advance( 2 );
	ipw_check( 'throttled' === $post( $id, 'accepted' ), 'a second flip inside the 10 s chgn window is throttled — alternation is bounded' );
	faz_advance( 2 );
	ipw_check( 'throttled' === $post( $id, 'rejected' ), 'and so is a third' );
	ipw_check( 'rejected' === $newest_status( $id ), 'the register keeps the last decision that landed' );
	faz_advance( 7 ); // t=13: both the IP window (10 s) and the chgn window have elapsed.
	ipw_check( 'logged' === $post( $id, 'accepted' ), 'once the windows have passed a change is logged again' );

	// 8. No consent_id at all: nothing to compare with, the IP gate stands.
	faz_reset();
	$post( $id, 'accepted' );
	faz_advance( 6 );
	ipw_check( 'throttled' === $post( '', 'rejected' ), 'a post without a consent_id inside the window is throttled' );

	// 8b. Two visitors behind ONE address (NAT, CGNAT, a corporate proxy),
	//     each withdrawing seconds after accepting: both withdrawals must
	//     land. The exception's first use is keyed on the consent_id, so one
	//     person's correction can never spend another person's.
	faz_reset();
	$visitor_a = 'shared-nat-visitor-a-0123456789abcdef';
	$visitor_b = 'shared-nat-visitor-b-0123456789abcdef';
	$post( $visitor_a, 'accepted' );           // t=0
	faz_advance( 11 );
	$post( $visitor_b, 'accepted' );           // t=11, IP window closed until t=21
	faz_advance( 2 );
	ipw_check( 'logged' === $post( $visitor_a, 'rejected' ), 'shared address: visitor A\'s withdrawal at t=13 lands' );
	faz_advance( 2 );
	ipw_check( 'logged' === $post( $visitor_b, 'rejected' ), 'and visitor B\'s withdrawal at t=15, from the same address, lands too' );
	ipw_check( 'rejected' === $newest_status( $visitor_a ) && 'rejected' === $newest_status( $visitor_b ), 'both registers now say "rejected"' );

	// 8c. A flood of K known ids from one address stays bounded. Each id's
	//     first exception is free (once per 300 s); every later one draws on a
	//     budget shared by the address, one per 10 s. Before, the per-id caps
	//     alone let the address land K rows every 10 s by alternating.
	faz_reset();
	$ids = array( 'known-visitor-a-0123456789abcdef', 'known-visitor-b-0123456789abcdef', 'known-visitor-c-0123456789abcdef' );
	foreach ( $ids as $known ) {
		$post( $known, 'accepted' ); // t=0, 11, 22: each in its own IP window
		faz_advance( 11 );
	}
	$post( 'window-opener-0123456789abcdef', 'accepted' ); // t=33: close the IP window again
	faz_advance( 2 );
	$landed = 0;
	foreach ( $ids as $known ) {
		$landed += 'logged' === $post( $known, 'partial', array( 'analytics' => 'no' ) ) ? 1 : 0;
	}
	ipw_check( 3 === $landed, 'round 1: each known id\'s first correction lands (got ' . $landed . ')' );
	faz_advance( 2 );
	ipw_check( 'throttled' === $post( $ids[0], 'rejected' ), 'a flip the per-id chgn cap refuses is refused' );
	$shared = array_filter( array_keys( $GLOBALS['faz_throttles'] ), function ( $key ) { return 0 === strpos( $key, 'faz_consent_ip_chg_' ); } );
	ipw_check( array() === array_values( $shared ), 'and neither the first corrections nor that refused candidate spent the address\'s shared budget' );
	faz_advance( 9 );                                      // t=46: IP window open, chgn windows elapsed
	$post( 'window-opener-2-0123456789abcdef', 'accepted' ); // close it again
	faz_advance( 1 );
	$landed = 0;
	foreach ( $ids as $known ) {
		$landed += 'logged' === $post( $known, 'rejected' ) ? 1 : 0;
	}
	ipw_check( 1 === $landed, 'round 2 inside one IP window: the address lands ONE further correction, not three (got ' . $landed . ')' );
	faz_advance( 11 );
	$post( 'window-opener-3-0123456789abcdef', 'accepted' );
	faz_advance( 1 );
	ipw_check( 'logged' === $post( $ids[2], 'accepted' ), 'and the shared budget comes back with the next window' );

	// 8e. An address that has collected many ids cannot turn them into as many
	//     free writes. Fifty rows written from this address moments ago, all
	//     flipped inside one closed IP window: the free exceptions stop at the
	//     per-address ceiling, then one shared-budget slot, then nothing.
	faz_reset();
	$post( 'window-opener-0123456789abcdef', 'accepted' ); // t=0: closes the IP window
	for ( $i = 0; $i < 50; $i++ ) {
		Controller::$rows[] = array(
			'log_id' => 1000 + $i, 'consent_id' => 'collected-' . $i . '-0123456789abcdef', 'status' => 'accepted',
			'categories' => array(), 'ip_hash' => md5( 'ip|' . $GLOBALS['faz_client_ip'] ),
			'created_at' => gmdate( 'Y-m-d H:i:s', FAZ_TEST_EPOCH ),
		);
	}
	faz_advance( 2 );
	$landed = 0;
	for ( $i = 0; $i < 50; $i++ ) {
		$landed += 'logged' === $post( 'collected-' . $i . '-0123456789abcdef', 'rejected' ) ? 1 : 0;
	}
	$free    = defined( Consent_Logger::class . '::FREE_EXCEPTIONS_PER_ADDRESS' ) ? constant( Consent_Logger::class . '::FREE_EXCEPTIONS_PER_ADDRESS' ) : 5;
	$ceiling = $free + 1;
	ipw_check( $landed <= $ceiling, "fifty collected ids from one address land at most {$ceiling} rows in one window (got {$landed})" );
	ipw_check( $ceiling === $landed, 'exactly the free ceiling plus the one shared slot: the rate does not grow with the number of ids' );

	// 8f. A free exception corrects a RECENT row from THIS address. A row older
	//     than the correction window, or written from another address, is an
	//     id that was collected: it waits for the shared budget.
	faz_reset();
	$GLOBALS['faz_client_ip'] = '198.51.100.20';
	foreach ( array( 'elsewhere-a-0123456789abcdef', 'elsewhere-b-0123456789abcdef', 'elsewhere-c-0123456789abcdef' ) as $other ) {
		$post( $other, 'accepted' ); // written from another address, one per IP window
		faz_advance( 11 );
	}
	$GLOBALS['faz_client_ip'] = '203.0.113.7';
	$post( 'window-opener-0123456789abcdef', 'accepted' );
	faz_advance( 2 );
	$landed = 0;
	foreach ( array( 'elsewhere-a-0123456789abcdef', 'elsewhere-b-0123456789abcdef', 'elsewhere-c-0123456789abcdef' ) as $other ) {
		$landed += 'logged' === $post( $other, 'rejected' ) ? 1 : 0;
	}
	ipw_check( 1 === $landed, 'rows written from another address get no free exception here: one shared slot (got ' . $landed . ')' );
	faz_reset();
	foreach ( array( 'old-a-0123456789abcdef', 'old-b-0123456789abcdef', 'old-c-0123456789abcdef' ) as $old ) {
		$post( $old, 'accepted' );
		faz_advance( 11 );
	}
	faz_advance( 400 ); // every row is now older than the correction window
	$post( 'window-opener-0123456789abcdef', 'accepted' );
	faz_advance( 2 );
	$landed = 0;
	foreach ( array( 'old-a-0123456789abcdef', 'old-b-0123456789abcdef', 'old-c-0123456789abcdef' ) as $old ) {
		$landed += 'logged' === $post( $old, 'rejected' ) ? 1 : 0;
	}
	ipw_check( 1 === $landed, 'rows older than the correction window get no free exception: one shared slot (got ' . $landed . ')' );

	// 8d. A request the IP gate refuses arms nothing on its way out. It used to
	//     fall through and arm the per-id window and the chg1 cap before the
	//     verdict — two wp_options rows per request on a site without an
	//     object cache, bought by minting a fresh consent_id each time.
	faz_reset();
	$post( $id, 'accepted' );
	faz_advance( 2 );
	$armed_before = array_keys( $GLOBALS['faz_throttles'] );
	$refused      = 0;
	for ( $i = 0; $i < 5; $i++ ) {
		if ( 'throttled' === $post( 'flood-id-' . $i . '-0123456789abcdef', 'accepted' ) ) {
			$refused++;
		}
	}
	$armed_new = array_values( array_filter(
		array_diff( array_keys( $GLOBALS['faz_throttles'] ), $armed_before ),
		function ( $key ) { return 0 !== strpos( $key, 'faz_consent_refusal_' ); }
	) );
	ipw_check( 5 === $refused, 'five fresh ids from a throttled address are all refused' );
	ipw_check( array() === $armed_new, 'and none of them armed a throttle window on the way out (armed: ' . implode( ', ', $armed_new ) . ')' );
	$armed_before = array_keys( $GLOBALS['faz_throttles'] );
	$post( $id, 'accepted' ); // a replay of the known id's own status
	ipw_check( array() === array_values( array_diff( array_keys( $GLOBALS['faz_throttles'] ), $armed_before ) ), 'a throttled replay of a known id arms nothing either' );

	// 9. The jurisdiction-bootstrap verdict the beacon sends must reach the
	//    controller, and the key must be present even when the beacon sent
	//    nothing: its presence is how the controller tells the browser path
	//    (where the strict shell may have stayed authoritative) from the AMP
	//    and Do-Not-Sell callers, which never run the bootstrap.
	faz_reset();
	$post( $id, 'accepted', array( 'analytics' => 'yes' ), array( 'geo_bootstrap' => 'strict-fallback' ) );
	$row = Controller::get_instance()->get_log_by_consent_id( $id );
	ipw_check( is_array( $row ) && 'strict-fallback' === $row['geo_bootstrap'], 'the browser\'s geo_bootstrap verdict is forwarded to log_consent()' );
	faz_reset();
	$post( $id, 'accepted' );
	$row = Controller::get_instance()->get_log_by_consent_id( $id );
	ipw_check( is_array( $row ) && '' === $row['geo_bootstrap'], 'a beacon that sent no verdict still hands the controller the key, as an empty string' );

	echo "\n== Per-consent_id keys, server-only statuses and keys, logging off ==\n";

	// Two ids whose md5 shares its first eight hex digits (found by a birthday
	// search in well under a second). With an eight-digit key the second id
	// inherited the first's change caps: its own first change was charged to
	// chgn, and the visitor's withdrawal two seconds later was dropped.
	$collide_a = 'collide-117836';
	$collide_b = 'collide-144426';
	ipw_check( substr( md5( $collide_a ), 0, 8 ) === substr( md5( $collide_b ), 0, 8 ), 'premise: the two ids collide on a 32-bit digest prefix' );
	faz_reset();
	$post( $collide_a, 'accepted' );           // t=0
	faz_advance( 11 );
	ipw_check( 'logged' === $post( $collide_b, 'accepted' ), 'the second id\'s first decision lands (t=11)' );
	faz_advance( 2 );
	ipw_check( 'logged' === $post( $collide_b, 'rejected' ), 'and its withdrawal at t=13 is not refused by the other id\'s change caps' );
	ipw_check( 'rejected' === $newest_status( $collide_b ), 'so its register says "rejected"' );

	// The statuses the server writes for itself are refused on this route.
	foreach ( array( 'dnsmpi_optout', 'dns_rescinded', 'pmp_grant' ) as $faz_internal ) {
		faz_reset();
		ipw_check( 'invalid_status' === $post( 'internal-status-id-0123456789abcdef', $faz_internal ), "status {$faz_internal} posted by the browser is refused" );
		ipw_check( '' === $newest_status( 'internal-status-id-0123456789abcdef' ), "and no {$faz_internal} row is written" );
	}

	// The server's attestation keys never come from the client.
	faz_reset();
	$post( $id, 'rejected', array( 'analytics' => 'no', 'meta.pmp_privacy' => 'yes', 'META.PMP_PRIVACY ' => 'yes', 'meta.age_affirmed' => 'yes' ) );
	$row  = Controller::get_instance()->get_log_by_consent_id( $id );
	$keys = is_array( $row ) ? array_map( 'strtolower', array_map( 'trim', array_keys( $row['categories'] ) ) ) : array();
	ipw_check( is_array( $row ) && ! in_array( 'meta.pmp_privacy', $keys, true ), 'a posted meta.pmp_privacy (any case or padding) is dropped' );
	ipw_check( is_array( $row ) && isset( $row['categories']['analytics'], $row['categories']['meta.age_affirmed'] ), 'and the client keys around it are kept' );

	// With consent logging off nothing is recorded, even with a valid token.
	faz_reset();
	$GLOBALS['faz_options']['faz_settings'] = array( 'consent_logs' => array( 'status' => false ) );
	ipw_check( 'logged' === $post( 'logs-off-id-0123456789abcdef', 'accepted' ) && '' === $newest_status( 'logs-off-id-0123456789abcdef' ), 'with consent logging off a post writes no row' );
	ipw_check( array() === $GLOBALS['faz_throttles'], 'and arms no throttle window' );
	$GLOBALS['faz_options']['faz_settings'] = array( 'consent_logs' => array( 'status' => true ) );

	echo "\nconsent-log IP window: {$passed} passed, {$failed} failed\n";
	exit( $failed > 0 ? 1 : 0 );
}
