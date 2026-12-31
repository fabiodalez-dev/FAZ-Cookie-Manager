/**
 * Maps of Avada versions without the awbGoogleMaps queue draw after consent.
 *
 * Their released script waits for the page's load event. When the visitor
 * accepts, that event has already fired, so the map stayed empty until a
 * reload. _fazInitConsentedAvadaMaps() calls the map's own function instead.
 *
 * Run: node tests/unit/js/avada-map-consent.test.mjs
 */
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const SCRIPT_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '../../../frontend/js/script.js');
const code = readFileSync(SCRIPT_PATH, 'utf8');
let passed = 0;
let failed = 0;
function eq(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) passed += 1; else failed += 1;
  console.log(`  ${ok ? '\x1b[32mPASS' : '\x1b[31mFAIL'}\x1b[0m ${label}`);
  if (!ok) console.log(`       expected: ${JSON.stringify(expected)}\n       actual:   ${JSON.stringify(actual)}`);
}

const ID = 'fusion_map_1';
const HELD = 'type="text/plain" data-faz-category="functional" data-faz-service="google-maps"';
// What the server prints before consent for an Avada 7.11 map.
const MARKUP = `
  <script ${HELD} id="google-maps-api-js" src="https://maps.googleapis.com/maps/api/js?callback=awbMapInit"></script>
  <script ${HELD} id="google-maps-infobox-js" src="https://shop.example/infobox_packed.js"></script>
  <script ${HELD} id="map-code">
    function fusion_run_map_${ID}() { jQuery('#${ID}').fusion_maps({}); }
    google.maps.event.addDomListener(window, 'load', fusion_run_map_${ID});
  </script>
  <div class="faz-placeholder faz-social-placeholder" data-faz-category="functional" data-faz-service="google-maps"></div>
  <div class="shortcode-map fusion-google-map faz-hidden" id="${ID}" data-faz-category="functional" data-faz-service="google-maps"></div>`;

async function open({ queue = false, plugin = true } = {}) {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>${MARKUP}</body></html>`, { runScripts: 'dangerously', url: 'https://shop.example/' });
  const { window } = dom;
  await new Promise((done) => (window.document.readyState === 'complete' ? done() : window.addEventListener('load', done)));
  window._fazConfig = {
    _block: '1', _services: [], _userWhitelist: [], _perServiceConsent: false, _perCookieConsent: false, i18n: {},
    _categories: [{ slug: 'necessary', isNecessary: true }, { slug: 'functional', isNecessary: false }],
    _providersToBlock: [{ re: 'maps.googleapis.com', categories: ['functional'], fullPath: false }],
  };
  window.fazcookie = { _fazGetFromStore: () => undefined };
  const drawn = [];
  const data = new Map();
  // The part of jQuery and of Avada's plugin that matters: drawn once per map.
  window.jQuery = Object.assign((selector) => ({ fusion_maps: () => {
    const map = window.document.querySelector(selector);
    if (!data.has(map)) { data.set(map, true); drawn.push(map.className.includes('faz-hidden') ? 'hidden' : 'visible'); }
  } }), { data: (map) => data.get(map), fn: plugin ? { fusion_maps: () => {} } : {} });
  if (queue) window.awbGoogleMaps = { loaded: true, queue: [] };
  window.console.error = () => {};
  window.eval(code);
  return { window, drawn, data };
}
/** Accept, then answer the two downloads in the order the page asks for them. */
function accept({ window }) {
  window.fazcookie._fazConsentStore.set('functional', 'yes');
  window.fazcookie._fazConsentStore.set('consent', 'yes');
  window.eval('_fazUnblockServerSide()');
}
function arrive({ window }, id) {
  if (id === 'google-maps-api-js') {
    window.google = { maps: { Map: function () {}, event: { addDomListener: (target, name, fn) => target.addEventListener(name, fn) } } };
  }
  window.document.getElementById(id).dispatchEvent(new window.Event('load'));
}

{
  const page = await open();
  page.window.eval('_fazUnblockServerSide()');
  eq('before consent nothing is drawn', page.drawn, []);
  eq('and the notice stays', !!page.window.document.querySelector('.faz-social-placeholder'), true);
  accept(page);
  eq('Google has not answered yet: nothing is drawn', page.drawn, []);
  arrive(page, 'google-maps-api-js');
  eq('the info-box library comes before the map', page.drawn, []);
  arrive(page, 'google-maps-infobox-js');
  eq('then the map is drawn once, visible', page.drawn, ['visible']);
  page.window.eval('_fazUnblockServerSide()');
  page.window.dispatchEvent(new page.window.Event('load'));
  eq('later passes and a late load event do not draw it again', page.drawn, ['visible']);
  eq('the notice is gone', !!page.window.document.querySelector('.faz-social-placeholder'), false);
  page.window.close();
}
{
  const page = await open({ queue: true });
  accept(page); arrive(page, 'google-maps-api-js'); arrive(page, 'google-maps-infobox-js');
  eq('with the queue Avada draws, not us', page.drawn, []);
  page.window.close();
}
{
  const page = await open();
  Object.defineProperty(page.window.document, 'readyState', { configurable: true, value: 'interactive' });
  accept(page); arrive(page, 'google-maps-api-js'); arrive(page, 'google-maps-infobox-js');
  eq('accepted before the page has loaded: left to the load event', page.drawn, []);
  page.window.dispatchEvent(new page.window.Event('load'));
  eq('which draws it', page.drawn, ['visible']);
  page.window.close();
}
{
  // The first of two maps fails, as with a broken address list.
  const page = await open();
  const { document } = page.window;
  const second = document.createElement('div');
  second.id = 'fusion_map_2';
  second.className = 'fusion-google-map';
  document.body.appendChild(second);
  page.window.fusion_run_map_fusion_map_2 = () => page.window.jQuery('#fusion_map_2').fusion_maps({});
  accept(page); arrive(page, 'google-maps-api-js');
  page.window.eval(`Object.defineProperty(window, 'fusion_run_map_${ID}', { value: function () { throw new Error('map code failed'); } })`);
  document.getElementById('map-code').textContent = 'window.mapCodeRead = 1;';
  arrive(page, 'google-maps-infobox-js');
  eq('a map that fails does not stop the next one', [page.window.mapCodeRead, page.data.has(second)], [1, true]);
  page.window.close();
}
{
  const page = await open({ plugin: false });
  accept(page); arrive(page, 'google-maps-api-js'); arrive(page, 'google-maps-infobox-js');
  eq('without Avada\'s map plugin nothing is called', page.drawn, []);
  page.window.close();
}
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
