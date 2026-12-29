/**
 * "Turn them on anyway", in the notice a visitor sees after Accept All while
 * their browser sends Global Privacy Control.
 *
 * The signal keeps the sale/share categories closed whatever is clicked. A
 * visitor who has been told so, category by category, can still allow them on
 * this site. That consent is recorded as gpc_override:1 and lasts only as long
 * as what it answers: the signal, the consent record, and no later opt-out.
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

const TRACKER = 'https://ads.example.net/t.js';
const BODY = `
  <div class="faz-btn-revisit-wrapper faz-revisit-hide" data-faz-tag="revisit-consent"><button class="faz-btn-revisit">Settings</button></div>
  <div class="faz-consent-container"><div class="faz-consent-bar" data-faz-tag="notice"></div></div>
  <script type="text/plain" data-faz-src="${TRACKER}" src="${TRACKER}" data-faz-category="marketing"></script>`;

function load({
  gpc = true, law = 'gdpr', cookie = '', dnsmpi = false, revision = 1, body = '', hidden = [], ageGate = false,
  perService = false, services = [], separate = [], session = {}, i18n, vendors, vendorCookie = '',
} = {}) {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>${BODY}${body}</body></html>`, {
    runScripts: 'outside-only', url: 'https://site.example.test/',
  });
  const { window } = dom;
  Object.defineProperty(window.navigator, 'globalPrivacyControl', { configurable: true, value: gpc });
  if (cookie) window.document.cookie = `fazcookie-consent=${cookie}; path=/`;
  if (vendorCookie) window.document.cookie = `fazVendorConsent=${vendorCookie}; path=/`;
  if (dnsmpi) window.document.cookie = 'fazcookie-dnsmpi=1; path=/';
  Object.entries(session).forEach(([k, v]) => window.sessionStorage.setItem(k, v));
  const category = (slug, ccpaDoNotSell) => ({
    slug, name: slug[0].toUpperCase() + slug.slice(1), isNecessary: slug === 'necessary', ccpaDoNotSell,
    defaultConsent: { gdpr: slug === 'necessary', ccpa: true }, requiresSeparateOptIn: separate.includes(slug),
  });
  window._fazConfig = {
    _categories: [category('necessary', false), category('functional', false), category('analytics', true), category('marketing', true)],
    _hiddenCategories: hidden,
    _services: services, _serviceCatalogue: {}, _cookieCategoryMap: {}, _whitelistedCookiePatterns: [], _userWhitelist: [],
    _providersToBlock: [
      { re: 'ads.example.net', categories: ['marketing'], service: 'ads' },
      { re: 'maps.example.net', categories: ['marketing'], service: 'maps' },
      { re: 'hidden.example.net', categories: ['secret'] },
    ],
    _block: true, _perServiceConsent: perService, _perCookieConsent: false, _rootDomain: '', _consentRevision: revision,
    _ageGate: ageGate ? { enabled: true, minAge: 16 } : { enabled: false },
    _bannerConfig: {
      settings: { applicableLaw: law }, behaviours: { respectGPC: false, reloadBannerOnAccept: false },
      config: { revisitConsent: { status: true } },
    },
    _shortCodes: [], _srcdocKey: 'test-response-key',
    ...(i18n ? { _i18n: i18n } : {}),
    ...(vendors ? { _iabEnabled: true, _iabVendors: vendors } : {}),
  };
  const realAdd = window.document.addEventListener.bind(window.document);
  window.document.addEventListener = (type, ...rest) => type === 'DOMContentLoaded' ? undefined : realAdd(type, ...rest);
  window.eval(SCRIPT);
  window.document.addEventListener = realAdd;
  window.__updates = [];
  window.document.addEventListener('fazcookie_consent_update', (e) => window.__updates.push(e.detail));
  return window;
}

const frame = () => new Promise((done) => setTimeout(done, 40));
const get = (w, k) => w.fazcookie._fazConsentStore.get(k);
const cookieValue = (w) => (w.document.cookie.split('; ').find((c) => c.startsWith('fazcookie-consent=')) || '').substring('fazcookie-consent='.length);
const pairs = (w) => Object.fromEntries(decodeURIComponent(cookieValue(w)).split(',').filter(Boolean).map((p) => [p.slice(0, p.indexOf(':')), p.slice(p.indexOf(':') + 1)]));
const notice = (w) => w.document.getElementById('faz-gpc-notice');
const button = (w) => notice(w)?.querySelector('.faz-gpc-notice-accept');
const press = async (w, option) => { w.eval(`_fazAcceptReject(${option ? `'${option}'` : ''})()`); await frame(); };
const init = async (w) => { w.eval('_fazInitOperations()'); await frame(); };
const held = (w, slug) => w.eval(`_fazIsResourceCategoryBlocked('${slug}')`);
const turnOn = async (opts) => {
  const w = load(opts);
  await press(w, 'all');
  button(w)?.click();
  await frame();
  return w;
};

console.log('Turning on what Global Privacy Control closes (jsdom)');

{
  const w = load();
  await press(w, 'all');
  check('the notice has the button', button(w)?.type === 'button' && button(w)?.textContent === 'Turn them on anyway');
  check('nothing is on before it is pressed', get(w, 'marketing') === 'no' && held(w, 'marketing') && !pairs(w).gpc_override);
  button(w)?.click();
  await frame();
  check('pressed: the closed categories are on', get(w, 'marketing') === 'yes' && get(w, 'analytics') === 'yes' && get(w, 'functional') === 'yes');
  check('and not held any more', !held(w, 'marketing') && !held(w, 'analytics'));
  check('the parked script is released', !w.document.querySelector(`script[type="text/plain"][src="${TRACKER}"]`));
  check('the notice goes', !notice(w));
  check('the cookie says why', pairs(w).gpc_override === '1' && pairs(w).marketing === 'yes');
  check('and no longer that the signal decided', pairs(w).gpc === undefined);
  const last = w.__updates[w.__updates.length - 1];
  check('integrations are told everything was accepted', last?.action === 'all' && last?.accepted.includes('marketing') && !last?.gpc);
}

{
  const w = load({ i18n: { gpc_notice_accept: 'Attivali comunque' } });
  await press(w, 'all');
  check('the label is the translated one', button(w)?.textContent === 'Attivali comunque');
  const w2 = load({ separate: ['marketing'] });
  await press(w2, 'all');
  const text = notice(w2)?.textContent || '';
  check('a category Accept All never grants is not named, the button could not turn it on', text.includes('Analytics') && !text.includes('Marketing'));
  button(w2)?.click();
  await frame();
  check('nor turned on', get(w2, 'analytics') === 'yes' && get(w2, 'marketing') === 'no');
  const w3 = load({ separate: ['analytics', 'marketing'] });
  await press(w3, 'all');
  check('with no other one there is no notice', !notice(w3));
}

{
  const first = await turnOn();
  const w = load({ cookie: cookieValue(first) });
  check('next page: still on from the start', get(w, 'marketing') === 'yes' && !held(w, 'marketing'));
  await init(w);
  check('and after the start', get(w, 'marketing') === 'yes' && pairs(w).gpc_override === '1' && pairs(w).gpc === undefined);
  check('without recording anything again', w.__updates.length === 0);
  check('no banner, no notice', !notice(w));
  await press(w, 'all');
  check('Accept All again: no notice, nothing is closed', !notice(w) && get(w, 'marketing') === 'yes');
}

for (const [label, option] of [['Reject', 'reject'], ['a selection without them', '']]) {
  const w = load({ cookie: cookieValue(await turnOn()), body: '<input type="checkbox" id="fazSwitchanalytics"><input type="checkbox" id="fazSwitchmarketing">' });
  await press(w, option);
  check(`${label}: they are off`, get(w, 'marketing') === 'no' && held(w, 'marketing'));
  check(`${label}: the consent is gone, the signal binds again`, pairs(w).gpc_override === undefined && pairs(w).gpc === '1');
  const next = load({ cookie: cookieValue(w) });
  await init(next);
  check(`${label}: the next page has nothing to correct`, next.__updates.length === 0 && get(next, 'marketing') === 'no');
  await press(next, 'all');
  check(`${label}: Accept All explains again`, !!button(next) && get(next, 'marketing') === 'no');
}

{
  const w = load({ cookie: cookieValue(await turnOn()), body: '<input type="checkbox" id="fazSwitchanalytics" checked><input type="checkbox" id="fazSwitchmarketing">' });
  await press(w, '');
  check('a selection that keeps one of them: that one stays, the other goes', get(w, 'analytics') === 'yes' && get(w, 'marketing') === 'no');
  check('and so does the consent', pairs(w).gpc_override === '1');
  const next = load({ cookie: cookieValue(w) });
  await init(next);
  check('also on the next page', get(next, 'analytics') === 'yes' && !held(next, 'analytics') && held(next, 'marketing'));
}

{
  const cookie = cookieValue(await turnOn());
  const w = load({ cookie, dnsmpi: true });
  await init(w);
  check('a Do Not Sell request wins', get(w, 'marketing') === 'no' && held(w, 'marketing') && pairs(w).gpc_override === undefined);
  const w2 = load({ cookie });
  w2.document.cookie = 'fazcookie-dnsmpi=1; path=/';
  w2.eval('_fazApplyDnsmpiOptOut()');
  check('also when it is sent from this page', get(w2, 'marketing') === 'no' && pairs(w2).gpc_override === undefined);
  const w3 = load({ cookie, revision: 2 });
  await init(w3);
  check('a new consent revision ends it', get(w3, 'marketing') !== 'yes' && held(w3, 'marketing') && pairs(w3).gpc_override === undefined);
  const w4 = load({ cookie, gpc: false });
  await init(w4);
  check('without the signal the choice stands', get(w4, 'marketing') === 'yes');
  check('but the consent to ignore the signal does not outlive it', pairs(w4).gpc_override === undefined);
  const w5 = load({ cookie: cookieValue(w4) });
  await init(w5);
  check('so a signal switched on later binds', get(w5, 'marketing') === 'no');
  const w6 = load({ cookie: decodeURIComponent(cookie).replace('gpc_override:1', 'gpc_override:yes') });
  await init(w6);
  check('any other value counts for nothing', get(w6, 'marketing') === 'no');
}

{
  // A hidden category has no switch. Under an opt-out law it runs by default,
  // and the signal holds it.
  const hidden = [{ slug: 'secret', ccpaDoNotSell: true }];
  const w = await turnOn({ law: 'ccpa', hidden });
  check('opt-out law: a hidden category gets its default back', !held(w, 'secret'));
  const w2 = load({ law: 'ccpa', hidden, cookie: cookieValue(w), body: '<input type="checkbox" id="fazCCPAOptOut" checked>' });
  await press(w2, '');
  check('opt-out law: ticking Do Not Sell ends it', get(w2, 'marketing') === 'no' && held(w2, 'secret') && pairs(w2).gpc_override === undefined);
}

{
  // The opt-out box is ticked and locked while the signal binds.
  const w = await turnOn({ law: 'ccpa', body: '<input type="checkbox" id="fazCCPAOptOut" checked disabled>' });
  check('opt-out law: the record does not say opted out', pairs(w).consent === 'no' && get(w, 'marketing') === 'yes');
  const w2 = load({ law: 'ccpa', cookie: cookieValue(w) });
  check('nor is the box ticked or locked on the next page', w2.eval('_fazSavedOptOutChecked()') === false && w2.eval('_fazGpcLocksOptOut()') === false);
}

{
  const w = await turnOn({ perService: true, services: [{ id: 'ads', category: 'marketing' }, { id: 'maps', category: 'marketing' }] });
  check('per-service consent: the services follow', !w.eval("_fazShouldBlockResource('marketing', 'https://ads.example.net/t.js', 'ads')"));
  const opts = { perService: true, services: [{ id: 'ads', category: 'marketing' }, { id: 'maps', category: 'marketing' }] };
  const w2 = load({ ...opts, cookie: `${decodeURIComponent(cookieValue(w)).replace('marketing:yes', 'marketing:no').replace('analytics:yes', 'analytics:no')},svc.maps:yes`,
    body: '<input type="checkbox" id="fazSwitchanalytics"><input type="checkbox" id="fazSwitchmarketing"><input type="checkbox" class="faz-service-toggle" data-service="maps" data-category="marketing" checked><input type="checkbox" class="faz-service-toggle" data-service="ads" data-category="marketing">' });
  await press(w2, '');
  check('a selection that keeps one service of theirs keeps the consent', pairs(w2)['svc.maps'] === 'yes' && pairs(w2).gpc_override === '1');
}

{
  // A map opened from its own button before: the wider consent covers it, and
  // taking that back must not leave it open.
  const w = load({ cookie: 'consentid:x,consent:yes,action:yes,necessary:yes,functional:yes,analytics:no,marketing:no,gpc:1,svc.maps:yes,gpcx.maps:1,rev:1' });
  await init(w);
  await press(w, 'all');
  button(w)?.click();
  await frame();
  check('an embed opened on its own needs no exception now', !Object.keys(pairs(w)).some((k) => k.startsWith('gpcx.')) && get(w, 'marketing') === 'yes');
  await press(w, 'reject');
  check('and Reject closes it too', w.eval("_fazShouldBlockResource('marketing', 'https://maps.example.net/m', 'maps')"));
}

{
  const vendors = [{ id: 7, name: 'Vendor', purposes: [1] }];
  const vendorCookie = (win) => (win.document.cookie.split('; ').find((c) => c.startsWith('fazVendorConsent=')) || '').substring('fazVendorConsent='.length);
  const granted = (win) => win.eval('_fazAnyVendorGranted()');
  const w = await turnOn({ vendors });
  check('IAB TCF: the vendors are accepted too', granted(w));
  const w2 = load({ vendors, cookie: cookieValue(w), vendorCookie: vendorCookie(w) });
  await init(w2);
  check('and still are on the next page', granted(w2) && w2.__updates.length === 0);
  await press(w2, 'reject');
  check('until a Reject', !granted(w2));
}

{
  const w = load({ ageGate: true, session: { faz_age_verified: '1' } });
  await press(w, 'all');
  w.sessionStorage.removeItem('faz_age_verified');
  button(w)?.click();
  await frame();
  const refused = get(w, 'marketing') === 'no';
  w.fazcookie._fazSetInStore('functional', 'yes');
  check('an age gate that refuses the answer: nothing is turned on or recorded', refused && !!notice(w) && pairs(w).gpc_override === undefined && held(w, 'marketing'));
}

console.log(`\n${failed ? '\x1b[31m' : '\x1b[32m'}${passed} passed, ${failed} failed\x1b[0m`);
process.exit(failed ? 1 : 0);
