/**
 * installGeoFixture() (tests/e2e/utils/preflight.ts): the suite's
 * country-source mu-plugin, and the on-disk record that undoes it.
 *
 * Two edges from the review of #430:
 *   - the record undoes ONE installation, at the path it names. Read against
 *     another mu-plugins directory, a byte-identical file there was taken for
 *     the interrupted run's copy and, with original=null, deleted on teardown;
 *   - a symbolic link at the target was replaced by a regular file, and the
 *     teardown put bytes back, not the link.
 *
 * Runs the real function through Playwright's TypeScript transform (Node 20
 * in CI has no type stripping), with WordPress-facing imports stubbed.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const { transformHook } = require(join(dirname(require.resolve('playwright/package.json')), 'lib/transform/transform.js'));
const file = new URL('../../e2e/utils/preflight.ts', import.meta.url);
// The transform keeps `import.meta.url`, which a CommonJS wrapper cannot run.
const code = transformHook(fs.readFileSync(file, 'utf8'), file.pathname).code.replaceAll('import.meta.url', JSON.stringify(file.href));
const mod = { exports: {} };
vm.runInThisContext(`(function (exports, require, module, __filename, __dirname) {${code}\n})`)(
  mod.exports,
  (name) => {
    if (name === './wp-env') return { ensureFixturePlugin() {}, wpEval() { return ''; } };
    if (name === './shared-wordpress-lock') return { siteStatePath: (n) => join(os.tmpdir(), n) };
    return require(name);
  },
  mod,
  file.pathname,
  dirname(file.pathname),
);
const { installGeoFixture } = mod.exports;
assert.equal(typeof installGeoFixture, 'function');

const FIXTURE = 'faz-e2e-geo-fake-cf.php';
let passed = 0;
const ok = (label) => { passed += 1; console.log('  PASS ' + label); };
const root = fs.mkdtempSync(join(os.tmpdir(), 'faz-geo-test-'));
const source = join(root, 'source.php');
fs.writeFileSync(source, '<?php // suite fixture v2');

try {
  {
    // A run killed after installing into A left its record. This run's site
    // puts mu-plugins in B, where someone keeps a byte-identical copy.
    const a = join(root, 'a'), b = join(root, 'b'), state = join(root, 'state-1.json');
    fs.mkdirSync(a); fs.mkdirSync(b);
    fs.writeFileSync(join(a, FIXTURE), '<?php // suite fixture v2');
    fs.writeFileSync(join(b, FIXTURE), '<?php // suite fixture v2');
    fs.writeFileSync(state, JSON.stringify({ target: join(a, FIXTURE), original: null, installed: ['<?php // suite fixture v2'] }));
    assert.throws(() => installGeoFixture(b, source, state), /records an unfinished geo fixture at .*\/a\//);
    assert.equal(fs.existsSync(state), true, 'the record for A is kept');
    assert.equal(fs.readFileSync(join(b, FIXTURE), 'utf8'), '<?php // suite fixture v2', "B's file is untouched");
    ok('a record for another mu-plugins directory stops the run and keeps both files');
  }
  {
    // The same record, read at its own path, is still recognised and undone.
    const a = join(root, 'a2'), state = join(root, 'state-2.json');
    fs.mkdirSync(a);
    fs.writeFileSync(join(a, FIXTURE), '<?php // suite fixture v1');
    fs.writeFileSync(state, JSON.stringify({ target: join(a, FIXTURE), original: null, installed: ['<?php // suite fixture v1'] }));
    const geo = installGeoFixture(a, source, state);
    assert.match(geo.repaired, /left by an interrupted run/);
    assert.equal(fs.readFileSync(join(a, FIXTURE), 'utf8'), '<?php // suite fixture v2');
    geo.restore();
    assert.equal(fs.existsSync(join(a, FIXTURE)), false, 'the original was no file at all');
    ok('a record read at its own path is still undone');
  }
  {
    // A symbolic link to something else is refused, and left as it was.
    const d = join(root, 'link'), state = join(root, 'state-3.json');
    fs.mkdirSync(d);
    const mine = join(root, 'developer-geo.php');
    fs.writeFileSync(mine, '<?php // the developer\'s own country source');
    fs.symlinkSync(mine, join(d, FIXTURE));
    assert.throws(() => installGeoFixture(d, source, state), /symbolic link/);
    assert.equal(fs.lstatSync(join(d, FIXTURE)).isSymbolicLink(), true, 'still a link');
    assert.equal(fs.readFileSync(mine, 'utf8'), '<?php // the developer\'s own country source');
    assert.equal(fs.existsSync(state), false, 'no record written');
    ok('a symbolic link to another file is refused and left intact');
  }
  {
    // A link that already serves the suite's fixture is accepted as it is.
    const d = join(root, 'link-ok'), state = join(root, 'state-4.json');
    fs.mkdirSync(d);
    fs.symlinkSync(source, join(d, FIXTURE));
    const geo = installGeoFixture(d, source, state);
    assert.ok(geo.done && !geo.restore);
    assert.equal(fs.lstatSync(join(d, FIXTURE)).isSymbolicLink(), true);
    ok('a link that already serves the fixture is used as it is');
  }
  {
    // A regular file is still replaced atomically and put back on teardown.
    const d = join(root, 'plain'), state = join(root, 'state-5.json');
    fs.mkdirSync(d);
    fs.writeFileSync(join(d, FIXTURE), '<?php // an older local copy');
    const geo = installGeoFixture(d, source, state);
    assert.match(geo.repaired, /stale → refreshed/);
    geo.restore();
    assert.equal(fs.readFileSync(join(d, FIXTURE), 'utf8'), '<?php // an older local copy');
    assert.equal(fs.existsSync(state), false);
    ok('a regular file is refreshed and restored as before');
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(`geo-fixture-install: ${passed} passed, 0 failed`);
