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
const end = source.indexOf('function _fazFetchBannerForLanguage(');
if (start < 0 || end < 0 || end < start) {
  throw new Error('Could not locate the language resolvers in script.js.');
}
const resolvers = source.slice(start, end);

let passed = 0;
function run({ htmlLang, xmlLang, browser, mode }) {
  const attrs = (htmlLang !== undefined ? ` lang="${htmlLang}"` : '') + (xmlLang !== undefined ? ` xml:lang="${xmlLang}"` : '');
  const dom = new JSDOM(`<!doctype html><html${attrs}><head></head><body></body></html>`, { runScripts: 'outside-only' });
  const { window } = dom;
  Object.defineProperty(window.navigator, 'languages', { value: browser, configurable: true });
  window.eval(`var _fazStore = { _languageDetection: ${JSON.stringify(mode)} };\n${resolvers}\nwindow.__resolve = _fazResolveClientLanguage;`);
  const result = window.__resolve(['en', 'de', 'it', 'pt-br'], { 'pt-pt': 'pt' });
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
  ['page mode: unselected page language → null (server language kept, browser not consulted)', { htmlLang: 'fr-FR', browser: ['de-DE'], mode: 'page' }, null],
  ['page mode: no lang attribute → null', { browser: ['de-DE'], mode: 'page' }, null],
  ['browser mode: German page, English browser → en', { htmlLang: 'de-DE', browser: ['en-US', 'en'], mode: 'browser' }, 'en'],
  ['no mode (older store) → browser', { htmlLang: 'de-DE', browser: ['it-IT'], mode: undefined }, 'it'],
];
for (const [label, input, expected] of cases) {
  assert.equal(run(input), expected, label);
  passed++;
  console.log(`  PASS ${label}`);
}
console.log(`page-language: ${passed} passed, 0 failed`);
