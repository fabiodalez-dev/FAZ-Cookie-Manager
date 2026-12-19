/**
 * JS unit test (jsdom) — a script parked under a category the banner does not
 * have must not be released by Reject.
 *
 * Reported against 1.34.1 on a site whose banner lists Necessary and
 * Analytics only: WooCommerce's sourcebuster.js, which the server parks as
 * `type="text/plain" data-faz-category="marketing"` (Sourcebuster is gated on
 * Marketing since 1.32.0), was loaded the moment the visitor clicked Reject,
 * and seven `sbjs_*` cookies appeared before any navigation.
 *
 * Why: Reject writes `<slug>:no` only for the categories the banner HAS, so a
 * category it lacks never gets a decision in the consent store.
 * _fazIsCategoryToBeBlocked() then reads "no decision" as "allowed" for any
 * category that is not configured (the `some(...)` arm needs the category to
 * exist), and the restore queue releases the parked script. The server parked
 * it on the very same category, so client and server disagree about a tag
 * only one of them knows how to judge. _fazShouldBlockOwnGoogleTag() already
 * guards this for the plugin's own Google tag (#371 review) but the general
 * path does not.
 *
 * Loads the REAL frontend/js/script.js with its DOMContentLoaded bootstrap
 * neutralised, the same harness as wc-order-attribution-replay.test.mjs.
 *
 * Run: node tests/unit/js/absent-category-reject-release.test.mjs
 */

import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = resolve(HERE, '../../../frontend/js/script.js');
const SBJS_SRC = 'https://shop.example/wp-content/plugins/woocommerce/assets/js/sourcebuster/sourcebuster.min.js';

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

function loadFrontend(categories, cookie = '', config = {}, gpc = false) {
  const code = readFileSync(SCRIPT_PATH, 'utf8');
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
  if (cookie) window.document.cookie = 'fazcookie-consent=' + cookie + '; path=/';
  if (gpc) Object.defineProperty(window.navigator, 'globalPrivacyControl', { value: true });
  window.eval(code);
  window.document.addEventListener = realAdd;
  return window;
}

// The tag the server prints for sourcebuster on a first visit.
function parkSourcebuster(w) {
  const s = w.document.createElement('script');
  s.setAttribute('id', 'sourcebuster-js-js');
  s.setAttribute('type', 'text/plain');
  s.setAttribute('data-faz-category', 'marketing');
  s.setAttribute('src', SBJS_SRC);
  w.document.body.appendChild(s);
  return s;
}

// True once the restore queue has inserted a runnable copy of the tag. Only
// data-faz-executed counts: a tag the runtime keeps parked may have its type
// rewritten (text/plain → javascript/blocked), which is not a release.
function released(w) {
  return Array.from(w.document.querySelectorAll('script[src]')).some(
    (s) => s.getAttribute('data-faz-executed') === '1'
  );
}

// What a click on Reject / Accept All does to the page: record the choice,
// then the same post-consent step the button handlers run. A tick is left for
// the mutation observer so a late re-park or release is seen too.
async function choose(w, choice) {
  w.eval('_fazAcceptCookies')(choice);
  w.eval('_fazUnblockServerSide')();
  await new Promise((r) => setTimeout(r, 25));
}

const NECESSARY = { slug: 'necessary', isNecessary: true };
const ANALYTICS = { slug: 'analytics', isNecessary: false };
const MARKETING = { slug: 'marketing', isNecessary: false };

console.log('Reject and a category the banner does not have (jsdom)');

// 1. The reported case: no Marketing category in the banner, Reject clicked.
{
  const w = loadFrontend([NECESSARY, ANALYTICS]);
  parkSourcebuster(w);
  eq('before any choice the tag is parked', released(w), false);
  await choose(w, 'reject');
  eq('banner without Marketing: Reject keeps sourcebuster parked', released(w), false);
}

// 2. Control: Marketing IS in the banner and rejected → parked. Tells a broken
//    harness (nothing is ever released, or everything is) from the defect.
{
  const w = loadFrontend([NECESSARY, ANALYTICS, MARKETING]);
  parkSourcebuster(w);
  await choose(w, 'reject');
  eq('control — banner with Marketing: Reject keeps sourcebuster parked', released(w), false);
}

// 3. Control: Marketing IS in the banner and accepted → released.
{
  const w = loadFrontend([NECESSARY, ANALYTICS, MARKETING]);
  parkSourcebuster(w);
  await choose(w, 'all');
  eq('control — banner with Marketing: Accept All releases sourcebuster', released(w), true);
}

const hidden = { _hiddenCategories: [{ slug: 'marketing', ccpaDoNotSell: true }] };
const previous = 'action:yes,consent:yes,necessary:yes,analytics:yes,marketing:yes,rev:1';
for (const [label, cookie, config, gpc, expected] of [
  ['valid previous grant', previous, hidden, false, true],
  ['stale revision', previous, { ...hidden, _consentRevision: 2 }, false, false],
  ['GPC overrides previous grant', previous, hidden, true, false],
  ['no hidden list in the payload', previous, {}, false, false],
]) {
  const w = loadFrontend([NECESSARY, ANALYTICS], cookie, config, gpc);
  parkSourcebuster(w);
  w.eval('_fazUnblockServerSide')();
  await new Promise(resolve => setTimeout(resolve, 25));
  eq(label, released(w), expected);
}

for (const [choice, cookie] of [['all', ''], ['reject', previous]]) {
  const w = loadFrontend([NECESSARY, ANALYTICS], cookie, hidden);
  await choose(w, choice);
  parkSourcebuster(w);
  w.eval('_fazUnblockServerSide')();
  await new Promise(resolve => setTimeout(resolve, 25));
  eq(choice + ' leaves no hidden grant', released(w), false);
  eq(choice + ' persists no hidden grant', decodeURIComponent(w.document.cookie).includes('marketing:yes'), false);
}

for (const decision of ['yes', 'no']) {
  const w = loadFrontend([NECESSARY, ANALYTICS], previous + ',svc.youtube:' + decision, {
    _perServiceConsent: true,
    _services: [{ id: 'youtube', category: 'analytics', patterns: [] }],
  });
  const link = w.document.createElement('a');
  link.dataset.videoUrl = 'https://www.youtube.com/watch?v=abc';
  w.document.body.appendChild(link);
  eq('lightbox honours svc.youtube:' + decision,
    link.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true })), decision === 'yes');
}

// A category the banner does not have, after Accept All. A page that carries
// no list of hidden categories (cached before the list existed) cannot tell a
// hidden category from a deleted one, so it holds the tag. A page whose list is present and does not name the
// category knows the site deleted it, and holds nothing under it.
{
  const cached = loadFrontend([NECESSARY, ANALYTICS]);
  parkSourcebuster(cached);
  await choose(cached, 'all');
  eq('no list of hidden categories: Accept All keeps the tag of an absent category parked', released(cached), false);

  const deleted = loadFrontend([NECESSARY, ANALYTICS], '', { _hiddenCategories: [] });
  parkSourcebuster(deleted);
  await choose(deleted, 'all');
  eq('list present, category deleted: Accept All does not hold its tag forever', released(deleted), true);

  const deletedReject = loadFrontend([NECESSARY, ANALYTICS], '', { _hiddenCategories: [] });
  const custom = deletedReject.document.createElement('a');
  custom.dataset.videoUrl = 'https://www.youtube.com/watch?v=abc';
  deletedReject.document.body.appendChild(custom);
  await choose(deletedReject, 'all');
  eq('list present, category deleted: the video lightbox opens after Accept All',
    custom.dispatchEvent(new deletedReject.MouseEvent('click', { bubbles: true, cancelable: true })), true);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
