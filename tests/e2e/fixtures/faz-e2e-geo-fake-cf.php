<?php
/**
 * Plugin Name: FAZ E2E — Fake Cloudflare country
 * Description: Test-only mu-plugin. The repository's copy of the dev fake-CF
 *   mu-plugin the geo specs were written against: it trusts the CF-IPCountry
 *   header, and `?faz_geo=CC[&faz_region=RR]` presents the visitor as arriving
 *   through Cloudflare from that country (and region). Installed into
 *   wp-content/mu-plugins/ by the E2E preflight when the site does not already
 *   carry the developer's own `faz-geo-dev-fake-cf.php`; with that file present
 *   this one does nothing, so the two never stack. NEVER ship this.
 *
 * Without a country source every geo spec ran against a plugin that cannot
 * resolve a country: CCPA mode never engaged (no "Do Not Sell" button), the
 * output was never country-dependent (no cache-bypass headers), and region
 * presets served the banner everywhere.
 *
 * @package FazCookie\Tests
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

if ( file_exists( __DIR__ . '/faz-geo-dev-fake-cf.php' ) ) {
	return;
}

// A country source exists for every request, as on a site behind Cloudflare —
// including wp-cli, where the geo specs ask whether output is country-dependent.
// Default priority, so faz-e2e-force-no-geo.php (99999) still overrides it.
add_filter( 'faz_trust_cf_ipcountry_header', '__return_true' );

( static function () {
	// phpcs:disable WordPress.Security.NonceVerification.Recommended, WordPress.Security.ValidatedSanitizedInput
	$params = array();
	if ( isset( $_GET['faz_geo'] ) ) {
		$params = $_GET;
	} elseif ( ! empty( $_SERVER['HTTP_REFERER'] ) ) {
		// A request the page makes afterwards (the REST banner endpoint, AJAX)
		// has no query string of its own; the page that made it does.
		parse_str( (string) wp_parse_url( (string) $_SERVER['HTTP_REFERER'], PHP_URL_QUERY ), $params );
	}
	// phpcs:enable
	if ( empty( $params['faz_geo'] ) || ! is_string( $params['faz_geo'] ) ) {
		return;
	}
	$country = strtoupper( preg_replace( '/[^A-Za-z0-9]/', '', $params['faz_geo'] ) );
	if ( '' === $country ) {
		return;
	}
	$_SERVER['HTTP_CF_IPCOUNTRY'] = $country;
	if ( ! empty( $params['faz_region'] ) && is_string( $params['faz_region'] ) ) {
		$_SERVER['HTTP_CF_REGION_CODE'] = strtoupper( preg_replace( '/[^A-Za-z0-9]/', '', $params['faz_region'] ) );
	}
	// The peer is a Cloudflare edge (173.245.48.0/20) and the visitor arrives
	// in CF-Connecting-IP, as behind the real proxy, so the header is trusted.
	if ( empty( $_SERVER['HTTP_CF_CONNECTING_IP'] ) ) {
		$_SERVER['HTTP_CF_CONNECTING_IP'] = '8.8.4.4';
	}
	$_SERVER['REMOTE_ADDR'] = '173.245.48.1';
} )();
