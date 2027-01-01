/**
 * A visitor whose browser sends Global Privacy Control and who presses Accept
 * All is told why some categories stay off.
 *
 * GPC keeps the sale/share categories closed whatever is clicked. The banner
 * went away all the same, so to the visitor the site had ignored their answer:
 * they had accepted everything and the feed was still blocked.
 *
 * The notice appears only when it is true: after that click, with the signal
 * asserted, and naming only the categories the signal closed.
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

const category = (slug, name, ccpaDoNotSell) => ({
  slug, name, isNecessary: slug === 'necessary', ccpaDoNotSell, defaultConsent: { gdpr: slug === 'necessary', ccpa: true },
});
const BANNER = `
  <div class="faz-btn-revisit-wrapper faz-revisit-hide" data-faz-tag="revisit-consent"><button class="faz-btn-revisit">Settings</button></div>
  <div class="faz-consent-container" style="--faz-notice-background-color:#102030;--faz-notice-border-color:#405060;--faz-description-color:#f0f0f0"><div class="faz-consent-bar" data-faz-tag="notice"></div></div>`;

function load({ gpc = true, saleShare = ['analytics', 'marketing'], i18n, dnsmpi = false, preview = false, reload = false, cookie = '', session = {}, marketing = 'Marketing' } = {}) {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>${BANNER}</body></html>`, {
    runScripts: 'outside-only', url: `https://site.example.test/${preview ? '?faz_preview=true' : ''}`,
  });
  const { window } = dom;
  Object.defineProperty(window.navigator, 'globalPrivacyControl', { configurable: true, value: gpc });
  if (cookie) window.document.cookie = `fazcookie-consent=${cookie}; path=/`;
  if (dnsmpi) window.document.cookie = 'fazcookie-dnsmpi=1; path=/';
  Object.entries(session).forEach(([k, v]) => window.sessionStorage.setItem(k, v));
  window._fazConfig = {
    _categories: [
      category('necessary', 'Necessary', false),
      category('functional', 'Functional', saleShare.includes('functional')),
      category('analytics', 'Analytics', saleShare.includes('analytics')),
      category('marketing', marketing, saleShare.includes('marketing')),
    ],
    _services: [], _providersToBlock: [], _cookieCategoryMap: {}, _whitelistedCookiePatterns: [], _userWhitelist: [],
    _perServiceConsent: false, _perCookieConsent: false, _rootDomain: '', _consentRevision: 1,
    _ageGate: { enabled: false },
    _bannerConfig: {
      settings: { applicableLaw: 'gdpr' }, behaviours: { respectGPC: false, reloadBannerOnAccept: reload },
      config: { revisitConsent: { status: true } },
    },
    _shortCodes: [], _srcdocKey: 'test-response-key',
    ...(i18n ? { _i18n: i18n } : {}),
  };
  const realAdd = window.document.addEventListener.bind(window.document);
  window.document.addEventListener = (type, ...rest) => type === 'DOMContentLoaded' ? undefined : realAdd(type, ...rest);
  window.eval(SCRIPT);
  window.document.addEventListener = realAdd;
  return window;
}
const frame = () => new Promise((done) => setTimeout(done, 40));
const notice = (w) => w.document.getElementById('faz-gpc-notice');
const press = async (w, option) => { w.eval(`_fazAcceptReject(${option ? `'${option}'` : ''})()`); await frame(); };
const cookieValue = (w) => (w.document.cookie.split('; ').find((c) => c.startsWith('fazcookie-consent=')) || '').substring('fazcookie-consent='.length);
const get = (w, k) => w.fazcookie._fazConsentStore.get(k);

console.log('GPC notice after Accept All (jsdom)');

{
  const w = load();
  check('nothing before a choice', !notice(w));
  await press(w, 'all');
  check('Accept All under GPC: the notice is there', !!notice(w));
  const text = notice(w)?.textContent || '';
  check('it names the signal', text.includes('Global Privacy Control'));
  check('and the categories it closed', text.includes('Analytics, Marketing'));
  check('not the ones that were accepted', !text.includes('Functional') && !text.includes('Necessary'));
  check('the text sits in a live region', !!notice(w)?.querySelector('[role="status"]')?.textContent);
  check('it takes the colours of the banner', notice(w)?.style.getPropertyValue('--faz-notice-background-color') === '#102030' && notice(w)?.style.getPropertyValue('--faz-description-color') === '#f0f0f0');
  check('the rule itself is untouched', get(w, 'marketing') === 'no' && get(w, 'analytics') === 'no' && get(w, 'functional') === 'yes');
  await press(w, 'all');
  check('a second Accept All does not add another', w.document.querySelectorAll('#faz-gpc-notice').length === 1);
  const close = notice(w)?.querySelector('.faz-gpc-notice-close');
  check('it has a labelled close button', close?.type === 'button' && close?.getAttribute('aria-label') === 'Close');
  close?.click();
  check('which removes it', !!close && !notice(w));
}

for (const [label, option] of [['Reject', 'reject'], ['a saved selection', '']]) {
  const w = load();
  await press(w, option);
  check(`${label}: no notice`, !notice(w));
  await press(w, 'all');
  const shown = !!notice(w);
  await press(w, option);
  check(`${label} after Accept All: the notice goes`, shown && !notice(w));
}

{
  const w = load({ gpc: false });
  await press(w, 'all');
  check('no signal: no notice, everything is accepted', !notice(w) && get(w, 'marketing') === 'yes');
  const w2 = load({ saleShare: [] });
  await press(w2, 'all');
  check('a signal that closes no category here: no notice', !notice(w2) && get(w2, 'marketing') === 'yes');
  const w3 = load({ dnsmpi: true });
  await press(w3, 'all');
  check('a Do Not Sell request: no notice, the visitor asked for it', !notice(w3) && get(w3, 'marketing') === 'no');
  const w4 = load({ preview: true });
  await press(w4, 'all');
  check('admin preview, where the signal is not applied: no notice', !notice(w4));
}

{
  const w = load({ i18n: { gpc_notice: 'Segnale attivo. Restano chiusi: %s.', gpc_notice_close: 'Chiudi' } });
  await press(w, 'all');
  check('the text and the label are the translated ones', notice(w)?.textContent.includes('Segnale attivo. Restano chiusi: Analytics, Marketing.') && notice(w)?.querySelector('.faz-gpc-notice-close').getAttribute('aria-label') === 'Chiudi');
  const w2 = load({ marketing: '<img id="injected"> $& Marketing' });
  await press(w2, 'all');
  check('a category name is printed as text', notice(w2)?.textContent.includes('<img id="injected"> $& Marketing') && !w2.document.getElementById('injected'));
}

// Do Not Sell confirmed in its popup, through the handler of its button.
const doNotSell = async (w) => {
  if (!w.document.getElementById('fazCCPAOptOut')) w.document.body.insertAdjacentHTML('beforeend', '<input type="checkbox" id="fazCCPAOptOut">');
  w.document.getElementById('fazCCPAOptOut').checked = true;
  w._fazConfig._preferenceOriginTag = 'donotsell-button';
  w.eval('_fazHandleOptoutConfirm()()');
  await frame();
};
{
  const w = load();
  await press(w, 'all');
  const shown = !!notice(w);
  await doNotSell(w);
  check('Do Not Sell after Accept All: the notice goes', shown && !notice(w) && get(w, '__scope.saleOptOut') === 'yes');
  const w2 = load({ cookie: cookieValue(w) });
  await press(w2, 'all');
  check('Accept All after a Do Not Sell: no notice, no embed would open', !notice(w2) && get(w2, 'marketing') === 'no');
}

{
  // A banner stylesheet still loading holds the notice back. What the visitor
  // answers meanwhile decides whether there is one at the end, and only one.
  const slow = async (opts, answers) => {
    const w = load(opts);
    const link = w.document.createElement('link');
    link.setAttribute('data-faz-banner-css', '');
    w.document.head.appendChild(link);
    const kept = [];
    for (const answer of answers) {
      if (answer === 'donotsell') await doNotSell(w);
      else await press(w, answer);
      kept.push(w.sessionStorage.getItem('faz_gpc_notice'));
    }
    const early = !!notice(w);
    const cookie = cookieValue(w);
    link.dispatchEvent(new w.Event('load'));
    await frame();
    return { early, kept, cookie, count: w.document.querySelectorAll('#faz-gpc-notice').length };
  };
  const twice = await slow({}, ['all', 'all']);
  check('a slow stylesheet: the notice waits for it, and there is one', !twice.early && twice.count === 1);
  check('Reject while it loads: no notice afterwards', (await slow({}, ['all', 'reject'])).count === 0);
  check('nor after Do Not Sell', (await slow({}, ['all', 'donotsell'])).count === 0);
  check('nor after a saved selection', (await slow({}, ['all', ''])).count === 0);
  check('Accept All again after that Reject: the notice is back', (await slow({}, ['all', 'reject', 'all'])).count === 1);
  check('a reload while it loads: the notice is remembered', (await slow({ reload: true }, ['all'])).kept[0] === '1');
  // The reload waits for the storage clean-up, so there is time to answer again.
  for (const [label, option] of [['Reject', 'reject'], ['a saved selection', ''], ['Do Not Sell', 'donotsell']]) {
    const r = await slow({ reload: true }, ['all', option]);
    check(`but not when the last answer is ${label}`, r.kept[0] === '1' && r.kept[1] === null);
    const next = load({ reload: true, cookie: r.cookie, session: r.kept[1] ? { faz_gpc_notice: r.kept[1] } : {} });
    next.eval('_fazInitOperations()');
    await frame();
    check(`${label}: and the next load shows none`, r.cookie !== '' && !notice(next));
  }
}

{
  // "Reload the page after Accept" would take the notice away unread.
  const w = load({ reload: true });
  await press(w, 'all');
  const kept = w.sessionStorage.getItem('faz_gpc_notice');
  check('reload on accept: the notice is remembered for the next load', kept === '1');
  const w2 = load({ reload: true, cookie: cookieValue(w), session: kept ? { faz_gpc_notice: kept } : {} });
  w2.eval('_fazInitOperations()');
  await frame();
  check('and shown there', !!notice(w2));
  check('once', w2.sessionStorage.getItem('faz_gpc_notice') === null);
  const w3 = load({ cookie: cookieValue(w) });
  w3.eval('_fazInitOperations()');
  await frame();
  check('an ordinary page load of a visitor who has chosen shows nothing', !notice(w3));
  const w4 = load();
  await press(w4, 'all');
  check('without that option nothing is stored', !!notice(w4) && w4.sessionStorage.getItem('faz_gpc_notice') === null);
}

console.log(`\n${failed ? '\x1b[31m' : '\x1b[32m'}${passed} passed, ${failed} failed\x1b[0m`);
process.exit(failed ? 1 : 0);
