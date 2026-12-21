/**
 * JS unit test (jsdom) — a category the administrator hid from the banner.
 *
 * The server still parks tags under a hidden category, and sends its slug in
 * `_hiddenCategories` so the client can judge them the way the server does:
 * held unless the visitor granted that category while it was still offered.
 * absent-category-reject-release.test.mjs covers the reported Reject case;
 * this file covers the rest of the rule:
 *
 *   - the block decision itself, for hidden, visible and necessary slugs;
 *   - the geo-bootstrap window, where the final law is not known yet;
 *   - which stored grants are honoured on load (opt-out signals, a refusal,
 *     a stale consent revision);
 *   - what Save preferences and Accept All do to a grant given earlier;
 *   - the video lightbox gate.
 *
 * Loads the REAL frontend/js/script.js with its DOMContentLoaded bootstrap
 * neutralised, the same harness as absent-category-reject-release.test.mjs.
 *
 * Run: node tests/unit/js/hidden-category-consent.test.mjs
 */

import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = resolve(HERE, '../../../frontend/js/script.js');
const TAG_SRC = 'https://shop.example/wp-content/plugins/woocommerce/assets/js/sourcebuster/sourcebuster.min.js';

let passed = 0;
let failed = 0;
function eq(label, actual, expected) {
  if (actual === expected) {
    passed += 1;
    console.log(`  \x1b[32mPASS\x1b[0m ${label}`);
  } else {
    failed += 1;
    console.log(`  \x1b[31mFAIL\x1b[0m ${label}`);
    console.log(`       expected: ${JSON.stringify(expected)}`);
    console.log(`       actual:   ${JSON.stringify(actual)}`);
  }
}

const NECESSARY = { slug: 'necessary', isNecessary: true };
const ANALYTICS = { slug: 'analytics', isNecessary: false };
const MARKETING = { slug: 'marketing', isNecessary: false };
const BANNER = [NECESSARY, ANALYTICS];
const HIDDEN_SALE = { _hiddenCategories: [{ slug: 'marketing', ccpaDoNotSell: true }] };
const HIDDEN_PLAIN = { _hiddenCategories: [{ slug: 'marketing', ccpaDoNotSell: false }] };
const consent = (extra) => 'action:yes,consent:yes,necessary:yes,analytics:yes,' + extra + ',rev:1';
const GRANTED = consent('marketing:yes');

function loadFrontend({ categories = BANNER, cookies = [], config = {}, gpc = false } = {}) {
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
    runScripts: 'outside-only',
    url: 'https://shop.example/',
  });
  const { window } = dom;
  window._fazConfig = {
    _block: '1',
    _categories: categories,
    _services: [],
    _providersToBlock: [],
    _userWhitelist: [],
    _perServiceConsent: false,
    _perCookieConsent: false,
    i18n: {},
    ...config,
  };
  const realAdd = window.document.addEventListener.bind(window.document);
  window.document.addEventListener = (type, ...rest) => {
    if (type === 'DOMContentLoaded') return undefined;
    return realAdd(type, ...rest);
  };
  for (const c of cookies) window.document.cookie = c + '; path=/';
  if (gpc) Object.defineProperty(window.navigator, 'globalPrivacyControl', { value: true });
  window.eval(readFileSync(SCRIPT_PATH, 'utf8'));
  window.document.addEventListener = realAdd;
  return window;
}

const withConsent = (value, rest = {}) => loadFrontend({ cookies: ['fazcookie-consent=' + value], ...rest });

function park(w, category = 'marketing') {
  const s = w.document.createElement('script');
  s.setAttribute('type', 'text/plain');
  s.setAttribute('data-faz-category', category);
  s.setAttribute('src', TAG_SRC);
  w.document.body.appendChild(s);
  return s;
}

// A runnable copy inserted by the restore queue. A tag kept parked may have
// its type rewritten, which is not a release.
function released(w) {
  return Array.from(w.document.querySelectorAll('script[src]')).some(
    (s) => s.getAttribute('data-faz-executed') === '1'
  );
}

async function restore(w) {
  w.eval('_fazUnblockServerSide')();
  await new Promise((r) => setTimeout(r, 25));
}

async function parkedThenRestored(w, category) {
  park(w, category);
  await restore(w);
  return released(w);
}

const blocked = (w, category) => w.eval('_fazIsResourceCategoryBlocked')(category);
const stored = (w, key) => w.fazcookie._fazConsentStore.get(key) || '';
const cookieText = (w) => decodeURIComponent(w.document.cookie);

function clickLightbox(w, url) {
  const link = w.document.createElement('a');
  link.setAttribute('data-video-url', url);
  w.document.body.appendChild(link);
  // dispatchEvent() is false when the runtime cancelled the click.
  const allowed = link.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
  return { allowed, link };
}

console.log('A category hidden from the banner (jsdom)');

// 1. The decision, before any choice.
{
  const w = loadFrontend({ config: HIDDEN_SALE });
  eq('1. no choice: an empty slug is not held', blocked(w, ''), false);
  eq('1. no choice: necessary is never held', blocked(w, 'necessary'), false);
  eq('1. no choice: a visible optional category is held', blocked(w, 'analytics'), true);
  eq('1. no choice: a hidden category is held', blocked(w, 'marketing'), true);
  // On neither list: the site has no such category and the server parks
  // nothing under it, so no choice could ever release it.
  eq('1. no choice: a slug on neither list is not held', blocked(w, 'made-up'), false);
}

// 2. The decision, with a grant given while the category was still shown.
{
  const w = withConsent(GRANTED, { config: HIDDEN_SALE });
  eq('2. earlier grant: the hidden category is not held', blocked(w, 'marketing'), false);
  eq('2. earlier grant: the store carries it', stored(w, 'marketing'), 'yes');
  eq('2. earlier grant: the tag is released', await parkedThenRestored(w), true);
}

// 3. Geo bootstrap pending, no grant: the reviewed worry. The pending arm of
//    _fazShouldBlockResource() asks _fazIsCategoryToBeBlocked(), which reads a
//    category the banner lacks as "allowed" once the bootstrap has resolved.
//    During the window it must not.
{
  const w = loadFrontend({ config: { ...HIDDEN_SALE, _geoBootstrap: true } });
  eq('3. geo pending: the window is open', w.eval('_fazGeoBootstrapPending')(), true);
  eq('3. geo pending: a hidden-category resource is held',
    w.eval('_fazShouldBlockResource')('marketing', TAG_SRC, ''), true);
  eq('3. geo pending: a category the server never sent is held',
    w.eval('_fazShouldBlockResource')('made-up', TAG_SRC, ''), true);
  eq('3. geo pending: the parked tag stays parked', await parkedThenRestored(w), false);
  w.eval('_fazUnblock')();
  await restore(w);
  eq('3. geo pending: the backup-node pass does not release it either', released(w), false);
  await w.eval('_fazAcceptCookies')('reject');
  w.eval('_fazUnblock')();
  await restore(w);
  eq('3. geo pending: Reject does not release it', released(w), false);
  w._fazConfig._geoBootstrapResolved = true;
  w.eval('_fazUnblock')();
  await restore(w);
  eq('3. geo resolved, no grant: still not released', released(w), false);
}

// 4. Geo bootstrap pending, with an earlier grant: held while the law is
//    unknown, released once the bootstrap resolves.
{
  const w = withConsent(GRANTED, { config: { ...HIDDEN_SALE, _geoBootstrap: true } });
  eq('4. geo pending + grant: held during the window',
    w.eval('_fazShouldBlockResource')('marketing', TAG_SRC, ''), true);
  eq('4. geo pending + grant: the parked tag stays parked', await parkedThenRestored(w), false);
  w._fazConfig._geoBootstrapResolved = true;
  eq('4. geo resolved + grant: no longer held',
    w.eval('_fazShouldBlockResource')('marketing', TAG_SRC, ''), false);
  // The observer took the tag out of the document during the window; the
  // backup-node pass puts it back, as the runtime does once the law is known.
  w.eval('_fazUnblock')();
  await restore(w);
  eq('4. geo resolved + grant: the tag is released', released(w), true);
}

// 5. A standing Do Not Sell request outranks an earlier sale/share grant.
{
  const w = loadFrontend({
    cookies: ['fazcookie-consent=' + GRANTED, 'fazcookie-dnsmpi=1'],
    config: HIDDEN_SALE,
  });
  eq('5. Do Not Sell cookie: the hidden sale/share grant is not restored', stored(w, 'marketing'), '');
  eq('5. Do Not Sell cookie: the tag stays parked', await parkedThenRestored(w), false);
}

// 6. GPC binds sale/share categories only.
{
  const w = withConsent(GRANTED, { config: HIDDEN_PLAIN, gpc: true });
  eq('6. GPC: a hidden category that is not sale/share keeps its grant', stored(w, 'marketing'), 'yes');
  eq('6. GPC: its tag is released', await parkedThenRestored(w), true);
}

// 7. A stored refusal of a category that was hidden afterwards.
{
  const w = withConsent(consent('marketing:no'), { config: HIDDEN_SALE });
  eq('7. stored refusal: the hidden category is held', blocked(w, 'marketing'), true);
  eq('7. stored refusal: the tag stays parked', await parkedThenRestored(w), false);
}

// 8. A newer consent revision voids the hidden grant with the rest.
{
  const w = withConsent(GRANTED, { config: { ...HIDDEN_SALE, _consentRevision: 2 } });
  eq('8. stale revision: the hidden grant is gone from the store', stored(w, 'marketing'), '');
  eq('8. stale revision: the visible grant is gone too', stored(w, 'analytics'), '');
  eq('8. stale revision: the hidden category is held', blocked(w, 'marketing'), true);
}

// 9. Save preferences: no toggle exists for a hidden category, so a save
//    expresses nothing about it and the earlier grant stands.
{
  const w = withConsent(GRANTED, { config: HIDDEN_SALE });
  await w.eval('_fazAcceptCookies')('custom');
  eq('9. Save preferences: the earlier hidden grant is still stored', stored(w, 'marketing'), 'yes');
  eq('9. Save preferences: the cookie still carries it', cookieText(w).includes('marketing:yes'), true);
  eq('9. Save preferences: the tag is released', await parkedThenRestored(w), true);
}

// 10. Accept All keeps an earlier grant, and never mints one.
{
  const kept = withConsent(GRANTED, { config: HIDDEN_SALE });
  await kept.eval('_fazAcceptCookies')('all');
  eq('10. Accept All: an earlier hidden grant is kept', cookieText(kept).includes('marketing:yes'), true);
  const fresh = loadFrontend({ config: HIDDEN_SALE });
  await fresh.eval('_fazAcceptCookies')('all');
  eq('10. Accept All: visible categories are granted', stored(fresh, 'analytics'), 'yes');
  eq('10. Accept All: no hidden grant is created', stored(fresh, 'marketing'), '');
  eq('10. Accept All: the hidden category is still held', blocked(fresh, 'marketing'), true);
}

// 11. Lightbox, category visible: the gate follows the visitor's choice.
{
  const refused = withConsent('action:yes,consent:no,necessary:yes,analytics:no,marketing:no,rev:1',
    { categories: [NECESSARY, ANALYTICS, MARKETING] });
  eq('11. lightbox: Marketing refused — the video click is stopped',
    clickLightbox(refused, 'https://www.youtube.com/watch?v=abc').allowed, false);
  const granted = withConsent(GRANTED, { categories: [NECESSARY, ANALYTICS, MARKETING] });
  eq('11. lightbox: Marketing granted — the video click goes through',
    clickLightbox(granted, 'https://www.youtube.com/watch?v=abc').allowed, true);
}

// 12. Lightbox, Marketing hidden: held without a grant, open with one.
{
  const none = withConsent(consent('functional:yes'), { config: HIDDEN_SALE });
  const hit = clickLightbox(none, 'https://vimeo.com/123456');
  eq('12. lightbox: hidden Marketing, no grant — the video click is stopped', hit.allowed, false);
  eq('12. lightbox: the stopped link is labelled with its category',
    hit.link.getAttribute('data-faz-category'), 'marketing');
  const granted = withConsent(GRANTED, { config: HIDDEN_SALE });
  eq('12. lightbox: hidden Marketing, earlier grant — the video click goes through',
    clickLightbox(granted, 'https://vimeo.com/123456').allowed, true);
}

// 13. Lightbox: a link that is not a known video host is left alone.
{
  const w = loadFrontend({ config: HIDDEN_SALE });
  const hit = clickLightbox(w, 'https://shop.example/media/clip.mp4');
  eq('13. lightbox: a self-hosted clip is not stopped', hit.allowed, true);
  eq('13. lightbox: and is not marked as intercepted',
    hit.link.hasAttribute('data-faz-lightbox-intercepted'), false);
}

// 14. Marketing deleted from the site, not hidden. No provider names the
//     video host any more, so the lightbox falls back to `marketing`: a slug no
//     choice can grant. It must follow the server, which blocks nothing there.
{
  const DELETED = { _hiddenCategories: [] };
  const w = loadFrontend({ config: DELETED });
  eq('14. deleted Marketing: its slug is not held', blocked(w, 'marketing'), false);
  await w.eval('_fazAcceptCookies')('all');
  const hit = clickLightbox(w, 'https://www.youtube.com/watch?v=abc');
  eq('14. deleted Marketing: Accept All opens the video lightbox', hit.allowed, true);
  eq('14. deleted Marketing: the link is not marked as intercepted',
    hit.link.hasAttribute('data-faz-lightbox-intercepted'), false);
  const refused = loadFrontend({ config: DELETED });
  await refused.eval('_fazAcceptCookies')('reject');
  eq('14. deleted Marketing: Reject records no decision for it', stored(refused, 'marketing'), '');
}

// 15. Hidden and deleted side by side: only the hidden one is held.
{
  const w = loadFrontend({ config: { _hiddenCategories: [{ slug: 'functional', ccpaDoNotSell: false }] } });
  await w.eval('_fazAcceptCookies')('all');
  eq('15. hidden Functional is held after Accept All', blocked(w, 'functional'), true);
  eq('15. deleted Marketing is not', blocked(w, 'marketing'), false);
  eq('15. the hidden one keeps its tag parked', await parkedThenRestored(w, 'functional'), false);
}

// 16. A page without the list (cached before the list existed) cannot tell a
//     hidden category from a deleted one, and stays fail-closed.
{
  const w = loadFrontend();
  eq('16. no list in the payload: an absent category is held', blocked(w, 'marketing'), true);
  await w.eval('_fazAcceptCookies')('reject');
  eq('16. no list in the payload: Reject does not release its tag', await parkedThenRestored(w), false);
}

// A first visit follows the server's law and ruleset without recording a grant.
{
  const fresh = loadFrontend({ config: { ...HIDDEN_SALE, _activeLaw: 'ccpa' } });
  eq('CCPA first visit: sale/share tag is released without an opt-out', await parkedThenRestored(fresh), true);
  eq('CCPA default is not persisted as consent', stored(fresh, 'marketing'), '');
  fresh.close();

  const signal = loadFrontend({ config: { ...HIDDEN_SALE, _activeLaw: 'ccpa' }, gpc: true });
  eq('CCPA first visit: GPC keeps the tag parked', await parkedThenRestored(signal), false);
  signal.close();

  const geo = loadFrontend({ config: { ...HIDDEN_SALE, _geoBootstrap: true } });
  eq('geo shell: the category stays held before resolution', blocked(geo, 'marketing'), true);
  geo.eval('_fazApplyBannerConsentConfiguration')({
    activeLaw: 'ccpa', hiddenCategories: [{ slug: 'marketing', ccpaDoNotSell: true, rulesetDefault: false }],
  });
  geo._fazConfig._geoBootstrapResolved = 'live';
  eq('geo result: a ruleset denial overrides the CCPA default', await parkedThenRestored(geo), false);
  geo.close();
}

// A targeted opt-out also revokes granular grants in a hidden sale/share
// category, while leaving a service in another category alone.
{
  const w = withConsent(consent('marketing:yes,svc.stats:yes,ck.stats.tracker:yes,svc.metrics:yes'), {
    categories: [NECESSARY, { ...ANALYTICS, ccpaDoNotSell: false }],
    config: {
      ...HIDDEN_SALE,
      _activeLaw: 'gdpr',
      _perServiceConsent: true,
      _perCookieConsent: true,
      _services: [
        { id: 'stats', category: 'marketing', cookies: ['tracker'] },
        { id: 'metrics', category: 'analytics' },
      ],
    },
  });
  w._fazConfig._preferenceOriginTag = 'donotsell-button';
  w.document.body.innerHTML = '<input id="fazCCPAOptOut" type="checkbox" checked>';
  w.eval('_fazAcceptCookies')('custom', true);
  eq('Do Not Sell popup: hidden service grant is revoked', stored(w, 'svc.stats'), '');
  eq('Do Not Sell popup: hidden cookie grant is revoked', stored(w, 'ck.stats.tracker'), '');
  eq('Do Not Sell popup: unrelated service grant survives', stored(w, 'svc.metrics'), 'yes');
  eq('Do Not Sell popup: hidden service stays blocked',
    w.eval('_fazShouldBlockResource')('marketing', TAG_SRC, 'stats'), true);
  w.close();
}

// A consent record carries the hidden categories' pre-consent default. Both
// the server and the client read a category a record does not mention as
// denied, and a hidden category is never mentioned by a choice: under an
// opt-out law its tags ran on the first visit and stopped on Accept All.
{
  const CCPA_PLAIN = { ...HIDDEN_PLAIN, _activeLaw: 'ccpa' };
  const CCPA_SALE = { ...HIDDEN_SALE, _activeLaw: 'ccpa' };

  const accept = loadFrontend({ config: CCPA_PLAIN });
  eq('CCPA first visit: the hidden category runs', await parkedThenRestored(accept), true);
  accept.eval('_fazAcceptCookies')('all', true);
  eq('CCPA Accept All: the record says so', stored(accept, 'marketing'), 'yes');
  eq('CCPA Accept All: the hidden category keeps running', blocked(accept, 'marketing'), false);
  accept.close();

  const custom = loadFrontend({ config: CCPA_PLAIN });
  custom.eval('_fazAcceptCookies')('custom', true);
  eq('CCPA saved preferences: the hidden category keeps running', blocked(custom, 'marketing'), false);
  custom.close();

  const reject = loadFrontend({ config: CCPA_PLAIN });
  reject.eval('_fazAcceptCookies')('reject', true);
  eq('CCPA Reject: nothing is written for the hidden category', stored(reject, 'marketing'), '');
  eq('CCPA Reject: the hidden category is held', blocked(reject, 'marketing'), true);
  reject.eval('_fazAcceptCookies')('all', true);
  eq('CCPA Accept All after a Reject: allowed again, as the visible ones are', blocked(reject, 'marketing'), false);
  reject.close();

  const gdpr = loadFrontend({ config: { ...HIDDEN_PLAIN, _activeLaw: 'gdpr' } });
  gdpr.eval('_fazAcceptCookies')('all', true);
  eq('GDPR Accept All: a hidden category is still never granted', stored(gdpr, 'marketing'), '');
  eq('GDPR Accept All: and stays held', blocked(gdpr, 'marketing'), true);
  gdpr.close();

  const granted = loadFrontend({ config: { _activeLaw: 'gdpr', _hiddenCategories: [{ slug: 'marketing', ccpaDoNotSell: false, rulesetDefault: true }] } });
  granted.eval('_fazAcceptCookies')('all', true);
  eq('a ruleset that allows the category is carried under a GDPR banner too', stored(granted, 'marketing'), 'yes');
  granted.close();

  const denied = loadFrontend({ config: { _activeLaw: 'ccpa', _hiddenCategories: [{ slug: 'marketing', ccpaDoNotSell: false, rulesetDefault: false }] } });
  denied.eval('_fazAcceptCookies')('all', true);
  eq('a ruleset that denies the category wins over the CCPA default', stored(denied, 'marketing'), '');
  eq('... and it stays held after Accept All', blocked(denied, 'marketing'), true);
  denied.close();

  const gpcSale = loadFrontend({ config: CCPA_SALE, gpc: true });
  gpcSale.eval('_fazAcceptCookies')('all', true);
  eq('GPC + Accept All: a hidden sale/share category is not granted', stored(gpcSale, 'marketing'), '');
  eq('GPC + Accept All: it stays held', blocked(gpcSale, 'marketing'), true);
  gpcSale.close();

  const gpcPlain = loadFrontend({ categories: [NECESSARY, { ...ANALYTICS, ccpaDoNotSell: true }], config: CCPA_PLAIN, gpc: true });
  gpcPlain.eval('_fazApplyGpcOptOut')();
  eq('GPC record: created by the signal', stored(gpcPlain, 'gpc'), '1');
  eq('GPC record: the sale/share category is denied', stored(gpcPlain, 'analytics'), 'no');
  eq('GPC record: a hidden category outside sale/share keeps running', blocked(gpcPlain, 'marketing'), false);
  gpcPlain.close();

  const nullEntry = loadFrontend({ config: { _activeLaw: 'ccpa', _hiddenCategories: [null, { slug: 'marketing', ccpaDoNotSell: true }] } });
  let threw = false;
  try { nullEntry.eval('_fazAcceptCookies')('all', true); } catch (e) { threw = true; }
  eq('a null entry in the hidden list does not break a save', threw, false);
  nullEntry.close();

  // A first Do Not Sell save, with no record yet: the hidden sale/share
  // category must not be carried in as granted, from the popup or from a
  // ticked opt-out box saved on any other surface.
  // The opt-out branches read each visible category's defaultConsent.
  const WITH_DEFAULTS = [
    { ...NECESSARY, defaultConsent: { gdpr: true, ccpa: true } },
    { ...ANALYTICS, defaultConsent: { gdpr: false, ccpa: true } },
  ];
  const firstOptOut = loadFrontend({ categories: WITH_DEFAULTS, config: CCPA_SALE });
  firstOptOut._fazConfig._preferenceOriginTag = 'donotsell-button';
  firstOptOut.document.body.innerHTML = '<input id="fazCCPAOptOut" type="checkbox" checked>';
  firstOptOut.eval('_fazAcceptCookies')('custom', true);
  eq('first Do Not Sell save: the hidden sale/share category is not granted', stored(firstOptOut, 'marketing'), '');
  eq('first Do Not Sell save: it is held', blocked(firstOptOut, 'marketing'), true);
  firstOptOut.close();

  const otherSurface = loadFrontend({ categories: WITH_DEFAULTS, config: CCPA_SALE });
  otherSurface._fazConfig._preferenceOriginTag = 'settings-button';
  otherSurface.document.body.innerHTML = '<input id="fazCCPAOptOut" type="checkbox" checked>';
  otherSurface.eval('_fazAcceptCookies')('custom', true);
  eq('ticked opt-out box saved outside the popup: hidden sale/share is not granted', stored(otherSurface, 'marketing'), '');
  otherSurface.close();

  const noOptOut = loadFrontend({ categories: WITH_DEFAULTS, config: CCPA_SALE });
  noOptOut.document.body.innerHTML = '<input id="fazCCPAOptOut" type="checkbox">';
  noOptOut.eval('_fazAcceptCookies')('custom', true);
  eq('opt-out box left unticked: the hidden sale/share category keeps its default', stored(noOptOut, 'marketing'), 'yes');
  noOptOut.close();

  const popup = withConsent(consent('analytics:yes'), {
    categories: [NECESSARY, { ...ANALYTICS, ccpaDoNotSell: false }],
    config: CCPA_PLAIN,
  });
  popup._fazConfig._preferenceOriginTag = 'donotsell-button';
  popup.document.body.innerHTML = '<input id="fazCCPAOptOut" type="checkbox" checked>';
  popup.eval('_fazAcceptCookies')('custom', true);
  eq('Do Not Sell popup on an existing record: grants nothing new', stored(popup, 'marketing'), '');
  popup.close();
}

// The reload decision, the plugin's own Google tag and the interceptors all
// follow the resource policy for a hidden category.
{
  const CCPA_PLAIN = { ...HIDDEN_PLAIN, _activeLaw: 'ccpa' };
  const CCPA_SALE = { ...HIDDEN_SALE, _activeLaw: 'ccpa' };
  const WITH_DEFAULTS = [
    { ...NECESSARY, defaultConsent: { gdpr: true, ccpa: true } },
    { ...ANALYTICS, defaultConsent: { gdpr: false, ccpa: true } },
  ];
  const snapshot = (w) => (w.eval('_fazCategoriesBeforeConsent') || []).slice();
  const revoked = (w) => snapshot(w).filter((slug) => blocked(w, slug));

  // Scripts that already ran cannot be unloaded: a save that holds a hidden
  // category which ran by default has to be seen as a revocation.
  const reject = loadFrontend({ config: CCPA_PLAIN });
  reject.eval('_fazAcceptCookies')('reject', true);
  eq('CCPA first visit + Reject: the hidden category that ran is in the snapshot', snapshot(reject).includes('marketing'), true);
  eq('... and reads as revoked, so the page reloads', revoked(reject).includes('marketing'), true);
  reject.close();

  const popup = loadFrontend({ categories: WITH_DEFAULTS, config: CCPA_SALE });
  popup._fazConfig._preferenceOriginTag = 'donotsell-button';
  popup.document.body.innerHTML = '<input id="fazCCPAOptOut" type="checkbox" checked>';
  popup.eval('_fazAcceptCookies')('custom', true);
  eq('CCPA first visit + Do Not Sell: the hidden sale/share category reads as revoked', revoked(popup).includes('marketing'), true);
  popup.close();

  const accept = loadFrontend({ config: CCPA_PLAIN });
  accept.eval('_fazAcceptCookies')('all', true);
  eq('CCPA Accept All: nothing hidden is revoked', revoked(accept).length, 0);
  accept.close();

  // What _fazAfterConsent() reads besides the consent record.
  const AFTER = { _shortCodes: [], _bannerConfig: { behaviours: { reloadBannerOnAccept: false } } };
  const GDPR_DEFAULTS = WITH_DEFAULTS.concat([{ ...MARKETING, defaultConsent: { gdpr: false, ccpa: true } }]);
  const gdpr = loadFrontend({ categories: WITH_DEFAULTS, config: { ...HIDDEN_PLAIN, ...AFTER, _activeLaw: 'gdpr' } });
  gdpr.eval('_fazAcceptCookies')('all', true);
  eq('GDPR Accept All: a hidden category that never ran is not in the snapshot', snapshot(gdpr).includes('marketing'), false);
  eq('GDPR Accept All: the own Google tag parked under it stays held', gdpr.eval('_fazShouldBlockOwnGoogleTag')('marketing', 'google-ads'), true);
  // The wrapper the runtime installs on document.createElement is one of the
  // interceptors: it is put back only when nothing is left to hold.
  const wrappedGdpr = gdpr.document.createElement;
  gdpr.eval('_fazAfterConsent')();
  eq('GDPR Accept All: the interceptors stay while a hidden category is held',
    gdpr.document.createElement === wrappedGdpr, true);
  gdpr.close();

  const nothingHidden = loadFrontend({ categories: GDPR_DEFAULTS, config: { ...AFTER, _activeLaw: 'gdpr', _hiddenCategories: [] } });
  nothingHidden.eval('_fazAcceptCookies')('all', true);
  const wrappedControl = nothingHidden.document.createElement;
  nothingHidden.eval('_fazAfterConsent')();
  eq('control: with nothing held the interceptors are removed',
    nothingHidden.document.createElement === wrappedControl, false);
  nothingHidden.close();

  const deleted = loadFrontend({ config: { _activeLaw: 'gdpr', _hiddenCategories: [] } });
  deleted.eval('_fazAcceptCookies')('all', true);
  eq('the own Google tag under a deleted category is not held forever', deleted.eval('_fazShouldBlockOwnGoogleTag')('marketing', 'google-ads'), false);
  deleted.close();

  // The path the opt-out hardening fixes in the real UI: a record that
  // already carries the opt-out, saved again from the settings panel, where
  // the box is ticked because `consent` is `yes`.
  const resave = withConsent('action:yes,consent:yes,necessary:yes,analytics:no,rev:1', {
    categories: WITH_DEFAULTS.map((c) => ({ ...c, ccpaDoNotSell: c.slug === 'analytics' })),
    config: CCPA_SALE,
  });
  resave._fazConfig._preferenceOriginTag = 'settings-button';
  resave.document.body.innerHTML = '<input id="fazCCPAOptOut" type="checkbox" checked>';
  resave.eval('_fazAcceptCookies')('custom', true);
  eq('opted-out record saved again from the settings panel: hidden sale/share is not re-granted', stored(resave, 'marketing'), '');
  eq('... and stays held', blocked(resave, 'marketing'), true);
  resave.close();
}

// Second review round: what a later save may and may not do to a hidden
// category, its services and its cookies.
{
  const CCPA_PLAIN = { ...HIDDEN_PLAIN, _activeLaw: 'ccpa' };
  const CCPA_SALE = { ...HIDDEN_SALE, _activeLaw: 'ccpa' };
  const WITH_DEFAULTS = [
    { ...NECESSARY, defaultConsent: { gdpr: true, ccpa: true } },
    { ...ANALYTICS, defaultConsent: { gdpr: false, ccpa: true } },
  ];
  const AFTER = { _shortCodes: [], _bannerConfig: { behaviours: { reloadBannerOnAccept: false } } };
  const SERVICE = { _perServiceConsent: true, _services: [{ id: 'yt', category: 'marketing', patterns: [] }] };

  // A partial save on an existing record does not undo an earlier Reject.
  const embed = loadFrontend({ categories: WITH_DEFAULTS, config: CCPA_SALE });
  embed.eval('_fazAcceptCookies')('reject', true);
  embed.eval('_fazAcceptCookies')('custom', false, 'embed');
  eq('CCPA, Reject then an Accept on one embed: the hidden category is not granted', stored(embed, 'marketing'), '');
  eq('... and stays held', blocked(embed, 'marketing'), true);
  embed.close();

  const ruleset = loadFrontend({
    categories: WITH_DEFAULTS,
    config: { _activeLaw: 'gdpr', _hiddenCategories: [{ slug: 'marketing', ccpaDoNotSell: false, rulesetDefault: true }] },
  });
  ruleset.eval('_fazAcceptCookies')('reject', true);
  ruleset.eval('_fazAcceptCookies')('custom', true);
  eq('ruleset default, Reject then a plain Save: the hidden category is not granted', stored(ruleset, 'marketing'), '');
  eq('... and stays held', blocked(ruleset, 'marketing'), true);
  ruleset.eval('_fazAcceptCookies')('all', true);
  eq('... until Accept All', blocked(ruleset, 'marketing'), false);
  ruleset.close();

  // The grant a cookie carries under the old `advertisement` key.
  const legacy = withConsent(consent('advertisement:yes'), { config: HIDDEN_PLAIN });
  eq('legacy advertisement:yes grants a hidden Marketing, as on the server', blocked(legacy, 'marketing'), false);
  legacy.close();
  const legacyNo = withConsent(consent('marketing:no,advertisement:yes'), { config: HIDDEN_PLAIN });
  eq('... but an explicit marketing:no wins over the old key', blocked(legacyNo, 'marketing'), true);
  legacyNo.close();

  // A service of a hidden sale/share category, on a Do Not Sell save made
  // from the category panel.
  const svcOptOut = withConsent('action:yes,consent:yes,necessary:yes,analytics:yes,marketing:yes,svc.yt:yes,rev:1', {
    categories: WITH_DEFAULTS, config: { ...CCPA_SALE, ...SERVICE },
  });
  svcOptOut._fazConfig._preferenceOriginTag = 'settings-button';
  svcOptOut.document.body.innerHTML = '<input id="fazCCPAOptOut" type="checkbox" checked>';
  svcOptOut.eval('_fazAcceptCookies')('custom', true);
  eq('Do Not Sell from the category panel: the hidden category grant is withdrawn', stored(svcOptOut, 'marketing'), '');
  eq('... and so is the grant of its service', stored(svcOptOut, 'svc.yt'), '');
  svcOptOut.close();

  // A service of a hidden category that runs by default is not refused by
  // the first save.
  const svcDefault = loadFrontend({ categories: WITH_DEFAULTS, config: { ...CCPA_PLAIN, ...SERVICE } });
  svcDefault.eval('_fazAcceptCookies')('custom', true);
  eq('first CCPA save: the hidden category keeps running', blocked(svcDefault, 'marketing'), false);
  eq('... and no refusal is written for its service', stored(svcDefault, 'svc.yt'), '');
  svcDefault.close();

  const svcExplicit = withConsent('action:yes,consent:no,necessary:yes,analytics:yes,marketing:yes,svc.yt:no,rev:1', {
    categories: WITH_DEFAULTS, config: { ...CCPA_PLAIN, ...SERVICE },
  });
  svcExplicit.eval('_fazAcceptCookies')('custom', true);
  eq('an explicit refusal of such a service survives a save', stored(svcExplicit, 'svc.yt'), 'no');
  svcExplicit.close();

  // A page with no list of hidden categories keeps the interceptors.
  const cached = loadFrontend({
    categories: WITH_DEFAULTS.concat([{ ...MARKETING, defaultConsent: { gdpr: false, ccpa: true } }]),
    config: { ...AFTER, _activeLaw: 'gdpr' },
  });
  cached.eval('_fazAcceptCookies')('all', true);
  const wrapped = cached.document.createElement;
  cached.eval('_fazAfterConsent')();
  eq('no list of hidden categories: the interceptors stay after Accept All', cached.document.createElement === wrapped, true);
  cached.close();

  // Cookies of a hidden category the save withdraws.
  const MAP = { _cookieCategoryMap: { sbjs_current: 'marketing' } };
  const withdrawn = loadFrontend({ cookies: ['fazcookie-consent=' + GRANTED, 'sbjs_current=1'], config: { ...HIDDEN_PLAIN, ...MAP } });
  withdrawn.eval('_fazAcceptCookies')('reject', true);
  withdrawn.eval('_fazCleanupRevokedCookies')();
  eq('Reject withdraws a hidden grant: the cookies of that category are deleted', /sbjs_current=/.test(withdrawn.document.cookie), false);
  withdrawn.close();

  const neverAllowed = loadFrontend({ cookies: ['sbjs_current=1'], config: { ...HIDDEN_PLAIN, ...MAP, _activeLaw: 'gdpr' } });
  neverAllowed.eval('_fazAcceptCookies')('all', true);
  neverAllowed.eval('_fazCleanupRevokedCookies')();
  eq('a hidden category that was never allowed: its cookies are left alone', /sbjs_current=/.test(neverAllowed.document.cookie), true);
  neverAllowed.close();

  // A binding sale/share signal withdraws a hidden sale/share category on
  // every page, with no save: what the category already wrote goes too.
  const seedStorage = (w) => {
    w.localStorage.setItem('sbjs_current', 'typ=organic');
    w.sessionStorage.setItem('sbjs_current', 'typ=organic');
  };
  // A string, because eq() compares with ===.
  const stillThere = (w) => [
    /sbjs_current=/.test(w.document.cookie) ? 'cookie' : '',
    w.localStorage.getItem('sbjs_current') !== null ? 'localStorage' : '',
    w.sessionStorage.getItem('sbjs_current') !== null ? 'sessionStorage' : '',
  ].filter(Boolean).join(',');
  const GONE = '';
  const KEPT = 'cookie,localStorage,sessionStorage';
  const CCPA_MAP = { ...MAP, _activeLaw: 'ccpa' };

  const gpcSale = loadFrontend({ cookies: ['fazcookie-consent=' + GRANTED, 'sbjs_current=1'], config: { ...HIDDEN_SALE, ...CCPA_MAP }, gpc: true });
  seedStorage(gpcSale);
  gpcSale.eval('_fazApplyGpcOptOut')();
  gpcSale.eval('_fazRunDeadCookieCleanup')();
  eq('GPC holds a hidden sale/share category: its cookie and storage keys are removed', stillThere(gpcSale), GONE);
  gpcSale.close();

  const dnsSale = loadFrontend({ cookies: ['fazcookie-consent=' + GRANTED, 'fazcookie-dnsmpi=1', 'sbjs_current=1'], config: { ...HIDDEN_SALE, ...CCPA_MAP } });
  seedStorage(dnsSale);
  dnsSale.eval('_fazApplyDnsmpiOptOut')();
  dnsSale.eval('_fazRunDeadCookieCleanup')();
  eq('a Do Not Sell request does the same', stillThere(dnsSale), GONE);
  dnsSale.close();

  const gpcReturning = loadFrontend({ cookies: ['fazcookie-consent=action:yes,consent:no,necessary:yes,analytics:yes,gpc:1,rev:1'], config: { ...HIDDEN_SALE, ...CCPA_MAP }, gpc: true });
  gpcReturning.document.cookie = 'sbjs_current=1; path=/';
  seedStorage(gpcReturning);
  gpcReturning.eval('_fazRunDeadCookieCleanup')();
  eq('... also on a later page, where the signal changes nothing and nothing is saved', stillThere(gpcReturning), GONE);
  gpcReturning.close();

  // A service the visitor allowed from its own embed despite the signal
  // (svc.<id>:yes with the gpcx.<id>:1 marker) keeps what it wrote; the rest
  // of the same hidden category still goes.
  const SVC_MAP = {
    ...HIDDEN_SALE, ...CCPA_MAP,
    _cookieCategoryMap: { sbjs_current: 'marketing', yt_pref: 'marketing' },
    _perServiceConsent: true,
    _services: [{ id: 'yt', category: 'marketing', cookies: ['yt_pref'] }],
  };
  const gpcService = loadFrontend({
    cookies: ['fazcookie-consent=action:yes,consent:no,necessary:yes,analytics:yes,gpc:1,svc.yt:yes,gpcx.yt:1,rev:1'],
    config: SVC_MAP, gpc: true,
  });
  gpcService.document.cookie = 'sbjs_current=1; path=/';
  gpcService.document.cookie = 'yt_pref=1; path=/';
  seedStorage(gpcService);
  gpcService.localStorage.setItem('yt_pref', '1');
  gpcService.sessionStorage.setItem('yt_pref', '1');
  gpcService.eval('_fazRunDeadCookieCleanup')();
  eq('a service allowed from its own embed keeps its cookie and storage keys under the signal', [
    /yt_pref=/.test(gpcService.document.cookie), gpcService.localStorage.getItem('yt_pref'), gpcService.sessionStorage.getItem('yt_pref'),
  ].join(','), 'true,1,1');
  eq('... while the rest of that hidden category is still removed', stillThere(gpcService), GONE);
  gpcService.close();

  const gpcPlain = loadFrontend({ cookies: ['fazcookie-consent=' + GRANTED, 'sbjs_current=1'], config: { ...HIDDEN_PLAIN, ...CCPA_MAP }, gpc: true });
  seedStorage(gpcPlain);
  gpcPlain.eval('_fazApplyGpcOptOut')();
  gpcPlain.eval('_fazRunDeadCookieCleanup')();
  eq('GPC leaves a hidden category that is not sale/share alone', stillThere(gpcPlain), KEPT);
  gpcPlain.close();

  const noSignal = loadFrontend({ cookies: ['fazcookie-consent=' + GRANTED, 'sbjs_current=1'], config: { ...HIDDEN_SALE, ...CCPA_MAP } });
  seedStorage(noSignal);
  noSignal.eval('_fazRunDeadCookieCleanup')();
  eq('no signal: a granted hidden sale/share category keeps what it wrote', stillThere(noSignal), KEPT);
  noSignal.close();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
