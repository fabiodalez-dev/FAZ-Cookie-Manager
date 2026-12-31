<?php
/**
 * faz_disable_banner() steps aside inside Avada Live, and only there.
 *
 * Reported on wordpress.org ("Interferes with Avada Theme Live functionality"):
 * with the plugin active the Live editor stopped on an uncaught ReferenceError.
 * Avada Live runs on the front end, so is_admin() is false: the editor window is
 * the page with `?fb-edit=1` and the canvas is an iframe of the same page with
 * `?builder=true&builder_id=…`. The canvas always enqueues the Google Maps API
 * followed by a library that uses `google` while it loads, whether or not the
 * page has a map. The gate knew Divi, Elementor, Cornerstone and Bricks but not
 * Avada, so the API was held for consent and the library threw.
 *
 * The gate switches off every blocking layer, so the negatives matter as much as
 * the positives: a marker in the URL is not enough without Avada installed and a
 * user who can edit.
 *
 * Run: php tests/unit/test-builder-preview-gate-php.php
 *
 * @package FazCookie\Tests\Unit
 */

if ( ! defined( 'ABSPATH' ) ) {
	define( 'ABSPATH', __DIR__ . '/' );
}

$GLOBALS['faz_caps']         = array();
$GLOBALS['faz_avada_called'] = 0;

function current_user_can( $cap ) {
	return in_array( $cap, $GLOBALS['faz_caps'], true );
}
function did_action( $hook ) {
	return 0;
}
function apply_filters( $tag, $value ) {
	return $value;
}

require_once dirname( __DIR__, 2 ) . '/includes/class-utils.php';

$run    = 0;
$failed = 0;
function bp_check( $condition, $label ) {
	global $run, $failed;
	++$run;
	if ( $condition ) {
		echo "  [PASS] {$label}\n";
		return;
	}
	++$failed;
	echo "  [FAIL] {$label}\n";
}

/** The gate's answer for a query string and a set of capabilities. */
function bp_gate( array $get, array $caps ) {
	$_GET                = $get;
	$GLOBALS['faz_caps'] = $caps;
	$verdict             = faz_disable_banner();
	$_GET                = array();
	return $verdict;
}

$editor = array( 'edit_posts' );
$frames = array(
	'the editor window (fb-edit)'         => array( 'fb-edit' => '1' ),
	'the canvas iframe (builder=true)'    => array( 'builder' => 'true', 'builder_id' => 'abc123' ),
	'the preview tab (fbpreview=true)'    => array( 'builder' => 'false', 'fbpreview' => 'true', 'builder_id' => 'abc123' ),
);

echo "== Avada is not installed: its markers mean nothing ==\n";
foreach ( $frames as $label => $get ) {
	bp_check( false === bp_gate( $get, $editor ), "{$label}: blocking stays on" );
}

// Declared here rather than at the top of the file, so the cases above run on a
// site without Avada. Asking them would build Avada's Fusion_App singleton: the
// gate first runs on `init`, before Avada creates it there itself.
if ( true ) {
	function fusion_is_builder_frame() {
		++$GLOBALS['faz_avada_called'];
		return false;
	}
	function fusion_is_preview_frame() {
		++$GLOBALS['faz_avada_called'];
		return false;
	}
}

echo "== Avada Live, opened by someone who can edit ==\n";
foreach ( $frames as $label => $get ) {
	bp_check( true === bp_gate( $get, $editor ), "{$label}: the plugin steps aside" );
}
bp_check( 0 === $GLOBALS['faz_avada_called'], "the gate does not start Avada's app ahead of Avada" );

echo "== The same URLs from someone who cannot edit ==\n";
foreach ( $frames as $label => $get ) {
	bp_check( false === bp_gate( $get, array() ), "{$label}: a visitor is still protected" );
	bp_check( false === bp_gate( $get, array( 'read' ) ), "{$label}: a subscriber is still protected" );
}

echo "== Ordinary pages of an Avada site ==\n";
bp_check( false === bp_gate( array(), $editor ), 'a page without markers, even for an editor' );
bp_check( false === bp_gate( array( 'builder' => 'false' ), $editor ), 'builder=false alone' );
bp_check( false === bp_gate( array( 'builder' => 'acme' ), $editor ), "another plugin's builder parameter" );
bp_check( false === bp_gate( array( 'fbpreview' => 'true' ), $editor ), 'fbpreview without a builder id' );
bp_check( false === bp_gate( array( 'builder' => array( 'true' ) ), $editor ), 'an array instead of a string' );

echo "\n{$run} checks, {$failed} failed\n";
exit( $failed ? 1 : 0 );
