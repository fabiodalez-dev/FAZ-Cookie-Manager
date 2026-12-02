<?php
/**
 * Test signing key for the Open Cookie Database refresh (issue #291).
 *
 * Unit tests cannot use the publishing key, so they generate a throwaway
 * Ed25519 pair, pin its public half in Cookie_Definitions::$public_keys via
 * Reflection, and serve signatures made with the secret half for requests to
 * Cookie_Definitions::SIGNATURE_URL.
 *
 * Load after includes/class-cookie-definitions.php.
 *
 * @package FazCookie\Tests\Unit
 */

/**
 * Generate a keypair, pin its public key and return the secret key.
 *
 * @return string Raw secret key.
 */
function faz_test_ocd_pin_key() {
	static $secret = null;
	if ( null === $secret ) {
		$pair   = sodium_crypto_sign_keypair();
		$secret = sodium_crypto_sign_secretkey( $pair );
		// Tolerant of a class without the property so a test can be run
		// against the code before #291 and fail on behaviour, not on a fatal.
		if ( property_exists( \FazCookie\Includes\Cookie_Definitions::class, 'public_keys' ) ) {
			$keys = new ReflectionProperty( \FazCookie\Includes\Cookie_Definitions::class, 'public_keys' );
			$keys->setAccessible( true );
			$keys->setValue( null, array( base64_encode( sodium_crypto_sign_publickey( $pair ) ) ) );
		}
	}
	return $secret;
}

/**
 * Base64 detached signature of $body with the pinned test key.
 *
 * @param string $body Bytes to sign.
 * @return string
 */
function faz_test_ocd_sign( $body ) {
	return base64_encode( sodium_crypto_sign_detached( (string) $body, faz_test_ocd_pin_key() ) );
}

/**
 * Whether a stubbed request targets the signature file.
 *
 * @param string $url Requested URL.
 * @return bool
 */
function faz_test_ocd_is_signature_url( $url ) {
	return '.sig' === substr( (string) $url, -4 );
}
