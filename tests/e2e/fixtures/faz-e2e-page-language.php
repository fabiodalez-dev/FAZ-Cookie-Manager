<?php
/**
 * Plugin Name: FAZ E2E — Page language marker
 * Description: Test-only mu-plugin. Makes a single request "German" without a
 *   multilingual plugin, so page-language-mode.spec.ts can exercise "follow the
 *   page language" (#424) both ways. Only requests carrying the
 *   `faz_e2e_page_lang` query argument are touched:
 *     - `attr`:   the document is printed with `<html lang="de-DE">` while the
 *                 WordPress locale stays what it was. Models a translation
 *                 plugin that rewrites the attribute in the output: the server
 *                 renders its own language and script.js has to swap.
 *     - `locale`: the request locale becomes de_DE, as a URL-prefix translation
 *                 plugin does. get_bloginfo( 'language' ) is then de-DE and the
 *                 server can render German itself.
 *   Both also print an inert analytics script, parked exactly as the plugin
 *   parks one, that records when the runtime restores it. Copied into
 *   wp-content/mu-plugins/ by the spec and removed afterwards.
 *   NEVER ship this.
 *
 * @package FazCookie\Tests
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

( static function () {
	// phpcs:disable WordPress.Security.NonceVerification.Recommended, WordPress.Security.ValidatedSanitizedInput
	$mode = isset( $_GET['faz_e2e_page_lang'] ) && is_string( $_GET['faz_e2e_page_lang'] ) ? $_GET['faz_e2e_page_lang'] : '';
	// phpcs:enable
	if ( 'attr' !== $mode && 'locale' !== $mode ) {
		return;
	}

	if ( 'attr' === $mode ) {
		add_filter(
			'language_attributes',
			static function ( $output ) {
				$rewritten = preg_replace( '/\blang="[^"]*"/', 'lang="de-DE"', (string) $output, 1, $count );
				return $count ? $rewritten : trim( 'lang="de-DE" ' . $output );
			},
			99999
		);
	} else {
		add_filter(
			'locale',
			static function () {
				return 'de_DE';
			},
			99999
		);
	}

	// Parked the way the plugin parks an analytics script before consent. The
	// runtime restores it for a visitor who consented to analytics; the time it
	// ran tells the spec whether init waited for the page-language request.
	add_action(
		'wp_footer',
		static function () {
			echo '<script type="text/plain" data-faz-category="analytics" data-faz-e2e-probe="1">'
				. 'window.__fazE2eAnalyticsRanAt = performance.now();</script>' . "\n";
		},
		1
	);
} )();
