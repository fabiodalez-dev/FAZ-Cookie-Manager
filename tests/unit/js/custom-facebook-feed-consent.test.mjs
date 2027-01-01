/**
 * Custom Facebook Feed in the browser: the feed comes back whole or not at
 * all, and its Accept button works for a visitor whose browser sends Global
 * Privacy Control even where per-service consent is off.
 *
 * Two defects met here. The feed's stylesheet sizes every icon in it, so the
 * feed must not be shown while that stylesheet is held or still loading. And
 * with per-service consent off — the default — a click on ANY blocked embed
 * went through the category, which GPC keeps denied, so the button did
 * nothing. The click now opens that one embed, under the same exception the
 * per-service option already used.
 *
 * Run: node tests/unit/js/custom-facebook-feed-consent.test.mjs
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

const FEED = 'custom-facebook-feed';
const CSS = 'https://site.example.test/wp-content/plugins/custom-facebook-feed-pro/assets/css/cff-style.min.css?ver=4.5';
const JS = 'https://site.example.test/wp-content/plugins/custom-facebook-feed-pro/assets/js/cff-scripts.min.js?ver=4.5';
const AVATAR = 'https://scontent.xx.fbcdn.net/v/a1.jpg';

// What the server prints for a visitor who has not consented.
const parkedPage = (cssCategory = 'marketing') => `
  <link data-faz-category="${cssCategory}" rel="stylesheet" id="cff-css" data-faz-href="${CSS}" media="all">
  <div class="faz-placeholder faz-social-placeholder" data-faz-category="marketing" data-faz-service="${FEED}">
    <button type="button" data-faz-accept="marketing" data-faz-accept-service="${FEED}" data-faz-accept-key="test-response-key">Accept cookies</button>
  </div>
  <div class="cff-wrapper faz-hidden" data-faz-category="marketing" data-faz-service="${FEED}" data-faz-styles="${FEED}">
    <img id="avatar" data-faz-category="marketing" data-faz-src="${AVATAR}">
    <a href="https://www.linkedin.com/shareArticle?mini=true">Share</a>
  </div>
  <script data-faz-category="marketing" type="text/plain" id="pixel" src="https://connect.facebook.net/en_US/fbevents.js"></script>
  <div class="faz-placeholder faz-social-placeholder" data-faz-category="marketing" data-faz-service="youtube">
    <button type="button" data-faz-accept="marketing" data-faz-accept-service="youtube" data-faz-accept-key="test-response-key">Accept cookies</button>
  </div>
  <div id="video" class="faz-hidden" data-faz-category="marketing" data-faz-service="youtube"></div>
  <div class="faz-placeholder faz-social-placeholder" data-faz-category="functional" data-faz-service="google-maps">
    <button type="button" data-faz-accept="functional" data-faz-accept-service="google-maps" data-faz-accept-key="test-response-key">Accept cookies</button>
  </div>
  <div id="map" class="faz-hidden" data-faz-category="functional" data-faz-service="google-maps"></div>`;

const category = (slug, sale) => ({
  slug, isNecessary: slug === 'necessary', ccpaDoNotSell: sale,
  defaultConsent: { gdpr: slug === 'necessary', ccpa: true },
});

function load({ gpc = false, perService = false, cookie = '', dnsmpi = false, ageGate = false, body = parkedPage(), extraProviders = [], timers = null, feedCategory = 'marketing' } = {}) {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>${body}</body></html>`, {
    runScripts: 'outside-only', url: 'https://site.example.test/',
  });
  const { window } = dom;
  Object.defineProperty(window.navigator, 'globalPrivacyControl', { configurable: true, value: gpc });
  if (cookie) window.document.cookie = `fazcookie-consent=${cookie}; path=/`;
  if (dnsmpi) window.document.cookie = 'fazcookie-dnsmpi=1; path=/';
  const entry = (re, cat, service) => ({ re, categories: [cat], ...(service ? { service } : {}) });
  window._fazConfig = {
    _categories: [category('necessary', false), category('functional', false), category('analytics', true), category('marketing', true)],
    _providersToBlock: [
      entry('cffscripts', 'marketing', FEED),
      entry('custom-facebook-feed', feedCategory, FEED),
      entry('custom-facebook-feed-pro', feedCategory, FEED),
      entry('fbcdn.net/', feedCategory, FEED),
      entry('youtube.com/embed', 'marketing', 'youtube'),
      entry('google.com/maps', 'functional', 'google-maps'),
      entry('connect.facebook.net', 'marketing'),
      entry('linkedin.com', 'analytics'),
      ...extraProviders,
    ],
    ...(perService ? { _services: [], _serviceCatalogue: {} } : {}),
    _block: true, _cookieCategoryMap: {}, _whitelistedCookiePatterns: [], _userWhitelist: [],
    _perServiceConsent: perService, _perCookieConsent: false, _rootDomain: '', _consentRevision: 1,
    _ageGate: ageGate ? { enabled: true, minAge: 16 } : { enabled: false },
    _bannerConfig: { settings: { applicableLaw: 'gdpr' }, behaviours: { respectGPC: false }, config: { revisitConsent: { status: false } } },
    _shortCodes: [], _srcdocKey: 'test-response-key', i18n: {},
  };
  if (timers) {
    const realTimeout = window.setTimeout.bind(window);
    window.setTimeout = (fn, ms, ...rest) => (ms === 5000 ? timers.push(fn) : realTimeout(fn, ms, ...rest));
  }
  const realAdd = window.document.addEventListener.bind(window.document);
  window.document.addEventListener = (type, ...rest) => type === 'DOMContentLoaded' ? undefined : realAdd(type, ...rest);
  window.eval(SCRIPT);
  window.document.addEventListener = realAdd;
  window.__resizes = 0;
  window.addEventListener('resize', () => { window.__resizes += 1; });
  window.eval('_fazWatchBannerElement()');
  // The order _fazInitOperations() applies them in.
  if (dnsmpi) window.eval('_fazApplyDnsmpiOptOut()');
  if (gpc) window.eval('_fazApplyGpcOptOut()');
  window.eval('_fazUnblockServerSide()');
  return window;
}

const get = (w, k) => w.fazcookie._fazConsentStore.get(k);
const $ = (w, s) => w.document.querySelector(s);
const click = (w, service) => $(w, `[data-faz-accept-service="${service}"]`).click();
const feedHidden = (w) => $(w, '.cff-wrapper').classList.contains('faz-hidden');
const feedPlaceholder = (w) => !!$(w, `.faz-social-placeholder[data-faz-service="${FEED}"]`);
const cssLive = (w) => $(w, '#cff-css').getAttribute('href') === CSS;
const pixelHeld = (w) => !!$(w, 'script[type="text/plain"][src*="fbevents"]');
const settle = (w, type = 'load') => $(w, '#cff-css').dispatchEvent(new w.Event(type));
const cookieValue = (w) => {
  const part = w.document.cookie.split('; ').find((c) => c.startsWith('fazcookie-consent='));
  return part ? part.substring('fazcookie-consent='.length) : '';
};
const cookieText = (w) => decodeURIComponent(cookieValue(w));

console.log('Custom Facebook Feed consent (jsdom)');

{
  const w = load();
  check('no consent: the feed stays behind its placeholder', feedHidden(w) && feedPlaceholder(w));
  check('no consent: its images are not requested', !$(w, '#avatar').getAttribute('src'));
  w.eval(`$img=document.createElement('img');$img.src='${AVATAR}'`);
  check('no consent: nor when a script sets img.src', !w.eval("$img.getAttribute('src')"));
}

{
  const w = load();
  w.eval("_fazAcceptCookies('all', true)");
  check('Accept All: the stylesheet is released', cssLive(w));
  check('Accept All: the feed waits for it to load', feedHidden(w) && feedPlaceholder(w));
  settle(w);
  check('Accept All: then it is shown and the placeholder goes', !feedHidden(w) && !feedPlaceholder(w));
  check('Accept All: its images are back', $(w, '#avatar').getAttribute('src') === AVATAR);
  check('Accept All: the feed script is told to measure again', w.__resizes === 1);
  w.eval('_fazUnblockServerSide()');
  check('Accept All: a second pass does nothing more', w.__resizes === 1);
}

{
  const w = load();
  w.eval("_fazAcceptCookies('all', true)");
  settle(w, 'error');
  check('a stylesheet that fails to load does not hide the feed for ever', !feedHidden(w));
}

{
  const timers = [];
  const w = load({ timers });
  w.eval("_fazAcceptCookies('all', true)");
  check('a stylesheet that never answers: the feed waits', feedHidden(w) && timers.length === 1);
  timers.forEach((fire) => fire());
  check('and is shown when five seconds are over', !feedHidden(w) && !feedPlaceholder(w));
}

{
  // Whitelisting `cff-css` alone: the page prints the stylesheet live.
  const live = parkedPage().replace('data-faz-category="marketing" rel="stylesheet"', 'rel="stylesheet"').replace('data-faz-href=', 'href=');
  const w = load({ body: live });
  check('a stylesheet printed live is not loaded yet in this page', cssLive(w) && !$(w, '#cff-css').sheet);
  w.eval("_fazAcceptCookies('all', true)");
  check('accepting before it has loaded: the feed waits for it too', feedHidden(w) && feedPlaceholder(w));
  settle(w);
  check('and is shown when it has', !feedHidden(w) && !feedPlaceholder(w));
  const w2 = load({ body: live });
  Object.defineProperty($(w2, '#cff-css'), 'sheet', { value: {} });
  w2.eval("_fazAcceptCookies('all', true)");
  check('one that has loaded already is not waited for', !feedHidden(w2));
}

{
  // Two rules file the feed's two files under two categories.
  const w = load({ feedCategory: 'analytics', body: parkedPage('analytics')
    .replace('<div class="faz-placeholder faz-social-placeholder" data-faz-category="marketing"', '<div class="faz-placeholder faz-social-placeholder" data-faz-category="analytics"')
    .replace('data-faz-accept="marketing"', 'data-faz-accept="analytics"')
    .replace('faz-hidden" data-faz-category="marketing" data-faz-service="custom-facebook-feed"', 'faz-hidden" data-faz-category="analytics" data-faz-service="custom-facebook-feed"')
    + `<script data-faz-category="marketing" type="text/plain" id="cffscripts-js" src="${JS}"></script>` });
  w.eval("window._fazAcceptCategory('analytics')");
  settle(w);
  check('the script is still held under another category: the feed stays hidden', cssLive(w) && feedHidden(w) && feedPlaceholder(w));
  check('and its button now asks for that category', $(w, `[data-faz-accept-service="${FEED}"]`).getAttribute('data-faz-accept') === 'marketing');
  click(w, FEED);
  check('the click opens the feed', get(w, 'marketing') === 'yes' && !feedHidden(w) && !feedPlaceholder(w));
}

{
  const w = load({ body: parkedPage('analytics') });
  w.eval("window._fazAcceptCategory('marketing')");
  check('stylesheet held under another category: still parked', !cssLive(w));
  check('and the feed stays behind its placeholder', feedHidden(w) && feedPlaceholder(w));
}

{
  const w = load();
  w.eval("window._fazAcceptCategory('marketing')");
  settle(w);
  check('a link in a post to a service of a denied category does not hold the feed', !feedHidden(w));
}

for (const perService of [false, true]) {
  const name = `GPC, per-service ${perService ? 'on' : 'off'}`;
  const w = load({ gpc: true, perService });
  check(`${name}: blocked`, feedHidden(w) && feedPlaceholder(w));
  w.eval("_fazAcceptCookies('all', true)");
  check(`${name}: Accept All does not open it`, feedHidden(w) && !cssLive(w) && get(w, 'marketing') === 'no');

  click(w, FEED);
  check(`${name}: the click grants the service`, get(w, `svc.${FEED}`) === 'yes');
  check(`${name}: and marks it as an exception`, get(w, `gpcx.${FEED}`) === '1');
  check(`${name}: the category stays denied`, get(w, 'marketing') === 'no');
  check(`${name}: the stylesheet is released`, cssLive(w));
  settle(w);
  check(`${name}: the feed is shown with its images`, !feedHidden(w) && $(w, '#avatar').getAttribute('src') === AVATAR);
  check(`${name}: the Meta Pixel stays blocked`, pixelHeld(w));
  check(`${name}: another marketing embed stays blocked`, $(w, '#video').classList.contains('faz-hidden'));
  const assign = (src) => w.eval(`(function(){var i=document.createElement('img');i.src='${src}';return i.getAttribute('src');})()`);
  check(`${name}: a script that sets img.src gets the feed's image`, assign(AVATAR) === AVATAR);
  check(`${name}: but not one of a provider still denied`, assign('https://www.youtube.com/embed/x.jpg') !== 'https://www.youtube.com/embed/x.jpg');
  check(`${name}: an fbcdn image added later loads`, w.eval(`_fazShouldBlockProvider('${AVATAR}')`) === false);
  check(`${name}: a pixel added later does not`, w.eval("_fazShouldBlockProvider('https://connect.facebook.net/en_US/fbevents.js')") === true);

  const saved = cookieValue(w);
  const w2 = load({ gpc: true, perService, cookie: saved });
  settle(w2);
  check(`${name}: still open after a reload`, !feedHidden(w2) && cssLive(w2) && get(w2, 'marketing') === 'no');
  w2.eval("_fazAcceptCookies('all', true)");
  check(`${name}: a later Accept All does not revoke it`, get(w2, `svc.${FEED}`) === 'yes' && get(w2, 'marketing') === 'no');

  const w3 = load({ gpc: true, perService, cookie: saved });
  check(`${name}: the grant counts as something a Reject withdraws`, w3.eval('_fazGetServiceConsentSnapshot()')[FEED] === 'yes');
  w3.eval("_fazAcceptCookies('reject')");
  check(`${name}: Reject removes it`, get(w3, `svc.${FEED}`) !== 'yes' && get(w3, `gpcx.${FEED}`) !== '1' && !cookieText(w3).includes(FEED));
  const w4 = load({ gpc: true, perService, cookie: cookieValue(w3) });
  check(`${name}: and the next page is blocked again`, feedHidden(w4) && !cssLive(w4));

  const w5 = load({ gpc: true, perService, dnsmpi: true });
  click(w5, FEED);
  check(`${name}: a Do Not Sell request wins over the click`, get(w5, `svc.${FEED}`) !== 'yes' && feedHidden(w5) && !cssLive(w5));
  const w6 = load({ gpc: true, perService, dnsmpi: true, cookie: saved });
  check(`${name}: and over an exception granted before it`, get(w6, `svc.${FEED}`) !== 'yes' && feedHidden(w6));

  const w7 = load({ gpc: true, perService, cookie: encodeURIComponent(decodeURIComponent(saved).replace(`,gpcx.${FEED}:1`, '')) });
  check(`${name}: a grant without its marker opens nothing`, feedHidden(w7) && !cssLive(w7));

  const w8 = load({ gpc: true, perService });
  click(w8, 'google-maps');
  check(`${name}: an embed GPC does not bind opens as usual`, !$(w8, '#map').classList.contains('faz-hidden'));
}

{
  const w = load({ gpc: true });
  click(w, 'youtube');
  check('per-service off: the same holds for any other embed', !$(w, '#video').classList.contains('faz-hidden') && feedHidden(w));
  const w2 = load({ gpc: true });
  click(w2, 'google-maps');
  check('per-service off: outside sale/share the click still accepts the category', get(w2, 'functional') === 'yes' && !cookieText(w2).includes('svc.'));
}

{
  const w = load();
  click(w, FEED);
  settle(w);
  check('per-service off, no GPC: the click accepts the category, as before', get(w, 'marketing') === 'yes' && !cookieText(w).includes('svc.') && !feedHidden(w));
}

{
  const w = load({ gpc: true });
  w.eval(`window._fazAcceptService('${FEED}', 'marketing')`);
  check('per-service off: the public API still grants nothing on its own', get(w, `svc.${FEED}`) === undefined && !cookieText(w).includes(FEED));
  const w2 = load({ cookie: encodeURIComponent('consentid:abc,consent:no,action:yes,necessary:yes,functional:no,analytics:no,marketing:no,rev:1,svc.youtube:yes') });
  check('per-service off: a leftover svc.* choice is still ignored', get(w2, 'svc.youtube') === undefined && $(w2, '#video').classList.contains('faz-hidden'));
  const w3 = load({ cookie: encodeURIComponent(`consentid:abc,consent:no,action:yes,necessary:yes,functional:no,analytics:no,marketing:no,rev:1,svc.${FEED}:yes,gpcx.${FEED}:1`) });
  check('per-service off: an exception does not outlive the signal', get(w3, `svc.${FEED}`) === undefined && feedHidden(w3) && !cookieText(w3).includes('gpcx.'));
}

{
  const w = load({ gpc: true, ageGate: true, body: parkedPage() + '<div data-faz-tag="notice-buttons"></div>' });
  w.eval('_fazRenderAgeConfirmations()');
  click(w, FEED);
  check('per-service off: the age gate holds the click', get(w, `svc.${FEED}`) !== 'yes');
  w.eval("var b=document.querySelector('.faz-age-confirm-cb');b.checked=true;b.dispatchEvent(new Event('change'))");
  check('per-service off: ticking the age box replays it as the visitor\'s click', get(w, `svc.${FEED}`) === 'yes' && get(w, `gpcx.${FEED}`) === '1');
}

{
  // Instagram Feed's script and images are patterns of the `instagram`
  // service: a grant for the feed alone would show it empty.
  const SBI = 'smash-balloon-instagram';
  const body = `
  <div class="faz-placeholder faz-social-placeholder" data-faz-category="marketing" data-faz-service="${SBI}">
    <button type="button" data-faz-accept="marketing" data-faz-accept-service="${SBI}" data-faz-accept-key="test-response-key">Accept cookies</button>
  </div>
  <div id="sb_instagram" class="faz-hidden" data-faz-category="marketing" data-faz-service="${SBI}"></div>`;
  const closed = (w) => $(w, '#sb_instagram').classList.contains('faz-hidden');
  const entry = { re: 'sb_instagram_scripts', categories: ['marketing'], service: SBI };
  const w = load({ gpc: true, body, extraProviders: [entry] });
  click(w, SBI);
  check('per-service off, GPC: Instagram Feed is not opened without its script', closed(w) && get(w, `svc.${SBI}`) === undefined);
  const w2 = load({ body, extraProviders: [entry] });
  click(w2, SBI);
  check('per-service off, no GPC: its button accepts the category, as before', !closed(w2) && get(w2, 'marketing') === 'yes');
}

{
  // Posts the feed's script adds later (Load more) and its lightbox.
  const post = (id) => `<img id="${id}" src="${AVATAR}">`;
  const w = load({ body: `<div class="cff-wrapper faz-skip"><div id="cff"></div></div><div class="cff-wrapper" id="other"></div><p id="page"></p><div id="cff-lightbox-wrapper"></div>` });
  const park = (sel, id) => {
    $(w, sel).insertAdjacentHTML('beforeend', post(id));
    w.eval(`_fazParkResourceElementIfBlocked(document.getElementById('${id}'))`);
    return !$(w, `#${id}`).getAttribute('src');
  };
  check('an exempt feed: images added later are left alone', !park('#cff', 'late'));
  check('an exempt feed: and in its lightbox, which stands outside it', !park('#cff-lightbox-wrapper', 'zoom'));
  $(w, '#cff').insertAdjacentHTML('beforeend', '<iframe id="clip" src="https://www.youtube.com/embed/abc"></iframe>');
  w.eval("_fazParkResourceElementIfBlocked(document.getElementById('clip'))");
  check('an exempt feed: another provider in it is still held, as on the server', !$(w, '#clip').getAttribute('src'));
  check('a feed that is not exempt, next to it: still held', park('#other', 'late-other'));
  check('the rest of the page: still held', park('#page', 'late-page'));
  // An image a script builds first and puts in the feed afterwards is judged
  // while it is nowhere, so it is judged again where it lands.
  const build = async (sel, id, { url = AVATAR, prop = 'src', wrap = false, first = '' } = {}) => {
    const img = w.document.createElement('img');
    img.id = id;
    if (first) img[prop] = first;
    img[prop] = url;
    const heldAtFirst = img.getAttribute(prop) !== url;
    const node = wrap ? w.document.createElement('div') : img;
    if (wrap) node.appendChild(img);
    $(w, sel).appendChild(node);
    await new Promise((done) => setTimeout(done, 20));
    return { heldAtFirst, live: img.getAttribute(prop) === url, parked: img.hasAttribute(`data-faz-${prop}`) };
  };
  const built = await build('#cff', 'built');
  check('an exempt feed: an image built outside it is released on arrival', built.heldAtFirst && built.live && !built.parked);
  const wrapped = await build('#cff', 'built-in-a-post', { wrap: true });
  check('an exempt feed: also inside a new post', wrapped.heldAtFirst && wrapped.live && !wrapped.parked);
  const set = await build('#cff', 'built-srcset', { prop: 'srcset', url: `${AVATAR} 2x` });
  check('an exempt feed: and its srcset', set.heldAtFirst && set.live && !set.parked);
  const zoomed = await build('#cff-lightbox-wrapper', 'built-zoom');
  check('an exempt feed: and in the lightbox', zoomed.heldAtFirst && zoomed.live);
  const badge = await build('#cff', 'built-other', { url: 'https://px.ads.linkedin.com/collect' });
  check('an exempt feed: an image of another provider stays held', !badge.live && badge.parked);
  const lazy = { first: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' };
  const swapped = await build('#cff', 'built-lazy', lazy);
  check('an exempt feed: an image that starts from an inline picture is released too', swapped.heldAtFirst && swapped.live && !swapped.parked);
  const lazyBadge = await build('#cff', 'built-lazy-other', { ...lazy, url: 'https://px.ads.linkedin.com/collect' });
  check('an exempt feed: and of another provider it keeps its parked address', !lazyBadge.live && lazyBadge.parked);
  // An address given after the parked one replaces it, whichever way it is set.
  const swap = async (prop, next, how = 'property') => {
    const img = w.document.createElement('img');
    const old = prop === 'srcset' ? `${AVATAR} 2x` : AVATAR;
    const set = (v) => { if (how === 'property') img[prop] = v; else if (how === 'setAttribute') img.setAttribute(prop, v); else img.setAttributeNS(null, prop, v); };
    set(old);
    const heldAtFirst = img.getAttribute(`data-faz-${prop}`) === old;
    set(next);
    $(w, '#cff').appendChild(img);
    await new Promise((done) => setTimeout(done, 20));
    return { heldAtFirst, now: img.getAttribute(prop), old, parked: img.hasAttribute(`data-faz-${prop}`) || img.hasAttribute(`data-faz-${prop}-category`) };
  };
  for (const how of ['property', 'setAttribute', 'setAttributeNS']) {
    for (const [prop, next] of [['src', '/new.jpg'], ['srcset', '/new.jpg 2x']]) {
      const r = await swap(prop, next, how);
      check(`an exempt feed: ${prop} replaced through ${how} keeps the new address`, r.heldAtFirst && r.now === next && !r.parked);
    }
  }
  const standIn = await swap('src', lazy.first);
  check('an exempt feed: an inline stand-in is no replacement, the parked image comes back', standIn.heldAtFirst && standIn.now === AVATAR);
  const elsewhere = await build('#page', 'built-page');
  check('the rest of the page: an image built the same way stays held', !elsewhere.live && elsewhere.parked);
  const other = await build('#other', 'built-other-feed');
  check('a feed that is not exempt: it stays held', !other.live && other.parked);
  const w2 = load({ body: `<div class="cff-wrapper"><div id="cff"></div></div><div id="cff-lightbox-wrapper"></div>` });
  w2.document.querySelector('#cff-lightbox-wrapper').insertAdjacentHTML('beforeend', post('zoom'));
  w2.eval("_fazParkResourceElementIfBlocked(document.getElementById('zoom'))");
  check('no exempt feed: the lightbox is held too', !$(w2, '#zoom').getAttribute('src'));
}

{
  // Instagram serves part of its photos from the same CDN. The server cases are
  // in tests/unit/test-custom-facebook-feed-php.php and have to agree.
  const FB = 'https://scontent-mxp1-1.xx.fbcdn.net/v/t39.30808-6/fb.jpg?oh=1';
  const IG = {
    'the instagram host': 'https://instagram.fmxp5-1.fna.fbcdn.net/v/t51.82787-15/ig.jpg?stp=dst&oh=1',
    'its z-p3 form': 'https://z-p3-instagram.fmxp5-1.fna.fbcdn.net/v/t39.30808-6/ig.jpg?oh=1',
    'the shared host, a photo': 'https://scontent-mxp1-1.xx.fbcdn.net/v/t51.2885-15/ig.jpg?oh=1',
    'the shared host, an avatar': 'https://scontent.fmxp5-1.fna.fbcdn.net/v/t51.82787-19/ig.jpg?oh=1',
  };
  const rule = (re, cat, service) => ({ re, categories: [cat], ...(service ? { service } : {}) });
  const consent = (marketing, extra = '') => encodeURIComponent(`consentid:abc,consent:${marketing},action:yes,necessary:yes,functional:no,analytics:no,marketing:${marketing},rev:1${extra}`);
  const visit = ({ cookie = '', perService = true, whitelist = [], rules = [rule('cdninstagram.com', 'marketing', 'instagram')] } = {}) => {
    const w = load({ body: '<p id="page"></p>', cookie, perService, extraProviders: rules });
    w._fazConfig._userWhitelist = whitelist;
    return w;
  };
  // Every way an image reaches the page after it was served.
  const live = (w, url) => {
    const el = (tag) => w.document.createElement(tag);
    const built = el('img');
    built.src = url;
    const set = el('img');
    set.srcset = `${url} 2x`;
    const attr = el('img');
    attr.setAttribute('src', url);
    $(w, '#page').innerHTML = `<img src="${url.replace(/&/g, '&amp;')}">`;
    w.eval("_fazParkResourceElementIfBlocked(document.querySelector('#page img'))");
    const css = w.eval('_fazNeutralizeCssUrls')(`.x{background:url("${url}")}`);
    return {
      src: built.getAttribute('src') === url,
      srcset: set.getAttribute('srcset') === `${url} 2x`,
      setAttribute: attr.getAttribute('src') === url,
      parsed: $(w, '#page img').getAttribute('src') === url,
      css: css.includes(url),
    };
  };
  const all = (w, url) => Object.values(live(w, url)).every(Boolean);
  const none = (w, url) => !Object.values(live(w, url)).some(Boolean);
  const igYes = consent('no', ',svc.instagram:yes,svc.smash-balloon-instagram:yes');
  const fbYes = consent('no', `,svc.${FEED}:yes`);
  for (const [what, url] of Object.entries(IG)) {
    check(`${what}: held before any choice`, none(visit(), url));
    check(`${what}: a yes to Instagram opens it`, all(visit({ cookie: igYes }), url));
    check(`${what}: a yes to the Facebook feed does not`, none(visit({ cookie: fbYes }), url));
    check(`${what}: marketing accepted and the Facebook feed refused: shown`, all(visit({ cookie: consent('yes', `,svc.${FEED}:no`) }), url));
    check(`${what}: marketing accepted and Instagram refused: held`, none(visit({ cookie: consent('yes', ',svc.instagram:no') }), url));
    check(`${what}: per-service consent off, the category decides`, all(visit({ perService: false, cookie: consent('yes') }), url) && none(visit({ perService: false, cookie: consent('no') }), url));
    for (const entry of ['cdninstagram.com', 'cdninstagram.com/']) {
      check(`${what}: exempt with ${entry} on the whitelist`, all(visit({ perService: false, whitelist: [entry, 'instagram-feed'] }), url));
    }
  }
  check('a Facebook photo: held before any choice', none(visit(), FB));
  check('a Facebook photo: a yes to Instagram does not open it', none(visit({ cookie: igYes }), FB));
  check('a Facebook photo: a yes to its own feed does', all(visit({ cookie: fbYes }), FB));
  check('a Facebook photo: held once its feed is refused', none(visit({ cookie: consent('yes', `,svc.${FEED}:no`) }), FB));
  check('a Facebook photo: not exempt with cdninstagram.com on the whitelist', none(visit({ perService: false, whitelist: ['cdninstagram.com', 'cdninstagram.com/'] }), FB));
  check('the host itself on the whitelist exempts both', all(visit({ whitelist: ['fbcdn.net/'] }), IG['the instagram host']) && all(visit({ whitelist: ['fbcdn.net/'] }), FB));
  for (const url of ['https://notinstagram.fmxp5-1.fna.fbcdn.net/v/x.jpg', 'https://scontent.xx.fbcdn.net/v/x.jpg?u=instagram.a.fbcdn.net&t=/t51.2885-15/', 'https://scontent.instagram.fbcdn.net/v/x.jpg']) {
    check(`not taken for Instagram: ${url}`, none(visit({ cookie: igYes }), url));
  }
  // The server sends the second entry along with an administrator's rule on
  // `fbcdn.net/`: see follow_facebook_feed_rule().
  const ruled = [rule('cdninstagram.com', 'marketing', 'instagram'), rule('fbcdn.cdninstagram.com/', 'functional')];
  check('a rule of the administrator on the host still covers it', none(visit({ perService: false, cookie: consent('yes'), rules: ruled }), IG['the instagram host']));
  check('and nothing on cdninstagram.com', all(visit({ perService: false, cookie: consent('yes'), rules: ruled }), 'https://scontent.cdninstagram.com/v/t51.2885-15/ig.jpg'));
}

{
  // The same on any page, once consent hands the parked images back.
  const w = load({ body: '<p id="page"></p>' });
  const make = (values) => {
    const img = w.document.createElement('img');
    values.forEach((v) => { img.src = v; });
    $(w, '#page').appendChild(img);
    return img;
  };
  const kept = make([AVATAR]);
  const replaced = make([AVATAR, '/new.jpg']);
  const standIn = make([AVATAR, 'data:image/gif;base64,R0lGODlhAQABAAAAACw=']);
  w.eval("_fazAcceptCookies('all')");
  w.eval('_fazUnblockServerSide()');
  check('on consent: a parked image comes back', kept.getAttribute('src') === AVATAR);
  check('on consent: one whose address was replaced keeps the new one', replaced.getAttribute('src') === '/new.jpg');
  check('on consent: one waiting behind an inline stand-in comes back', standIn.getAttribute('src') === AVATAR);
}

console.log(`\n${failed === 0 ? '\x1b[32m' : '\x1b[31m'}${passed} passed, ${failed} failed\x1b[0m`);
process.exit(failed === 0 ? 0 : 1);
