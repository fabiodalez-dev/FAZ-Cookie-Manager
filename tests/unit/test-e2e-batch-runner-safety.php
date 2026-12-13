<?php
/** Source-contract checks for the shared-state E2E batch runner. */

$source = file_get_contents( dirname( __DIR__, 2 ) . '/scripts/run-e2e-batches.sh' );
$checks = array(
	'one spec per clean batch is the default'       => false !== strpos( $source, 'BATCH_SIZE="${BATCH_SIZE:-1}"' ),
	'one Playwright worker is the default'           => false !== strpos( $source, 'E2E_WORKERS="${E2E_WORKERS:-1}"' ),
	'worker count is passed to Playwright'            => false !== strpos( $source, '--workers="$E2E_WORKERS"' ),
	'any failed batch marks the whole run failed'     => false !== strpos( $source, '[ "$rc" -eq 0 ] || overall_rc=1' ),
	'runner exits with the aggregate failure status' => false !== strpos( $source, 'exit "$overall_rc"' ),
	'ANSI cursor fragments are stripped from counts' => false !== strpos( $source, "sed -E 's/\\[[0-9;?]*[A-Za-z]//g'" ),
	'multisite spec stays in its isolated runner'     => false !== strpos( $source, '*release-verify-multisite-scanner.spec.ts) continue' ),
	'a dead holder\'s lock is taken over'             => false !== strpos( $source, 'kill -0 "$holder"' ) && false !== strpos( $source, 'rm -rf "$LOCK"' ),
	'the lock is released on every exit'             => false !== strpos( $source, "trap 'rm -rf \"\$LOCK\"' EXIT" ),
);

// Behaviour: a second run on a directory a live run holds stops before writing.
// The holder here is this PHP process, alive for the whole check.
$out = sys_get_temp_dir() . '/faz-batch-lock-' . getmypid();
@mkdir( $out . '/.run-lock', 0777, true );
file_put_contents( $out . '/.run-lock/pid', (string) getmypid() );
file_put_contents( $out . '/commit.txt', "first-run\n" );
$cmd = 'E2E_BATCH_OUT=' . escapeshellarg( $out ) . ' bash ' . escapeshellarg( dirname( __DIR__, 2 ) . '/scripts/run-e2e-batches.sh' ) . ' 2>&1';
exec( $cmd, $lines, $rc );
$checks['a second run on a held directory exits 2']      = 2 === $rc && false !== strpos( implode( "\n", $lines ), 'Another E2E batch run' );
$checks['... and leaves the first run\'s commit.txt alone'] = "first-run\n" === file_get_contents( $out . '/commit.txt' );
$checks['... and does not release a lock it does not own'] = is_dir( $out . '/.run-lock' );
array_map( 'unlink', glob( $out . '/.run-lock/*' ) );
@rmdir( $out . '/.run-lock' );
@unlink( $out . '/commit.txt' );
@rmdir( $out );

$failed = 0;
foreach ( $checks as $label => $passed ) {
	if ( $passed ) {
		echo "  [PASS] {$label}\n";
	} else {
		$failed++;
		echo "  [FAIL] {$label}\n";
	}
}

if ( $failed ) {
	exit( 1 );
}
echo "E2E batch runner safety: " . count( $checks ) . " passed.\n";
