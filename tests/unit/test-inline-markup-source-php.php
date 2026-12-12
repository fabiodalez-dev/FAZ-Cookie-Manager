<?php
/**
 * Inline JavaScript must carry no text an HTML-regex pass reads as a tag.
 *
 * Optimisers and themes that move <style> blocks into <head> scan the raw page
 * with regular expressions. On a live site one of them cut the inline consent
 * bootstrap from its "<style" literal to its "</style>" literal, printed that
 * part in <head> as visible text and left the bootstrap a syntax error.
 *
 * Covers:
 *   - has_markup_text() flags tag openers, closers and comment openers, and
 *     not code comparisons or escaped spellings;
 *   - read_inline_source() keeps a clean file, swaps a markup-carrying
 *     readable source (SCRIPT_DEBUG) for its escaped .min.js sibling, keeps
 *     the file when there is no clean sibling, and returns '' when unreadable;
 *   - deferred_bootstrap_js() and enqueue_inline_bundle() read through it,
 *     and print the escaped sibling of a markup-carrying source (or nothing
 *     when the source is missing);
 *   - every shipped bundle printed inline reads back markup-free, in both the
 *     .min and the readable (SCRIPT_DEBUG) selection;
 *   - the JSON FAZ builds into inline scripts is encoded with JSON_HEX_TAG.
 *
 * Run from project root:
 *   php tests/unit/test-inline-markup-source-php.php
 *
 * @package FazCookie\Tests\Unit
 */

define( 'ABSPATH', __DIR__ . '/' );
function faz_asset_suffix( $asset ) { return ''; }
// Plugin directory and script API, so the two callers that print a bundle
// inline can run on fixtures: faz_asset_suffix() above selects the readable
// source, as SCRIPT_DEBUG does.
function plugin_dir_path( $file ) { return $GLOBALS['faz_inline_dir'] . '/'; }
function wp_register_script() { return true; }
function wp_enqueue_script() {}
function wp_add_inline_script( $handle, $code ) { $GLOBALS['faz_inline_added'][] = array( $handle, $code ); return true; }
require_once dirname( __DIR__, 2 ) . '/frontend/class-frontend.php';

use FazCookie\Frontend\Frontend;

$pass = 0;
$fail = 0;
function check( $cond, $label ) {
	global $pass, $fail;
	if ( $cond ) {
		++$pass;
	} else {
		++$fail;
		echo "  FAIL: $label\n";
	}
}

// has_markup_text().
foreach ( array( 'var r=/<style\\b/i;', 'x="</style>"', 'x="<script src=a>"', 'x="<!--"', 'x="<IMG src=a>"', 'x="<link rel=x>"', 'x="</div>"', 'x="</P>"' ) as $js ) {
	check( Frontend::has_markup_text( $js ), 'flags ' . $js );
}
foreach ( array( 'if(a<b)c()', 'for(i=0;i<n;i++);', 'x="\\x3cstyle>"', 'x="a<1"', 'x=a<styles' ) as $js ) {
	check( ! Frontend::has_markup_text( $js ), 'does not flag ' . $js );
}

// read_inline_source() on fixtures.
$dir = sys_get_temp_dir() . '/faz-inline-src-' . getmypid();
@mkdir( $dir );
file_put_contents( "$dir/clean.js", 'var a=1;' );
file_put_contents( "$dir/dirty.js", '/* a <style> note */ var r=/<style\\b/i;' );
file_put_contents( "$dir/dirty.min.js", 'var r=/\\x3cstyle\\b/i;' );
file_put_contents( "$dir/lonely.js", 'var r="<style>";' );
file_put_contents( "$dir/bad.js", 'var r="<style>";' );
file_put_contents( "$dir/bad.min.js", 'var r="<style>";' );
check( 'var a=1;' === Frontend::read_inline_source( "$dir/clean.js" ), 'a clean source is printed as it is' );
check( 'var r=/\\x3cstyle\\b/i;' === Frontend::read_inline_source( "$dir/dirty.js" ), 'a markup-carrying readable source yields its escaped .min sibling' );
check( 'var r="<style>";' === Frontend::read_inline_source( "$dir/lonely.js" ), 'no sibling: the file is kept rather than emitting nothing' );
check( 'var r="<style>";' === Frontend::read_inline_source( "$dir/bad.js" ), 'a sibling that is not clean either is not preferred' );
check( '' === Frontend::read_inline_source( "$dir/missing.js" ), 'an unreadable file reads as empty' );
array_map( 'unlink', glob( "$dir/*" ) );
@rmdir( $dir );

// The shipped bundles, as printed inline.
$js_dir = dirname( __DIR__, 2 ) . '/frontend/js/';
foreach ( array( 'bootstrap', 'script', 'gcm', 'tcf-cmp', 'a11y', 'wca', 'microsoft-consent' ) as $name ) {
	foreach ( array( '.min.js', '.js' ) as $suffix ) {
		$code = Frontend::read_inline_source( $js_dir . $name . $suffix );
		check( '' !== $code, $name . $suffix . ' is readable' );
		check( ! Frontend::has_markup_text( $code ), $name . $suffix . ' prints inline without markup-looking text' );
	}
}

// The two places that print a bundle inline read it through read_inline_source(),
// and neither reads the file directly any more.
$frontend_src = file_get_contents( dirname( __DIR__, 2 ) . '/frontend/class-frontend.php' );
foreach ( array( 'private function deferred_bootstrap_js(', 'private function enqueue_inline_bundle(' ) as $signature ) {
	$at   = strpos( $frontend_src, $signature );
	$next = false === $at ? false : strpos( $frontend_src, "\n\t}\n", $at );
	$body = false === $next ? '' : substr( $frontend_src, $at, $next - $at );
	check( false !== strpos( $body, 'self::read_inline_source(' ), $signature . ' reads through read_inline_source()' );
	check( false === strpos( $body, 'file_get_contents(' ), $signature . ' does not read the file directly' );
}

// Both callers print what read_inline_source() picks: run them on a readable
// source that carries markup next to an escaped .min.js sibling.
$GLOBALS['faz_inline_dir'] = sys_get_temp_dir() . '/faz-inline-callers-' . getmypid();
@mkdir( $GLOBALS['faz_inline_dir'] . '/js', 0777, true );
$dirty = '/* <style> */ var r=/<style\\b/i;';
$clean = 'var r=/\\x3cstyle\\b/i;';
foreach ( array( 'bootstrap', 'bundle' ) as $name ) {
	file_put_contents( $GLOBALS['faz_inline_dir'] . "/js/$name.js", $dirty );
	file_put_contents( $GLOBALS['faz_inline_dir'] . "/js/$name.min.js", $clean );
}
$frontend = ( new ReflectionClass( Frontend::class ) )->newInstanceWithoutConstructor();
$bootstrap = new ReflectionMethod( $frontend, 'deferred_bootstrap_js' );
$bootstrap->setAccessible( true );
check( $clean === $bootstrap->invoke( $frontend ), 'deferred_bootstrap_js() returns the escaped sibling of a markup-carrying source' );
$inline = new ReflectionMethod( $frontend, 'enqueue_inline_bundle' );
$inline->setAccessible( true );
$GLOBALS['faz_inline_added'] = array();
check( true === $inline->invoke( $frontend, 'faz-probe', 'js/bundle.js' ), 'enqueue_inline_bundle() prints a readable bundle' );
check( array( array( 'faz-probe', $clean ) ) === $GLOBALS['faz_inline_added'], 'enqueue_inline_bundle() hands wp_add_inline_script() the escaped sibling' );
$GLOBALS['faz_inline_added'] = array();
check( false === $inline->invoke( $frontend, 'faz-missing', 'js/missing.js' ), 'enqueue_inline_bundle() reports a missing source' );
check( array() === $GLOBALS['faz_inline_added'], 'a missing source adds no inline script' );
array_map( 'unlink', glob( $GLOBALS['faz_inline_dir'] . '/js/*' ) );
@rmdir( $GLOBALS['faz_inline_dir'] . '/js' );
@rmdir( $GLOBALS['faz_inline_dir'] );

// JSON built into inline scripts is HEX_TAG-encoded.
$src = file_get_contents( dirname( __DIR__, 2 ) . '/frontend/class-frontend.php' );
foreach ( array( '$gcm_json               = wp_json_encode( $gcm, JSON_HEX_TAG )', 'wp_json_encode( $tcf_config, JSON_HEX_TAG )', 'wp_json_encode( $this->gcm_datalayer_name(), JSON_HEX_TAG )', 'wp_json_encode( $default, JSON_HEX_TAG )' ) as $needle ) {
	check( false !== strpos( $src, $needle ), 'inline JSON uses JSON_HEX_TAG: ' . $needle );
}
$amp = file_get_contents( dirname( __DIR__, 2 ) . '/frontend/class-amp-consent.php' );
check( false !== strpos( $amp, 'wp_json_encode( $amp_config, JSON_HEX_TAG )' ), 'AMP consent JSON uses JSON_HEX_TAG' );

echo "inline-markup-source: $pass passed, $fail failed\n";
exit( $fail ? 1 : 0 );
