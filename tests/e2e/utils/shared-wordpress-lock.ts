import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// These integration specs activate/deactivate real plugins and rewrite shared
// WordPress options. Playwright workers are separate processes, so an in-memory
// mutex cannot stop two files from changing the same installation at once.
const scope = createHash('sha1')
  .update(process.env.WP_PATH ?? process.env.WP_BASE_URL ?? 'faz-e2e-default')
  .digest('hex')
  .slice(0, 12);
const LOCK_DIR = join(tmpdir(), `faz-e2e-shared-wordpress-${scope}.lock`);
const OWNER_FILE = join(LOCK_DIR, 'owner.json');

// A live owner refreshes the directory mtime, but staleness is never decided by
// time alone: slow serial specs can legitimately exceed the old 15-minute TTL.
// The lock is recoverable only when the recorded process is no longer alive.
const STALE_MS = 2 * 60_000;
const HEARTBEAT_MS = 30_000;
const POLL_MS = 100;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
type LockOwner = { token: string; pid: number; createdAt: number };

// Reading owner.json can fail for a moment while the lock is fine. Only a file
// that stays unreadable across these attempts counts as gone.
const OWNER_READ_ATTEMPTS = 5;
const OWNER_READ_RETRY_MS = 100;

let heldToken: string | null = null;
// Set when this worker had the lock and found it gone or taken over.
let lostLock = false;
let heartbeat: ReturnType<typeof setInterval> | null = null;

function readOwnerOnce(): LockOwner | null {
  try {
    const value = JSON.parse(readFileSync(OWNER_FILE, 'utf8')) as Partial<LockOwner>;
    if (typeof value.token !== 'string' || typeof value.pid !== 'number' || typeof value.createdAt !== 'number') {
      return null;
    }
    return value as LockOwner;
  } catch {
    return null;
  }
}

/**
 * The recorded owner, or null when the file stays missing or unreadable. The
 * wait between attempts is synchronous, so nothing else in this worker changes
 * the lock in between.
 */
function readOwner(): LockOwner | null {
  for (let attempt = 1; ; attempt += 1) {
    const owner = readOwnerOnce();
    if (owner || attempt === OWNER_READ_ATTEMPTS) return owner;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, OWNER_READ_RETRY_MS);
  }
}

function processIsAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but cannot be signalled by this user.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function stopHeartbeat(): void {
  if (heartbeat) clearInterval(heartbeat);
  heartbeat = null;
}

/** Whether the lock on disk is still this worker's; records the loss if not. */
function stillOwner(): boolean {
  if (!heldToken) return false;
  if (readOwner()?.token === heldToken) return true;
  stopHeartbeat();
  heldToken = null;
  lostLock = true;
  return false;
}

function startHeartbeat(): void {
  heartbeat = setInterval(() => {
    if (!stillOwner()) return;
    try {
      const now = new Date();
      utimesSync(LOCK_DIR, now, now);
    } catch {
      // A lost/renamed lock is detected by stillOwner() on the next tick.
    }
  }, HEARTBEAT_MS);
  heartbeat.unref();
}

function recoverDeadLock(): boolean {
  try {
    if (Date.now() - statSync(LOCK_DIR).mtimeMs <= STALE_MS) return false;
    const owner = readOwner();
    if (owner && processIsAlive(owner.pid)) return false;
    // Reading may have taken several attempts: the lock can be a new one by now.
    if (Date.now() - statSync(LOCK_DIR).mtimeMs <= STALE_MS) return false;

    // Rename is the atomic claim: only one contender can quarantine this exact
    // stale directory. A new owner can create LOCK_DIR immediately afterwards,
    // and cleanup below can never delete that replacement.
    const staleDir = `${LOCK_DIR}.stale-${randomUUID()}`;
    renameSync(LOCK_DIR, staleDir);
    rmSync(staleDir, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

export async function acquireSharedWordPressLock(timeoutMs = 40 * 60_000): Promise<void> {
  if (heldToken) {
    throw new Error(`Shared WordPress E2E lock already held by this worker: ${LOCK_DIR}`);
  }
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      mkdirSync(LOCK_DIR);
      const owner: LockOwner = { token: randomUUID(), pid: process.pid, createdAt: Date.now() };
      try {
        writeFileSync(OWNER_FILE, JSON.stringify(owner), { encoding: 'utf8', flag: 'wx' });
      } catch (error) {
        rmSync(LOCK_DIR, { recursive: true, force: true });
        throw error;
      }
      heldToken = owner.token;
      lostLock = false;
      startHeartbeat();
      return;
    } catch {
      if (recoverDeadLock()) continue;
      if (Date.now() > deadline) {
        throw new Error(`Timed out acquiring shared WordPress E2E lock: ${LOCK_DIR}`);
      }
      await sleep(POLL_MS);
    }
  }
}

/**
 * Whether this worker may change the shared site, checked against the lock on
 * disk: 'held', 'lost' (it had the lock and no longer has it) or 'none' (it
 * never got it, or released it).
 */
export function sharedWordPressLockState(): 'held' | 'lost' | 'none' {
  if (stillOwner()) return 'held';
  return lostLock ? 'lost' : 'none';
}

export function releaseSharedWordPressLock(): void {
  stopHeartbeat();

  const token = heldToken;
  heldToken = null;
  lostLock = false;
  if (!token) return;

  const owner = readOwner();
  if (!owner || owner.token !== token) return;

  // The token check prevents an old holder from deleting a replacement lock.
  // Active owners are never reclaimed, so no valid contender can replace the
  // directory between this check and removal.
  rmSync(LOCK_DIR, { recursive: true, force: true });
}
