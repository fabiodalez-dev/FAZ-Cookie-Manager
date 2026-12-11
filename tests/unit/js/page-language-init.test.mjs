/**
 * "Follow the page language" (#424) through the real _fazInit().
 *
 * Loads the whole frontend/js/script.js in jsdom (same instrumentation as
 * geo-bootstrap-order.test.mjs) on a German page viewed in an English
 * browser, and checks:
 *   - both callers of the client resolver — the cache-safe jurisdiction
 *     bootstrap and the pre-mount page-language swap — ask for the page's
 *     language, not the browser's;
 *   - the bootstrap keeps its no-store request, the page-language request
 *     lets the endpoint's Cache-Control apply (one request per language per
 *     TTL, not one per page);
 *   - nothing is mounted, and so no preference centre can be opened, while
 *     the page-language request is pending — also for a visitor with saved
 *     consent, whose hidden notice is localized before it is mounted;
 *   - the fail-open watchdog outlives that await.
 */
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';

const SOURCE = readFileSync(new URL('../../../frontend/js/script.js', import.meta.url), 'utf8');
const INSTRUMENTED = SOURCE.replace(
  '_fazDomReady(async function () {',
  `window.__fazTestInit = _fazInit;
window.__fazTestRealWatchdog = _fazScheduleBannerWatchdog;
window.__fazTestIsolateInit = function () {
  _fazScheduleBannerWatchdog = function () {};
  _fazRunDeadCookieCleanup = function () {};
  _fazWatchBannerElement = function () {};
  _fazScheduleAdblockGuard = function () {};
  _fazScheduleDeadCookieCleanup = function () {};
  _fazInitOperations = function () {
    window.__fazInitOperationsCalls.push({ language: _fazStore._language });
  };
};
_fazDomReady(async function () {`,
);
if (INSTRUMENTED === SOURCE) throw new Error('Could not instrument _fazInit.');

let passed = 0;
let failed = 0;
function check(label, condition) {
  if (condition) { passed += 1; console.log(`  PASS ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}`); }
}

function config(overrides) {
  return Object.assign({
    _block: '1',
    _geoBootstrap: false,
    _geoBootstrapTimeout: 500,
    _bannerEndpoint: 'https://example.test/wp-json/faz/v1/banner/',
    _language: 'en',
    _defaultLanguage: 'en',
    _availableLanguages: ['en', 'de'],
    _languageMap: {},
    _browserDetect: true,
    _languageDetection: 'page',
    _activeLaw: 'gdpr',
    _bannerSlug: 'gdpr',
    _scopeFingerprint: 'fp',
    _expiry: 180,
    _bannerConfig: { settings: { applicableLaw: 'gdpr' }, config: {} },
    _tags: [],
    _shortCodes: [],
    _categories: [
      { slug: 'necessary', isNecessary: true, defaultConsent: { gdpr: true, ccpa: true } },
      { slug: 'marketing', isNecessary: false, defaultConsent: { gdpr: false, ccpa: false } },
    ],
    _services: [],
    _providersToBlock: [],
    _userWhitelist: [],
    _serviceCatalogue: {},
    _perServiceConsent: false,
    _perCookieConsent: false,
    _consentRevision: 1,
    _i18n: {},
  }, overrides);
}

function payload(language) {
  return {
    language,
    bannerSlug: 'gdpr',
    activeLaw: 'gdpr',
    bannerConfig: { settings: { applicableLaw: 'gdpr' }, config: {} },
    tags: [],
    scopeFingerprint: 'fp',
    consentExpiry: 180,
    html: `<div data-faz-tag="notice"><a href="/${language}/privacy">Privacy</a></div>`,
    styles: '',
    shortCodes: [],
    categories: config()._categories,
    i18n: {},
  };
}

function load(cfg, consentCookie = '') {
  const dom = new JSDOM(
    '<!doctype html><html lang="de-DE"><head></head><body><template id="fazBannerTemplate"><a href="/en/privacy">Privacy</a></template></body></html>',
    { runScripts: 'outside-only', url: 'https://example.test/de/' },
  );
  const { window } = dom;
  Object.defineProperty(window.navigator, 'languages', { value: ['en-US', 'en'], configurable: true });
  window._fazConfig = cfg;
  window.__requests = [];
  window.__release = null;
  window.fetch = (url, options) => {
    window.__requests.push({ url, cache: options && options.cache });
    return new Promise((resolve) => {
      window.__release = () => resolve({
        ok: true,
        json: async () => payload(String(url).match(/banner\/([a-z-]+)/)[1]),
      });
    });
  };
  if (consentCookie) {
    window.document.cookie = `fazcookie-consent=${encodeURIComponent(consentCookie)}; path=/`;
  }
  const realAdd = window.document.addEventListener.bind(window.document);
  window.document.addEventListener = (type, ...rest) => (type === 'DOMContentLoaded' ? undefined : realAdd(type, ...rest));
  window.eval(INSTRUMENTED);
  window.document.addEventListener = realAdd;
  window.__fazInitOperationsCalls = [];
  window.__fazTestIsolateInit();
  return window;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

console.log('page-language init (jsdom)');

// 1. Non-bootstrap page: pre-mount swap asks for the page language through
//    the HTTP cache, and nothing mounts until it settles.
for (const [label, cookie] of [
  ['first visit', ''],
  ['saved consent', 'consentid:x,consent:yes,action:yes,__scope.banner:gdpr,__scope.law:gdpr,__scope.fp:fp,necessary:yes,marketing:yes,rev:1'],
]) {
  const window = load(config());
  if (cookie) window.document.cookie = `fazcookie-consent=${encodeURIComponent(cookie)}; path=/`;
  const done = window.__fazTestInit();
  await tick();
  check(`[${label}] one request, for the page language (de), not the browser's (en)`,
    window.__requests.length === 1 && /\/banner\/de(\?|$)/.test(window.__requests[0].url));
  check(`[${label}] the page-language request goes through the HTTP cache`, window.__requests[0].cache === 'default');
  check(`[${label}] nothing is mounted while it is pending`, window.__fazInitOperationsCalls.length === 0);
  window.__release();
  await done;
  check(`[${label}] the notice is mounted in German, privacy link included`,
    window.__fazInitOperationsCalls.length === 1 && window.__fazInitOperationsCalls[0].language === 'de'
    && window.document.getElementById('fazBannerTemplate').innerHTML.includes('/de/privacy'));
  window.close();
}

// 2. A page already in the server's language costs no request.
{
  const window = load(config({ _language: 'de' }));
  await window.__fazTestInit();
  check('page language equal to the server language → no request', window.__requests.length === 0);
  check('… and the notice mounts at once', window.__fazInitOperationsCalls.length === 1);
  window.close();
}

// 3. Jurisdiction bootstrap: its single no-store request asks for the page language.
{
  const window = load(config({ _geoBootstrap: true, _runtimeGeo: true, _geoRouting: true }));
  const done = window.__fazTestInit();
  await tick();
  check('bootstrap: one request, for the page language (de)',
    window.__requests.length === 1 && /\/banner\/de(\?|$)/.test(window.__requests[0].url));
  check('bootstrap: the request stays no-store (per-visitor answer)', window.__requests[0].cache === 'no-store');
  window.__release();
  await done;
  check('bootstrap: no second page-language request', window.__requests.length === 1);
  window.close();
}

// 4. Browser mode is unchanged: no pre-mount request.
{
  const window = load(config({ _languageDetection: 'browser' }));
  const done = window.__fazTestInit();
  await tick();
  check('browser mode: nothing is awaited before mounting', window.__fazInitOperationsCalls.length === 1);
  if (window.__release) window.__release();
  await done;
  window.close();
}

// 5. The watchdog outlives the pre-mount await plus the CSS wait.
for (const [label, cfg, min] of [
  ['page mode', config(), 1500 + 2000 + 1000],
  ['browser mode', config({ _languageDetection: 'browser' }), 2500],
]) {
  const window = load(cfg);
  let delay = null;
  const realSetTimeout = window.setTimeout;
  window.setTimeout = (fn, ms) => { delay = ms; return 0; };
  window.__fazTestRealWatchdog();
  window.setTimeout = realSetTimeout;
  check(`watchdog (${label}) waits at least ${min}ms`, delay !== null && delay >= min);
  if (label === 'browser mode') check('watchdog (browser mode) keeps its 2500ms', delay === 2500);
  window.close();
}

console.log(`page-language-init: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
