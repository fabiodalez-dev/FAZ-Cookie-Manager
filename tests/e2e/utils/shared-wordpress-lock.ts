import { createHash, randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// These integration specs activate/deactivate real plugins and rewrite shared
// WordPress options. Playwright workers are separate processes, so an in-memory
// mutex cannot stop two files from changing the same installation at once.
//
// The locks live in tmpdir(): they coordinate the processes that share it — the
// runs on one machine — and nothing across hosts or containers with their own
// /tmp. The key is the installation's canonical path, so /site, /site/ and a
// symlink to it are one site, not three.
function siteKey(): string {
  const wpPath = process.env.WP_PATH;
  if (wpPath) {
    const absolute = resolve(wpPath);
    try {
      return realpathSync(absolute);
    } catch {
      return absolute;
    }
  }
  const baseUrl = process.env.WP_BASE_URL;
  return baseUrl ? baseUrl.replace(/\/+$/, '') : 'faz-e2e-default';
}

const scope = createHash('sha1').update(siteKey()).digest('hex').slice(0, 12);

/** A file in tmpdir that belongs to this WordPress installation. */
export function siteStatePath(name: string): string {
  return join(tmpdir(), `faz-e2e-${name}-${scope}`);
}

// A live owner refreshes the directory mtime, but staleness is never decided by
// time alone: slow serial specs can legitimately exceed the old 15-minute TTL.
// The lock is recoverable only when the recorded process is no longer alive.
const STALE_MS = 2 * 60_000;
const HEARTBEAT_MS = 30_000;
const POLL_MS = 100;
// A recovery claim is reclaimed only when its holder is dead. A claim with no
// holder record yet is given this long to get one: the gap is a mkdir and a
// write, and only a holder that died inside it leaves the claim bare.
const RECOVERY_BARE_MS = 30_000;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
type LockOwner = { token: string; pid: number; createdAt: number };

/**
 * What owner.json says. Only ENOENT proves the file is not there: a permission
 * or I/O error, or a file that does not parse, says nothing about whether the
 * owner is alive, so it is 'unknown' and never grounds for taking the lock.
 */
type OwnerRead = { state: 'ok'; owner: LockOwner } | { state: 'missing' } | { state: 'unknown'; reason: string };

// Reading owner.json can fail for a moment while the lock is fine (the owner
// is between mkdir and its write). Only a result that holds across these
// attempts counts.
const OWNER_READ_ATTEMPTS = 5;
const OWNER_READ_RETRY_MS = 100;

const errorCode = (error: unknown): string | undefined => (error as NodeJS.ErrnoException)?.code;
const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function processIsAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but cannot be signalled by this user.
    return errorCode(error) === 'EPERM';
  }
}

/**
 * Publishes a complete file at a path that must not exist yet. The content is
 * written to a private temporary name and hard-linked into place, so readers
 * see the whole record or nothing: a process that dies mid-write leaves a
 * stray temporary file, never a truncated record that blocks recovery for
 * good. Fails with EEXIST when the path is taken and ENOENT when the
 * directory is gone, like an exclusive write.
 */
function publishOnce(path: string, content: string): void {
  const temporary = `${path}.tmp-${randomUUID()}`;
  writeFileSync(temporary, content, { encoding: 'utf8', flag: 'wx' });
  try {
    linkSync(temporary, path);
  } catch (error) {
    removeQuietly(temporary);
    throw error;
  }
  // Once linked, the record is published: a temporary name that cannot be
  // removed is litter, not a failed publication that loses the claim.
  removeQuietly(temporary);
}

function removeQuietly(path: string): void {
  try {
    rmSync(path, { force: true });
  } catch {
    // Best effort; the stray file sits inside the lock directory and goes
    // with it.
  }
}

function removeTreeQuietly(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true });
  } catch {
    // A leftover staging directory holds nothing anyone reads.
  }
}

function ageMs(path: string): number | null {
  try {
    return Date.now() - statSync(path).mtimeMs;
  } catch {
    return null;
  }
}

/**
 * A cross-process lock: a directory, renamed into place with its owner record
 * already inside, whose arrival is the atomic claim.
 *
 * Only two things ever remove the directory: its owner on release, after
 * checking its token, and recovery of a dead owner's lock. Recovery runs under
 * a second claim (the .recovering directory), so two contenders can never both
 * act on one stale lock — without it, the slower one's rename moved the lock
 * the faster one had just created. A failed acquisition never removes anything:
 * by then the directory may be someone else's.
 */
class DirectoryLock {
  private readonly dir: string;
  private readonly ownerFile: string;
  private readonly recoveryDir: string;
  private heldToken: string | null = null;
  // Set when this process had the lock and found it gone or taken over.
  private lostLock = false;
  private heartbeat: ReturnType<typeof setInterval> | null = null;

  constructor(name: string) {
    this.dir = `${siteStatePath(name)}.lock`;
    this.ownerFile = join(this.dir, 'owner.json');
    this.recoveryDir = `${this.dir}.recovering`;
  }

  get path(): string {
    return this.dir;
  }

  private readOwnerOnce(): OwnerRead {
    let raw: string;
    try {
      raw = readFileSync(this.ownerFile, 'utf8');
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return { state: 'missing' };
      return { state: 'unknown', reason: errorText(error) };
    }
    try {
      const value = JSON.parse(raw) as Partial<LockOwner>;
      if (typeof value.token === 'string' && typeof value.pid === 'number' && typeof value.createdAt === 'number') {
        return { state: 'ok', owner: value as LockOwner };
      }
    } catch {
      // Falls through: an unparseable file is as inconclusive as a bad shape.
    }
    return { state: 'unknown', reason: `${this.ownerFile} is not a lock owner record` };
  }

  /**
   * The recorded owner, retried while it is not readable. The wait between
   * attempts is synchronous, so nothing else in this process changes the lock
   * in between.
   */
  owner(): OwnerRead {
    for (let attempt = 1; ; attempt += 1) {
      const read = this.readOwnerOnce();
      if (read.state === 'ok' || attempt === OWNER_READ_ATTEMPTS) return read;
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
    const read = this.owner();
    // An unreadable record is not proof of loss, and recovery refuses to act on
    // one, so the lock is still ours.
    if (read.state === 'unknown') return true;
    if (read.state === 'ok' && read.owner.token === this.heldToken) return true;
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

  /**
   * The right to recover this lock, held by one contender at a time. Returns
   * the claim's token, or null when another contender holds it.
   */
  private claimRecovery(): string | null {
    const holderFile = join(this.recoveryDir, 'holder.json');
    try {
      mkdirSync(this.recoveryDir);
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') return null;
      this.reclaimAbandonedRecovery(holderFile);
      return null;
    }
    const token = randomUUID();
    try {
      publishOnce(holderFile, JSON.stringify({ token, pid: process.pid }));
      return token;
    } catch {
      // The bare claim was reclaimed while this process stalled; it is not ours.
      return null;
    }
  }

  /**
   * Clears a claim whose holder died mid-recovery. Never by age alone: a holder
   * that is merely slow or suspended keeps its claim, so it can never come back
   * to find its recovery redone — or its finally clearing a successor's claim.
   */
  private reclaimAbandonedRecovery(holderFile: string): void {
    let abandoned = false;
    try {
      const holder = JSON.parse(readFileSync(holderFile, 'utf8')) as { pid?: unknown };
      abandoned = typeof holder.pid === 'number' && !processIsAlive(holder.pid);
    } catch (error) {
      const age = ageMs(this.recoveryDir);
      abandoned = errorCode(error) === 'ENOENT' && age !== null && age > RECOVERY_BARE_MS;
    }
    if (!abandoned) return;
    // Quarantine by rename so that only one contender clears it; the claim is
    // retried on the next poll.
    //
    // Known, accepted window: two contenders that both read the same dead
    // holder can race here. If the first clears the claim and a third process
    // publishes a new one before the second renames, the second moves that
    // live claim aside. It takes a recoverer that died mid-recovery, then
    // three processes interleaving within milliseconds; closing it for good
    // needs a lock the kernel releases on death, not more directory checks.
    try {
      const quarantine = `${this.recoveryDir}.stale-${randomUUID()}`;
      renameSync(this.recoveryDir, quarantine);
      rmSync(quarantine, { recursive: true, force: true });
    } catch {
      // Someone else cleared it first.
    }
  }

  /** Gives up the recovery claim, only if it is still the one this process took. */
  private releaseRecovery(token: string): void {
    try {
      const holder = JSON.parse(readFileSync(join(this.recoveryDir, 'holder.json'), 'utf8')) as { token?: unknown };
      if (holder.token !== token) return;
    } catch {
      return;
    }
    rmSync(this.recoveryDir, { recursive: true, force: true });
  }

  private recoverDeadLock(): boolean {
    // Cheap check first, so a live lock costs no claim.
    const before = ageMs(this.dir);
    if (before === null || before <= STALE_MS) return false;
    const claim = this.claimRecovery();
    if (!claim) return false;
    try {
      // Under the claim nothing else removes or replaces this directory: its
      // owner is not refreshing it, and no other contender may recover it.
      const age = ageMs(this.dir);
      if (age === null || age <= STALE_MS) return false;
      const read = this.owner();
      if (read.state === 'unknown') return false;
      if (read.state === 'ok' && processIsAlive(read.owner.pid)) return false;
      // Reading may have taken several attempts: a slow owner can have written
      // its record and refreshed the directory meanwhile.
      const after = ageMs(this.dir);
      if (after === null || after <= STALE_MS) return false;

      const staleDir = `${this.dir}.stale-${randomUUID()}`;
      renameSync(this.dir, staleDir);
      rmSync(staleDir, { recursive: true, force: true });
      return true;
    } catch {
      return false;
    } finally {
      this.releaseRecovery(claim);
    }
  }

  async acquire(timeoutMs: number, onWait?: (owner: LockOwner | null) => void): Promise<void> {
    if (this.heldToken) {
      throw new Error(`E2E lock already held by this process: ${this.dir}`);
    }
    const deadline = Date.now() + timeoutMs;
    let announced = false;
    for (;;) {
      // The lock appears whole: the owner record is written into a private
      // directory, which is then renamed onto the lock path. A lock path that
      // exists without its record would read as abandoned to a recoverer, and
      // a holder suspended between creating it and writing the record could
      // come back to find its lock moved aside after it had already started
      // preparing the site. rename() fails on a non-empty target, so of two
      // contenders exactly one gets the path.
      const owner: LockOwner = { token: randomUUID(), pid: process.pid, createdAt: Date.now() };
      const staging = `${this.dir}.new-${randomUUID()}`;
      try {
        mkdirSync(staging);
        publishOnce(join(staging, 'owner.json'), JSON.stringify(owner));
      } catch (error) {
        removeTreeQuietly(staging);
        throw new Error(`Cannot prepare the E2E lock ${this.dir}: ${errorText(error)}`);
      }
      try {
        renameSync(staging, this.dir);
      } catch (error) {
        removeTreeQuietly(staging);
        // Only an existing lock is contention. Anything else — a missing or
        // read-only TMPDIR — will not go away by waiting.
        const code = errorCode(error);
        if (code !== 'EEXIST' && code !== 'ENOTEMPTY') {
          throw new Error(`Cannot create the E2E lock ${this.dir}: ${errorText(error)}`);
        }
        if (this.recoverDeadLock()) continue;
        if (Date.now() > deadline) {
          const read = this.owner();
          const hint = read.state === 'unknown'
            ? ` Its owner record cannot be read (${read.reason}); if no run is active, remove the directory.`
            : '';
          throw new Error(`Timed out acquiring E2E lock: ${this.dir}.${hint}`);
        }
        if (!announced && onWait) {
          announced = true;
          const read = this.owner();
          onWait(read.state === 'ok' ? read.owner : null);
        }
        await sleep(POLL_MS);
        continue;
      }

      this.heldToken = owner.token;
      this.lostLock = false;
      this.startHeartbeat();
      return;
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
    const token = this.heldToken;
    if (!token) {
      this.stopHeartbeat();
      this.lostLock = false;
      return;
    }

    const read = this.owner();
    // An unreadable record is not proof the lock is someone else's (see
    // stillOwner()), and recovery refuses to act on one either: forgetting the
    // token here would leave the lock on disk with nobody able to release it.
    // Report it and keep it held, heartbeat running, so release() can retry.
    if (read.state === 'unknown') {
      throw new Error(`Cannot release the E2E lock ${this.dir}: its owner record cannot be read (${read.reason})`);
    }
    if (read.state !== 'ok' || read.owner.token !== token) {
      this.stopHeartbeat();
      this.heldToken = null;
      this.lostLock = false;
      return;
    }

    // The token check prevents an old holder from deleting a replacement lock.
    // Active owners are never reclaimed, so no valid contender can replace the
    // directory between this check and removal.
    // Moved aside first, then removed: deleting in place would leave the path
    // an empty directory for a moment, and a contender's rename succeeds onto
    // an empty directory.
    this.stopHeartbeat();
    const released = `${this.dir}.released-${randomUUID()}`;
    try {
      renameSync(this.dir, released);
    } catch (error) {
      // Still ours and still on disk: keep it alive and held, so the caller
      // hears about it and a second release() can try again.
      this.startHeartbeat();
      throw new Error(`Cannot release the E2E lock ${this.dir}: ${errorText(error)}`);
    }
    this.heldToken = null;
    this.lostLock = false;
    rmSync(released, { recursive: true, force: true });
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
