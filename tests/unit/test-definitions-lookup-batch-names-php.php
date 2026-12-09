<?php
/**
 * Auto-categorise matches the answer of cookies/scrape to the rows by name, so
 * lookup_batch() has to answer with the name it was asked about. A Web Storage
 * key can hold a percent-encoded character, which sanitize_text_field() takes
 * out: "_ga_%41" came back as "_ga_" and its row was never updated.
 *
 * Run: php tests/unit/test-definitions-lookup-batch-names-php.php
 */

namespace FazCookie\Admin\Modules\Scanner\Includes {
	class Cookie_Database {
		public static function lookup( $name ) {
			return 0 === strpos( $name, '_ga_' ) ? array( 'category' => 'analytics', 'description' => 'Google Analytics' ) : null;
		}
	}
}

namespace {
	define( 'ABSPATH', __DIR__ . '/' );
	// Like core, which also takes percent-encoded characters out.
	function sanitize_text_field( $value ) { return trim( preg_replace( '/%[a-f0-9]{2}/i', '', strip_tags( (string) $value ) ) ); }

	require_once dirname( __DIR__, 2 ) . '/includes/class-formatting.php';
	require_once dirname( __DIR__, 2 ) . '/includes/class-cookie-definitions.php';

	$definitions = ( new ReflectionClass( \FazCookie\Includes\Cookie_Definitions::class ) )->newInstanceWithoutConstructor();
	$asked       = array( '_ga_%41', '_ga_', '_ga_ABC' );
	$answered    = array_column( $definitions->lookup_batch( array_merge( $asked, array( '<b>_ga_x</b>', ' ' ) ) ), 'name' );
	$failed      = 0;
	foreach ( array(
		'each name comes back as it was asked'       => array_slice( $answered, 0, 3 ) === $asked,
		'markup is still removed and a blank skipped' => array( '_ga_x' ) === array_slice( $answered, 3 ),
	) as $label => $passes ) {
		echo ( $passes ? 'PASS' : 'FAIL' ) . ": {$label}\n";
		$failed += $passes ? 0 : 1;
	}
	exit( $failed ? 1 : 0 );
}
