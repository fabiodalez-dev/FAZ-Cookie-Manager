/**
 * Cookies page: storage kind, scan trigger, review state and the pre-consent
 * report.
 *
 *  - The list labels a Web Storage row ("Local storage" / "Session storage"),
 *    an item the scan saw only after the page had loaded, and whether a
 *    row was ever reviewed; "Show only entries never reviewed" filters to the
 *    rows nobody saved from the dialog.
 *  - Saving from the cookie dialog is what records a review: the dialog sends
 *    `reviewed: true`; automatic writers (auto-categorise) do not.
 *  - After a scan, the page asks the server what a first visit receives
 *    before consent on the pages just scanned, and draws the report as text
 *    only (every string in it comes from the scanned site).
 *
 * Boots the real cookies.js in jsdom, as cookies-scan-import-retry does.
 *
 * Run: node tests/unit/js/cookies-provenance-review-preconsent.test.mjs
 */

import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = readFileSync(resolve(HERE, '../../../admin/assets/js/pages/cookies.js'), 'utf8');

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

const ROWS = [
  { id: 1, name: '_hjSessionUser_1', domain: 'example.test', duration: { en: 'persistent' }, description: { en: 'Hotjar' }, storage: 'local', trigger: 'load', last_reviewed: '' },
  { id: 2, name: 'chat_state', domain: 'example.test', duration: { en: 'session' }, description: { en: 'Chat' }, storage: 'session', trigger: 'after_load', last_reviewed: '2026-11-30 08:00:00' },
  { id: 3, name: '_ga', domain: 'example.test', duration: { en: '2 years' }, description: { en: 'GA' }, storage: 'cookie', trigger: '', last_reviewed: '' },
];

function boot({ engineRuns = [], preconsent = null, rows = ROWS, locale = 'en', getPreconsent = null, postPreconsent = null } = {}) {
  const dom = new JSDOM(`<!doctype html><html><body>
    <div><button id="faz-scan-btn">Scan Site</button><div id="faz-scan-dropdown"></div></div>
    <div id="faz-stale-bar"></div>
    <div id="faz-restore-bar"></div>
    <div id="faz-jar-bar"></div>
    <div id="faz-preconsent-bar" style="display:none"></div>
    <label><input type="checkbox" id="faz-unreviewed-only"><span id="faz-unreviewed-count"></span></label>
    <ul id="faz-cat-list"></ul>
    <input id="faz-select-all-cookies" type="checkbox">
    <div id="faz-bulk-bar"><span class="faz-bulk-count"></span></div>
    <table><tbody id="faz-cookies-tbody"></tbody></table>
  </body></html>`, { runScripts: 'outside-only', url: 'https://example.test/wp-admin/admin.php?page=faz-cookies' });
  const { window } = dom;
  const posts = [];
  const puts = [];
  const modals = [];
  const instrumented = SCRIPT.replace(
    'FAZ.ready(function () {',
    // typeof guards: against a build without the report the suite must FAIL
    // its checks, not throw a ReferenceError before the first one.
    'window.__t = { startScan: startScan, loadCookies: loadCookies, renderCookies: renderCookies, openCookieModal: openCookieModal, loadCategories: loadCategories, autoCategorize: autoCategorize, loadPreconsentReport: typeof loadPreconsentReport === "function" ? loadPreconsentReport : function () {} }; FAZ.ready(function () {'
  );
  window.fazConfig = { i18n: {}, languages: { default: 'en' } };
  window.FAZ = {
    ready() {},
    btnLoading() {},
    notify() {},
    locale() { return locale; },
    modal(opts) { const m = { opts, close() {} }; modals.push(m); window.document.body.appendChild(opts.body); window.document.body.appendChild(opts.footer); return m; },
    get(endpoint) {
      if (endpoint === 'cookies') return Promise.resolve(rows.map((r) => Object.assign({}, r)));
      if (endpoint === 'scans/preconsent') return getPreconsent ? getPreconsent() : Promise.resolve({ report: preconsent });
      return Promise.resolve([]);
    },
    post(endpoint, payload) {
      posts.push({ endpoint, payload });
      if (endpoint === 'scans/preconsent') return postPreconsent ? postPreconsent() : Promise.resolve({ report: preconsent });
      return Promise.resolve({});
    },
    put(endpoint, payload) { puts.push({ endpoint, payload }); return Promise.resolve({}); },
    scanEngine: {
      run() { const next = engineRuns.shift(); return next ? next() : new Promise(() => {}); },
      diagnosticsHint() { return ''; },
    },
  };
  window.eval(instrumented);
  return { window, document: window.document, posts, puts, modals };
}

const flush = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
const rowFor = (doc, name) => Array.from(doc.querySelectorAll('#faz-cookies-tbody tr')).find((tr) => tr.textContent.includes(name));

console.log('cookies page: storage kind, trigger, review state, pre-consent report');

{
  const app = boot();
  check('00 the page exposes its renderers', !!app.window.__t && typeof app.window.__t.loadCookies === 'function');
  app.window.__t.loadCookies();
  await flush();
  const local = rowFor(app.document, '_hjSessionUser_1');
  const session = rowFor(app.document, 'chat_state');
  const cookie = rowFor(app.document, '_ga');
  check('01 a localStorage row is labelled "Local storage"', !!local && local.textContent.includes('Local storage'));
  check('02 a sessionStorage row is labelled "Session storage"', !!session && session.textContent.includes('Session storage'));
  check('03 a cookie row gets no storage label', !!cookie && !cookie.textContent.includes('storage'));
  const badge = session && session.querySelector('.faz-cookie-trigger-badge');
  check('04 an item first seen after the page had loaded is labelled so, without claiming the interaction caused it',
    !!badge && badge.textContent === 'After page load' && badge.title.includes('or only on a delay'));
  check('05 a load-time item carries no trigger label', !!local && !local.querySelector('.faz-cookie-trigger-badge'));
  check('06 a never-reviewed row says so', !!local && local.textContent.includes('Never reviewed'));
  check('07 a reviewed row shows the review instead', !!session && session.textContent.includes('Reviewed ') && !session.textContent.includes('Never reviewed'));
  check('08 the filter counts the never-reviewed rows', app.document.getElementById('faz-unreviewed-count').textContent === '(2)');

  const toggle = app.document.getElementById('faz-unreviewed-only');
  toggle.checked = true;
  app.window.__t.renderCookies();
  check('09 the filter keeps only never-reviewed rows',
    !!rowFor(app.document, '_hjSessionUser_1') && !!rowFor(app.document, '_ga') && !rowFor(app.document, 'chat_state'));
}

{
  // The view empties (a category without entries, the last rows deleted).
  const rows = ROWS.slice();
  const app = boot({ rows });
  app.window.__t.loadCookies();
  await flush();
  const count = app.document.getElementById('faz-unreviewed-count');
  check('09a control: the count starts at two', count.textContent === '(2)');
  rows.length = 0;
  app.window.__t.loadCookies();
  await flush();
  check('09b an empty view has nothing left to review', count.textContent === '(0)');
}

{
  // The admin language decides how the date is written, not the browser.
  const shown = async (locale) => {
    const app = boot({ locale });
    app.window.__t.loadCookies();
    await flush();
    return rowFor(app.document, 'chat_state').querySelector('.faz-cookie-review-state').textContent;
  };
  const stamp = new Date('2026-11-30T08:00:00Z');
  check('09c the review date follows the admin locale',
    await shown('de') === `Reviewed ${stamp.toLocaleDateString('de')}` && await shown('ja') === `Reviewed ${stamp.toLocaleDateString('ja')}`);
  check('09d a locale Intl refuses falls back to the stored date', await shown('not_a_locale') === 'Reviewed 2026-11-30');
}

{
  const app = boot();
  app.window.__t.loadCookies();
  await flush();
  app.window.__t.openCookieModal(Object.assign({}, ROWS[2]));
  const save = Array.from(app.document.querySelectorAll('button')).find((b) => b.textContent === 'Update Cookie');
  check('10 the edit dialog opens', !!save);
  if (save) save.click();
  await flush();
  check('11 saving from the dialog sends reviewed=true', app.puts.length === 1 && app.puts[0].payload.reviewed === true);
}

{
  const hostile = {
    date: '2026-12-02 10:00:00',
    pages: ['https://example.test/', 'https://example.test/a/'],
    pages_failed: 0,
    cookies: [{ name: '<img src=x onerror=alert(1)>', category: '', pages: 1 }],
    resources: [
      { kind: 'script', url: 'https://www.googletagmanager.com/gtag/js', tracker: true, category: 'analytics', label: '' },
      { kind: 'inline', url: 'inline:Meta Pixel', tracker: true, label: 'Meta Pixel', category: '' },
      { kind: 'script', url: 'https://cdnjs.cloudflare.com/lib.js', tracker: false, category: '', label: '' },
    ],
    truncated: false,
  };
  const app = boot({
    preconsent: hostile,
    engineRuns: [() => Promise.resolve({ total: 3, pagesScanned: 2, cookies: [], diagnostics: { totalIssues: 0 }, incremental: false, importResult: {}, metrics: { scannedUrls: ['https://example.test/', 'https://example.test/a/'] } })],
  });
  app.window.__t.startScan(10);
  await flush();
  await flush();
  const asked = app.posts.find((p) => p.endpoint === 'scans/preconsent');
  check('12 after a scan the page asks for the pre-consent report on the pages just scanned',
    !!asked && JSON.stringify(asked.payload.urls) === JSON.stringify(['https://example.test/', 'https://example.test/a/']));
  const bar = app.document.getElementById('faz-preconsent-bar');
  const items = (root) => Array.from(root.querySelectorAll('li')).map((li) => li.textContent);
  check('13 the report is shown', bar.style.display !== 'none' && items(bar).indexOf('Script: https://www.googletagmanager.com/gtag/js') !== -1);
  check('14 a cookie name from the site is shown as text, never as markup',
    bar.querySelector('img') === null && bar.textContent.includes('<img src=x onerror=alert(1)>'));
  check('15 an unknown cookie is described as not classified', bar.textContent.includes('not classified'));
  check('16 inline tracker code is named', bar.textContent.includes('Inline tracker code: Meta Pixel'));
  check('17 a third party that is not a known tracker sits in a collapsed list', !!bar.querySelector('details') && JSON.stringify(items(bar.querySelector('details'))) === JSON.stringify(['Script: https://cdnjs.cloudflare.com/lib.js']));
  check('18 the report states what it cannot see', bar.textContent.includes('cannot see'));
}

{
  const app = boot({ preconsent: null });
  app.window.__t.loadPreconsentReport();
  await flush();
  const bar = app.document.getElementById('faz-preconsent-bar');
  const run = Array.from(bar.querySelectorAll('button')).find((b) => b.textContent === 'Check what loads before consent');
  check('19 with no report yet the bar offers to run the check', !!run);
  if (run) run.click();
  await flush();
  check('20 the button runs the check on the server', app.posts.some((p) => p.endpoint === 'scans/preconsent'));
}

/* ── A check that fails, in part or altogether ──────────────────────────── */

const report = (over) => Object.assign({
  date: '2026-12-02 10:00:00',
  pages: ['https://example.test/', 'https://example.test/a/'],
  pages_failed: 0,
  cookies: [],
  resources: [],
  truncated: false,
}, over);
const barOf = (app) => app.document.getElementById('faz-preconsent-bar');
const buttonOf = (app) => barOf(app).querySelector('button');
const shownReport = async (preconsent) => {
  const app = boot({ preconsent });
  app.window.__t.loadPreconsentReport();
  await flush();
  return barOf(app).textContent;
};

{
  const clean = await shownReport(report({}));
  check('21 pages fetched without findings are a clean result', clean.includes('On 2 page(s), nothing that needs consent'));
  const partial = await shownReport(report({ pages_failed: 1 }));
  check('22 a partial check claims only the pages it retrieved',
    partial.includes('On 1 page(s), nothing that needs consent') && partial.includes('1 page(s) could not be fetched.'));
  const none = await shownReport(report({ pages_failed: 2 }));
  check('23 a check that retrieved no page is never a clean result',
    !none.includes('nothing that needs consent') && none.includes('None of the 2 page(s) could be fetched completely'));
  const hop = await shownReport(report({ pages_failed: 2, cookies: [{ name: '_ga', category: 'analytics', pages: 1 }] }));
  check('24 a cookie a failing redirect set is listed all the same',
    hop.includes('None of the 2 page(s)') && hop.includes('Cookie _ga (analytics)'));
}

{
  let attempts = 0;
  const app = boot({
    preconsent: null,
    postPreconsent: () => { attempts += 1; return attempts === 1 ? Promise.reject(new Error('504')) : Promise.resolve({ report: report({}) }); },
  });
  app.window.__t.loadPreconsentReport();
  await flush();
  buttonOf(app).click();
  check('25 the button is disabled while the check runs', buttonOf(app).disabled === true);
  await flush();
  check('26 a check that fails says so', barOf(app).textContent.includes('The check could not be completed.'));
  check('27 and gives the button back', buttonOf(app).disabled === false);
  buttonOf(app).click();
  await flush();
  check('28 a second click sends a second request', app.posts.filter((p) => p.endpoint === 'scans/preconsent').length === 2);
  check('29 whose report is shown', barOf(app).textContent.includes('On 2 page(s), nothing that needs consent'));
}

// The read on page open answers after a check that was started meanwhile.
for (const late of ['answers', 'fails']) {
  let settleGet;
  let settlePost;
  const app = boot({
    getPreconsent: () => new Promise((ok, no) => { settleGet = () => (late === 'answers' ? ok({ report: report({ cookies: [{ name: 'old_cookie', category: '', pages: 1 }] }) }) : no(new Error('500'))); }),
    postPreconsent: () => new Promise((ok) => { settlePost = () => ok({ report: report({ cookies: [{ name: 'new_cookie', category: '', pages: 1 }] }) }); }),
    engineRuns: [() => Promise.resolve({ total: 0, pagesScanned: 1, cookies: [], diagnostics: { totalIssues: 0 }, incremental: false, importResult: {}, metrics: { scannedUrls: ['https://example.test/'] } })],
  });
  app.window.__t.loadPreconsentReport();
  app.window.__t.startScan(10);
  await flush();
  await flush();
  if (late === 'answers') {
    settleGet();
    await flush();
    check('30 a late read does not end the running state of a newer check', buttonOf(app).disabled === true && !barOf(app).textContent.includes('old_cookie'));
    settlePost();
    await flush();
  } else {
    settlePost();
    await flush();
    settleGet();
    await flush();
  }
  check(`31 the newer report stays when the first read ${late} late`, barOf(app).textContent.includes('new_cookie') && !barOf(app).textContent.includes('old_cookie'));
}

// A scan finishes while a check started by hand is running: the pages just
// scanned wait for their turn instead of being dropped.
for (const manual of ['succeeds', 'fails']) {
  const scan = (...urls) => () => Promise.resolve({ total: 0, pagesScanned: urls.length, cookies: [], diagnostics: { totalIssues: 0 }, incremental: false, importResult: {}, metrics: { scannedUrls: urls } });
  const pending = [];
  const app = boot({
    preconsent: null,
    postPreconsent: () => new Promise((ok, no) => { pending.push({ ok: (name) => ok({ report: report({ cookies: [{ name, category: '', pages: 1 }] }) }), no }); }),
    engineRuns: [scan('https://example.test/first/'), scan('https://example.test/second/')],
  });
  const asked = () => app.posts.filter((p) => p.endpoint === 'scans/preconsent').map((p) => p.payload.urls.join());
  app.window.__t.loadPreconsentReport();
  await flush();
  buttonOf(app).click();
  for (let i = 0; i < 2; i += 1) {
    app.window.__t.startScan(10);
    await flush();
    await flush();
  }
  check(`32 checks do not overlap (the manual one ${manual})`, JSON.stringify(asked()) === JSON.stringify(['']));
  if (manual === 'succeeds') pending[0].ok('manual_cookie'); else pending[0].no(new Error('504'));
  await flush();
  check(`33 when the manual check ${manual}, the pages of the latest scan are checked`, JSON.stringify(asked()) === JSON.stringify(['', 'https://example.test/second/']));
  check('34 and the panel stays in its running state until then', buttonOf(app).disabled === true && !barOf(app).textContent.includes('could not be completed'));
  if (pending[1]) pending[1].ok('scanned_cookie');
  await flush();
  check('35 the report of the scanned pages is the one shown', barOf(app).textContent.includes('scanned_cookie') && buttonOf(app).disabled === false);
  check('36 nothing is left waiting', asked().length === 2);
}

{
  let settle;
  const app = boot({ preconsent: null, postPreconsent: () => new Promise((ok) => { settle = () => ok({ report: report({}) }); }) });
  app.window.__t.loadPreconsentReport();
  await flush();
  const button = buttonOf(app);
  button.click();
  button.click(); // The old button node, as in a double click.
  settle();
  await flush();
  check('37 a double click still runs one check', app.posts.filter((p) => p.endpoint === 'scans/preconsent').length === 1);
}

{
  // One name can have several rows: localStorage and sessionStorage, or two domains.
  const rows = [
    { id: 11, name: 'shared_key', domain: 'example.test', category: 7, storage: 'local', description: { en: '' } },
    { id: 12, name: 'shared_key', domain: 'example.test', category: 7, storage: 'session', description: { en: '' } },
    { id: 13, name: 'other_key', domain: 'example.test', category: 7, storage: 'local', description: { en: '' } },
  ];
  const app = boot({ rows });
  const { get, post } = app.window.FAZ;
  app.window.FAZ.get = (endpoint) => (endpoint === 'cookies/categories'
    ? Promise.resolve([{ id: 7, slug: 'uncategorized', name: { en: 'Uncategorized' } }, { id: 3, slug: 'analytics', name: { en: 'Analytics' } }])
    : get(endpoint));
  app.window.FAZ.post = (endpoint, payload) => (endpoint === 'cookies/scrape'
    ? Promise.resolve(payload.names.map((name) => ({ name, found: name === 'shared_key', category: 'analytics', description: 'Known' })))
    : post(endpoint, payload));
  app.window.__t.loadCategories();
  await flush();
  app.window.__t.autoCategorize('uncategorized');
  await flush();
  await flush();
  check('38 auto-categorise updates every row of a name, once each',
    JSON.stringify(app.puts.map((p) => [p.endpoint, p.payload.category])) === JSON.stringify([['cookies/11', 3], ['cookies/12', 3]]));
  check('39 and records no review for them', app.puts.length === 2 && app.puts.every((p) => !('reviewed' in p.payload)));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
