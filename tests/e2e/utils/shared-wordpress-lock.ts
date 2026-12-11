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

/** A cross-process lock: a directory whose creation is the atomic claim. */
class DirectoryLock {
  private readonly dir: string;
  private readonly ownerFile: string;
  private heldToken: string | null = null;
  // Set when this process had the lock and found it gone or taken over.
  private lostLock = false;
  private heartbeat: ReturnType<typeof setInterval> | null = null;

  constructor(name: string) {
    this.dir = join(tmpdir(), `faz-e2e-${name}-${scope}.lock`);
    this.ownerFile = join(this.dir, 'owner.json');
  }

  get path(): string {
    return this.dir;
  }

  private readOwnerOnce(): LockOwner | null {
    try {
      const value = JSON.parse(readFileSync(this.ownerFile, 'utf8')) as Partial<LockOwner>;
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
   * wait between attempts is synchronous, so nothing else in this process
   * changes the lock in between.
   */
  owner(): LockOwner | null {
    for (let attempt = 1; ; attempt += 1) {
      const owner = this.readOwnerOnce();
      if (owner || attempt === OWNER_READ_ATTEMPTS) return owner;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, OWNER_READ_RETRY_MS);
    }
  }

  private stopHeartbeat(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
  }

  /** Whether the lock on disk is still this process's; records the loss if not. */
  private stillOwner(): boolean {
    if (!this.heldToken) return false;
    if (this.owner()?.token === this.heldToken) return true;
    this.stopHeartbeat();
    this.heldToken = null;
    this.lostLock = true;
    return false;
  }

  private startHeartbeat(): void {
    this.heartbeat = setInterval(() => {
      if (!this.stillOwner()) return;
      try {
        const now = new Date();
        utimesSync(this.dir, now, now);
      } catch {
        // A lost/renamed lock is detected by stillOwner() on the next tick.
      }
    }, HEARTBEAT_MS);
    this.heartbeat.unref();
  }

  private recoverDeadLock(): boolean {
    try {
      if (Date.now() - statSync(this.dir).mtimeMs <= STALE_MS) return false;
      const owner = this.owner();
      if (owner && processIsAlive(owner.pid)) return false;
      // Reading may have taken several attempts: the lock can be a new one by now.
      if (Date.now() - statSync(this.dir).mtimeMs <= STALE_MS) return false;

      // Rename is the atomic claim: only one contender can quarantine this exact
      // stale directory. A new owner can create the directory immediately
      // afterwards, and cleanup below can never delete that replacement.
      const staleDir = `${this.dir}.stale-${randomUUID()}`;
      renameSync(this.dir, staleDir);
      rmSync(staleDir, { recursive: true, force: true });
      return true;
    } catch {
      return false;
    }
  }

  async acquire(timeoutMs: number, onWait?: (owner: LockOwner | null) => void): Promise<void> {
    if (this.heldToken) {
      throw new Error(`E2E lock already held by this process: ${this.dir}`);
    }
    const deadline = Date.now() + timeoutMs;
    let announced = false;
    for (;;) {
      try {
        mkdirSync(this.dir);
        const owner: LockOwner = { token: randomUUID(), pid: process.pid, createdAt: Date.now() };
        try {
          writeFileSync(this.ownerFile, JSON.stringify(owner), { encoding: 'utf8', flag: 'wx' });
        } catch (error) {
          rmSync(this.dir, { recursive: true, force: true });
          throw error;
        }
        this.heldToken = owner.token;
        this.lostLock = false;
        this.startHeartbeat();
        return;
      } catch {
        if (this.recoverDeadLock()) continue;
        if (Date.now() > deadline) {
          throw new Error(`Timed out acquiring E2E lock: ${this.dir}`);
        }
        if (!announced && onWait) {
          announced = true;
          onWait(this.owner());
        }
        await sleep(POLL_MS);
      }
    }
  }

  /**
   * Whether this process may change the shared site, checked against the lock
   * on disk: 'held', 'lost' (it had the lock and no longer has it) or 'none'
   * (it never got it, or released it).
   */
  state(): 'held' | 'lost' | 'none' {
    if (this.stillOwner()) return 'held';
    return this.lostLock ? 'lost' : 'none';
  }

  release(): void {
    this.stopHeartbeat();

    const token = this.heldToken;
    this.heldToken = null;
    this.lostLock = false;
    if (!token) return;

    const owner = this.owner();
    if (!owner || owner.token !== token) return;

    // The token check prevents an old holder from deleting a replacement lock.
    // Active owners are never reclaimed, so no valid contender can replace the
    // directory between this check and removal.
    rmSync(this.dir, { recursive: true, force: true });
  }
}

/** Held by a spec, in its worker, while it rewrites plugins or shared options. */
const specLock = new DirectoryLock('shared-wordpress');

/**
 * Held by the Playwright runner for a whole run. The spec lock only covers the
 * specs that take it, so two runs against one site — two developers, two
 * agents, a batch run and a single spec — still interleaved every other spec,
 * each run resetting the banner and options under the other's assertions.
 * With this lock a second run waits for the first to finish.
 */
const runLock = new DirectoryLock('run');

export async function acquireSharedWordPressLock(timeoutMs = 40 * 60_000): Promise<void> {
  await specLock.acquire(timeoutMs);
}

export function sharedWordPressLockState(): 'held' | 'lost' | 'none' {
  return specLock.state();
}

export function releaseSharedWordPressLock(): void {
  specLock.release();
}

export async function acquireRunLock(timeoutMs = 3 * 60 * 60_000): Promise<void> {
  await runLock.acquire(timeoutMs, (owner) => {
    const since = owner ? ` (pid ${owner.pid}, since ${new Date(owner.createdAt).toLocaleTimeString()})` : '';
    console.log(`\n  Another E2E run is using this WordPress${since}; waiting for it to finish.\n  Lock: ${runLock.path}\n`);
  });
}

export function releaseRunLock(): void {
  runLock.release();
}
