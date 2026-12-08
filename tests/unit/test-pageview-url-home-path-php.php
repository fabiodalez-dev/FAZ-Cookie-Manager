<?php
/**
 * The pageview beacon names the page with its path once (issue #415).
 *
 * class-frontend.php built `_fazPageviewConfig.pageUrl` as
 * home_url( add_query_arg( array(), false ) ). REQUEST_URI already holds the
 * path home_url() has, so on a translated TranslatePress / WPML / Polylang
 * request (home_url() = https://example.com/ca) the page /ca/classes/ became
 * https://example.com/ca/ca/classes, and on a subdirectory install /blog/x/
 * became /blog/blog/x. Google crawled the URL out of the inline script and
 * reported it as a 404.
 *
 * Drives the real faz_request_url_on_home() and faz_normalize_page_url() from
 * includes/class-utils.php, and checks that the frontend uses the helper.
 *
 * Run: php tests/unit/test-pageview-url-home-path-php.php
 */

define( 'ABSPATH', __DIR__ . '/' );

$GLOBALS['faz_pv_home'] = 'https://example.com';
function home_url( $path = '' ) { return $GLOBALS['faz_pv_home'] . ( '' === $path ? '' : '/' . ltrim( $path, '/' ) ); }
function wp_parse_url( $url, $component = -1 ) { return parse_url( $url, $component ); }
function absint( $v ) { return abs( (int) $v ); }
function add_filter() { return true; }
function add_action() { return true; }

require_once dirname( __DIR__, 2 ) . '/includes/class-utils.php';

$pass = 0;
$fail = 0;
function pv_ok( $actual, $expected, $label ) {
	global $pass, $fail;
	if ( $actual === $expected ) { ++$pass; echo "  [PASS] $label\n"; }
	else { ++$fail; echo "  [FAIL] $label\n      expected: $expected\n      actual:   $actual\n"; }
}
// What the frontend bakes into _fazPageviewConfig.pageUrl.
function pv_url( $request_uri, $home ) {
	$GLOBALS['faz_pv_home'] = $home;
	return faz_normalize_page_url( faz_request_url_on_home( $request_uri ) );
}

echo "\n== Pageview pageUrl keeps the home path once ==\n\n";

pv_ok( pv_url( '/ca/classes/', 'https://example.com/ca' ), 'https://example.com/ca/classes', '01 a language folder in home_url() is not doubled' );
pv_ok( pv_url( '/classes/', 'https://example.com' ), 'https://example.com/classes', '02 the default language (no prefix) is unchanged' );
pv_ok( pv_url( '/blog/hello-world/', 'https://example.com/blog' ), 'https://example.com/blog/hello-world', '03 a subdirectory install keeps its folder once' );
pv_ok( pv_url( '/blog/es/hola/', 'https://example.com/blog/es' ), 'https://example.com/blog/es/hola', '04 subdirectory plus language folder' );
pv_ok( pv_url( '/ca/', 'https://example.com/ca' ), 'https://example.com/ca', '05 the translated home page' );
pv_ok( pv_url( '/', 'https://example.com' ), 'https://example.com/', '06 the home page keeps its slash' );
pv_ok( pv_url( '/ca/classes/?utm_source=x&page_id=7', 'https://example.com/ca' ), 'https://example.com/ca/classes?page_id=7', '07 routing query kept, campaign query dropped' );
pv_ok( pv_url( '/x/', 'http://example.com:8080/x' ), 'http://example.com:8080/x', '08 the home port is kept' );
pv_ok( pv_url( '//evil.test/x', 'https://example.com' ), 'https://example.com/evil.test/x', '09 a protocol-relative request cannot change the host' );

// Fallback: a home_url() with no usable scheme and host. The helper keeps the
// request path once, root-relative, instead of rebuilding it on home_url().
echo "\n-- home_url() without an origin --\n";
$GLOBALS['faz_pv_home'] = 'http:///ca'; // parse_url() refuses it.
pv_ok( faz_request_url_on_home( '/ca/classes/' ), '/ca/classes/', '10 an unparsable home_url() leaves the request path as it is' );
$GLOBALS['faz_pv_home'] = '//example.com/ca'; // no scheme.
pv_ok( faz_request_url_on_home( '/ca/classes/?page_id=7' ), '/ca/classes/?page_id=7', '11 a home_url() without a scheme keeps path and query once' );
$GLOBALS['faz_pv_home'] = '/ca'; // no host.
pv_ok( faz_request_url_on_home( 'ca/classes/' ), '/ca/classes/', '12 a home_url() without a host still roots the request path' );
pv_ok( pv_url( '/ca/classes/?utm_source=x', '/ca' ), '/ca/classes', '13 and the normalised pageUrl is the path once, campaign query dropped' );
$GLOBALS['faz_pv_home'] = 'https://example.com';

// The frontend must build the pageview URL through the helper, not home_url( $request_uri ).
$frontend = file_get_contents( dirname( __DIR__, 2 ) . '/frontend/class-frontend.php' );
pv_ok( (bool) preg_match( '/\$pv_url\s*=\s*faz_request_url_on_home\(\s*add_query_arg\(/', $frontend ), true, '14 class-frontend.php builds pageUrl with faz_request_url_on_home()' );
pv_ok( (bool) preg_match( '/home_url\(\s*add_query_arg\(\s*array\(\)\s*,\s*false\s*\)\s*\)/', $frontend ), false, '15 no home_url( add_query_arg( array(), false ) ) left in class-frontend.php' );

echo "\nPassed: $pass\nFailed: $fail\n";
exit( $fail > 0 ? 1 : 0 );
