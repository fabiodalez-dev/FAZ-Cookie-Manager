/**
 * "Clear pageview and interaction stats" button (#427), in the real settings
 * script: nothing happens without confirmation; with it, the DELETE is
 * repeated while the server reports the table not empty yet, and the
 * outcome is announced once.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const settingsPath = new URL('../../../admin/assets/js/pages/settings.js', import.meta.url);
let source = readFileSync(settingsPath, 'utf8');
source = source.replace(
  /\n\}\)\(\);\s*$/,
  '\n\twindow.__fazTestClearPageviewStats = clearPageviewStats;\n})();\n',
);

function run({ confirm, answers }) {
  const calls = [];
  const notes = [];
  const loading = [];
  const queue = answers.slice();
  const sandbox = {
    console,
    window: { fazConfig: { i18n: {} }, confirm: () => confirm },
    document: { getElementById: () => null },
    FAZ: {
      ready() {},
      del: (endpoint) => {
        calls.push(endpoint);
        const next = queue.shift();
        return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
      },
      notify: (message, type) => notes.push([message, type || 'success']),
      btnLoading: (btn, on, label) => loading.push(on ? 'on:' + label : 'off'),
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: settingsPath.pathname });
  const btn = { dataset: { confirm: 'Sure?', loading: 'Clearing…' } };
  const done = sandbox.window.__fazTestClearPageviewStats({ currentTarget: btn });
  return { calls, notes, loading, done };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
let checks = 0;

{
  const r = run({ confirm: false, answers: [] });
  await settle();
  assert.deepEqual(r.calls, [], 'cancelling the confirmation sends nothing'); checks++;
  assert.deepEqual(r.loading, [], 'and shows no loading state'); checks++;
}
{
  const r = run({ confirm: true, answers: [
    { done: false, deleted: 1000 },
    { done: false, deleted: 1000 },
    { done: true, deleted: 12, message: 'Stats cleared.' },
  ] });
  for (let i = 0; i < 10; i++) await settle();
  assert.deepEqual(r.calls, ['pageviews/stats', 'pageviews/stats', 'pageviews/stats'], 'the DELETE is repeated until the server says done'); checks++;
  assert.deepEqual(r.notes, [['Stats cleared.', 'success']], 'one success message, at the end'); checks++;
  assert.deepEqual(r.loading, ['on:Clearing…', 'off'], 'one loading state for the whole run'); checks++;
}
{
  const r = run({ confirm: true, answers: [{ done: false, deleted: 1000 }, new Error('Could not clear.')] });
  for (let i = 0; i < 10; i++) await settle();
  assert.equal(r.calls.length, 2, 'a failure stops the repetition'); checks++;
  assert.deepEqual(r.notes, [['Could not clear.', 'error']], 'and is reported as an error'); checks++;
  assert.deepEqual(r.loading.at(-1), 'off', 'the button is released'); checks++;
}
console.log(`settings-clear-pageview-stats: ${checks} passed, 0 failed`);
