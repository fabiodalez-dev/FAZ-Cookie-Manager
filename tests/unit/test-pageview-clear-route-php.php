<?php
/**
 * DELETE /faz/v1/pageviews/stats (#427) is guarded like every other delete
 * route: Rest_Controller::delete_item_permissions_check(), i.e.
 * manage_options plus a valid REST nonce. A later edit that swaps the
 * callback (or drops it for __return_true, as the public POST next to it
 * has on purpose) fails here before it reaches a site.
 *
 * Run: php tests/unit/test-pageview-clear-route-php.php
 */

namespace {
	if ( ! defined( 'ABSPATH' ) ) {
		define( 'ABSPATH', __DIR__ . '/' );
	}
	$GLOBALS['routes'] = array();

	class WP_REST_Controller {}
	class WP_REST_Server {
		const READABLE   = 'GET';
		const CREATABLE  = 'POST';
		const EDITABLE   = 'POST, PUT, PATCH';
		const DELETABLE  = 'DELETE';
		const ALLMETHODS = 'GET, POST, PUT, PATCH, DELETE';
	}
	class WP_Error {}
	function register_rest_route( $namespace, $route, $args = array(), $override = false ) {
		$GLOBALS['routes'][] = array( $namespace . $route, $args );
		return true;
	}
	function add_action() { return true; }
	function add_filter() { return true; }
	function apply_filters( $tag, $value ) { return $value; }
	function __( $text ) { return $text; }
	function absint( $v ) { return abs( (int) $v ); }
	function get_option( $key, $default = false ) { return $default; }
	function update_option() { return true; }
	function sanitize_text_field( $v ) { return trim( (string) $v ); }
	function current_time( $type, $gmt = 0 ) { return '2026-12-12 12:00:00'; }

	require_once dirname( __DIR__, 2 ) . '/includes/class-rest-controller.php';
	require_once dirname( __DIR__, 2 ) . '/admin/modules/pageviews/includes/class-controller.php';
	require_once dirname( __DIR__, 2 ) . '/admin/modules/pageviews/api/class-api.php';

	$passed = 0;
	$failed = 0;
	function route_check( $ok, $label ) {
		global $passed, $failed;
		if ( $ok ) { ++$passed; echo "  [PASS] {$label}\n"; }
		else { ++$failed; echo "  [FAIL] {$label}\n"; }
	}

	$api = ( new \ReflectionClass( \FazCookie\Admin\Modules\Pageviews\Api\Api::class ) )->newInstanceWithoutConstructor();
	$api->register_routes();

	// A route's args are one endpoint array or a list of them.
	$endpoints = array();
	foreach ( $GLOBALS['routes'] as list( $path, $args ) ) {
		$list = isset( $args['methods'] ) || isset( $args['callback'] ) ? array( $args ) : $args;
		foreach ( $list as $endpoint ) {
			if ( is_array( $endpoint ) && isset( $endpoint['methods'] ) ) {
				$endpoints[] = array( $path, $endpoint );
			}
		}
	}
	$clear = array_values( array_filter( $endpoints, static function ( $e ) {
		return 'faz/v1/pageviews/stats' === $e[0] && false !== strpos( (string) $e[1]['methods'], 'DELETE' );
	} ) );

	route_check( 1 === count( $clear ), 'DELETE /faz/v1/pageviews/stats is registered once' );
	$endpoint = $clear ? $clear[0][1] : array();
	route_check( isset( $endpoint['permission_callback'] ) && is_array( $endpoint['permission_callback'] )
		&& $api === $endpoint['permission_callback'][0] && 'delete_item_permissions_check' === $endpoint['permission_callback'][1],
		'it is guarded by delete_item_permissions_check (manage_options + nonce)' );
	route_check( isset( $endpoint['callback'] ) && array( $api, 'clear_stats' ) === $endpoint['callback'],
		'and handled by Api::clear_stats()' );
	route_check( 'DELETE' === ( $endpoint['methods'] ?? '' ), 'and answers DELETE only' );

	echo "\npageview-clear-route: {$passed} passed, {$failed} failed\n";
	exit( $failed > 0 ? 1 : 0 );
}
