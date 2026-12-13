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
	'the lock is released on exit, only if still ours' => false !== strpos( $source, "trap '[ \"\$(cat \"\$LOCK/pid\" 2>/dev/null)\" = \"\$\$\" ] && rm -rf \"\$LOCK\"' EXIT" ),
);

// Behaviour: a lock made a moment ago, pid not written yet, is not taken over.
// The pid lands half a second later, as a slow first run would write it.
$out0 = sys_get_temp_dir() . '/faz-batch-lock-fresh-' . getmypid();
@mkdir( $out0 . '/.run-lock', 0777, true );
file_put_contents( $out0 . '/commit.txt', "first-run\n" );
$proc = proc_open(
	'E2E_BATCH_OUT=' . escapeshellarg( $out0 ) . ' bash ' . escapeshellarg( dirname( __DIR__, 2 ) . '/scripts/run-e2e-batches.sh' ) . ' 2>&1',
	array( 1 => array( 'pipe', 'w' ) ),
	$pipes
);
usleep( 500000 );
file_put_contents( $out0 . '/.run-lock/pid', (string) getmypid() );
$fresh_out = stream_get_contents( $pipes[1] );
fclose( $pipes[1] );
$fresh_rc = proc_close( $proc );
$checks['a lock whose pid is not written yet is not taken over'] = 2 === $fresh_rc && false !== strpos( $fresh_out, 'Another E2E batch run' );
$checks['... and that lock is left in place']                    = is_file( $out0 . '/.run-lock/pid' );
array_map( 'unlink', glob( $out0 . '/.run-lock/*' ) );
@rmdir( $out0 . '/.run-lock' );
@unlink( $out0 . '/commit.txt' );
@rmdir( $out0 );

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
