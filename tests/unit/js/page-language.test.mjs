/**
 * "Follow the page language" (#424): with _languageDetection = 'page' the
 * client-side pass matches the page's <html lang> against the selected
 * languages instead of navigator.languages.
 *
 * Evaluates the real resolver functions from frontend/js/script.js.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const source = readFileSync(new URL('../../../frontend/js/script.js', import.meta.url), 'utf8');
const start = source.indexOf('function _fazResolveBrowserLanguage(');
const end = source.indexOf('async function _fazFetchBannerForLanguage(');
if (start < 0 || end < 0 || end < start) {
  throw new Error('Could not locate the language resolvers in script.js.');
}
const resolvers = source.slice(start, end);

let passed = 0;
function run({ htmlLang, xmlLang, browser, mode, available = ['en', 'de', 'it', 'pt-br'], map = { 'pt-pt': 'pt' } }) {
  const attrs = (htmlLang !== undefined ? ` lang="${htmlLang}"` : '') + (xmlLang !== undefined ? ` xml:lang="${xmlLang}"` : '');
  const dom = new JSDOM(`<!doctype html><html${attrs}><head></head><body></body></html>`, { runScripts: 'outside-only' });
  const { window } = dom;
  Object.defineProperty(window.navigator, 'languages', { value: browser, configurable: true });
  window.eval(`var _fazStore = { _languageDetection: ${JSON.stringify(mode)}, _defaultLanguage: 'en' };\n${resolvers}\nwindow.__resolve = _fazResolveClientLanguage;`);
  const result = window.__resolve(available, map);
  window.close();
  return result;
}

const cases = [
  ['page mode: German page, English browser → de', { htmlLang: 'de-DE', browser: ['en-US', 'en'], mode: 'page' }, 'de'],
  ['page mode: Italian page → it', { htmlLang: 'it-IT', browser: ['en-US'], mode: 'page' }, 'it'],
  ['page mode: English root page, German browser → en', { htmlLang: 'en-US', browser: ['de-DE'], mode: 'page' }, 'en'],
  ['page mode: exact regional form wins → pt-br', { htmlLang: 'pt-BR', browser: ['en'], mode: 'page' }, 'pt-br'],
  ['page mode: locale with underscore → de', { htmlLang: 'de_DE', browser: ['en'], mode: 'page' }, 'de'],
  ['page mode: xml:lang used when lang is missing', { xmlLang: 'it', browser: ['en'], mode: 'page' }, 'it'],
  ['page mode: unselected page language → default, regardless of browser language', { htmlLang: 'fr-FR', browser: ['de-DE'], mode: 'page' }, 'en'],
  ['page mode: no lang attribute → null', { browser: ['de-DE'], mode: 'page' }, null],
  // BCP 47 lookup (RFC 4647): ever shorter prefixes, a trailing singleton skipped.
  ['page mode: pt-BR-x-site → pt-br before pt', { htmlLang: 'pt-BR-x-site', browser: ['en'], mode: 'page', available: ['en', 'pt', 'pt-br'] }, 'pt-br'],
  ['page mode: exact pt-BR still wins over pt', { htmlLang: 'pt-BR', browser: ['en'], mode: 'page', available: ['en', 'pt', 'pt-br'] }, 'pt-br'],
  ['page mode: pt-PT-x-site → pt (no pt-pt selected)', { htmlLang: 'pt-PT-x-site', browser: ['en'], mode: 'page', available: ['en', 'pt', 'pt-br'] }, 'pt'],
  ['page mode: zh-Hans-CN → zh-hans', { htmlLang: 'zh-Hans-CN', browser: ['en'], mode: 'page', available: ['en', 'zh-hans', 'zh-hant'] }, 'zh-hans'],
  ['browser mode: pt-BR-u-nu-latn → pt-br', { htmlLang: 'en', browser: ['pt-BR-u-nu-latn'], mode: 'browser', available: ['en', 'pt', 'pt-br'] }, 'pt-br'],
  // Region-named Chinese tags through the map PHP ships in _languageMap.
  ['page mode: zh-CN → zh-hans through the language map', { htmlLang: 'zh-CN', browser: ['en'], mode: 'page', available: ['en', 'zh-hans', 'zh-hant'], map: { 'zh-cn': 'zh-hans', 'zh-tw': 'zh-hant' } }, 'zh-hans'],
  ['page mode: zh-TW → zh-hant through the language map', { htmlLang: 'zh-TW', browser: ['en'], mode: 'page', available: ['en', 'zh-hans', 'zh-hant'], map: { 'zh-cn': 'zh-hans', 'zh-tw': 'zh-hant' } }, 'zh-hant'],
  ['browser mode: German page, English browser → en', { htmlLang: 'de-DE', browser: ['en-US', 'en'], mode: 'browser' }, 'en'],
  ['no mode (older store) → browser', { htmlLang: 'de-DE', browser: ['it-IT'], mode: undefined }, 'it'],
];
for (const [label, input, expected] of cases) {
  assert.equal(run(input), expected, label);
  passed++;
  console.log(`  PASS ${label}`);
}

// Exercise the real startup and payload application on a visit where the
// notice is about to be shown: the template is localized before it mounts.
// (A stored decision mounts at once and localizes the hidden UI afterwards;
// page-language-init.test.mjs covers that through the whole script.)
const startup = source.slice(start, source.indexOf('function _fazRunDeadCookieCleanup()', end));
for (const [htmlLang, serverLanguage, expectedLanguage, plain] of [
  ['de-DE', 'en', 'de'],
  ['fr-FR', 'de', 'en'],
  ['de-DE', 'en', 'de', true],
]) {
  const dom = new JSDOM(`<!doctype html><html lang="${htmlLang}"><body>
    <template><div class="faz-hide"></div><a href="/${serverLanguage}/privacy">Privacy</a></template>
  </body></html>`, { runScripts: 'outside-only', url: 'https://example.test/' });
  const { window } = dom;
  const requests = [];
  window.fetch = async (url) => {
    requests.push(url);
    return {
      ok: true,
      json: async () => ({
        language: expectedLanguage,
        bannerSlug: 'test',
        activeLaw: 'gdpr',
        scopeFingerprint: 'test-scope',
        templateGeneration: 'current-ui',
        html: `<div class="faz-hide" data-faz-tag="notice"></div><a href="/${expectedLanguage}/privacy">Privacy</a>`,
      }),
    };
  };
  window.eval(`
    var _fazStore = {
      _languageDetection: 'page', _defaultLanguage: 'en', _browserDetect: true,
      _availableLanguages: ['en', 'de'], _language: ${JSON.stringify(serverLanguage)},
      _bannerEndpoint: ${JSON.stringify(plain ? '/?rest_route=/faz/v1/banner/&other=1' : '/faz/v1/banner/')}, _bannerSlug: 'test', _activeLaw: 'gdpr',
      _scopeFingerprint: 'test-scope', _bannerTemplateGeneration: 'current-ui'
    };
    var _fazRef = { _fazGetFromStore: function () { return ''; } };
    var _fazPreMountHold = false;
    var _fazPreMountWaiting = false;
    function _fazRegisterShortcodeTriggers() {}
    function _fazRegisterConsentTriggers() {}
    function _fazCurrentBannerSlug() { return _fazStore._bannerSlug; }
    function _fazCurrentLaw() { return _fazStore._activeLaw; }
    function _fazCurrentScopeFingerprint() { return _fazStore._scopeFingerprint; }
    function _fazFindBannerTemplate() { return document.querySelector('template'); }
    function _fazWriteBannerTemplate(template, html) { template.innerHTML = html; }
    function _fazInitOperations() {
      document.body.append(_fazFindBannerTemplate().content.cloneNode(true));
    }
    function _fazGetBanner() { return document.querySelector('.faz-hide'); }
    function _fazNoticeShownOnLoad() { return true; }
    function _fazScheduleBannerWatchdog() {}
    function _fazWhenBannerCssReady() {}
    function _fazRunDeadCookieCleanup() {}
    function _fazWatchBannerElement() {}
    function _fazScheduleAdblockGuard() {}
    function _fazScheduleDeadCookieCleanup() {}
    ${startup}
  `);
  try {
    await window._fazInit();
    if (plain) {
      const url = new URL(requests[0]);
      assert.equal(url.searchParams.get('rest_route'), '/faz/v1/banner/de');
      assert.equal(url.searchParams.get('other'), '1');
      assert.equal(url.searchParams.get('banner'), 'test');
      assert.equal(url.searchParams.get('template_generation'), 'current-ui');
    } else assert.deepEqual(requests, [`https://example.test/faz/v1/banner/${expectedLanguage}?banner=test&template_generation=current-ui`]);
    assert.ok(window.document.querySelector('.faz-hide'));
    assert.equal(window.document.querySelector('a').getAttribute('href'), `/${expectedLanguage}/privacy`);
    passed++;
  } finally {
    window.close();
  }
}
console.log(`page-language: ${passed} passed, 0 failed`);
