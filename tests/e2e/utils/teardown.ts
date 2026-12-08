import { expect } from '@playwright/test';
import { releaseSharedWordPressLock, sharedWordPressLockState } from './shared-wordpress-lock';
import { wpEval } from './wp-env';

/**
 * Runs every step of a spec's teardown, releases the shared WordPress lock,
 * then reports the steps that failed. For specs that take the lock first thing
 * in beforeAll.
 *
 * All specs share one WordPress site, so a teardown that stops at its first
 * error (a WP-CLI call that timed out, a page that closed early) leaves the
 * remaining options, banner rows and must-use plugins changed for every spec
 * after it. Each step is attempted whatever happened to the ones before it,
 * and the failures are thrown together at the end so none is lost.
 *
 * Without the lock no step runs, because the site may be in use by the run that
 * has it. A worker that never got it has nothing to undo. One that had it and
 * lost it does, and fails here with the list of what was left behind.
 * Playwright calls afterAll even when beforeAll failed, so a setup that fails
 * with the lock in hand is cleaned up as usual.
 *
 * Restore only what was captured: a setup can also fail between taking the
 * lock and reading a snapshot, so a step that writes one back must first check
 * that it was taken.
 */
export type TeardownStep = readonly [label: string, run: () => unknown];

const LOCK_GONE = 'this worker no longer holds the shared WordPress lock and another run may be using the site';

export async function runTeardown(steps: readonly TeardownStep[]): Promise<void> {
  if (sharedWordPressLockState() === 'none') return;
  const failures: string[] = [];
  for (const [index, [label, run]] of steps.entries()) {
    // Again before each step: the lock can be lost while an earlier one waits.
    if (sharedWordPressLockState() !== 'held') {
      failures.push(`Not run, because ${LOCK_GONE}: ${steps.slice(index).map(([name]) => name).join(', ')}.`);
      break;
    }
    try {
      await run();
    } catch (error) {
      failures.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  try {
    releaseSharedWordPressLock();
  } catch (error) {
    failures.push(`shared WordPress lock: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (failures.length > 0) {
    throw new Error(`Teardown steps failed:\n${failures.join('\n')}`);
  }
}

/**
 * PHP for restoreSite(): what its body restores things with. WordPress reports
 * a failed write with a return value and goes on, so each of these records the
 * failure instead of losing it.
 */
const RESTORE_HELPERS = `
  global $wpdb;
  $failed = array();
  // For a $wpdb write or a delete that answers false when it failed. 0 rows is
  // a row that was already as it should be.
  $check = static function ( $what, $result ) use ( &$failed ) {
    global $wpdb;
    if ( false === $result ) { $failed[] = rtrim( $what . ': ' . $wpdb->last_error, ': ' ); }
  };
  // update_option() and delete_option() also answer false when there was
  // nothing to change, so a false is checked against the stored value.
  $set_option = static function ( $name, $value ) use ( $check ) {
    if ( ! update_option( $name, $value ) ) { $check( 'option ' . $name, maybe_serialize( get_option( $name ) ) === maybe_serialize( $value ) ); }
  };
  $drop_option = static function ( $name ) use ( $check ) {
    if ( ! delete_option( $name ) ) { $check( 'option ' . $name, null === get_option( $name, null ) ); }
  };
  $drop_transient = static function ( $name ) use ( $check ) {
    if ( ! delete_transient( $name ) ) { $check( 'transient ' . $name, false === get_transient( $name ) ); }
  };
  // A snapshot taken with maybe_serialize( get_option() ): false or '' is an absent option.
  $restore_option = static function ( $name, $snapshot ) use ( $set_option, $drop_option ) {
    $value = maybe_unserialize( $snapshot );
    if ( false === $value || '' === $value ) { $drop_option( $name ); } else { $set_option( $name, $value ); }
  };
  $delete_post = static function ( $id ) use ( $check ) {
    if ( get_post( $id ) ) { $check( 'post ' . $id, (bool) wp_delete_post( $id, true ) ); }
  };
  $delete_page = static function ( $slug ) use ( $delete_post ) {
    $page = get_page_by_path( $slug, OBJECT, 'page' );
    if ( $page ) { $delete_post( $page->ID ); }
  };
  $remove_file = static function ( $file ) use ( $check ) {
    if ( file_exists( $file ) ) { $check( 'file ' . $file, @unlink( $file ) ); }
  };
`;

/**
 * Runs PHP that puts the site back, and throws if any of its writes failed.
 *
 * The body uses the helpers above ($check, $set_option, $drop_option,
 * $drop_transient, $restore_option, $delete_post, $delete_page, $remove_file),
 * does all its writes and then clears the caches. The failures are reported
 * after the body has finished, so one of them never keeps the rest from being
 * restored. The body must not return early: the report would be skipped.
 *
 * It writes only while this worker holds the shared lock. `what` names the
 * restore in the error when it does not; a runTeardown() step and
 * restoreInTest() have their label for that.
 */
export function restoreSite(body: string, what = ''): void {
  if (sharedWordPressLockState() !== 'held') {
    throw new Error(`Not restored${what ? ` (${what})` : ''}: ${LOCK_GONE}.`);
  }
  wpEval(`${RESTORE_HELPERS}\n${body}\n;if ( $failed ) { WP_CLI::error( 'Not restored: ' . implode( '; ', $failed ) ); }`);
}

/**
 * Puts something back in the `finally` of a test. An error thrown there replaces
 * the one the test failed with, and the report loses the cause. This one is
 * reported next to it, and fails a test that had passed. It never throws, so
 * what comes after it in the block (closing the browser context) still runs.
 *
 * Without the shared lock nothing is put back, through WP-CLI or REST alike.
 */
export async function restoreInTest(what: string, run: () => unknown): Promise<void> {
  let failure = '';
  try {
    if (sharedWordPressLockState() !== 'held') throw new Error(`Not run, because ${LOCK_GONE}.`);
    await run();
  } catch (error) {
    failure = (error instanceof Error ? error.message : String(error)) || 'failed';
  }
  expect.soft(failure, `${what}: put back after the test`).toBe('');
}
