/**
 * "Turn them on anyway", in the notice a visitor sees after Accept All while
 * their browser sends Global Privacy Control.
 *
 * The signal keeps the sale/share categories closed whatever is clicked. A
 * visitor who has been told so, category by category, can still allow them on
 * this site. That consent is recorded as gpc_override:<slug>.<slug>, covers the
 * categories the notice named and no other, and lasts only as long as what it
 * answers: the signal, the consent record, and no later opt-out.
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
  perService = false, services = [], separate = [], share = ['analytics', 'marketing'], session = {}, i18n, vendors, vendorCookie = '', noticeOnly = false, reload = false,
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
    _categories: ['necessary', 'functional', 'analytics', 'marketing'].map((slug) => category(slug, share.includes(slug))),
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
      settings: { applicableLaw: law }, behaviours: { respectGPC: false, reloadBannerOnAccept: reload },
      config: { revisitConsent: { status: true } },
    },
    _shortCodes: [], _srcdocKey: 'test-response-key',
    ...(i18n ? { _i18n: i18n } : {}),
    // wp_localize_script() turns booleans into '1' and ''.
    _gpcNoticeOnly: noticeOnly ? '1' : '',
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

const NAMED = 'analytics.marketing';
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
  check('the cookie says which ones were named', pairs(w).gpc_override === NAMED && pairs(w).marketing === 'yes');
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

for (const perService of [false, true]) {
  // Between Accept All and the button the visitor opens content of a category
  // the notice does not name: that choice is not the button's to undo.
  const services = [{ id: 'clip', category: 'functional' }, { id: 'ads', category: 'marketing' }];
  const w = load({ separate: ['functional'], perService, services });
  await press(w, 'all');
  const before = get(w, 'functional');
  w.fazcookie._fazSetInStore('functional', 'yes');
  button(w)?.click();
  await frame();
  const last = w.__updates[w.__updates.length - 1];
  check(`per-service ${perService}: a category opened meanwhile stays on`, before === 'no' && get(w, 'functional') === 'yes' && get(w, 'marketing') === 'yes' && last?.action === 'all');
  const w2 = load({ separate: ['functional'], perService, services });
  await press(w2, 'all');
  w2.fazcookie._fazSetInStore('svc.clip', 'yes');
  w2.fazcookie._fazSetInStore('svc.ads', 'no');
  button(w2)?.click();
  await frame();
  check(`per-service ${perService}: so does a service opened alone, and its category stays off`, get(w2, 'svc.clip') === 'yes' && get(w2, 'functional') === 'no' && pairs(w2)['svc.clip'] === 'yes');
  check(`per-service ${perService}: a service refused inside a named category follows the button`, get(w2, 'svc.ads') !== 'no' && get(w2, 'marketing') === 'yes');
  check(`per-service ${perService}: with something still off it is a partial choice`, w2.__updates[w2.__updates.length - 1]?.action === 'custom');
}

{
  // Colorado: 4 CCR 904-3, Rule 7.05 limits asking again after an opt-out.
  const w = load({ noticeOnly: true });
  await press(w, 'all');
  const text = notice(w)?.textContent || '';
  check('where the law limits asking again the notice still says why', text.includes('Global Privacy Control') && text.includes('Marketing'));
  check('without the button', !!notice(w) && !button(w));
  check('and nothing is on', get(w, 'marketing') === 'no' && held(w, 'marketing') && !pairs(w).gpc_override);
  notice(w)?.querySelector('.faz-gpc-notice-close')?.click();
  check('it can be closed', !notice(w));

  const w2 = load();
  await press(w2, 'all');
  check('elsewhere the button is there', !!button(w2));

  // A cached page learns the visitor's state from the live answer.
  const w3 = load();
  w3.eval('_fazApplyBannerConsentConfiguration({ gpcNoticeOnly: true })');
  await press(w3, 'all');
  check('the live answer takes the button away from a cached page', !!notice(w3) && !button(w3));
  const w4 = load({ noticeOnly: true });
  w4.eval('_fazApplyBannerConsentConfiguration({ gpcNoticeOnly: false })');
  await press(w4, 'all');
  check('or gives it back', !!button(w4));
  const w5 = load({ noticeOnly: true });
  w5.eval('_fazApplyBannerConsentConfiguration({})');
  await press(w5, 'all');
  check('an answer that does not say leaves it as it was', !!notice(w5) && !button(w5));

  // Consent given in another state travels with the visitor.
  const w6 = load({ noticeOnly: true, cookie: cookieValue(await turnOn()) });
  await init(w6);
  check('a consent already given still counts', get(w6, 'marketing') === 'yes' && !held(w6, 'marketing'));
}

{
  const first = await turnOn();
  const w = load({ cookie: cookieValue(first) });
  check('next page: still on from the start', get(w, 'marketing') === 'yes' && !held(w, 'marketing'));
  await init(w);
  check('and after the start', get(w, 'marketing') === 'yes' && pairs(w).gpc_override === NAMED && pairs(w).gpc === undefined);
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
  check('and so does the consent', pairs(w).gpc_override === NAMED);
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
  for (const forged of ['1', 'yes', 'other', 'functional', 'marketing2']) {
    const w6 = load({ cookie: decodeURIComponent(cookie).replace(`gpc_override:${NAMED}`, `gpc_override:${forged}`) });
    await init(w6);
    check(`gpc_override:${forged} names none of them and opens nothing`, get(w6, 'marketing') === 'no' && get(w6, 'analytics') === 'no' && pairs(w6).gpc_override === undefined && pairs(w6).gpc === '1');
  }
}

{
  // A hidden category has no switch and no name in the notice. Under an opt-out
  // law it runs by default; the signal holds it, and this consent is not about it.
  const hidden = [{ slug: 'secret', ccpaDoNotSell: true }, { slug: 'plain', ccpaDoNotSell: false }];
  const before = load({ law: 'ccpa', hidden, gpc: false });
  check('opt-out law, no signal: the hidden category runs', !held(before, 'secret'));
  const w = await turnOn({ law: 'ccpa', hidden });
  check('opt-out law: a hidden sale/share category was not named and stays closed', !held(w, 'marketing') && held(w, 'secret') && pairs(w).secret !== 'yes');
  check('one the signal never closed keeps its default', !held(w, 'plain'));
  const next = load({ law: 'ccpa', hidden, cookie: `${decodeURIComponent(cookieValue(w))},secret:yes` });
  await init(next);
  check('also on the next page, whatever the cookie says of it', !held(next, 'marketing') && held(next, 'secret'));
  await press(next, 'all');
  check('and after another Accept All, which has nothing to explain', held(next, 'secret') && !notice(next));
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
  check('a selection that keeps one service of theirs keeps the consent', pairs(w2)['svc.maps'] === 'yes' && pairs(w2).gpc_override === NAMED);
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
  // Marked Sale or Sharing after the visitor's answer: the notice never named it.
  const cookie = cookieValue(await turnOn({ share: ['marketing'], services: [{ id: 'stats', category: 'analytics' }] }));
  const w = load({ cookie: `${decodeURIComponent(cookie)},svc.stats:yes`, perService: true, services: [{ id: 'stats', category: 'analytics' }] });
  await init(w);
  check('a category flagged later closes, the named one stays on', get(w, 'analytics') === 'no' && get(w, 'marketing') === 'yes' && pairs(w).analytics === 'no');
  check('with the services accepted inside it', pairs(w)['svc.stats'] === undefined);
  check('and integrations are told once', w.__updates.length === 1 && w.__updates[0].rejected.includes('analytics') && w.__updates[0].accepted.includes('marketing'));
  const again = load({ cookie: cookieValue(w) });
  await init(again);
  check('not on every page', again.__updates.length === 0);
  await press(again, 'all');
  const text = notice(again)?.textContent || '';
  check('the next Accept All names that one only', text.includes('Analytics') && !text.includes('Marketing') && get(again, 'marketing') === 'yes' && get(again, 'analytics') === 'no');
  button(again)?.click();
  await frame();
  check('and its button adds it', get(again, 'analytics') === 'yes' && get(again, 'marketing') === 'yes' && pairs(again).gpc_override.split('.').sort().join('.') === NAMED);

  // "Reload the page after Accept": the notice is due on the next load.
  const before = load({ cookie: cookieValue(w), reload: true });
  await init(before);
  await press(before, 'all');
  const kept = before.sessionStorage.getItem('faz_gpc_notice');
  const after = load({ cookie: cookieValue(before), reload: true, session: kept ? { faz_gpc_notice: kept } : {} });
  await init(after);
  const resumed = notice(after)?.textContent || '';
  check('after a reload the notice is still shown', kept === '1' && resumed.includes('Analytics') && !resumed.includes('Marketing'));
  check('once', after.sessionStorage.getItem('faz_gpc_notice') === null);
}

{
  // The mark left for the reload is spent by the next load, whatever that load
  // finds: a later page must not show a notice nobody asked for.
  const session = { faz_gpc_notice: '1' };
  const cookie = cookieValue(await turnOn());
  for (const [label, opts] of [
    ['nothing left to explain', { cookie }],
    ['the signal is gone', { cookie, gpc: false }],
    ['a Do Not Sell request', { cookie, dnsmpi: true }],
    ['no answer stored', {}],
    ['a new consent revision', { cookie, revision: 2 }],
  ]) {
    const w = load({ ...opts, session });
    await init(w);
    check(`${label}: no notice, and none later`, !notice(w) && w.sessionStorage.getItem('faz_gpc_notice') === null);
  }
}

{
  // A category with an opt-in of its own is not named, so its own switch does
  // not outrank the signal either.
  const opts = { separate: ['marketing'] };
  const w = load({ ...opts, cookie: cookieValue(await turnOn(opts)), body: '<input type="checkbox" id="fazSwitchanalytics" checked><input type="checkbox" id="fazSwitchmarketing" checked>' });
  await press(w, '');
  check('a category that was not named is not opened by a save', get(w, 'analytics') === 'yes' && get(w, 'marketing') === 'no');
}

{
  // An embed of a category that stays closed is still opened by its own button.
  const hidden = [{ slug: 'secret', ccpaDoNotSell: true }];
  const services = [{ id: 'clip', category: 'secret' }];
  const open = (win) => !win.eval("_fazShouldBlockResource('secret', 'https://hidden.example.net/c', 'clip')");
  const w = load({ hidden, services, cookie: 'consentid:x,consent:yes,action:yes,necessary:yes,functional:yes,analytics:no,marketing:no,gpc:1,svc.clip:yes,gpcx.clip:1,rev:1' });
  await init(w);
  check('an embed of a hidden category opened on its own', open(w));
  await press(w, 'all');
  button(w)?.click();
  await frame();
  check('stays open next to the wider consent', get(w, 'marketing') === 'yes' && open(w) && held(w, 'secret') && pairs(w)['gpcx.clip'] === '1');
  const next = load({ hidden, services, cookie: cookieValue(w) });
  await init(next);
  check('also on the next page', open(next) && held(next, 'secret'));
  check('and a first click there still opens it alone', next.eval("_fazClickOpensServiceOnly('clip', 'secret')") === true && next.eval("_fazClickOpensServiceOnly('maps', 'marketing')") === false);
  for (const perService of [false, true]) {
    const w2 = load({ hidden, services, perService, cookie: cookieValue(await turnOn({ hidden, services, perService })),
      body: '<input type="checkbox" id="fazSwitchfunctional" checked><input type="checkbox" id="fazSwitchanalytics" checked><input type="checkbox" id="fazSwitchmarketing" checked>' });
    await init(w2);
    const label = `per-service consent ${perService ? 'on' : 'off'}`;
    const shut = !open(w2);
    w2.eval("_fazEmbedGrantFromPlaceholder = true; window._fazAcceptService('clip', 'secret', true); _fazEmbedGrantFromPlaceholder = false;");
    check(`${label}: that click opens it and leaves the rest as it was`, shut && open(w2) && held(w2, 'secret') && pairs(w2)['gpcx.clip'] === '1' && get(w2, 'marketing') === 'yes' && pairs(w2).gpc_override === NAMED);
    const w3 = load({ hidden, services, perService, cookie: cookieValue(w2) });
    await init(w3);
    check(`${label}: also on the next page`, open(w3) && held(w3, 'secret') && get(w3, 'marketing') === 'yes' && w3.__updates.length === 0);
  }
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

  // A vendor record knows no categories: with one left closed it must not say yes to all.
  const li = [{ id: 7, name: 'Vendor', purposes: [1], legIntPurposes: [2] }];
  const liCookie = (win) => win.document.cookie.split('; ').find((c) => c.startsWith('fazVendorLI=')) || '';
  const w3 = await turnOn({ vendors: li });
  check('with every closed category named, legitimate interest stays too', liCookie(w3).includes('p2:yes'));
  const closed = (label, win) => check(`${label}: no vendor is accepted`,
    !!pairs(win).gpc_override && !granted(win) && vendorCookie(win).startsWith('d:') && liCookie(win).includes('p2:no') && !liCookie(win).includes('p2:yes'));
  closed('a Sale or Sharing category with its own opt-in left off', await turnOn({ vendors: li, separate: ['marketing'] }));
  closed('a category of another kind with its own opt-in left off', await turnOn({ vendors: li, separate: ['functional'] }));
  closed('a hidden Sale or Sharing category', await turnOn({ vendors: li, hidden: [{ slug: 'secret', ccpaDoNotSell: true, isNecessary: false, defaultConsent: { gdpr: false, ccpa: true } }] }));
  const other = (rulesetDefault) => [{ slug: 'secret', ccpaDoNotSell: false, isNecessary: false, rulesetDefault, defaultConsent: { gdpr: false, ccpa: true } }];
  closed('a hidden category of another kind left off', await turnOn({ vendors: li, hidden: other(false) }));
  const w5 = await turnOn({ vendors: li, hidden: other(true) });
  check('one the law lets run does not count', granted(w5) && liCookie(w5).includes('p2:yes'));
  const w4 = load({ vendors: li, separate: ['marketing'], gpc: false });
  await press(w4, 'all');
  check('Accept All without the signal is as before', granted(w4) && liCookie(w4).includes('p2:yes'));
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

{
  // "Both" banner: the opt-out popup confirmed after the button, through its own handler.
  const services = [{ id: 'ads', category: 'marketing' }];
  const body = '<input type="checkbox" id="fazCCPAOptOut"><button id="open" data-faz-accept="marketing" data-faz-accept-service="ads" data-faz-accept-key="test-response-key"></button>';
  const w = await turnOn({ services, body });
  const on = pairs(w).gpc_override === NAMED;
  w._fazConfig._preferenceOriginTag = 'donotsell-button';
  w.document.getElementById('fazCCPAOptOut').checked = true;
  w.eval('_fazHandleOptoutConfirm()()');
  await frame();
  check('Both: confirming Do Not Sell in the popup ends it', on && pairs(w).gpc_override === undefined && pairs(w)['__scope.saleOptOut'] === 'yes' && get(w, 'marketing') === 'no');
  const w2 = load({ services, body, cookie: cookieValue(w) });
  await init(w2);
  w2.eval('_fazWatchBannerElement()');
  w2.document.getElementById('open').click();
  check('Both: then an embed click opens nothing on the next page', held(w2, 'marketing') && !cookieValue(w2).includes('ads'));
  await press(w2, 'all');
  check('Both: and Accept All does not offer the button again', !notice(w2) && pairs(w2).gpc_override === undefined && get(w2, 'marketing') === 'no');
}

console.log(`\n${failed ? '\x1b[31m' : '\x1b[32m'}${passed} passed, ${failed} failed\x1b[0m`);
process.exit(failed ? 1 : 0);
