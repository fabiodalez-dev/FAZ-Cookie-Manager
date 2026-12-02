/**
 * Browser scan engine: Web Storage discovery and the load/interaction trigger.
 *
 * ePrivacy art. 5(3) covers storing information on the visitor's device, not
 * only cookies, and the ICO's guidance on storage and access technologies
 * names localStorage and sessionStorage explicitly. The crawl used to read
 * document.cookie only, so a tracker that keeps its identifiers in Web Storage
 * (Hotjar, Clarity, most chat widgets) left nothing to declare.
 *
 * The engine now diffs this origin's localStorage and sessionStorage around
 * each page and imports what the page wrote, and marks every observation with
 * WHEN it appeared: on the load read, or only after the synthetic interaction.
 *
 * Everything here EXECUTES the engine in jsdom (the crawl harness of
 * scan-engine.test.mjs): the "page" writes storage between the moments the
 * engine reads it.
 *
 * Run: node tests/unit/js/scan-engine-web-storage.test.mjs
 */

import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = readFileSync(resolve(HERE, '../../../admin/assets/js/modules/scan-engine.js'), 'utf8');

let passed = 0;
let failed = 0;

function check(label, condition) {
  if (condition) {
    passed += 1;
    console.log(`  \x1b[32mPASS\x1b[0m ${label}`);
  } else {
    failed += 1;
    console.log(`  \x1b[31mFAIL\x1b[0m ${label}`);
  }
}

const settle = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };

function bootCrawl({ urls, before }) {
  const dom = new JSDOM('<!doctype html><div id="faz-scan-frame"></div>', {
    runScripts: 'outside-only',
    url: 'https://example.test/wp-admin/admin.php?page=faz-cookies',
  });
  const { window } = dom;
  const posts = [];
  const timers = [];
  let nextId = 1;
  window.setTimeout = (callback, delay = 0) => {
    const timer = { id: nextId++, callback, delay, active: true };
    timers.push(timer);
    return timer.id;
  };
  window.clearTimeout = (id) => {
    const timer = timers.find((item) => item.id === id);
    if (timer) timer.active = false;
  };
  window.setInterval = () => nextId++;
  window.clearInterval = () => {};
  window.fazConfig = { i18n: {} };
  window.FAZ = {
    post(endpoint, payload) {
      posts.push({ endpoint, payload });
      if (endpoint === 'scans/discover') {
        return Promise.resolve({ urls, priority_urls: [], home_url: 'https://example.test/' });
      }
      if (endpoint === 'scans/import') {
        return Promise.resolve({ total_cookies: 0 });
      }
      return Promise.resolve({});
    },
  };
  if (typeof before === 'function') before(window);
  window.eval(SCRIPT);
  const api = {
    window,
    posts,
    frames() { return Array.from(window.document.querySelectorAll('#faz-scan-frame iframe')); },
    loadAll() { api.frames().forEach((frame) => frame.dispatchEvent(new window.Event('load'))); },
    runTimer(delay) {
      const timer = timers.find((item) => item.active && item.delay === delay);
      if (!timer) return false;
      timer.active = false;
      timer.callback();
      return true;
    },
    // Fire whatever the engine scheduled next (shortest delay first) until
    // the import is posted or nothing is left: the settle schedule is the
    // engine's business, the test only plays the clock. Bounded, so an
    // engine that never imports makes the checks FAIL instead of hanging.
    async drain() {
      for (let i = 0; i < 60 && !posts.some((p) => p.endpoint === 'scans/import'); i += 1) {
        const next = timers.filter((item) => item.active && item.delay < 10000).sort((a, b) => a.delay - b.delay)[0];
        if (!next) { await settle(); continue; }
        next.active = false;
        next.callback();
        await settle();
      }
    },
    run: window.FAZ.scanEngine.run({ maxPages: 20 }, {}),
  };
  return api;
}


console.log('scan engine: Web Storage discovery and trigger');

{
  const app = bootCrawl({
    urls: ['/a/'],
    before(window) {
      // The admin browser's own state before the scan: unchanged keys, the
      // plugin's own keys and the block editor's keys are not discoveries.
      window.localStorage.setItem('already_there', 'same');
      window.localStorage.setItem('refreshed_by_page', 'old');
      window.localStorage.setItem('WP_DATA_USER_1', '{}');
      window.sessionStorage.setItem('faz_age_verified', '1');
    },
  });
  await settle();
  check('01 the crawl opened the page', app.frames().length === 1);

  // The page runs: on load it writes a tracker id to localStorage, refreshes a
  // key the admin already held, and touches keys that are not the site's.
  app.window.localStorage.setItem('_hjSessionUser_123', 'abc');
  app.window.localStorage.setItem('refreshed_by_page', 'new');
  app.window.localStorage.setItem('faz_scan_fingerprint', 'x');
  app.window.localStorage.setItem('wp-autosave-1', 'x');
  app.loadAll();

  // After the synthetic interaction a chat widget writes sessionStorage.
  app.window.sessionStorage.setItem('chat_widget_state', 'open');
  await app.drain();

  const imported = app.posts.find((call) => call.endpoint === 'scans/import');
  const storage = imported && Array.isArray(imported.payload.storage) ? imported.payload.storage : null;
  const byName = {};
  (storage || []).forEach((item) => { byName[item.name] = item; });

  check('02 the import carries a separate `storage` list', Array.isArray(storage));
  check('03 a localStorage key the page wrote is imported as kind=local',
    !!byName._hjSessionUser_123 && byName._hjSessionUser_123.kind === 'local');
  check('04 a sessionStorage key the page wrote is imported as kind=session',
    !!byName.chat_widget_state && byName.chat_widget_state.kind === 'session');
  check('05 a key the admin already held, unchanged, is not a discovery', !byName.already_there);
  check('06 a key whose value the page rewrote IS a discovery', !!byName.refreshed_by_page);
  check('07 the plugin\'s own keys and wp-admin keys are never imported',
    !byName.faz_scan_fingerprint && !byName['wp-autosave-1'] && !byName.WP_DATA_USER_1 && !byName.faz_age_verified);
  check('08 a key present on the load read is marked trigger=load',
    !!byName._hjSessionUser_123 && byName._hjSessionUser_123.trigger === 'load');
  check('09 a key that appeared only after the interaction is marked trigger=interaction',
    !!byName.chat_widget_state && byName.chat_widget_state.trigger === 'interaction');
  check('10 storage keys are not folded into the cookie list',
    !!imported && !(imported.payload.cookies || []).some((c) => c.name === '_hjSessionUser_123'));
  check('11 Web Storage durations are set by kind (persistent / session)',
    !!byName._hjSessionUser_123 && byName._hjSessionUser_123.duration === 'persistent'
    && !!byName.chat_widget_state && byName.chat_widget_state.duration === 'session');
}

// A key one page writes only after interaction and another page writes on
// load is a load-time item: the earliest trigger wins across pages.
{
  const app = bootCrawl({ urls: ['/a/', '/b/'] });
  await settle();
  const frames = app.frames();
  check('12 two pages run concurrently', frames.length === 2);
  // Page A loads with nothing, then writes the key after its interaction.
  frames[0].dispatchEvent(new app.window.Event('load'));
  app.window.localStorage.setItem('shared_key', 'v1');
  // Both baselines were taken before either page ran, so for page B the key
  // is new and already present on its load read.
  frames[1].dispatchEvent(new app.window.Event('load'));
  await app.drain();
  const imported = app.posts.find((call) => call.endpoint === 'scans/import');
  const items = imported && Array.isArray(imported.payload.storage) ? imported.payload.storage.filter((i) => i.name === 'shared_key') : [];
  check('13 the key is imported once', items.length === 1);
  check('14 and keeps the load trigger one of the pages observed', items.length === 1 && items[0].trigger === 'load');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
