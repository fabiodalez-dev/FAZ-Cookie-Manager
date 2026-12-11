/**
 * Languages page: "Banner language follows" (#424) is loaded, saved as
 * languages.language_detection, and cannot be overwritten by a request that
 * resolves after the click.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const script = readFileSync(new URL('../../../admin/assets/js/pages/languages.js', import.meta.url), 'utf8');

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

function load(stored) {
  const dom = new JSDOM(`<!doctype html><body>
    <div id="faz-lang-tags"></div>
    <div class="faz-lang-search-wrap"><input id="faz-lang-search"><div id="faz-lang-dropdown"></div></div>
    <select id="faz-default-lang"></select>
    <select id="faz-lang-detection"><option value="browser">b</option><option value="page">p</option></select>
    <button id="faz-lang-save">Save</button>
  </body>`, { runScripts: 'outside-only' });
  const { window } = dom;
  const gets = [];
  const posts = [];
  window.FAZ = {
    ready: (fn) => fn(),
    get: () => { const d = deferred(); gets.push(d); return d.promise; },
    post: (path, body) => { posts.push(JSON.parse(JSON.stringify(body))); return Promise.resolve({}); },
    notify: () => {},
    btnLoading: () => {},
  };
  window.fazAllLanguages = { en: 'English', de: 'German' };
  window.eval(script);
  return { window, gets, posts, stored };
}

const tick = () => new Promise((r) => setTimeout(r, 0));
let checks = 0;

for (const storedMode of [undefined, 'browser', 'page']) {
  const { window, gets, posts } = load();
  const $ = (id) => window.document.getElementById(id);
  assert.equal($('faz-lang-save').disabled, true, 'save is disabled until the settings load'); checks++;
  assert.equal($('faz-lang-detection').disabled, true, 'the select is disabled until the settings load'); checks++;
  const languages = { selected: ['en', 'de'], default: 'en' };
  if (storedMode) languages.language_detection = storedMode;
  gets[0].resolve({ languages, other: { keep: 1 } });
  await tick();
  assert.equal($('faz-lang-save').disabled, false); checks++;
  assert.equal($('faz-lang-detection').value, storedMode === 'page' ? 'page' : 'browser', 'stored mode is shown'); checks++;

  // Choose the other mode, click save, then change the select again while
  // the save's own GET is pending: the click's choice is what is saved.
  const chosen = storedMode === 'page' ? 'browser' : 'page';
  $('faz-lang-detection').value = chosen;
  $('faz-lang-save').click();
  $('faz-lang-detection').value = chosen === 'page' ? 'browser' : 'page';
  gets[1].resolve({ languages: { selected: ['en'], default: 'en', language_detection: 'browser' }, other: { keep: 1 } });
  await tick();
  assert.equal(posts.length, 1); checks++;
  assert.deepEqual(posts[0].languages, { selected: ['en', 'de'], default: 'en', language_detection: chosen }, 'the clicked choice is saved'); checks++;
  assert.deepEqual(posts[0].other, { keep: 1 }, 'other settings are posted back untouched'); checks++;
  assert.equal('detection' in posts[0].languages, false, 'the old key name is not written'); checks++;
  window.close();
}
console.log(`languages-detection-setting: ${checks} passed, 0 failed`);
