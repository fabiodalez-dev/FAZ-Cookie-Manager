/**
 * The cross-process E2E lock (tests/e2e/utils/shared-wordpress-lock.ts).
 *
 * A lock path that exists without its owner record reads as abandoned to a
 * recoverer. When the lock was a bare mkdir() followed by a separate write of
 * owner.json, a holder suspended between the two could be recovered — moved
 * aside — after it had come back and started preparing the site, and two
 * runs then prepared one WordPress. The lock now arrives by renaming a
 * directory that already holds the record, and leaves by being renamed aside
 * before removal, so the path is never a bare directory.
 *
 * The module runs through Playwright's own TypeScript transform (Node 20 in
 * CI has no type stripping), with `fs` wrapped to watch every operation that
 * puts something at the lock path.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const { transformHook } = require(join(dirname(require.resolve('playwright/package.json')), 'lib/transform/transform.js'));
const source = fs.readFileSync(new URL('../../e2e/utils/shared-wordpress-lock.ts', import.meta.url), 'utf8');
const code = transformHook(source, 'shared-wordpress-lock.ts').code;

let passed = 0;
const ok = (label) => { passed += 1; console.log('  PASS ' + label); };

const sandboxTmp = fs.mkdtempSync(join(os.tmpdir(), 'faz-lock-test-'));
process.env.TMPDIR = sandboxTmp;
process.env.WP_PATH = join(sandboxTmp, 'wp');

// Every path the lock module creates or renames into, with whether it held
// an owner record at that instant.
const arrivals = [];
// One-shot injected failures, keyed by operation: { mkdir, write, renameTo, renameFrom }.
const faults = {};
const fail = (key, path) => {
  const code = faults[key];
  if (!code) return;
  delete faults[key];
  throw Object.assign(new Error(`${code}: injected ${key} ${path}`), { code });
};
const watched = {
  ...fs,
  writeFileSync(path, ...rest) {
    if (String(path).includes('.new-')) fail('write', path);
    return fs.writeFileSync(path, ...rest);
  },
  mkdirSync(path, ...rest) {
    if (String(path).includes('.new-')) fail('mkdir', path);
    const out = fs.mkdirSync(path, ...rest);
    arrivals.push({ op: 'mkdir', path: String(path), hasOwner: fs.existsSync(join(String(path), 'owner.json')) });
    return out;
  },
  renameSync(from, to) {
    if (String(from).includes('.new-')) fail('renameTo', to);
    if (String(to).includes('.released-')) fail('renameFrom', from);
    const out = fs.renameSync(from, to);
    arrivals.push({ op: 'rename', path: String(to), from: String(from), hasOwner: fs.existsSync(join(String(to), 'owner.json')) });
    return out;
  },
};
const mod = { exports: {} };
vm.runInThisContext(`(function (exports, require, module) {${code}\n})`)(mod.exports, (name) => {
  if (name === 'node:fs' || name === 'fs') return watched;
  if (name === 'node:os' || name === 'os') return { ...os, tmpdir: () => sandboxTmp };
  return require(name);
}, mod);
const lock = mod.exports;

const lockDirs = () => fs.readdirSync(sandboxTmp).filter((n) => n.includes('-run-') && n.endsWith('.lock'));

try {
  await lock.acquireRunLock(2000);
  const [dir] = lockDirs();
  assert.ok(dir, 'the run lock exists');
  const lockPath = join(sandboxTmp, dir);
  const atLock = arrivals.filter((a) => a.path === lockPath);
  assert.equal(atLock.length, 1, 'the lock path is created exactly once');
  assert.equal(atLock[0].hasOwner, true, 'the lock path never exists without its owner record');
  assert.equal(atLock[0].op, 'rename', 'it arrives by rename, not by a bare mkdir');
  ok('the lock arrives with its owner record already inside');

  const record = JSON.parse(fs.readFileSync(join(lockPath, 'owner.json'), 'utf8'));
  assert.equal(record.pid, process.pid);
  assert.deepEqual(fs.readdirSync(sandboxTmp).filter((n) => n.includes('.new-')), [], 'no staging directory is left behind');
  ok('the record names this process and no staging directory is left');

  // A second contender in this process cannot take a held lock: run it in a
  // fresh module instance so it is a different DirectoryLock.
  const other = { exports: {} };
  vm.runInThisContext(`(function (exports, require, module) {${code}\n})`)(other.exports, (name) => {
    if (name === 'node:fs' || name === 'fs') return fs;
    if (name === 'node:os' || name === 'os') return { ...os, tmpdir: () => sandboxTmp };
    return require(name);
  }, other);
  await assert.rejects(other.exports.acquireRunLock(300), /Timed out acquiring E2E lock/);
  assert.equal(JSON.parse(fs.readFileSync(join(lockPath, 'owner.json'), 'utf8')).pid, process.pid, 'the holder keeps it');
  assert.deepEqual(fs.readdirSync(sandboxTmp).filter((n) => n.includes('.new-')), [], 'the loser cleans its staging directory');
  ok('a second contender times out and the holder keeps the lock');

  arrivals.length = 0;
  lock.releaseRunLock();
  assert.equal(fs.existsSync(lockPath), false, 'released');
  const away = arrivals.find((a) => a.from === lockPath);
  assert.ok(away, 'release moves the lock aside before removing it');
  assert.equal(away.hasOwner, true, 'it moves the whole lock, record included');
  ok('release moves the lock aside whole, so the path is never a bare directory');

  await other.exports.acquireRunLock(2000);
  other.exports.releaseRunLock();
  assert.deepEqual(lockDirs(), []);
  ok('after a release the next contender acquires and releases it');

  // Failures that waiting cannot fix stop at once and leave no staging
  // directory; the next attempt, without the failure, succeeds.
  const staging = () => fs.readdirSync(sandboxTmp).filter((n) => n.includes('.new-'));
  for (const [key, code, message] of [
    ['mkdir', 'EACCES', /Cannot prepare the E2E lock/],
    ['write', 'ENOSPC', /Cannot prepare the E2E lock/],
    ['renameTo', 'EXDEV', /Cannot create the E2E lock/],
  ]) {
    faults[key] = code;
    const started = Date.now();
    await assert.rejects(lock.acquireRunLock(5000), message);
    assert.ok(Date.now() - started < 1000, `${key}: refused at once, not after the timeout`);
    assert.deepEqual(staging(), [], `${key}: no staging directory is left`);
    assert.deepEqual(lockDirs(), [], `${key}: no lock is left`);
    await lock.acquireRunLock(2000);
    lock.releaseRunLock();
    ok(`a failed ${key} (${code}) is refused at once and leaves nothing behind`);
  }

  // A release that cannot move the lock reports it and keeps it held, so a
  // second release can finish the job.
  await lock.acquireRunLock(2000);
  faults.renameFrom = 'EACCES';
  assert.throws(() => lock.releaseRunLock(), /Cannot release the E2E lock .*EACCES/);
  assert.equal(lockDirs().length, 1, 'the lock is still on disk');
  lock.releaseRunLock();
  assert.deepEqual(lockDirs(), [], 'the retry releases it');
  ok('a failed release is reported and can be retried');

  // An owner record that cannot be read is not someone else's lock: the
  // release reports it and keeps the lock, and a retry once it reads again
  // releases it. A record naming another owner is still left alone, silently.
  await lock.acquireRunLock(2000);
  const [held] = lockDirs();
  const ownerFile = join(sandboxTmp, held, 'owner.json');
  const good = fs.readFileSync(ownerFile, 'utf8');
  fs.writeFileSync(ownerFile, '{not json');
  assert.throws(() => lock.releaseRunLock(), /Cannot release the E2E lock .*owner record cannot be read/);
  assert.equal(lockDirs().length, 1, 'the lock is still on disk');
  fs.writeFileSync(ownerFile, good);
  lock.releaseRunLock();
  assert.deepEqual(lockDirs(), [], 'the retry releases it');
  ok('an unreadable owner record is reported on release and the retry succeeds');

  await lock.acquireRunLock(2000);
  const [taken] = lockDirs();
  const takenFile = join(sandboxTmp, taken, 'owner.json');
  fs.writeFileSync(takenFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(takenFile, 'utf8')), token: 'someone-else' }));
  lock.releaseRunLock();
  assert.equal(lockDirs().length, 1, "another owner's lock is not removed");
  fs.rmSync(join(sandboxTmp, taken), { recursive: true, force: true });
  ok("a lock recorded for another owner is left alone");
} finally {
  fs.rmSync(sandboxTmp, { recursive: true, force: true });
}

console.log(`shared-wordpress-lock: ${passed} passed, 0 failed`);
