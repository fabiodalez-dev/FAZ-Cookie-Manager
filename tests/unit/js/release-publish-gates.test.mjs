import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

// Exercise the real shell orchestration with isolated files and fake remote CLIs.
// No network, real repository, credentials, or public release is touched.
const repo = resolve(import.meta.dirname, '../../..');
const fixture = mkdtempSync(join(tmpdir(), 'faz-release-gates-'));
const executable = (path, body) => writeFileSync(path, `#!/usr/bin/env bash\nset -eu\n${body}\n`, { mode: 0o755 });
try {
  for (const scenario of ['cancel-first', 'cancel-second', 'missing-remote-tag', 'ci-missing', 'ci-unavailable', 'published-no-home', 'published-no-publisher', 'published-post', 'published-post-default', 'published-post-fails']) {
    const completes = scenario.startsWith('published');
    // A space in the path: the retry line must still be pasteable.
    const root = join(fixture, completes ? `${scenario} dir` : scenario);
    const plugin = join(root, 'plugin');
    const bin = join(root, 'bin');
    for (const path of [bin, join(plugin, 'scripts'), join(root, 'svn/.svn'), join(root, 'svn/trunk'), join(root, 'archive/faz-cookie-manager')]) mkdirSync(path, { recursive: true });
    writeFileSync(join(plugin, 'readme.txt'), 'Stable tag: 1.30.0\n');
    writeFileSync(join(plugin, 'faz-cookie-manager.php'), "<?php\ndefine( 'FAZ_VERSION', '1.30.0' );\n");
    writeFileSync(join(plugin, 'CHANGELOG.md'), '## [1.30.0]\nRelease fixture.\n');
    writeFileSync(join(root, 'archive/faz-cookie-manager/readme.txt'), 'Stable tag: 1.30.0\n');
    const zip = spawnSync('zip', ['-qr', join(root, 'faz-cookie-manager-1.30.0.zip'), 'faz-cookie-manager'], { cwd: join(root, 'archive') });
    assert.equal(zip.status, 0);
    for (const suffix of ['-1.30.0-full.zip', '-v1.30.0.zip']) copyFileSync(join(root, 'faz-cookie-manager-1.30.0.zip'), join(root, `faz-cookie-manager${suffix}`));
    for (const script of ['publish-release.sh', 'svn-release.sh', 'release-state.py']) copyFileSync(join(repo, 'scripts', script), join(plugin, 'scripts', script));
    for (const script of ['bump-version.sh', 'build-release.sh']) executable(join(plugin, 'scripts', script), 'exit 0');
    writeFileSync(join(plugin, 'scripts/verify-release-evidence.py'), 'pass\n');
    if (scenario === 'missing-remote-tag') executable(join(plugin, 'scripts/svn-release.sh'), 'exit 0');
    const publisher = scenario === 'published-post-default'
      ? join(root, 'repos/faz-release-tools/publish-release-post.sh') // where the script looks by itself, under HOME
      : join(root, 'publish post.sh');
    if (completes) {
      // The tag exists on the fake wordpress.org only once "committed".
      executable(join(plugin, 'scripts/svn-release.sh'), 'touch "$PROJECT_ROOT/committed"');
      executable(join(bin, 'curl'), `echo '{"version":"1.30.0"}'`);
      mkdirSync(dirname(publisher), { recursive: true });
      executable(publisher, `(IFS='|'; echo "post PLUGIN_SRC=\${PLUGIN_SRC:-unset}|$*") >> "$CALL_LOG"\n[[ "$SCENARIO" != published-post-fails ]]`);
    }
    if (completes && scenario !== 'published-no-home') {
      mkdirSync(join(plugin, 'docs/releases'), { recursive: true });
      writeFileSync(join(plugin, 'docs/releases/1.30.0.html'), '<p>Fixture.</p>');
    }
    executable(join(bin, 'git'), `
while [[ "\${1:-}" == "-C" ]]; do shift 2; done
case "$*" in
  'rev-parse --abbrev-ref HEAD') echo main ;;
  'rev-parse HEAD'|'rev-parse origin/main') echo deadbeef ;;
  'rev-parse v1.30.0') exit 1 ;;
  status*|fetch*) ;;
  *) echo "git $*" >> "$CALL_LOG" ;;
esac`);
    executable(join(bin, 'gh'), `
if [[ "$1" == api ]]; then
  [[ "$SCENARIO" != ci-unavailable ]] || exit 1
  if [[ "$SCENARIO" == ci-missing ]]; then echo false; else echo true; fi; elif [[ "$1 $2" == "release view" ]]; then exit 1; else echo "gh $*" >> "$CALL_LOG"; fi`);
    executable(join(bin, 'svn'), `
echo "svn $*" >> "$CALL_LOG"
case "$1" in
  --version) echo 1.14.0 ;;
  ls) [[ -e "$PROJECT_ROOT/committed" ]] || exit 1; echo readme.txt ;;
  status) echo 'M       trunk/readme.txt' ;;
  ci) echo 'UNEXPECTED COMMIT' >> "$CALL_LOG"; exit 99 ;;
esac`);
    const log = join(root, 'calls.log');
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, PLUGIN_SRC: plugin, PROJECT_ROOT: root, SVN_DIR: join(root, 'svn'), STAGE_DIR: join(root, 'stage'), CALL_LOG: log, SCENARIO: scenario };
    delete env.FAZ_RELEASE_POST_CMD;
    if (scenario === 'published-no-home') delete env.HOME;
    if (scenario === 'published-post-default') env.HOME = root;
    else if (scenario.startsWith('published-post')) env.FAZ_RELEASE_POST_CMD = publisher;
    if (scenario === 'published-no-publisher') env.FAZ_RELEASE_POST_CMD = join(root, 'missing', 'publish post.sh');
    const result = spawnSync('bash', [join(plugin, 'scripts/publish-release.sh'), '--version=1.30.0'], {
      cwd: plugin,
      env,
      input: scenario === 'cancel-second' ? 'y\nn\n' : 'n\n', encoding: 'utf8', timeout: 120000,
    });
    const output = result.stdout + result.stderr;
    assert.equal(result.error, undefined, output);
    if (completes) {
      assert.equal(result.status, 0, output);
      assert.match(output, /Published 1\.30\.0\./, 'the closing steps are always reached');
      assert.equal(/Read the write-up back/.test(output), ['published-post', 'published-post-default'].includes(scenario), output);
      const posts = readFileSync(log, 'utf8').match(/^post .*$/gm) || [];
      const call = `post PLUGIN_SRC=${plugin}|--version=1.30.0|--content=${join(plugin, 'docs/releases/1.30.0.html')}`;
      assert.deepEqual(posts, scenario.startsWith('published-no-') ? [] : [call]);
      assert.equal(output.includes(`no write-up publisher at ${env.FAZ_RELEASE_POST_CMD} — skipped`), scenario === 'published-no-publisher', output);
      if (scenario === 'published-post-fails') {
        const retry = output.match(/Retry: (.*?)\s*(?:\x1b\[0m)?$/m)[1];
        // A fresh shell: nothing the script had set is there.
        const { PLUGIN_SRC: _, ...fresh } = env;
        const again = spawnSync('bash', ['-c', retry], { env: fresh, encoding: 'utf8' });
        assert.equal(again.status, 1, again.stderr);
        const calls = readFileSync(log, 'utf8').match(/^post .*$/gm);
        assert.deepEqual([calls.length, calls[1]], [2, calls[0]], 'the printed retry repeats the same call');
      }
      continue;
    }
    assert.notEqual(result.status, 0, output);
    if (scenario.startsWith('ci-')) {
      assert.match(output, /cannot read CI|required CI checks/);
      assert.equal(existsSync(join(plugin, '.release-state-1.30.0.json')), false);
      assert.equal(existsSync(log), false, 'no remote mutation before CI passes');
      continue;
    }
    const expected = scenario === 'cancel-first' ? 'Aborted at Gate 1' : scenario === 'cancel-second' ? 'Aborted at Gate 2' : 'SVN tag 1.30.0 is absent';
    assert.ok(output.includes(expected), output);
    const state = readFileSync(join(plugin, '.release-state-1.30.0.json'), 'utf8');
    assert.ok(state.includes('"draft"'), state);
    assert.doesNotMatch(state, /svn_committed|tagged|published/);
    assert.doesNotMatch(readFileSync(log, 'utf8'), /svn ci|git tag|git push|--draft=false|UNEXPECTED/);
  }
  console.log('10 release publication scenarios passed');
} finally {
  rmSync(fixture, { recursive: true, force: true });
}
