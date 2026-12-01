<?php
/**
 * Sign the Open Cookie Database JSON that the weekly refresh downloads.
 *
 * The plugin verifies a detached Ed25519 signature over the raw bytes of
 * open-cookie-database.json before it decodes them (issue #291). The signature
 * lives next to the JSON as open-cookie-database.json.sig, base64-encoded, and
 * the public half of the key is pinned in Cookie_Definitions::$public_keys.
 *
 * The secret key never touches the repository. It is read from the
 * FAZ_OCD_SIGNING_KEY environment variable (base64 of the 64-byte Ed25519
 * secret key); on this machine it is kept in the macOS Keychain:
 *
 *   FAZ_OCD_SIGNING_KEY="$(security find-generic-password -s faz-ocd-signing-key -w)" php scripts/sign-cookie-definitions.php sign path/to/open-cookie-database.json
 *
 * Commands:
 *   keygen <secret-out-file>        Write a new secret key (mode 0600) and print the public key.
 *   pubkey                          Print the public key of FAZ_OCD_SIGNING_KEY.
 *   sign <json-file> [<sig-file>]   Write the detached signature (default <json-file>.sig).
 *   verify <json-file> <sig-file> [<public-key-b64>]
 *                                   Verify a signature; without a key, against the keys pinned in the plugin.
 *
 * CLI only, excluded from both release ZIPs (scripts/ is in .distignore).
 *
 * @package FazCookie
 */

if ( 'cli' !== PHP_SAPI ) {
	exit( 1 );
}

if ( ! function_exists( 'sodium_crypto_sign_detached' ) ) {
	fwrite( STDERR, "ext-sodium is required.\n" );
	exit( 1 );
}

/**
 * Print a message to stderr and exit non-zero.
 *
 * @param string $message Message.
 */
function faz_sign_fail( $message ) {
	fwrite( STDERR, $message . "\n" );
	exit( 1 );
}

/**
 * Read and decode the secret key from the environment.
 *
 * @return string Raw 64-byte secret key.
 */
function faz_sign_secret_key() {
	$encoded = getenv( 'FAZ_OCD_SIGNING_KEY' );
	if ( false === $encoded || '' === trim( $encoded ) ) {
		faz_sign_fail( 'FAZ_OCD_SIGNING_KEY is not set.' );
	}
	$secret = base64_decode( trim( $encoded ), true );
	if ( false === $secret || SODIUM_CRYPTO_SIGN_SECRETKEYBYTES !== strlen( $secret ) ) {
		faz_sign_fail( 'FAZ_OCD_SIGNING_KEY is not a base64 Ed25519 secret key.' );
	}
	return $secret;
}

/**
 * The public keys pinned in the plugin, read from the class source.
 *
 * Parsed rather than included so the script does not need WordPress loaded.
 *
 * @return string[] Base64 public keys.
 */
function faz_sign_pinned_keys() {
	$source = file_get_contents( dirname( __DIR__ ) . '/includes/class-cookie-definitions.php' );
	if ( false === $source || ! preg_match( '/\$public_keys\s*=\s*array\((.*?)\);/s', $source, $block ) ) {
		faz_sign_fail( 'Could not find $public_keys in includes/class-cookie-definitions.php.' );
	}
	preg_match_all( "/'([A-Za-z0-9+\/=]{40,})'/", $block[1], $keys );
	return $keys[1];
}

$command = isset( $argv[1] ) ? $argv[1] : '';

switch ( $command ) {
	case 'keygen':
		if ( empty( $argv[2] ) ) {
			faz_sign_fail( 'Usage: keygen <secret-out-file>' );
		}
		if ( file_exists( $argv[2] ) ) {
			faz_sign_fail( 'Refusing to overwrite ' . $argv[2] );
		}
		$pair   = sodium_crypto_sign_keypair();
		$secret = sodium_crypto_sign_secretkey( $pair );
		$old    = umask( 0077 );
		$ok     = file_put_contents( $argv[2], base64_encode( $secret ) );
		umask( $old );
		if ( false === $ok ) {
			faz_sign_fail( 'Could not write ' . $argv[2] );
		}
		chmod( $argv[2], 0600 );
		echo base64_encode( sodium_crypto_sign_publickey( $pair ) ), "\n";
		break;

	case 'pubkey':
		echo base64_encode( sodium_crypto_sign_publickey_from_secretkey( faz_sign_secret_key() ) ), "\n";
		break;

	case 'sign':
		if ( empty( $argv[2] ) || ! is_readable( $argv[2] ) ) {
			faz_sign_fail( 'Usage: sign <json-file> [<sig-file>]' );
		}
		$body = file_get_contents( $argv[2] );
		if ( ! is_array( json_decode( $body, true ) ) ) {
			faz_sign_fail( $argv[2] . ' is not a JSON object.' );
		}
		$secret    = faz_sign_secret_key();
		$signature = sodium_crypto_sign_detached( $body, $secret );
		$public    = sodium_crypto_sign_publickey_from_secretkey( $secret );
		if ( ! sodium_crypto_sign_verify_detached( $signature, $body, $public ) ) {
			faz_sign_fail( 'Self-check failed: the signature does not verify.' );
		}
		if ( ! in_array( base64_encode( $public ), faz_sign_pinned_keys(), true ) ) {
			fwrite( STDERR, "Warning: this key is not pinned in Cookie_Definitions::\$public_keys; released plugins will reject the signature.\n" );
		}
		$out = isset( $argv[3] ) ? $argv[3] : $argv[2] . '.sig';
		if ( false === file_put_contents( $out, base64_encode( $signature ) . "\n" ) ) {
			faz_sign_fail( 'Could not write ' . $out );
		}
		echo 'Signed ', strlen( $body ), ' bytes (sha256 ', hash( 'sha256', $body ), ") -> {$out}\n";
		break;

	case 'verify':
		if ( empty( $argv[2] ) || empty( $argv[3] ) || ! is_readable( $argv[2] ) || ! is_readable( $argv[3] ) ) {
			faz_sign_fail( 'Usage: verify <json-file> <sig-file> [<public-key-b64>]' );
		}
		$body      = file_get_contents( $argv[2] );
		$signature = base64_decode( trim( file_get_contents( $argv[3] ) ), true );
		if ( false === $signature || SODIUM_CRYPTO_SIGN_BYTES !== strlen( $signature ) ) {
			faz_sign_fail( 'The signature file is not a base64 Ed25519 signature.' );
		}
		$keys = isset( $argv[4] ) ? array( $argv[4] ) : faz_sign_pinned_keys();
		foreach ( $keys as $key ) {
			$public = base64_decode( $key, true );
			if ( false !== $public && SODIUM_CRYPTO_SIGN_PUBLICKEYBYTES === strlen( $public )
				&& sodium_crypto_sign_verify_detached( $signature, $body, $public ) ) {
				echo "OK: verified with {$key}\n";
				exit( 0 );
			}
		}
		faz_sign_fail( 'FAIL: no key verifies this signature.' );
		break;

	default:
		faz_sign_fail( 'Usage: sign-cookie-definitions.php keygen|pubkey|sign|verify ...' );
}
