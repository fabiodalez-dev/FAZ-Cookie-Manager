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
 *   - when the notice will be on screen (first visit, undecided record,
 *     a record about to be invalidated, admin banner test) nothing is
 *     mounted while the page-language request is pending;
 *   - a visitor with a stored decision is NOT held behind that request:
 *     _fazInitOperations() runs at once, the hidden UI is localized off the
 *     critical path (one request, started after init) and every reopen
 *     waits for that same request, then shows the page language with the
 *     stored toggles, without touching consent; a failure, a timeout or a
 *     payload for another banner reopens in the server language;
 *   - the fail-open watchdog outlives the pre-mount await.
 */
import { JSDOM, VirtualConsole } from 'jsdom';
import { readFileSync } from 'node:fs';

const SOURCE = readFileSync(new URL('../../../frontend/js/script.js', import.meta.url), 'utf8');
const INSTRUMENTED = SOURCE.replace(
  '_fazDomReady(async function () {',
  `window.__fazTestInit = _fazInit;
window.__fazTestConsent = function (key) { return _fazRef._fazGetFromStore(key); };
window.__fazTestLanguageBudget = function (ms) { _fazPageLanguageBudgetMs = ms; };
window.__fazTestRealWatchdog = _fazScheduleBannerWatchdog;
window.__fazTestIsolateInit = function (realOperations) {
  _fazScheduleBannerWatchdog = function () {};
  _fazRunDeadCookieCleanup = function () {};
  _fazScheduleAdblockGuard = function () {};
  _fazScheduleDeadCookieCleanup = function () {};
  var operations = _fazInitOperations;
  _fazInitOperations = function () {
    window.__fazInitOperationsCalls.push({ language: _fazStore._language, requests: window.__requests.length });
    if (realOperations) operations();
  };
  if (!realOperations) {
    _fazWatchBannerElement = function () {};
    return;
  }
  // Everything the rebuild of a hidden UI must never do, recorded only
  // while it runs.
  window.__duringRebuild = [];
  window.__reopens = 0;
  var rebuilding = false;
  var rebuild = _fazRebuildHiddenUi;
  _fazRebuildHiddenUi = function () {
    rebuilding = true;
    try { return rebuild(); } finally { rebuilding = false; }
  };
  var guard = function (name, fn) {
    return function () {
      if (rebuilding) window.__duringRebuild.push(name);
      return fn.apply(this, arguments);
    };
  };
  _fazSetInitialState = guard('_fazSetInitialState', _fazSetInitialState);
  _fazSeedInitialState = guard('_fazSeedInitialState', _fazSeedInitialState);
  _fazUnblock = guard('_fazUnblock', _fazUnblock);
  _fazShowBanner = guard('_fazShowBanner', _fazShowBanner);
  _fazRef._fazSetInStore = guard('_fazSetInStore', _fazRef._fazSetInStore);
  _fazRef._fazSetCookie = guard('_fazSetCookie', _fazRef._fazSetCookie);
  ['fazcookie_consent_update', 'fazcookie_consent_ready', 'fazcookie_banner_loaded'].forEach(function (name) {
    document.addEventListener(name, function () {
      window.__events.push(name);
      if (rebuilding) window.__duringRebuild.push(name);
    });
  });
  var reopen = _fazDoRevisitConsent;
  _fazDoRevisitConsent = function () { window.__reopens += 1; return reopen(); };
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
    _bannerTemplateGeneration: 'current-ui',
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
    templateGeneration: 'current-ui',
    consentExpiry: 180,
    html: `<div data-faz-tag="notice"><a href="/${language}/privacy">Privacy</a></div>`,
    styles: '',
    shortCodes: [],
    categories: config()._categories,
    i18n: {},
  };
}

function load(cfg, consentCookie = '', { template = '<a href="/en/privacy">Privacy</a>', realOperations = false, body = '', answer = payload } = {}) {
  const dom = new JSDOM(
    `<!doctype html><html lang="de-DE"><head></head><body>${body}<template id="fazBannerTemplate">${template}</template></body></html>`,
    { runScripts: 'outside-only', url: 'https://example.test/de/', virtualConsole: new VirtualConsole(), pretendToBeVisual: realOperations },
  );
  const { window } = dom;
  Object.defineProperty(window.navigator, 'languages', { value: ['en-US', 'en'], configurable: true });
  window._fazConfig = cfg;
  window.__requests = [];
  window.__release = null;
  window.__events = [];
  window.fetch = (url, options) => {
    window.__requests.push({ url, cache: options && options.cache });
    return new Promise((resolve) => {
      // release(): the endpoint's answer. release(false): an HTTP error.
      // release(object): that payload instead of the default one.
      window.__release = (body) => resolve({
        ok: body !== false,
        json: async () => (body && typeof body === 'object'
          ? body
          : answer(String(url).match(/banner\/([a-z-]+)/)[1])),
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
  window.__fazTestIsolateInit(realOperations);
  return window;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

console.log('page-language init (jsdom)');

const scope = '__scope.banner:gdpr,__scope.law:gdpr,__scope.fp:fp';
const DECIDED = `consentid:x,consent:yes,action:yes,${scope},necessary:yes,analytics:yes,marketing:no,rev:1`;
const UNDECIDED = `consentid:x,consent:no,action:yes,undecided:1,gpc:1,${scope},necessary:yes,analytics:no,marketing:no,rev:1`;
const OTHER_LAW = DECIDED.replace('__scope.law:gdpr', '__scope.law:ccpa');

// 1. Non-bootstrap page, notice about to be on screen: the pre-mount swap
//    asks for the page language through the HTTP cache, and nothing mounts
//    until it settles.
for (const [label, cookie, overrides] of [
  ['first visit', '', {}],
  ['undecided record', UNDECIDED, {}],
  ['record for another law', OTHER_LAW, {}],
  ['admin banner test, stored decision', DECIDED, { _adminBannerTest: true }],
]) {
  const window = load(config(overrides), cookie);
  const done = window.__fazTestInit();
  await tick();
  check(`[${label}] one request, for the page language (de), not the browser's (en)`,
    window.__requests.length === 1 && /\/banner\/de(\?|$)/.test(window.__requests[0].url));
  check(`[${label}] the page-language request goes through the HTTP cache`,
    window.__requests.length === 1 && window.__requests[0].cache === 'default'
    && new URL(window.__requests[0].url).searchParams.get('template_generation') === 'current-ui');
  check(`[${label}] nothing is mounted while it is pending`, window.__fazInitOperationsCalls.length === 0);
  if (window.__release) window.__release();
  await done;
  check(`[${label}] the notice is mounted in German, privacy link included`,
    window.__fazInitOperationsCalls.length === 1 && window.__fazInitOperationsCalls[0].language === 'de'
    && window.document.getElementById('fazBannerTemplate').innerHTML.includes('/de/privacy'));
  window.close();
}

// 1b. A stored decision: _fazInitOperations() is not held behind the request.
{
  const window = load(config(), DECIDED);
  const done = window.__fazTestInit();
  await tick();
  const calls = window.__fazInitOperationsCalls;
  check('[stored decision] _fazInitOperations() runs while the request is still unanswered',
    calls.length === 1);
  check('[stored decision] … and before the request is even sent', calls.length === 1 && calls[0].requests === 0);
  check('[stored decision] … mounting the server language', calls.length === 1 && calls[0].language === 'en');
  check('[stored decision] the background request is the cached page-language one, once',
    window.__requests.length === 1 && /\/banner\/de(\?|$)/.test(window.__requests[0].url)
    && window.__requests[0].cache === 'default');
  try {
    // Bounded: a hang here must fail this check, not stall the file before
    // the fetch is released.
    const finished = await Promise.race([
      done.then(() => true),
      new Promise((resolve) => setTimeout(() => resolve(false), 500)),
    ]);
    check('[stored decision] _fazInit() itself finishes without the answer', finished && window.__requests.length === 1);
    check('[stored decision] the swap marker waits for the answer', window._fazConfig._swapResolved !== true);
    window.__release();
    await tick();
    check('[stored decision] … and is set once it arrives', window._fazConfig._swapResolved === true);
  } finally {
    if (window.__release) window.__release();
    window.close();
  }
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

// 6. The hidden UI of a visitor with a stored decision, through the real
//    _fazInitOperations(): localized off the critical path, consent untouched.
const TEXT = {
  en: { revisit: 'Consent preferences', notice: 'We use cookies', settings: 'Customise', save: 'Save my preferences' },
  de: { revisit: 'Einwilligung verwalten', notice: 'Wir verwenden Cookies', settings: 'Anpassen', save: 'Einstellungen speichern' },
};
function ui(lang) {
  const s = TEXT[lang];
  const category = (slug) => `<div class="faz-accordion-item" id="fazDetailCategory${slug}"><span data-faz-tag="detail-category-title">${slug}</span><input type="checkbox" id="fazSwitch${slug}"></div>`;
  return `<div class="faz-overlay faz-hide"></div>`
    + `<div class="faz-btn-revisit-wrapper faz-revisit-hide" data-faz-tag="revisit-consent" data-tooltip="${s.revisit}"><button class="faz-btn-revisit" aria-label="${s.revisit}">R</button></div>`
    + `<div class="faz-consent-container faz-hide" tabindex="0"><div class="faz-consent-bar" data-faz-tag="notice"><p data-faz-tag="description">${s.notice}</p>`
    + `<button data-faz-tag="settings-button">${s.settings}</button><button data-faz-tag="reject-button">No</button><button data-faz-tag="accept-button">OK</button></div></div>`
    + `<div class="faz-modal"><div class="faz-preference-center" data-faz-tag="detail"><button data-faz-tag="detail-close">x</button>`
    + ['necessary', 'analytics', 'marketing'].map(category).join('')
    + `<button data-faz-tag="detail-save-button">${s.save}</button></div></div>`;
}
const CATEGORIES = [
  { slug: 'necessary', name: 'Necessary', isNecessary: true, cookies: [{ id: 1 }], defaultConsent: { gdpr: true, ccpa: true } },
  { slug: 'analytics', name: 'Analytics', isNecessary: false, cookies: [{ id: 2 }], defaultConsent: { gdpr: false, ccpa: false } },
  { slug: 'marketing', name: 'Marketing', isNecessary: false, cookies: [{ id: 3 }], defaultConsent: { gdpr: true, ccpa: true } },
];
const BANNER = {
  settings: { applicableLaw: 'gdpr', type: 'box', preferenceCenterType: 'popup', position: 'bottom-left' },
  behaviours: {},
  config: {
    revisitConsent: { status: true, position: 'bottom-left' },
    auditTable: { status: false },
    videoPlaceholder: { status: false, styles: {} },
  },
};
const SHORTCODES = [{ key: 'faz_category_toggle_label', content: 'Enable [faz_preference_{{category_slug}}_title]' }];
const fullConfig = (overrides) => config(Object.assign({
  _categories: CATEGORIES, _bannerConfig: BANNER, _shortCodes: SHORTCODES,
}, overrides));
function fullPayload(language, overrides) {
  return Object.assign(payload(language), {
    html: ui(language), categories: CATEGORIES, bannerConfig: BANNER, shortCodes: SHORTCODES,
  }, overrides);
}

/** A returning visitor's page, after the real init has run. */
async function returning(overrides, body = '') {
  const window = load(fullConfig(overrides), DECIDED, { template: ui('en'), realOperations: true, body, answer: fullPayload });
  // jsdom has no layout: every connected element counts as rendered.
  window.Element.prototype.checkVisibility = function () { return this.isConnected; };
  await window.__fazTestInit();
  return window;
}
function view(window) {
  const document = window.document;
  const all = (selector) => document.querySelectorAll(selector);
  const container = document.querySelector('.faz-consent-container');
  const revisit = document.querySelector('[data-faz-tag="revisit-consent"]');
  const ids = Array.from(all('body [id]')).map((el) => el.id);
  return {
    language: container && container.querySelector('[data-faz-tag="description"]').textContent === TEXT.de.notice ? 'de' : 'en',
    save: document.querySelector('[data-faz-tag="detail-save-button"]').textContent,
    noticeShown: !!container && !container.classList.contains('faz-hide'),
    modalOpen: !!document.querySelector('.faz-modal.faz-modal-open'),
    revisitShown: !!revisit && !revisit.classList.contains('faz-revisit-hide'),
    revisitLabel: revisit && revisit.querySelector('button').getAttribute('aria-label'),
    single: all('.faz-consent-container').length === 1 && all('[data-faz-tag="revisit-consent"]').length === 1
      && all('.faz-modal').length === 1 && all('.faz-overlay').length === 1 && new Set(ids).size === ids.length,
    toggles: ['necessary', 'analytics', 'marketing'].map((slug) => document.getElementById('fazSwitch' + slug).checked).join(','),
    focusInNotice: !!container && container.contains(document.activeElement),
  };
}
const consentCookie = (window) => window.document.cookie.split('; ').find((c) => c.startsWith('fazcookie-consent=')) || '';
const consentEvents = (window) => window.__events.filter((name) => name !== 'fazcookie_banner_loaded').join(',');
const revisitButton = (window) => window.document.querySelector('[data-faz-tag="revisit-consent"] button');
// Stored: analytics yes (default no), marketing no (default yes) — a toggle
// drawn from the defaults instead of the stored consent shows as false,true,true.
const STORED_TOGGLES = 'true,true,false';

// 6a. Reopen from the revisit widget while the request is in flight.
{
  const window = await returning();
  const before = view(window);
  check('[reopen] after init: notice hidden, revisit widget shown, server language, stored toggles',
    !before.noticeShown && before.revisitShown && before.language === 'en' && before.toggles === STORED_TOGGLES);
  check('[reopen] after init: one request in flight', window.__requests.length === 1);
  const cookie = consentCookie(window);
  const events = consentEvents(window);
  revisitButton(window).focus();
  revisitButton(window).click();
  check('[reopen] the click reveals nothing in the server language while the request is pending',
    !view(window).noticeShown && !view(window).modalOpen && window.__reopens === 0);
  revisitButton(window).click();
  window.revisitFazConsent();
  check('[reopen] repeated clicks: still one request', window.__requests.length === 1);
  window.__release();
  await tick();
  const after = view(window);
  check('[reopen] the notice is revealed in German', after.noticeShown && after.language === 'de'
    && after.save === TEXT.de.save);
  check('[reopen] repeated clicks: one reopen, one rebuilt UI, no duplicate ids', window.__reopens === 1 && after.single);
  check('[reopen] the toggles show the stored consent, not the defaults', after.toggles === STORED_TOGGLES);
  check('[reopen] the rebuild seeded nothing, unblocked nothing, wrote nothing, fired nothing',
    window.__duringRebuild.length === 0);
  check('[reopen] the consent cookie is byte-for-byte the same', cookie !== '' && consentCookie(window) === cookie);
  check('[reopen] no consent event since init', consentEvents(window) === events);
  check('[reopen] store still holds the stored choices',
    window.fazcookie._fazConsentStore.get('analytics') === 'yes' && window.fazcookie._fazConsentStore.get('marketing') === 'no');
  check('[reopen] normal reopen state: revisit widget hidden, focus moved into the notice',
    !after.revisitShown && after.focusInNotice);
  window.document.querySelector('[data-faz-tag="settings-button"]').click();
  check('[reopen] the rebuilt controls are wired: Customise opens the preference centre', view(window).modalOpen);
  window.document.querySelector('[data-faz-tag="detail-close"]').click();
  check('[reopen] … and closing it brings the revisit widget back, in German',
    !view(window).modalOpen && view(window).revisitShown && view(window).revisitLabel === TEXT.de.revisit);
  revisitButton(window).click();
  check('[reopen] a later reopen is synchronous and costs no request',
    view(window).noticeShown && window.__requests.length === 1 && window.__reopens === 2);
  window.close();
}

// 6b. Nobody clicks: the background request localizes the hidden UI unseen.
{
  const window = await returning();
  const cookie = consentCookie(window);
  const events = consentEvents(window);
  window.__release();
  await tick();
  const after = view(window);
  check('[background] the hidden UI is rebuilt in German', after.language === 'de' && after.single);
  check('[background] the notice is not shown by it', !after.noticeShown && !after.modalOpen
    && !window.__events.includes('fazcookie_banner_loaded'));
  check('[background] the revisit widget stays visible, with its German name',
    after.revisitShown && after.revisitLabel === TEXT.de.revisit);
  check('[background] stored toggles, no consent side effect', after.toggles === STORED_TOGGLES
    && window.__duringRebuild.length === 0 && consentCookie(window) === cookie && consentEvents(window) === events);
  revisitButton(window).click();
  check('[background] the reopen is then synchronous: German, no second request',
    view(window).noticeShown && view(window).language === 'de' && window.__requests.length === 1);
  window.close();
}

// 6c. Focus on the widget survives the rebuild.
{
  const window = await returning();
  revisitButton(window).focus();
  const old = revisitButton(window);
  window.__release();
  await tick();
  check('[focus] focus moves to the rebuilt revisit control, not to <body>',
    revisitButton(window) !== old && window.document.activeElement === revisitButton(window));
  window.close();
}

// 6d. Failure: the reopen happens, in the server language, on the nodes init mounted.
for (const [label, answer] of [
  ['HTTP error', false],
  ['payload for another banner', fullPayload('de', { bannerSlug: 'ccpa', activeLaw: 'ccpa', scopeFingerprint: 'other' })],
  ['payload for an older template', fullPayload('de', { templateGeneration: 'old-ui' })],
  ['payload without a notice', fullPayload('de', { html: '<p>broken</p>' })],
]) {
  const window = await returning();
  const container = window.document.querySelector('.faz-consent-container');
  revisitButton(window).click();
  window.__release(answer);
  await tick();
  const after = view(window);
  check(`[${label}] reopened in the server language`, after.noticeShown && after.language === 'en' && window.__reopens === 1);
  check(`[${label}] nothing was rebuilt or swapped`, window.document.querySelector('.faz-consent-container') === container
    && after.single && window._fazConfig._language === 'en' && window._fazConfig._activeLaw === 'gdpr'
    && after.toggles === STORED_TOGGLES);
  revisitButton(window).click();
  check(`[${label}] one attempt per page load`, window.__requests.length === 1);
  window.close();
}

// 6e. A request that never answers (no AbortController to cut it): the
//     reopen still happens once the budget is spent.
{
  const window = await returning();
  revisitButton(window).click();
  check('[timeout] pending: nothing revealed yet', !view(window).noticeShown);
  await new Promise((r) => setTimeout(r, 1500 + 250 + 150));
  check('[timeout] reopened in the server language', view(window).noticeShown && view(window).language === 'en'
    && window.__reopens === 1);
  window.__release();
  await tick();
  check('[timeout] a late answer changes nothing on screen', view(window).noticeShown && view(window).language === 'en'
    && view(window).single);
  window.close();
}

// 6f. The [faz_cookie_settings] trigger waits for the same request.
{
  const window = await returning({}, '<button type="button" data-faz-open-preferences>Cookie settings</button>');
  const trigger = window.document.querySelector('[data-faz-open-preferences]');
  trigger.click();
  trigger.click();
  check('[shortcode] pending: no preference centre in the server language, one request',
    !view(window).modalOpen && window.__requests.length === 1);
  window.__release();
  await tick();
  const after = view(window);
  check('[shortcode] the preference centre opens in German with the stored toggles',
    after.modalOpen && after.save === TEXT.de.save && after.toggles === STORED_TOGGLES && after.single);
  check('[shortcode] no consent side effect', window.__duringRebuild.length === 0);
  window.close();
}

// 6g. A UI the visitor already has open is never rebuilt under them.
{
  const window = await returning();
  window.eval('_fazShowBanner()');
  const container = window.document.querySelector('.faz-consent-container');
  window.__release();
  await tick();
  check('[visible] an open notice is left alone', window.document.querySelector('.faz-consent-container') === container
    && view(window).language === 'en' && window._fazConfig._language === 'en');
  window.close();
}

// 6i. A slow request: the click is answered after _fazHiddenUiClickWaitMs in
//     the server language, with a busy state meanwhile; the late answer
//     changes nothing on screen.
{
  const window = await returning();
  const root = window.document.documentElement;
  root.style.cursor = 'crosshair';
  const t0 = Date.now();
  revisitButton(window).click();
  check('[slow] while waiting: revisit control aria-busy, progress cursor, nothing revealed',
    revisitButton(window).getAttribute('aria-busy') === 'true' && root.style.cursor === 'progress' && !view(window).noticeShown);
  while (!view(window).noticeShown && Date.now() - t0 < 1500) await new Promise((r) => setTimeout(r, 20));
  const waited = Date.now() - t0;
  check(`[slow] the click is answered in the server language after ~600ms (took ${waited}ms), before the 1500ms request budget`,
    view(window).noticeShown && view(window).language === 'en' && waited >= 550 && waited < 1200 && window.__reopens === 1);
  check('[slow] busy state cleared, page cursor restored',
    !revisitButton(window).hasAttribute('aria-busy') && root.style.cursor === 'crosshair' && !root.hasAttribute('data-faz-busy'));
  window.__release();
  await tick();
  check('[slow] the late answer leaves the open UI alone, no second reopen',
    view(window).noticeShown && view(window).language === 'en' && view(window).single && window.__reopens === 1);
  window.close();
}

// 6j. Video placeholders keep one reopen listener across the rebuild.
{
  const PH_BANNER = JSON.parse(JSON.stringify(BANNER));
  PH_BANNER.config.videoPlaceholder = { status: true, styles: {} };
  const window = load(fullConfig({ _bannerConfig: PH_BANNER }), DECIDED, {
    template: ui('en'), realOperations: true,
    body: '<div class="faz-hidden" data-faz-tag="placeholder-title">Video</div>',
    answer: (lang) => fullPayload(lang, { bannerConfig: PH_BANNER }),
  });
  window.Element.prototype.checkVisibility = function () { return this.isConnected; };
  await window.__fazTestInit();
  window.__release();
  await tick();
  check('[placeholder] the hidden UI was rebuilt in German', view(window).language === 'de');
  window.document.querySelector('[data-faz-tag="placeholder-title"]').click();
  check(`[placeholder] one click, one reopen after the rebuild (got ${window.__reopens})`, window.__reopens === 1);
  window.close();
}

// 6h. Browser mode: a returning visitor's reopen is synchronous and asks nothing.
{
  const window = await returning({ _languageDetection: 'browser' });
  revisitButton(window).click();
  check('browser mode: reopen is immediate, no request', view(window).noticeShown && window.__reopens === 1
    && window.__requests.length === 0);
  window.close();
}

// A cached CCPA translation must not change the GDPR page's initial state.
{
  const categories = CATEGORIES.map((category) => category.slug === 'marketing'
    ? { ...category, defaultConsent: { gdpr: false, ccpa: false } }
    : category);
  const window = load(fullConfig({ _categories: categories }), '', {
    template: ui('en'), realOperations: true,
    body: '<img id="parked-pixel" data-faz-category="marketing" data-faz-src="https://example.test/pixel">',
  });
  const done = window.__fazTestInit();
  await tick();
  window.__release(fullPayload('de', {
    activeLaw: 'ccpa', scopeFingerprint: 'ccpa-scope',
    bannerConfig: { ...BANNER, settings: { ...BANNER.settings, applicableLaw: 'ccpa' } },
  }));
  await done;
  check('an incompatible law cannot release marketing before a choice',
    window._fazConfig._activeLaw === 'gdpr' && window._fazConfig._language === 'en'
    && window.__fazTestConsent('marketing') === 'no' && !window.__fazTestConsent('action')
    && !window.document.getElementById('parked-pixel').hasAttribute('src'));
  window.close();
}

// A matching scope is not permission to change consent settings or cookies.
{
  const window = await returning({ _expiry: 30 });
  const configBefore = window._fazConfig._bannerConfig;
  const [necessary, analytics, marketing] = window._fazConfig._categories;
  window.__release(fullPayload('de', {
    consentExpiry: 180, wpConsentType: 'optout', runtimeGeo: true,
    bannerConfig: { ...BANNER, behaviours: { respectGPC: false } },
    categories: [
      { ...analytics, name: 'Statistik', ccpaDoNotSell: true, cookies: [] },
      { slug: 'obsolete', name: 'Obsolete' },
    ],
  }));
  await tick();
  const current = window._fazConfig;
  check('a translated payload can update labels but preserves consent authority',
    current._language === 'de' && current._expiry === 30 && current._bannerConfig === configBefore
    && !current._runtimeGeo && current._wpConsentType !== 'optout'
    && current._categories.length === 3 && current._categories[0] === necessary
    && current._categories[1].name === 'Statistik' && !current._categories[1].ccpaDoNotSell
    && current._categories[1].cookies === analytics.cookies && current._categories[2] === marketing);
  window.close();
}

// Simulate fetch wrappers that ignore abort, including a stalled JSON body.
for (const stall of ['request without AbortController', 'response body']) {
  const window = load(config());
  window.__fazTestLanguageBudget(30);
  if (stall === 'request without AbortController') window.AbortController = undefined;
  else window.fetch = async () => ({ ok: true, json: () => new Promise(() => {}) });
  await Promise.race([window.__fazTestInit(), new Promise((resolve) => setTimeout(resolve, 150))]);
  check(`[${stall}] the notice mounts in the server language when the deadline expires`,
    window.__fazInitOperationsCalls.length === 1 && window.__fazInitOperationsCalls[0].language === 'en');
  window.close();
}

// 7. Pre-mount failures: init ends, mounts once, in the server language,
//    with the server's template untouched.
for (const label of ['request rejected', 'HTTP error']) {
  const window = load(config());
  if (label === 'request rejected') window.fetch = () => Promise.reject(new TypeError('offline'));
  const done = window.__fazTestInit();
  await tick();
  if (label === 'HTTP error') window.__release(false);
  await done;
  check(`[pre-mount, ${label}] init finishes and mounts once, in the server language`,
    window.__fazInitOperationsCalls.length === 1 && window.__fazInitOperationsCalls[0].language === 'en');
  check(`[pre-mount, ${label}] the server template is left as it was`,
    window.document.getElementById('fazBannerTemplate').innerHTML.includes('/en/privacy'));
  window.close();
}

// 8. Each scope field on its own: one divergent field refuses the payload.
for (const [field, value] of [
  ['language', 'fr'], ['bannerSlug', 'other'], ['activeLaw', 'ccpa'],
  ['scopeFingerprint', 'other-fp'], ['templateGeneration', 'old-ui'],
]) {
  const window = load(config());
  const done = window.__fazTestInit();
  await tick();
  window.__release(Object.assign(payload('de'), { [field]: value }));
  await done;
  check(`[scope: ${field}] a payload differing only in ${field} is refused`,
    window._fazConfig._language === 'en' && window.__fazInitOperationsCalls.length === 1
    && window.__fazInitOperationsCalls[0].language === 'en'
    && window.document.getElementById('fazBannerTemplate').innerHTML.includes('/en/privacy'));
  window.close();
}

// 9. A stored record waiting for the pre-mount request (here the admin's
//    banner test) holds its grants until _fazInitOperations() has reconciled
//    it: a GPC signal turned on since the last visit must be applied before
//    anything the old record allowed can run.
{
  const MARKETING_YES = DECIDED.replace('marketing:no', 'marketing:yes');
  const cats = CATEGORIES.map((c) => (c.slug === 'marketing' ? { ...c, ccpaDoNotSell: true } : c));
  const window = load(fullConfig({ _adminBannerTest: true, _categories: cats }), MARKETING_YES, {
    template: ui('en'), realOperations: true, answer: (lang) => fullPayload(lang, { categories: cats }),
  });
  window.Element.prototype.checkVisibility = function () { return this.isConnected; };
  Object.defineProperty(window.navigator, 'globalPrivacyControl', { value: true, configurable: true });
  const done = window.__fazTestInit();
  await tick();
  check('[hold] while the request is pending, the stored marketing grant is not live',
    window.__fazInitOperationsCalls.length === 0 && window.__fazTestConsent('marketing') === 'yes'
    && window.eval('_fazIsCategoryToBeBlocked("marketing")') === true);
  check('[hold] … and a script tagged with it is held', (() => {
    const s = window.document.createElement('script');
    s.setAttribute('data-fazcookie', 'fazcookie-marketing');
    s.src = 'https://tracker.test/t.js';
    return s.getAttribute('type') === 'javascript/blocked';
  })());
  window.__release();
  await done;
  check('[hold] after init the GPC opt-out applies: marketing stays blocked',
    window.__fazTestConsent('marketing') === 'no' && window.eval('_fazIsCategoryToBeBlocked("marketing")') === true);
  window.close();
}
{
  // Without a signal to apply the hold lifts with init, through the real
  // _fazInitOperations(): a consented category is live again, and a script
  // the page inserted during the wait, parked meanwhile, is restored.
  const MARKETING_YES = DECIDED.replace('marketing:no', 'marketing:yes');
  const window = load(fullConfig({ _adminBannerTest: true }), MARKETING_YES, {
    template: ui('en'), realOperations: true, answer: fullPayload,
  });
  window.Element.prototype.checkVisibility = function () { return this.isConnected; };
  const SRC = 'https://tracker.test/held.js';
  const live = () => Array.from(window.document.querySelectorAll('script'))
    .filter((el) => el.isConnected && el.src === SRC && (!el.type || el.type === 'text/javascript'));
  const done = window.__fazTestInit();
  await tick();
  const held = window.eval('_fazIsCategoryToBeBlocked("marketing")') === true;
  const script = window.document.createElement('script');
  script.setAttribute('data-fazcookie', 'fazcookie-marketing');
  script.src = SRC;
  window.document.body.appendChild(script);
  await tick();
  check('[hold] a marketing script inserted during the wait is inert while the request is pending',
    held && window.__fazInitOperationsCalls.length === 0 && live().length === 0);
  window.__release();
  await done;
  // The stored-consent restore pass runs on timers (250ms, then 1s, 2s).
  const t0 = Date.now();
  while (live().length === 0 && Date.now() - t0 < 2500) await new Promise((r) => setTimeout(r, 25));
  check('[hold] it lasts only for the wait: a consented category is live after init',
    window.eval('_fazIsCategoryToBeBlocked("marketing")') === false);
  check(`[hold] … and the script parked during the wait is restored, once (${live().length})`, live().length === 1);
  window.close();
}
{
  // A first visit has no grants to hold: nothing changes for it.
  const window = load(config());
  const done = window.__fazTestInit();
  await tick();
  check('[hold] not armed without a stored record', window.eval('_fazPreMountHold') === false);
  window.__release();
  await done;
  window.close();
}

// 10. Direction and IAB purposes follow the swapped language.
for (const [label, cfg, answer, rtl] of [
  ['en → ar', config({ _rtl: '', _availableLanguages: ['en', 'ar'] }), { rtl: true }, true],
  ['ar → en', config({ _rtl: '1', _language: 'ar', _availableLanguages: ['en', 'ar'] }), { rtl: false }, false],
]) {
  const window = load(cfg);
  window.document.documentElement.setAttribute('lang', label === 'en → ar' ? 'ar' : 'en');
  window._fazConfig._iabPurposes = [{ id: 1, name: 'Store information' }];
  const done = window.__fazTestInit();
  await tick();
  const target = label === 'en → ar' ? 'ar' : 'en';
  window.__release(Object.assign(payload(target), answer, { iabPurposes: [{ id: 1, name: 'purpose-' + target }] }));
  await done;
  check(`[${label}] the text direction follows the swapped language`, window._fazConfig._rtl === rtl);
  check(`[${label}] so do the IAB purposes`, window._fazConfig._iabPurposes[0].name === 'purpose-' + target);
  window.close();
}

// 11. aria-busy is cleared on the node that was marked, even if the widget
//     was hidden while the click waited.
{
  const window = await returning();
  const button = revisitButton(window);
  button.click();
  check('[busy node] the clicked control is marked busy', button.getAttribute('aria-busy') === 'true');
  button.closest('[data-faz-tag="revisit-consent"]').classList.add('faz-revisit-hide');
  await new Promise((r) => setTimeout(r, 700));
  check('[busy node] hidden while waiting, it is still cleared', !button.hasAttribute('aria-busy'));
  window.close();
}

// 12. The control that asked gets focus back before the reopen, so closing
//     returns there, even if the visitor tabbed away while it waited.
{
  const window = await returning({}, '<button type="button" id="elsewhere">x</button>');
  revisitButton(window).focus();
  revisitButton(window).click();
  window.document.getElementById('elsewhere').focus();
  window.__release();
  await tick();
  check('[trigger] the reopened notice returns focus to the rebuilt revisit control',
    view(window).noticeShown && window._fazConfig._bannerTriggerElement === revisitButton(window));
  window.close();
}
{
  const window = await returning({}, '<button type="button" id="elsewhere">x</button><button type="button" data-faz-open-preferences>Cookie settings</button>');
  const trigger = window.document.querySelector('[data-faz-open-preferences]');
  trigger.focus();
  trigger.click();
  window.document.getElementById('elsewhere').focus();
  window.__release();
  await tick();
  check('[trigger] the preference centre returns focus to the shortcode button that opened it',
    view(window).modalOpen && window._fazConfig._prefTriggerElement === trigger);
  window.close();
}

// 13. A programmatic click names its control: it is the one remembered, not
//     whatever had focus at the time.
{
  const window = await returning({}, '<button type="button" id="elsewhere">x</button><button type="button" data-faz-open-preferences>Cookie settings</button>');
  const trigger = window.document.querySelector('[data-faz-open-preferences]');
  window.document.getElementById('elsewhere').focus();
  trigger.click();
  window.__release();
  await tick();
  check('[trigger] an integration\'s click() on a button is remembered as that button, not the focused one',
    view(window).modalOpen && window._fazConfig._prefTriggerElement === trigger);
  window.close();
}

// 14. First visit: a click on an in-page settings button while the first
//     mount waits for the page-language request is kept, and runs after it.
{
  const window = load(fullConfig(), '', {
    template: ui('en'), realOperations: true, answer: fullPayload,
    body: '<button type="button" data-faz-open-preferences>Cookie settings</button>',
  });
  window.Element.prototype.checkVisibility = function () { return this.isConnected; };
  const done = window.__fazTestInit();
  await tick();
  window.document.querySelector('[data-faz-open-preferences]').click();
  check('[first mount] the click during the wait opens nothing yet, and nothing is mounted',
    window.__fazInitOperationsCalls.length === 0 && !window.document.querySelector('.faz-modal.faz-modal-open'));
  window.__release();
  await done;
  check('[first mount] after the mount the preference centre opens, in German',
    view(window).modalOpen && view(window).save === TEXT.de.save);
  check('[first mount] the busy state is cleared', !window.document.documentElement.hasAttribute('data-faz-busy'));
  window.close();
}
{
  // The same with a failed request: it opens in the server language.
  const window = load(fullConfig(), '', {
    template: ui('en'), realOperations: true, answer: fullPayload,
    body: '<button type="button" data-faz-open-preferences>Cookie settings</button>',
  });
  window.Element.prototype.checkVisibility = function () { return this.isConnected; };
  const done = window.__fazTestInit();
  await tick();
  window.document.querySelector('[data-faz-open-preferences]').click();
  window.__release(false);
  await done;
  check('[first mount] a failed request still opens it, in the server language',
    view(window).modalOpen && view(window).save === TEXT.en.save);
  window.close();
}

{
  // The consent block's link (.faz-consent-trigger) is queued the same way,
  // and reopens the banner, not the preference centre.
  const window = load(fullConfig(), '', {
    template: ui('en'), realOperations: true, answer: fullPayload,
    body: '<a href="#" class="faz-consent-trigger">Manage consent</a>',
  });
  window.Element.prototype.checkVisibility = function () { return this.isConnected; };
  const done = window.__fazTestInit();
  await tick();
  const link = window.document.querySelector('.faz-consent-trigger');
  const followed = link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  check('[first mount] a consent-block click during the wait is taken (href="#" not followed) and marked busy',
    !followed && window.document.documentElement.hasAttribute('data-faz-busy') && window.__fazInitOperationsCalls.length === 0);
  window.__release();
  await done;
  check('[first mount] after the mount it reopens the banner, in German, not the preference centre',
    window.__reopens === 1 && view(window).noticeShown && view(window).language === 'de' && !view(window).modalOpen
    && !window.document.documentElement.hasAttribute('data-faz-busy'));
  window.close();
}

// 9. A role that keeps the notice closed (#240), first visit: nothing is on
//    screen and nothing is stored, so the UI is localized unseen like a
//    returning visitor's. The revisit control and what it opens must not stay
//    in the server language.
for (const flag of ['1', true]) {
  const label = `[role-hidden, flag ${JSON.stringify(flag)}]`;
  const window = load(fullConfig({ _noticeHiddenForRole: flag }), '', { template: ui('en'), realOperations: true, answer: fullPayload });
  window.Element.prototype.checkVisibility = function () { return this.isConnected; };
  await window.__fazTestInit();
  const before = view(window);
  check(`${label} after init: notice closed, revisit shown, server language, nothing stored`,
    !before.noticeShown && before.revisitShown && before.language === 'en' && !window.__fazTestConsent('action'));
  check(`${label} one page-language request, through the HTTP cache`,
    window.__requests.length === 1 && /\/banner\/de(\?|$)/.test(window.__requests[0].url) && window.__requests[0].cache === 'default');
  window.__release();
  await tick();
  const after = view(window);
  check(`${label} the hidden UI is rebuilt in German, once`, after.language === 'de' && after.single && after.save === TEXT.de.save);
  check(`${label} the notice stays closed and the revisit control is in German`,
    !after.noticeShown && after.revisitShown && after.revisitLabel === TEXT.de.revisit);
  check(`${label} the rebuild seeded nothing, unblocked nothing, wrote nothing, fired nothing`, window.__duringRebuild.length === 0);
  check(`${label} still no decision stored`, !window.__fazTestConsent('action'));
  revisitButton(window).click();
  check(`${label} the revisit control opens the notice in German, at no further request`,
    view(window).noticeShown && view(window).language === 'de' && window.__requests.length === 1);
  window.close();
}

console.log(`page-language-init: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
