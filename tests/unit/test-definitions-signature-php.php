<?php
/**
 * Issue #291: the Open Cookie Database refresh must be authenticated, and a
 * download must not be able to make a cookie "necessary" on its own.
 *
 *  - The body is verified against a detached Ed25519 signature published at
 *    SIGNATURE_URL with a key pinned in Cookie_Definitions::$public_keys. A
 *    missing, malformed, foreign-key or stale signature refuses the refresh
 *    and keeps the stored dataset.
 *  - A copy stored by a version that verified nothing is not used.
 *  - Downloaded rows that map to necessary are kept necessary only when the
 *    bundled snapshot marks the same name (and wildcard flag) necessary too;
 *    the rest are stored as Uncategorized.
 *
 * Run: php tests/unit/test-definitions-signature-php.php
 *
 * @package FazCookie\Tests\Unit
 */

define( 'ABSPATH', __DIR__ . '/' );
define( 'FAZ_PLUGIN_BASEPATH', dirname( __DIR__, 2 ) . '/' );
define( 'HOUR_IN_SECONDS', 3600 );

$options   = array();
$http_body = '';
$sig_body  = null; // null = sign $http_body with the pinned test key.
$sig_code  = 200;
$calls     = array();
$fail_writes = array(); // option keys whose update_option() fails.
function get_option( $key, $default = false ) { global $options; return array_key_exists( $key, $options ) ? $options[ $key ] : $default; }
// Mirrors WordPress: false both when the value is already identical and when
// the write fails, which $fail_writes simulates per option key.
function update_option( $key, $value, $autoload = null ) {
	global $options, $fail_writes;
	if ( in_array( $key, $fail_writes, true ) ) {
		return false;
	}
	if ( array_key_exists( $key, $options ) && $options[ $key ] === $value ) {
		return false;
	}
	$options[ $key ] = $value;
	return true;
}
function wp_remote_get( $url, $args = array() ) { global $calls; $calls[] = array( $url, $args ); return array( 'url' => $url ); }
function is_wp_error( $r ) { return false; }
function wp_remote_retrieve_response_code( $r ) { global $sig_code; return faz_test_ocd_is_signature_url( $r['url'] ) ? $sig_code : 200; }
function wp_remote_retrieve_body( $r ) {
	global $http_body, $sig_body;
	if ( faz_test_ocd_is_signature_url( $r['url'] ) ) {
		return null === $sig_body ? faz_test_ocd_sign( $http_body ) : $sig_body;
	}
	return $http_body;
}
function current_time( $format, $gmt = false ) { return '2099-01-01 12:00:00'; }
function delete_transient( $key ) { return true; }
function __( $text, $domain = 'default' ) { return $text; }

$root = dirname( __DIR__, 2 );
require_once $root . '/includes/class-cookie-definitions.php';
require_once __DIR__ . '/helpers/ocd-test-signing.php';
use FazCookie\Includes\Cookie_Definitions as Definitions;
// Read through constant() so the test also runs against the pre-#291 class.
define( 'SIG_SCHEME', defined( Definitions::class . '::VERIFIED_SCHEME' ) ? constant( Definitions::class . '::VERIFIED_SCHEME' ) : 'missing' );
define( 'SIG_MAX', defined( Definitions::class . '::MAX_SIGNATURE_BYTES' ) ? constant( Definitions::class . '::MAX_SIGNATURE_BYTES' ) : -1 );

$passed = 0;
$failed = 0;
function sig_check( $cond, $label ) {
	global $passed, $failed;
	if ( $cond ) { ++$passed; echo "  PASS: $label\n"; }
	else { ++$failed; echo "  FAIL: $label\n"; }
}

/** Fresh instance with an empty in-memory index. */
function sig_defs() {
	return new Definitions();
}

// The production key must be pinned before the test swaps it out, and must
// be a well-formed Ed25519 public key.
$production = array();
if ( property_exists( Definitions::class, 'public_keys' ) ) {
	$keys = new ReflectionProperty( Definitions::class, 'public_keys' );
	$keys->setAccessible( true );
	$production = $keys->getValue();
}
sig_check(
	is_array( $production ) && ! empty( $production ) && 32 === strlen( (string) base64_decode( $production[0], true ) ),
	'a production Ed25519 public key is pinned'
);
sig_check( defined( Definitions::class . '::SIGNATURE_URL' ) && Definitions::SOURCE_URL . '.sig' === constant( Definitions::class . '::SIGNATURE_URL' ), 'the signature is published next to the JSON' );

faz_test_ocd_pin_key();

echo "\n== Signature verification ==\n";

$good = array( 'Google Analytics' => array( array( 'cookie' => '_ga', 'category' => 'Analytics' ) ) );
$kept = array( 'Kept' => array( array( 'cookie' => '_kept', 'category' => 'Analytics' ) ) );

$http_body = json_encode( $good );
$calls     = array();
$res       = sig_defs()->update_definitions();
sig_check( true === $res['success'] && isset( $options[ Definitions::OPTION_KEY ]['Google Analytics'] ), 'a body signed with a pinned key is stored' );
sig_check( SIG_SCHEME === ( $options[ Definitions::META_KEY ]['verified'] ?? null ), 'the stored metadata records the verification scheme' );
$sig_call = null;
foreach ( $calls as $call ) {
	if ( faz_test_ocd_is_signature_url( $call[0] ) ) {
		$sig_call = $call;
	}
}
sig_check( null !== $sig_call && SIG_MAX === ( $sig_call[1]['limit_response_size'] ?? null ), 'the signature request is size-capped' );

$refusals = array(
	'a signature from a key that is not pinned' => function () {
		$other = sodium_crypto_sign_secretkey( sodium_crypto_sign_keypair() );
		return base64_encode( sodium_crypto_sign_detached( $GLOBALS['http_body'], $other ) );
	},
	'a signature of a different body (stale .sig after the JSON changed)' => function () {
		return faz_test_ocd_sign( $GLOBALS['http_body'] . ' ' );
	},
	'a signature that is not base64' => function () {
		return '!!not base64!!';
	},
	'a signature of the wrong length' => function () {
		return base64_encode( str_repeat( 'a', 63 ) );
	},
	'an empty signature file' => function () {
		return '';
	},
);
foreach ( $refusals as $label => $make ) {
	$options[ Definitions::OPTION_KEY ] = $kept;
	$http_body = json_encode( array( 'Evil' => array( array( 'cookie' => '_evil', 'category' => 'Necessary' ) ) ) );
	$sig_body  = $make();
	$res       = sig_defs()->update_definitions();
	sig_check( false === $res['success'] && $kept === $options[ Definitions::OPTION_KEY ], $label . ' refuses the refresh and keeps the stored dataset' );
}
$sig_body = null;

$options[ Definitions::OPTION_KEY ] = $kept;
$sig_code = 404;
$res      = sig_defs()->update_definitions();
sig_check( false === $res['success'] && $kept === $options[ Definitions::OPTION_KEY ], 'a missing signature file refuses the refresh' );
sig_check( false !== strpos( $res['message'], 'signature' ), 'the refusal says why' );
$sig_code = 200;

echo "\n== Unverified stored copies ==\n";

$options = array(
	Definitions::OPTION_KEY => array( 'Poisoned' => array( array( 'cookie' => '_poisoned', 'category' => 'Necessary' ) ) ),
	Definitions::META_KEY   => array( 'updated_at' => '2099-01-01 00:00:00', 'updated_at_gmt' => '2099-01-01 00:00:00', 'source' => Definitions::SOURCE_URL ),
);
$defs = sig_defs();
sig_check( false === $defs->lookup( '_poisoned' ), 'a copy stored without verification is not used by the lookup' );
sig_check( 'bundled' === $defs->get_meta()['source'], 'and the admin screen reports the bundled dataset' );
$options[ Definitions::META_KEY ]['verified'] = SIG_SCHEME;
sig_check( 'necessary' === sig_defs()->lookup( '_poisoned' )['category'], 'the same copy marked verified is used (control)' );

echo "\n== Failed write ==\n";

$legacy  = array( 'Poisoned' => array( array( 'cookie' => '_poisoned', 'category' => 'Necessary' ) ) );
$options = array(
	Definitions::OPTION_KEY => $legacy,
	Definitions::META_KEY   => array( 'updated_at' => '2099-01-01 00:00:00', 'updated_at_gmt' => '2099-01-01 00:00:00', 'source' => Definitions::SOURCE_URL ),
);
$http_body   = json_encode( $good );
$fail_writes = array( Definitions::OPTION_KEY );
$res         = sig_defs()->update_definitions();
$fail_writes = array();
sig_check( false === $res['success'], 'a verified dataset that could not be saved is reported as a failure' );
sig_check( ! isset( $options[ Definitions::META_KEY ]['verified'] ), 'and the unverified copy left in the database is not marked verified' );
sig_check( false === sig_defs()->lookup( '_poisoned' ), 'so that copy stays unused' );

$options = array( Definitions::OPTION_KEY => $good );
$res     = sig_defs()->update_definitions();
sig_check( true === $res['success'] && SIG_SCHEME === ( $options[ Definitions::META_KEY ]['verified'] ?? null ), 'a refresh that downloads the dataset already stored still succeeds' );

// The metadata is what marks the stored copy as verified: if the dataset is
// written but the metadata is not, a legacy copy's metadata stays in place and
// the new dataset is not used, so the refresh must not report success.
$fresh   = array( 'Fresh' => array( array( 'cookie' => '_faz_fresh_only', 'category' => 'Analytics' ) ) );
$options = array(
	Definitions::OPTION_KEY => $legacy,
	Definitions::META_KEY   => array( 'updated_at' => '2099-01-01 00:00:00', 'updated_at_gmt' => '2099-01-01 00:00:00', 'source' => Definitions::SOURCE_URL ),
);
$legacy_meta = $options[ Definitions::META_KEY ];
$http_body   = json_encode( $fresh );
$fail_writes = array( Definitions::META_KEY );
$res         = sig_defs()->update_definitions();
$fail_writes = array();
sig_check( false === $res['success'], 'a dataset whose metadata could not be saved is reported as a failure' );
sig_check( $legacy_meta === $options[ Definitions::META_KEY ], 'and the legacy metadata is left as it was' );
sig_check( false === sig_defs()->lookup( '_faz_fresh_only' ), 'so the copy it describes is not used' );
sig_check( false === strpos( $res['message'], 'existing definitions stay in use' ), 'and the message does not claim the dataset was left untouched: it was replaced' );

// The other side of the same failure, and the common one: every refresh after
// the first verified one finds metadata that is already marked verified. The
// dataset is overwritten before the metadata is, so the new copy goes live
// under the old date and count. It is a verified copy, so that is safe, but
// telling the administrator the existing definitions stayed in use would be
// the opposite of what happened.
$options = array(
	Definitions::OPTION_KEY => $good,
	Definitions::META_KEY   => array( 'updated_at' => '2099-01-01 00:00:00', 'updated_at_gmt' => '2099-01-01 00:00:00', 'count' => 999, 'source' => Definitions::SOURCE_URL, 'verified' => SIG_SCHEME ),
);
$verified_meta = $options[ Definitions::META_KEY ];
$http_body     = json_encode( $fresh );
$fail_writes   = array( Definitions::META_KEY );
$res           = sig_defs()->update_definitions();
$fail_writes   = array();
sig_check( false === $res['success'], 'a refresh over a verified copy whose metadata could not be saved is reported as a failure too' );
sig_check( $verified_meta === $options[ Definitions::META_KEY ] && false !== sig_defs()->lookup( '_faz_fresh_only' ), 'the new dataset is the one in use, under the previous metadata' );
sig_check( false === strpos( $res['message'], 'existing definitions stay in use' ), 'so the message does not say the existing definitions stayed in use' );
sig_check( false !== strpos( $res['message'], 'were saved' ), 'it says the definitions were saved and their details were not' );

echo "\n== Without Ed25519 support ==\n";

// The suite's PHP has ext-sodium compiled in, so the verifier is pointed at a
// function that does not exist; a fixture sodium_compat defines it.
// Guarded so the suite fails on behaviour, not a fatal, against older code.
if ( ! property_exists( Definitions::class, 'verify_function' ) ) {
	sig_check( false, 'the verifier can be pointed at a missing sodium (property absent)' );
} else {
	$verify_fn = new ReflectionProperty( Definitions::class, 'verify_function' );
	$verify_fn->setAccessible( true );
	$verify_fn->setValue( null, 'faz_test_ocd_compat_verify_detached' );

	$options     = array( Definitions::OPTION_KEY => $kept, Definitions::META_KEY => array( 'verified' => SIG_SCHEME, 'source' => Definitions::SOURCE_URL ) );
	$before      = $options;
	$http_body   = json_encode( $good );
	$calls       = array();
	$res         = sig_defs()->update_definitions();
	sig_check( false === $res['success'] && false !== strpos( $res['message'], 'sodium' ), 'with neither ext-sodium nor sodium_compat the refresh is refused and says why' );
	sig_check( $before === $options, 'and the stored dataset and metadata are unchanged' );
	$sig_fetched = false;
	foreach ( $calls as $call ) {
		$sig_fetched = $sig_fetched || faz_test_ocd_is_signature_url( $call[0] );
	}
	sig_check( ! $sig_fetched, 'and the signature is not even requested' );

	define( 'WPINC', 'fixtures/ocd-sodium-compat' );
	$res = sig_defs()->update_definitions();
	sig_check( function_exists( 'faz_test_ocd_compat_verify_detached' ), 'WordPress\'s bundled sodium_compat is loaded when ext-sodium is missing' );
	sig_check( true === $res['success'] && isset( $options[ Definitions::OPTION_KEY ]['Google Analytics'] ), 'and a signed body is then verified and stored' );
	$options[ Definitions::OPTION_KEY ] = $kept;
	$sig_body = faz_test_ocd_sign( $http_body . ' ' );
	$res      = sig_defs()->update_definitions();
	$sig_body = null;
	sig_check( false === $res['success'] && $kept === $options[ Definitions::OPTION_KEY ], 'and a stale signature is still refused through it' );
	$verify_fn->setValue( null, 'sodium_crypto_sign_verify_detached' );
}

echo "\n== Necessary-category escalation guard ==\n";

// A cookie the bundle marks necessary, and one it marks something else.
$bundled           = json_decode( (string) file_get_contents( $root . '/includes/data/open-cookie-database.json' ), true );
$bundled_necessary = null;
$bundled_wild      = null;
$bundled_other     = null;
foreach ( $bundled as $entries ) {
	foreach ( isset( $entries[0] ) ? $entries : array( $entries ) as $e ) {
		$cat  = strtolower( trim( isset( $e['category'] ) ? $e['category'] : '' ) );
		$wild = ! empty( $e['wildcardMatch'] ) && '0' !== $e['wildcardMatch'];
		if ( ! $wild && in_array( $cat, array( 'necessary', 'security' ), true ) && null === $bundled_necessary ) {
			$bundled_necessary = $e['cookie'];
		}
		if ( $wild && in_array( $cat, array( 'necessary', 'security' ), true ) && null === $bundled_wild ) {
			$bundled_wild = $e['cookie'];
		}
		if ( 'marketing' === $cat && ! $wild && null === $bundled_other ) {
			$bundled_other = $e['cookie'];
		}
	}
}
sig_check( null !== $bundled_necessary && null !== $bundled_wild && null !== $bundled_other, 'fixture: the bundle has necessary (exact and wildcard) and marketing rows' );

$options   = array();
$http_body = json_encode(
	array(
		'Confirmed'  => array(
			array( 'cookie' => strtoupper( $bundled_necessary ), 'category' => 'Necessary' ),
			array( 'cookie' => $bundled_wild, 'category' => 'Security', 'wildcardMatch' => '1' ),
		),
		'Escalated'  => array(
			array( 'cookie' => $bundled_other, 'category' => 'Necessary' ),
			array( 'cookie' => '_brand_new_tracker', 'category' => 'Security' ),
			array( 'cookie' => $bundled_necessary, 'category' => 'Necessary', 'wildcardMatch' => '1' ),
		),
		'SingleRow'  => array( 'cookie' => '_single_row', 'category' => 'Necessary' ),
		'Untouched'  => array( array( 'cookie' => '_ga_kept', 'category' => 'Analytics' ) ),
	)
);
$res    = sig_defs()->update_definitions();
$stored = $options[ Definitions::OPTION_KEY ];
sig_check( true === $res['success'], 'a signed dataset with escalations is still accepted' );
sig_check( 'Necessary' === $stored['Confirmed'][0]['category'] && 'Security' === $stored['Confirmed'][1]['category'], 'rows the bundle also marks necessary keep their category' );
sig_check( 'Uncategorized' === $stored['Escalated'][0]['category'], 'a cookie the bundle classifies elsewhere cannot be moved to necessary' );
sig_check( 'Uncategorized' === $stored['Escalated'][1]['category'], 'an unknown cookie cannot arrive as necessary (via Security)' );
sig_check( 'Uncategorized' === $stored['Escalated'][2]['category'], 'an exact necessary name cannot be widened into a necessary prefix' );
sig_check( 'Uncategorized' === $stored['SingleRow']['category'], 'the single-entry platform shape is guarded too' );
sig_check( 'Analytics' === $stored['Untouched'][0]['category'], 'non-necessary rows are left alone' );
sig_check( 4 === ( $options[ Definitions::META_KEY ]['demoted'] ?? null ) && false !== strpos( $res['message'], '4 marked necessary' ), 'the demotions are counted in the metadata and the message' );
$lookup = sig_defs()->lookup( $bundled_other );
sig_check( false !== $lookup && 'uncategorized' === $lookup['category'], 'the lookup no longer answers necessary for the escalated cookie' );

echo "\n$passed passed, $failed failed\n";
exit( $failed ? 1 : 0 );
