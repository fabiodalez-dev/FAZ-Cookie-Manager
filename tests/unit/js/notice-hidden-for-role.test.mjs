/**
 * JS unit test (jsdom): a notice hidden for the logged-in person's role (#240)
 * keeps the rest of the consent UI reachable.
 *
 * The server used to withhold the whole banner template for a listed role, so
 * the preference center and the revisit control went with the notice: a choice
 * stored earlier could not be withdrawn from the page, even where a
 * jurisdiction rule forces the revisit control on. The template is rendered
 * now and `_noticeHiddenForRole` tells the runtime to keep only the notice
 * closed. What the page would open by itself stays closed; what the person
 * opens (revisit control, settings trigger) opens.
 *
 * Runs the real _fazInitOperations() of frontend/js/script.js.
 *
 * Run: node tests/unit/js/notice-hidden-for-role.test.mjs
 */
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = readFileSync(resolve(HERE, '../../../frontend/js/script.js'), 'utf8');

let passed = 0;
let failed = 0;
function check(label, condition) {
  if (condition) { passed += 1; console.log(`  \x1b[32mPASS\x1b[0m ${label}`); }
  else { failed += 1; console.log(`  \x1b[31mFAIL\x1b[0m ${label}`); }
}

const PAGE = '<!DOCTYPE html><html><head></head><body>'
  + '<div class="faz-consent-container faz-hide"><div data-faz-tag="notice">'
  + '<button type="button" data-faz-tag="settings-button" aria-expanded="false">Customize</button>'
  + '</div></div>'
  + '<div class="faz-modal"><div data-faz-tag="detail" class="faz-preference-center">'
  + '<input type="checkbox" id="fazSwitchanalytics"><button type="button" data-faz-tag="detail-close">Close</button>'
  + '</div></div>'
  + '<div class="faz-overlay faz-hide"></div>'
  + '<div data-faz-tag="revisit-consent" class="faz-revisit-hide"><button type="button">Cookie settings</button></div>'
  + '</body></html>';

/**
 * @param {object} opts
 * @param {boolean} [opts.hidden] The server's _noticeHiddenForRole flag.
 * @param {object} [opts.revisit] config.revisitConsent.
 * @param {string[]} [opts.cookies]
 * @param {boolean} [opts.gpc]
 * @param {object} [opts.store] Extra _fazConfig keys.
 * @param {object} [opts.settings] Extra banner settings.
 */
function page({ hidden = true, revisit = { status: true }, cookies = [], gpc = false, store = {}, settings = {} } = {}) {
  const dom = new JSDOM(PAGE, { runScripts: 'outside-only', url: 'https://consent.example.test/', pretendToBeVisual: true });
  const { window: w } = dom;
  Object.defineProperty(w.navigator, 'globalPrivacyControl', { configurable: true, value: gpc });
  for (const c of cookies) w.document.cookie = c;
  w.__bannerLoaded = 0;
  w.document.addEventListener('fazcookie_banner_loaded', () => { w.__bannerLoaded += 1; });
  w._fazConfig = {
    _activeLaw: 'gdpr', _bannerSlug: 'gdpr', _expiry: 180, _rootDomain: '',
    _categories: [
      { slug: 'necessary', isNecessary: true, defaultConsent: { gdpr: true, ccpa: true } },
      { slug: 'analytics', isNecessary: false, defaultConsent: { gdpr: false, ccpa: true } },
    ],
    _hiddenCategories: [],
    _services: [], _providersToBlock: [], _cookieCategoryMap: {}, _whitelistedCookiePatterns: [], _userWhitelist: [],
    _perServiceConsent: false, _perCookieConsent: false,
    _bannerConfig: {
      settings: { applicableLaw: 'gdpr', type: 'box', preferenceCenterType: 'popup', ...settings },
      behaviours: { respectGPC: gpc },
      config: { revisitConsent: revisit, auditTable: { status: false } },
    },
    _shortCodes: [], i18n: {},
    _noticeHiddenForRole: hidden,
    ...store,
  };
  const realAdd = w.document.addEventListener.bind(w.document);
  w.document.addEventListener = (type, ...rest) => (type === 'DOMContentLoaded' ? undefined : realAdd(type, ...rest));
  w.eval(SCRIPT);
  w.document.addEventListener = realAdd;
  w.eval('_fazInitOperations()');
  return w;
}

const container = (w) => w.document.querySelector('.faz-consent-container');
const noticeShown = (w) => !container(w).classList.contains('faz-hide');
const revisitShown = (w) => !w.document.querySelector('[data-faz-tag="revisit-consent"]').classList.contains('faz-revisit-hide');
const stored = (w, key) => w.fazcookie._fazConsentStore.get(key);
const record = (pairs) => `fazcookie-consent=${encodeURIComponent(pairs)}; path=/`;
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });

console.log('Notice hidden for a role (#240): the notice stays closed, the rest stays reachable (jsdom)');

console.log('\n== First visit ==');
{
  const w = page({ hidden: false });
  check('(control) role not listed: the notice is shown on a first visit', noticeShown(w));
  check('(control) ... and the banner_loaded event fires', w.__bannerLoaded === 1);
  check('(control) ... and the revisit control waits behind it', !revisitShown(w));
}
{
  const w = page();
  check('role listed: the notice stays closed', !noticeShown(w));
  check('... no banner view is announced', w.__bannerLoaded === 0 && w._fazBannerLoaded !== true);
  check('... the revisit control the banner has is shown in its place', revisitShown(w));
  check('... nothing is decided on their behalf', !stored(w, 'action') && stored(w, 'consent') !== 'yes');
  check('... and no optional category is granted', stored(w, 'analytics') !== 'yes');
  check('_fazNoticeShownOnLoad() says the notice will not be on screen', w.eval('_fazNoticeShownOnLoad()') === false);
}
{
  const w = page({ revisit: { status: false } });
  check('role listed, banner without a revisit control: the notice stays closed', !noticeShown(w));
  check('... and no control is invented', !revisitShown(w));
}
{
  // What Geo_Runtime writes when a jurisdiction requires the control and the
  // verified footer route is not usable on this page (none exists here).
  const w = page({ revisit: { status: false, verifiedAlternative: true } });
  check('a jurisdiction requirement keeps a withdrawal control on screen for a listed role', !noticeShown(w) && revisitShown(w));
}
{
  // The wall goes up with the banner's position classes, before the notice
  // is offered.
  const walled = (opts) => {
    const w = page({ settings: { softCookieWall: true }, ...opts });
    w.eval('_fazInjectCookieWall()');
    w.eval('_fazOfferBanner()');
    return !!w.document.getElementById('faz-cookie-wall');
  };
  check('(control) role not listed: the cookie wall stays behind the notice', walled({ hidden: false }) === true);
  check('role listed: no cookie wall is left over a page with no notice', walled({}) === false);
}

console.log('\n== What the person opens, opens ==');
{
  const w = page();
  w.eval('_revisitFazConsent(document.querySelector(\'[data-faz-tag="revisit-consent"] button\'))');
  check('the revisit control opens the notice for a listed role', noticeShown(w));
}
{
  const w = page();
  check('a settings trigger opens the preference center', w.eval('_fazShowPreferenceCenter()') !== false
    && w.document.querySelector('.faz-modal').classList.contains('faz-modal-open'));
  w.eval('_fazHidePreferenceCenter()');
  check('closing it without a choice does not bring the notice up', !noticeShown(w));
  check('... and leaves the revisit control available', revisitShown(w));
}
{
  const w = page({ hidden: false });
  w.eval('_fazShowPreferenceCenter()');
  w.eval('_fazHidePreferenceCenter()');
  check('(control) role not listed: closing without a choice returns to the notice', noticeShown(w));
}
{
  const w = page();
  w.eval('_fazShowPreferenceCenter()');
  w.eval('_fazAcceptCookies("reject")');
  check('a listed role can record a choice from the preference center', stored(w, 'action') === 'yes' && stored(w, 'consent') === 'no');
}

console.log('\n== Stored and undecided records ==');
{
  const w = page({ cookies: [record('consentid:abc,consent:yes,action:yes,necessary:yes,analytics:yes')] });
  check('a stored choice: notice closed, revisit control shown, as for anyone', !noticeShown(w) && revisitShown(w));
  check('... and the choice still applies', stored(w, 'analytics') === 'yes');
}
{
  const w = page({ hidden: false, gpc: true });
  check('(control) GPC under an opt-in law, role not listed: the notice is still offered', noticeShown(w));
}
{
  const w = page({ gpc: true });
  check('GPC under an opt-in law, role listed: the notice stays closed', !noticeShown(w));
  check('... with the revisit control available', revisitShown(w));
}

console.log('\n== Paths that must still show the notice ==');
{
  const w = page({ store: { _adminBannerTest: true } });
  check('the admin banner test shows the notice whatever the flag says', noticeShown(w));
}

console.log('\n== The flag as the page carries it ==');
{
  // wp_localize_script() prints a top-level boolean as "1" or "": the first
  // version of this check compared with `=== true` and never fired on a
  // real page.
  check('"1", which is how WordPress prints true, hides the notice', !noticeShown(page({ store: { _noticeHiddenForRole: '1' } })));
  check('"", which is how WordPress prints false, shows it', noticeShown(page({ store: { _noticeHiddenForRole: '' } })));
  check('a missing flag (a page cached before it existed) shows it', noticeShown(page({ store: { _noticeHiddenForRole: undefined } })));
  check('any other string is not the flag', noticeShown(page({ store: { _noticeHiddenForRole: 'true' } })));
}

console.log('\n== The watchdog ==');
{
  const hiddenPage = page();
  const shownPage = page({ hidden: false });
  shownPage.eval('_fazHideBanner()');
  hiddenPage.eval('_fazScheduleBannerWatchdog()');
  shownPage.eval('_fazScheduleBannerWatchdog()');
  await wait(2700);
  check('(control) role not listed: the watchdog reveals a notice that never appeared', noticeShown(shownPage));
  check('role listed: the watchdog leaves the notice closed', !noticeShown(hiddenPage));
}

console.log(`\nnotice-hidden-for-role: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
