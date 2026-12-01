<?php
/**
 * Stand-in for wp-includes/sodium_compat/autoload.php in
 * test-definitions-signature-php.php: it defines the verifier the test points
 * Cookie_Definitions at, delegating to ext-sodium.
 *
 * @package FazCookie\Tests\Unit
 */

function faz_test_ocd_compat_verify_detached( $signature, $message, $public_key ) {
	return sodium_crypto_sign_verify_detached( $signature, $message, $public_key );
}
