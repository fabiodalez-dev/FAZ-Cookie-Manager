/**
 * Runs every step of a spec's teardown, then reports the ones that failed.
 *
 * All specs share one WordPress site, so a teardown that stops at its first
 * error (a WP-CLI call that timed out, a page that closed early) leaves the
 * remaining options, banner rows and must-use plugins changed for every spec
 * after it. Each step is attempted whatever happened to the ones before it,
 * and the failures are thrown together at the end so none is lost.
 *
 * Restore only what was captured: Playwright runs afterAll after a failed
 * beforeAll too, so a step that writes a snapshot back must first check that
 * the snapshot was taken.
 */
export type TeardownStep = readonly [label: string, run: () => unknown];

export async function runTeardown(steps: readonly TeardownStep[]): Promise<void> {
  const failures: string[] = [];
  for (const [label, run] of steps) {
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
