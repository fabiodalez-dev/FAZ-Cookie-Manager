/**
 * FAZ.confirm() (faz-admin.js), the plugin's own confirmation dialog: its
 * title and buttons come from the localized admin strings, a caller can name
 * the action on the confirm button, and it resolves true or false.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const source = readFileSync(new URL('../../../admin/assets/js/faz-admin.js', import.meta.url), 'utf8');

function load(i18n) {
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
  dom.window.fazConfig = { i18n };
  dom.window.wp = { apiFetch: () => Promise.resolve({}) };
  dom.window.eval(source);
  return dom.window;
}
const modal = (w) => w.document.querySelector('.faz-modal');
const buttons = (w) => Array.from(modal(w).querySelectorAll('.faz-modal-footer button')).map((b) => b.textContent);
let checks = 0;

{
  const w = load({ confirmTitle: 'Conferma', confirmOk: 'Conferma', confirmCancel: 'Annulla' });
  const answer = w.FAZ.confirm('Cancellare?');
  assert.equal(modal(w).querySelector('h3').textContent, 'Conferma', 'the title is localized'); checks++;
  assert.deepEqual(buttons(w), ['Annulla', 'Conferma'], 'so are both buttons'); checks++;
  assert.equal(modal(w).querySelector('.faz-modal-body').textContent, 'Cancellare?', 'the question is shown as text'); checks++;
  modal(w).querySelector('.faz-btn-danger').click();
  assert.equal(await answer, true, 'confirming resolves true'); checks++;
}
{
  const w = load({ confirmOk: 'Conferma', confirmCancel: 'Annulla' });
  const answer = w.FAZ.confirm('Svuotare?', { confirmLabel: 'Cancella statistiche' });
  assert.deepEqual(buttons(w), ['Annulla', 'Cancella statistiche'], 'a caller names the action on the confirm button'); checks++;
  modal(w).querySelector('.faz-btn-outline').click();
  assert.equal(await answer, false, 'cancelling resolves false'); checks++;
}
{
  const w = load({});
  w.FAZ.confirm('Sure?');
  assert.deepEqual(buttons(w), ['Cancel', 'Confirm'], 'English only when no translation is passed'); checks++;
}
console.log(`admin-confirm-dialog: ${checks} passed, 0 failed`);
