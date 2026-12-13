<?php
/** Source-contract and lock checks for the shared-state E2E batch runner. */

$source = file_get_contents( dirname( __DIR__, 2 ) . '/scripts/run-e2e-batches.sh' );
$checks = array(
	'one spec per clean batch is the default'       => false !== strpos( $source, 'BATCH_SIZE="${BATCH_SIZE:-1}"' ),
	'one Playwright worker is the default'           => false !== strpos( $source, 'E2E_WORKERS="${E2E_WORKERS:-1}"' ),
	'worker count is passed to Playwright'            => false !== strpos( $source, '--workers="$E2E_WORKERS"' ),
	'any failed batch marks the whole run failed'     => false !== strpos( $source, '[ "$rc" -eq 0 ] || overall_rc=1' ),
	'runner exits with the aggregate failure status' => false !== strpos( $source, 'exit "$overall_rc"' ),
	'ANSI cursor fragments are stripped from counts' => false !== strpos( $source, "sed -E 's/\\[[0-9;?]*[A-Za-z]//g'" ),
	'multisite spec stays in its isolated runner'     => false !== strpos( $source, '*release-verify-multisite-scanner.spec.ts) continue' ),
	'the lock is published with its owner in one step' => false !== strpos( $source, 'ln -s "$$" "$LOCK"' ),
);

/**
 * Runs the batch runner against $out with its lock check only, the worker
 * count pinned so an exported E2E_WORKERS cannot change the outcome.
 */
function faz_batch_lock_run( $out ) {
	$cmd = 'E2E_WORKERS=1 FAZ_E2E_LOCK_ONLY=1 E2E_BATCH_OUT=' . escapeshellarg( $out )
		. ' bash ' . escapeshellarg( dirname( __DIR__, 2 ) . '/scripts/run-e2e-batches.sh' ) . ' 2>&1';
	exec( $cmd, $lines, $rc );
	return array( $rc, implode( "\n", $lines ) );
}
function faz_batch_lock_dir( $name ) {
	$out = sys_get_temp_dir() . '/faz-batch-lock-' . $name . '-' . getmypid();
	@mkdir( $out, 0777, true );
	return $out;
}
function faz_batch_lock_clean( $out ) {
	foreach ( array_merge( glob( $out . '/*' ), glob( $out . '/.run-*' ) ) as $f ) {
		is_dir( $f ) && ! is_link( $f ) ? @rmdir( $f ) : @unlink( $f );
	}
	@rmdir( $out );
}

// A pid that is certainly dead: a child that has already exited.
$dead = (int) trim( shell_exec( 'sh -c \'echo $$\'' ) );

// Free directory: the run takes the lock and releases it on exit.
$out = faz_batch_lock_dir( 'free' );
list( $rc, $txt ) = faz_batch_lock_run( $out );
$checks['a free directory is locked']          = 0 === $rc && false !== strpos( $txt, 'locked by' );
$checks['... and the lock is released on exit'] = ! is_link( $out . '/.run-lock-pid' );
faz_batch_lock_clean( $out );

// Live holder: this PHP process. The second run stops and leaves everything.
$out = faz_batch_lock_dir( 'live' );
symlink( (string) getmypid(), $out . '/.run-lock-pid' );
file_put_contents( $out . '/commit.txt', "first-run\n" );
list( $rc, $txt ) = faz_batch_lock_run( $out );
$checks['a second run on a held directory exits 2']         = 2 === $rc && false !== strpos( $txt, 'Another E2E batch run (pid ' . getmypid() . ')' );
$checks['... and leaves the first run\'s commit.txt alone'] = "first-run\n" === file_get_contents( $out . '/commit.txt' );
$checks['... and does not release a lock it does not own']  = (string) getmypid() === readlink( $out . '/.run-lock-pid' );
faz_batch_lock_clean( $out );

// Dead holder: the lock is taken over and the run proceeds.
$out = faz_batch_lock_dir( 'dead' );
symlink( (string) $dead, $out . '/.run-lock-pid' );
list( $rc, $txt ) = faz_batch_lock_run( $out );
$checks['a dead holder\'s lock is taken over'] = $dead > 0 && 0 === $rc && false !== strpos( $txt, 'locked by' );
$checks['... and released by the new holder']   = ! is_link( $out . '/.run-lock-pid' );
faz_batch_lock_clean( $out );

// Something else at the lock path is refused, not removed.
$out = faz_batch_lock_dir( 'odd' );
@mkdir( $out . '/.run-lock-pid' );
list( $rc, $txt ) = faz_batch_lock_run( $out );
$checks['a non-link at the lock path stops the run'] = 2 === $rc && is_dir( $out . '/.run-lock-pid' );
faz_batch_lock_clean( $out );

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
