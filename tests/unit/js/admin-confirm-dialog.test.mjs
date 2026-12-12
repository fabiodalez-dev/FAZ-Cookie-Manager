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
// Accessibility: a named dialog, focus moved in (on Cancel), Tab kept in,
// Escape answers no, focus returned to the opener.
{
  const w = load({ confirmTitle: 'Conferma', confirmOk: 'Conferma', confirmCancel: 'Annulla', close: 'Chiudi' });
  const opener = w.document.createElement('button');
  opener.textContent = 'Cancella statistiche';
  w.document.body.appendChild(opener);
  opener.focus();
  const answer = w.FAZ.confirm('Cancellare?', { confirmLabel: 'Cancella statistiche' });
  const dialog = modal(w);
  assert.equal(dialog.getAttribute('role'), 'dialog', 'the modal is a dialog'); checks++;
  assert.equal(dialog.getAttribute('aria-modal'), 'true', 'a modal one'); checks++;
  assert.equal(w.document.getElementById(dialog.getAttribute('aria-labelledby')).textContent, 'Conferma', 'named by its title'); checks++;
  assert.equal(dialog.querySelector('.faz-modal-close').getAttribute('aria-label'), 'Chiudi', 'the close button has a translated name'); checks++;
  const cancel = dialog.querySelector('.faz-btn-outline');
  const ok = dialog.querySelector('.faz-btn-danger');
  assert.equal(w.document.activeElement, cancel, 'focus moves to Cancel, the safe answer, not left on the opener'); checks++;
  const tab = (shiftKey) => {
    const e = new w.KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
    w.document.activeElement.dispatchEvent(e);
    return e.defaultPrevented;
  };
  // An inert control after the last button is not a stop for Tab.
  const inert = w.document.createElement('button');
  inert.setAttribute('inert', '');
  inert.textContent = 'Inert';
  dialog.appendChild(inert);
  ok.focus();
  assert.equal(tab(false), true, 'Tab on the last control is kept in the dialog'); checks++;
  assert.equal(w.document.activeElement, dialog.querySelector('.faz-modal-close'), '… and wraps to the first'); checks++;
  assert.equal(tab(true), true, 'Shift+Tab on the first control is kept in too'); checks++;
  assert.equal(w.document.activeElement, ok, '… and wraps to the last'); checks++;
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(await answer, false, 'Escape answers no'); checks++;
  assert.equal(w.document.activeElement, opener, 'and focus returns to the button that opened it'); checks++;
}
// FAZ.modal() without initialFocus (the cookie and banner editors): focus
// goes to the first control of the body, else the first footer button,
// else the close button.
{
  const w = load({});
  const opener = w.document.createElement('button');
  w.document.body.appendChild(opener);
  const cases = [
    ['a control in the body', () => {
      const body = w.document.createElement('div');
      body.innerHTML = '<p>Text</p><input id="first-field"><button type="button">Later</button>';
      const footer = w.document.createElement('div');
      footer.innerHTML = '<button type="button">Footer</button>';
      return { body, footer, expect: (d) => d.querySelector('#first-field') };
    }],
    ['only a footer button', () => {
      const footer = w.document.createElement('div');
      footer.innerHTML = '<button type="button" disabled>Off</button><button type="button" id="footer-on">On</button>';
      return { body: 'Just text', footer, expect: (d) => d.querySelector('#footer-on') };
    }],
    ['only the close button', () => ({ body: 'Just text', footer: null, expect: (d) => d.querySelector('.faz-modal-close') })],
  ];
  for (const [label, make] of cases) {
    opener.focus();
    const spec = make();
    const m = w.FAZ.modal({ title: 'T', body: spec.body, footer: spec.footer });
    assert.equal(w.document.activeElement, spec.expect(m.modal), 'default focus with ' + label); checks++;
    m.close();
    assert.equal(w.document.activeElement, opener, 'focus back to the opener after ' + label); checks++;
  }
}
// A confirmation opened from an editor closes independently of that editor.
{
  const w = load({});
  const editor = w.FAZ.modal({ title: 'Editor' });
  const control = editor.modal.querySelector('button');
  const answer = w.FAZ.confirm('Delete?');
  const escape = () => w.document.activeElement.dispatchEvent(
    new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
  );
  escape();
  assert.equal(await answer, false); checks++;
  assert.equal(editor.el.classList.contains('active'), true); checks++;
  assert.equal(w.document.activeElement, control); checks++;
  // Escape already handled by a control inside the editor (a combobox
  // closing its list, for example) leaves the editor open.
  control.addEventListener('keydown', (e) => { if (e.key === 'Escape') e.preventDefault(); }, { once: true });
  control.focus();
  escape();
  assert.equal(editor.el.classList.contains('active'), true, 'an Escape a control already handled does not close the dialog'); checks++;
  escape();
  assert.equal(editor.el.classList.contains('active'), false); checks++;
  w.close();
}
console.log(`admin-confirm-dialog: ${checks} passed, 0 failed`);
