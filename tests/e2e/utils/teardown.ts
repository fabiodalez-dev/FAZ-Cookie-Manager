import { holdsSharedWordPressLock, releaseSharedWordPressLock } from './shared-wordpress-lock';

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
 * Without the lock no step runs. Playwright calls afterAll even when beforeAll
 * failed, and if it failed waiting for the lock, this worker has changed nothing
 * and the pages, fixtures and options the steps would remove belong to the
 * worker that holds it. A setup that fails after the lock was taken is cleaned
 * up as usual.
 *
 * Restore only what was captured: a setup can also fail between taking the
 * lock and reading a snapshot, so a step that writes one back must first check
 * that it was taken.
 */
export type TeardownStep = readonly [label: string, run: () => unknown];

export async function runTeardown(steps: readonly TeardownStep[]): Promise<void> {
  if (!holdsSharedWordPressLock()) return;
  const failures: string[] = [];
  const allSteps: readonly TeardownStep[] = [...steps, ['shared WordPress lock', releaseSharedWordPressLock]];
  for (const [label, run] of allSteps) {
    try {
      await run();
    } catch (error) {
      failures.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(`Teardown steps failed:\n${failures.join('\n')}`);
  }
}
