/**
 * Browser scan engine: Web Storage discovery and the load/after_load trigger.
 *
 * ePrivacy art. 5(3) covers storing information on the visitor's device, not
 * only cookies, and the ICO's guidance on storage and access technologies
 * names localStorage and sessionStorage explicitly. The crawl used to read
 * document.cookie only, so a tracker that keeps its identifiers in Web Storage
 * (Hotjar, Clarity, most chat widgets) left nothing to declare.
 *
 * The engine now diffs this origin's localStorage and sessionStorage around
 * each page and imports what the page wrote, and marks every observation with
 * WHEN it appeared: on the load read, or only after it. Two pages run at once
 * and share one storage, so a moment is recorded only when it does not depend
 * on which of them made the write.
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

  // After the load read a chat widget writes sessionStorage.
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
  check('09 a key that appeared only after the load read is marked trigger=after_load',
    !!byName.chat_widget_state && byName.chat_widget_state.trigger === 'after_load');
  check('10 storage keys are not folded into the cookie list',
    !!imported && !(imported.payload.cookies || []).some((c) => c.name === '_hjSessionUser_123'));
  check('11 Web Storage durations are set by kind (persistent / session)',
    !!byName._hjSessionUser_123 && byName._hjSessionUser_123.duration === 'persistent'
    && !!byName.chat_widget_state && byName.chat_widget_state.duration === 'session');
}

/* ── Two pages at once: what each of them may claim ──────────────────────── */

const load = (app, frame) => frame.dispatchEvent(new app.window.Event('load'));
const imported = (app, list = 'storage') => {
  const call = app.posts.find((p) => p.endpoint === 'scans/import');
  return call && Array.isArray(call.payload[list]) ? call.payload[list] : [];
};
const named = (app, name, list) => imported(app, list).filter((item) => item.name === name);

{
  const app = bootCrawl({ urls: ['/a/', '/b/'] });
  await settle();
  const [a, b] = app.frames();
  check('12 two pages run concurrently', !!a && !!b);
  app.window.localStorage.setItem('before_any_load', '1');
  load(app, a);
  // Page A has loaded, page B has not: A's late write and B's load-time write
  // look exactly the same from here.
  app.window.localStorage.setItem('between_loads', '1');
  load(app, b);
  app.window.localStorage.setItem('after_both_loads', '1');
  await app.drain();
  check('13 a key is imported once, whichever pages saw it',
    ['before_any_load', 'between_loads', 'after_both_loads'].every((name) => named(app, name).length === 1));
  check('14 a key written before either page loaded is a load-time key', named(app, 'before_any_load')[0]?.trigger === 'load');
  check('15 a key written after both loaded is an after_load key', named(app, 'after_both_loads')[0]?.trigger === 'after_load');
  check('16 a key written between the two loads claims neither', named(app, 'between_loads').length === 1 && !named(app, 'between_loads')[0].trigger);
}

// The same question when the other page is still loading at the end.
{
  const app = bootCrawl({ urls: ['/a/', '/b/'] });
  await settle();
  const [a, b] = app.frames();
  load(app, a);
  app.window.localStorage.setItem('late_or_loading', '1');
  await app.drain(); // Page A finishes; page B has still not loaded.
  check('17 control: page B is still in flight', app.frames().length === 1 && app.frames()[0] === b);
  load(app, b);
  await app.drain();
  check('18 a page that ends while another is loading does not claim the write either',
    named(app, 'late_or_loading').length === 1 && !named(app, 'late_or_loading')[0].trigger);
}

// The earliest trigger wins across pages, and a finished page whose last read
// lacked the value is no longer a suspect.
{
  const app = bootCrawl({ urls: ['/a/', '/b/', '/c/'] });
  await settle();
  app.loadAll();
  app.window.localStorage.setItem('shared_key', 'v1');
  await app.drain(); // Pages A and B finish; page C opens and waits.
  check('19 control: the third page is the only one left', app.frames().length === 1);
  app.window.localStorage.setItem('shared_key', 'v2');
  app.loadAll();
  await app.drain();
  check('20 a key written late on two pages and on load by a third keeps the load trigger',
    named(app, 'shared_key').length === 1 && named(app, 'shared_key')[0].trigger === 'load');
}

// Cookies follow the same rule. jsdom frames have no cookie jar of their own,
// so the frame document is replaced by one that reads the shared jar.
{
  const app = bootCrawl({ urls: ['/a/', '/b/'] });
  await settle();
  const [a, b] = app.frames();
  [a, b].forEach((frame) => {
    const doc = { get cookie() { return app.window.document.cookie; }, querySelectorAll: () => [] };
    Object.defineProperty(frame, 'contentDocument', { configurable: true, get: () => doc });
  });
  app.window.document.cookie = 'ck_before=1; path=/';
  load(app, a);
  app.window.document.cookie = 'ck_between=1; path=/';
  load(app, b);
  app.window.document.cookie = 'ck_after=1; path=/';
  await app.drain();
  check('21 a cookie set before either load is a load-time cookie', named(app, 'ck_before', 'cookies')[0]?.trigger === 'load');
  check('22 a cookie set after both loads is an after_load cookie', named(app, 'ck_after', 'cookies')[0]?.trigger === 'after_load');
  check('23 a cookie set between the two loads claims neither',
    named(app, 'ck_between', 'cookies').length === 1 && !named(app, 'ck_between', 'cookies')[0].trigger);
}

// The 500-key bound drops new keys, not what later pages say about known ones.
{
  const app = bootCrawl({ urls: ['/a/', '/b/', '/c/'] });
  await settle();
  app.loadAll();
  for (let i = 0; i < 500; i += 1) app.window.localStorage.setItem(`k${i}`, 'v1');
  await app.drain();
  // An integer-like key is enumerated first, so the page reports the key over
  // the bound before the known one it rewrote on load.
  app.window.localStorage.setItem('7', 'new');
  app.window.localStorage.setItem('k0', 'v2');
  app.loadAll();
  await app.drain();
  check('24 the list stays at 500 keys, without the one over the bound', imported(app).length === 500 && named(app, '7').length === 0);
  check('25 a known key reported after the bound was hit still gets its earlier trigger', named(app, 'k0')[0]?.trigger === 'load');
  check('26 control: the other keys keep theirs', named(app, 'k1')[0]?.trigger === 'after_load');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
