/**
 * JS unit test (jsdom): closing the preference center without saving discards
 * the unsaved switches (#432).
 *
 * The switches are a draft: flipping one writes nothing until a save. Closing
 * the panel used to leave the draft in the DOM, so the panel reopened showing a
 * choice the visitor had abandoned, and a later Save (which reads the live
 * switches) recorded it. Every close path now puts the switches back to the
 * stored consent; a save still records what the switches show.
 *
 * Loads the real frontend/js/script.js with only its DOMContentLoaded
 * bootstrap suppressed, and drives the shipped close and save functions.
 *
 * Run: node tests/unit/js/preference-draft-discard.test.mjs
 */
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const SOURCE = readFileSync(resolve(HERE, '../../../frontend/js/script.js'), 'utf8');

let passed = 0;
let failed = 0;
function check(label, cond) {
  if (cond) {
    passed += 1;
    console.log(`  \u001b[32mPASS\u001b[0m ${label}`);
  } else {
    failed += 1;
    console.log(`  \u001b[31mFAIL\u001b[0m ${label}`);
  }
}

const REJECTED = 'fazcookie-consent=consentid:dGVzdA,consent:no,action:yes,necessary:yes,functional:no,analytics:no,marketing:no;path=/';
const ACCEPTED = 'fazcookie-consent=consentid:dGVzdA,consent:yes,action:yes,necessary:yes,functional:yes,analytics:yes,marketing:yes;path=/';
const OPTED_IN_CCPA = 'fazcookie-consent=consentid:dGVzdA,consent:no,action:yes,necessary:yes,functional:yes,analytics:yes,marketing:yes;path=/';

const SHORTCODES = [
  { key: 'faz_category_toggle_label', content: '[faz_{{status}}_category_label] [faz_preference_{{category_slug}}_title]' },
  { key: 'faz_enable_category_label', content: 'Enable' },
  { key: 'faz_disable_category_label', content: 'Disable' },
  { key: 'faz_optout_toggle_label', content: '[faz_{{status}}_optout_label] [faz_optout_option_title]' },
  { key: 'faz_optout_option_title', content: 'Do not sell' },
  { key: 'faz_enable_optout_label', content: 'Enable' },
  { key: 'faz_disable_optout_label', content: 'Disable' },
];

/**
 * @param {object} opts
 * @param {'gdpr'|'ccpa'} opts.law
 * @param {string} opts.cookie Stored consent cookie.
 * @param {boolean} [opts.pushdown] Classic banner with the pushdown preference center.
 */
function open({ law, cookie, pushdown = false }) {
  const panel = law === 'ccpa'
    ? `<div class="faz-modal"><div data-faz-tag="optout-popup">
         <input type="checkbox" id="fazCCPAOptOut">
       </div></div>`
    : `<div class="faz-modal"><div data-faz-tag="detail" class="faz-preference-center">
         <div id="fazDetailCategoryanalytics" class="faz-accordion-item"><div class="faz-accordion-body">
           <input type="checkbox" class="faz-service-toggle" data-service="stats" data-category="analytics">
         </div></div>
         <input type="checkbox" id="fazSwitchanalytics">
         <input type="checkbox" id="fazSwitchmarketing">
         <button data-faz-tag="detail-close"></button>
       </div></div>`;
  const html = `<!doctype html><html><body>
    <div class="faz-consent-container" data-faz-tag="notice">
      <input type="checkbox" id="fazCategoryDirectanalytics">
      <button data-faz-tag="settings-button" aria-expanded="false"></button>
      ${pushdown ? panel.replace('class="faz-modal"', 'class="faz-pushdown-slot"') : ''}
    </div>
    ${pushdown ? '' : panel}
    <div class="faz-overlay"></div>
  </body></html>`;
  // pretendToBeVisual: the open path schedules its focus retries on
  // requestAnimationFrame.
  const dom = new JSDOM(html, { url: 'https://consent.example.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const cookieRow = (id) => ({ cookieID: id, domain: 'consent.example.test' });
  w._fazConfig = {
    _activeLaw: law, _bannerSlug: law, _expiry: 180, _rootDomain: '',
    _categories: [
      { slug: 'necessary', name: 'Necessary', isNecessary: true, defaultConsent: { gdpr: true, ccpa: true }, cookies: [cookieRow('n')] },
      { slug: 'functional', name: 'Functional', isNecessary: false, defaultConsent: { gdpr: false, ccpa: true }, cookies: [cookieRow('f')] },
      { slug: 'analytics', name: 'Analytics', isNecessary: false, defaultConsent: { gdpr: false, ccpa: true }, cookies: [cookieRow('a')] },
      { slug: 'marketing', name: 'Marketing', isNecessary: false, defaultConsent: { gdpr: false, ccpa: true }, cookies: [cookieRow('m')] },
    ],
    _services: [{ id: 'stats', category: 'analytics' }],
    _perServiceConsent: true, _perCookieConsent: false,
    _providersToBlock: [], _cookieCategoryMap: {}, _whitelistedCookiePatterns: [], _userWhitelist: [],
    _shortCodes: SHORTCODES,
    _bannerConfig: {
      settings: { applicableLaw: law, type: pushdown ? 'classic' : 'box', preferenceCenterType: pushdown ? 'pushdown' : 'popup' },
      behaviours: { respectGPC: false },
      config: { auditTable: { status: true }, revisitConsent: { status: false }, optOption: { toggle: {} } },
    },
    i18n: {},
  };
  const add = w.document.addEventListener.bind(w.document);
  w.document.addEventListener = (type, ...args) => (type === 'DOMContentLoaded' ? undefined : add(type, ...args));
  w.document.cookie = cookie;
  w.eval(SOURCE);
  w.document.addEventListener = add;
  // What _fazInit() does to the switches: stored state plus the change listeners.
  if (law === 'gdpr') w.eval('_fazSetPreferenceCheckBoxStates()');
  else w.eval('_fazSetCCPAOptions()');
  w.eval('_fazUpdateServiceToggleStates()');
  return w;
}

const el = (w, id) => w.document.getElementById(id);
const service = (w) => w.document.querySelector('.faz-service-toggle');
const stored = (w, key) => w.fazcookie._fazConsentStore.get(key);

function flip(w, node, value) {
  node.checked = value;
  node.dispatchEvent(new w.Event('change', { bubbles: true }));
}

function openPanel(w) {
  const panel = w.eval('_fazGetPreferenceCenter()');
  panel.classList.add(w.eval('_fazGetPreferenceClass()'));
  return panel;
}

console.log('preference center: closing without saving discards the draft (#432, jsdom)');

// The fixture is the layout it claims to be, or the close paths below would
// not be the ones under test.
{
  const popup = open({ law: 'gdpr', cookie: REJECTED });
  check('fixture: the popup layout resolves the modal as the preference center', popup.eval('_fazIsPushdown()') === false && !!popup.eval('_fazGetPreferenceCenter()'));
  popup.close();
  const push = open({ law: 'gdpr', cookie: REJECTED, pushdown: true });
  check('fixture: the classic layout resolves the pushdown preference center', push.eval('_fazIsPushdown()') === true && !!push.eval('_fazGetPreferenceCenter()'));
  push.close();
}

// --- GDPR: each close path puts the category, its chip and the service back.
for (const [name, close] of [
  ['the close button', (w) => w.eval('_fazHidePreferenceCenter()')],
  ['Escape', (w) => w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))],
]) {
  const w = open({ law: 'gdpr', cookie: REJECTED });
  if (name === 'Escape') w.document.addEventListener('keydown', (e) => w._fazHandlePreferenceEscape(e));
  check(`${name}: the panel starts from the stored refusal`, el(w, 'fazSwitchanalytics').checked === false && service(w).checked === false);
  openPanel(w);
  flip(w, el(w, 'fazSwitchanalytics'), true);
  service(w).checked = true;
  check(`${name}: the flip reaches the paired chip (one draft)`, el(w, 'fazCategoryDirectanalytics').checked === true);
  close(w);
  check(`${name}: the category switch is back to the stored refusal`, el(w, 'fazSwitchanalytics').checked === false);
  check(`${name}: the paired chip is back to the stored refusal`, el(w, 'fazCategoryDirectanalytics').checked === false);
  check(`${name}: the per-service toggle is back to the stored refusal`, service(w).checked === false);
  check(`${name}: the aria-label says the switch can be enabled again`, /^Enable/.test(el(w, 'fazSwitchanalytics').getAttribute('aria-label') || ''));
  check(`${name}: the stored consent is untouched`, stored(w, 'analytics') === 'no');

  // The reported consequence: a later Save for another category must not
  // record the abandoned Analytics flip.
  openPanel(w);
  flip(w, el(w, 'fazSwitchmarketing'), true);
  w.eval('_fazAcceptReject("custom")()');
  check(`${name}: a later Save records the category that was switched`, stored(w, 'marketing') === 'yes');
  check(`${name}: a later Save does not record the abandoned switch`, stored(w, 'analytics') === 'no');
  check(`${name}: a later Save does not record the abandoned service`, stored(w, 'svc.stats') !== 'yes');
  w.close();
}

// --- A save still records the flipped value, and the hide that follows it
// leaves the switches on what was saved.
{
  const w = open({ law: 'gdpr', cookie: REJECTED });
  openPanel(w);
  flip(w, el(w, 'fazSwitchanalytics'), true);
  w.eval('_fazAcceptReject("custom")()');
  check('save: the flipped category is stored', stored(w, 'analytics') === 'yes');
  check('save: the switch still shows what was saved after the panel closed', el(w, 'fazSwitchanalytics').checked === true);
  check('save: the chip shows what was saved', el(w, 'fazCategoryDirectanalytics').checked === true);
  w.close();
}

// --- Pushdown: the Customize control collapses the panel through the toggle.
{
  const w = open({ law: 'gdpr', cookie: REJECTED, pushdown: true });
  w.eval('_fazTogglePreferenceCenter()');
  check('pushdown: the toggle opened the panel', w.eval('_fazGetPreferenceCenter()').classList.contains(w.eval('_fazGetPreferenceClass()')));
  flip(w, el(w, 'fazSwitchanalytics'), true);
  check('pushdown: opening does not touch a draft', el(w, 'fazSwitchanalytics').checked === true);
  w.eval('_fazTogglePreferenceCenter()');
  check('pushdown: collapsing through the toggle discards the draft', el(w, 'fazSwitchanalytics').checked === false && el(w, 'fazCategoryDirectanalytics').checked === false);
  w.close();
}

// --- Opening is not a discard: a chip flipped on the notice survives Customize.
{
  const w = open({ law: 'gdpr', cookie: REJECTED });
  flip(w, el(w, 'fazCategoryDirectanalytics'), true);
  w.eval('_fazShowPreferenceCenter()');
  check('open: a chip flipped on the notice is still on when the panel opens', el(w, 'fazCategoryDirectanalytics').checked === true && el(w, 'fazSwitchanalytics').checked === true);
  w.close();
}

// --- No stored decision: the draft falls back to the defaults of the law.
{
  const w = open({ law: 'gdpr', cookie: 'unrelated=1;path=/' });
  openPanel(w);
  flip(w, el(w, 'fazSwitchanalytics'), true);
  w.eval('_fazHidePreferenceCenter()');
  check('first visit: closing puts the switch back to the default (off under opt-in)', el(w, 'fazSwitchanalytics').checked === false);
  check('first visit: closing records no decision', !stored(w, 'action'));
  w.close();
}

// --- Opt-out law: the Do Not Sell box.
{
  const w = open({ law: 'ccpa', cookie: OPTED_IN_CCPA });
  const box = el(w, 'fazCCPAOptOut');
  check('opt-out: the box starts from the stored state (not opted out)', box.checked === false);
  openPanel(w);
  flip(w, box, true);
  w.eval('_fazHidePreferenceCenter()');
  check('opt-out: closing without confirming unticks the box', box.checked === false);
  check('opt-out: the aria-label follows the restored state', /^Enable/.test(box.getAttribute('aria-label') || ''));
  check('opt-out: nothing was recorded', stored(w, 'marketing') === 'yes');
  // One listener only: the restore must not have bound a second one.
  let changes = 0;
  const realSet = box.setAttribute.bind(box);
  box.setAttribute = (name, value) => { if (name === 'aria-label') changes += 1; return realSet(name, value); };
  flip(w, box, true);
  check('opt-out: the restore bound no second change listener', changes === 1);
  w.close();
}

// --- Opt-out law, category panel: the settings button opens it there too.
{
  const w = open({ law: 'ccpa', cookie: OPTED_IN_CCPA });
  const sw = w.document.createElement('input');
  sw.type = 'checkbox';
  sw.id = 'fazSwitchmarketing';
  w.document.body.appendChild(sw);
  w.eval('_fazSetPreferenceCheckBoxStates()');
  check('opt-out, category panel: the switch starts from the stored grant', sw.checked === true);
  openPanel(w);
  flip(w, sw, false);
  w.eval('_fazHidePreferenceCenter()');
  check('opt-out, category panel: closing puts the switch back', sw.checked === true);
  check('opt-out, category panel: the stored opt-out answer is untouched', stored(w, 'consent') === 'no' && stored(w, 'marketing') === 'yes');
  w.close();

  const first = open({ law: 'ccpa', cookie: 'unrelated=1;path=/' });
  const fresh = first.document.createElement('input');
  fresh.type = 'checkbox';
  fresh.id = 'fazSwitchmarketing';
  first.document.body.appendChild(fresh);
  first.eval('_fazSetPreferenceCheckBoxStates()');
  openPanel(first);
  flip(first, fresh, false);
  first.eval('_fazHidePreferenceCenter()');
  check('opt-out, first visit: closing puts the switch back to the default (on under opt-out)', fresh.checked === true);
  first.close();
}

// --- Opt-in law that also offers Do Not Sell: `consent` is the opt-in answer
// there, so a close must not read it as an opt-out and tick the box.
{
  const w = open({ law: 'gdpr', cookie: ACCEPTED });
  const box = w.document.createElement('input');
  box.type = 'checkbox';
  box.id = 'fazCCPAOptOut';
  w.document.body.appendChild(box);
  check('opt-in + Do Not Sell: the record says consent:yes', stored(w, 'consent') === 'yes');
  openPanel(w);
  flip(w, box, true);
  w.eval('_fazHidePreferenceCenter()');
  check('opt-in + Do Not Sell: closing discards an unsaved opt-out', box.checked === false);
  w._fazConfig._preferenceOriginTag = 'donotsell-button';
  flip(w, box, true);
  w.eval('_fazAcceptCookies')('custom', true);
  check('opt-in + Do Not Sell: confirming stores a separate opt-out', stored(w, '__scope.saleOptOut') === 'yes');
  openPanel(w);
  flip(w, box, false);
  w.eval('_fazHidePreferenceCenter()');
  check('opt-in + Do Not Sell: closing restores a confirmed opt-out', box.checked === true);
  w.close();
}

console.log(`\n${failed === 0 ? '\u001b[32m' : '\u001b[31m'}${passed} passed, ${failed} failed\u001b[0m`);
process.exit(failed === 0 ? 0 : 1);
