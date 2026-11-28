// Toasts, modal dialogs and the "open with" chooser. The kernel reaches these
// through kernel/notify.js (registered at the bottom); the shell and the apps
// import them from here. Owns #toasts in index.html.
import { $, h } from '../core/dom.js';
import { setNotifier } from '../kernel/notify.js';
import { tt } from '../core/i18n.js';

const toasts = $('#toasts');

export function toast(text, isError) {
  const el = h('div', { class: 'toast' + (isError ? ' err' : '') }, text);
  toasts.append(el);
  setTimeout(() => el.remove(), isError ? 7000 : 4000);
}

// buttons: [{ label, value, default, cancel, danger }]. With `input` (initial
// text) the dialog shows a text field and resolves to { value, text }.
export function dialog({ title, message, buttons, input }) {
  return new Promise((resolve) => {
    const field = input == null ? null : h('input', { type: 'text', value: input, spellcheck: 'false', autocapitalize: 'off' });
    const done = (value) => {
      modal.remove();
      document.removeEventListener('keydown', onKey, true);
      resolve(field ? { value, text: field.value } : value);
    };
    const onKey = (ev) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        done(buttons.find((b) => b.cancel)?.value ?? null);
      } else if (ev.key === 'Enter' && ev.target === field) {
        ev.preventDefault();
        ev.stopPropagation();
        done(buttons.find((b) => b.default)?.value ?? null);
      }
    };
    const btns = buttons.map((b) =>
      h('button', { type: 'button', class: [b.default && 'default', b.danger && 'danger'].filter(Boolean).join(' '), onclick: () => done(b.value) }, b.label),
    );
    const modal = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
      h('div', { class: 'box' }, h('h2', null, title), h('p', null, message), field, h('div', { class: 'btns' }, btns)));
    document.body.append(modal);
    document.addEventListener('keydown', onKey, true);
    if (field) {
      field.focus();
      // Preselect just the file name so typing replaces it and keeps the folder.
      field.setSelectionRange(field.value.lastIndexOf('/') + 1, field.value.length);
    } else (btns[buttons.findIndex((b) => b.default)] || btns[0]).focus();
  });
}

// Asks which of `apps` should open the file `name` (kernel/file-open.js asks
// when several apps fit). Resolves to the app, or null when cancelled.
export function chooseApp(name, apps) {
  return new Promise((resolve) => {
    const done = (value) => {
      modal.remove();
      document.removeEventListener('keydown', onKey, true);
      resolve(value);
    };
    const onKey = (ev) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      done(null);
    };
    const choices = apps.map((app) =>
      h('button', { type: 'button', class: 'app-choice', 'data-app': app.id, onclick: () => done(app) },
        h('span', { class: 'ico', html: app.icon() }), tt(app.name)));
    const modal = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
      h('div', { class: 'box' },
        h('h2', null, tt('要用什麼開啟「{0}」？', name)),
        h('p', null, tt('之後這類檔案會直接用它開啟；想換的話，在檔案上按右鍵選「用 … 開啟」。')),
        h('div', { class: 'app-choices' }, choices),
        h('div', { class: 'btns' }, h('button', { type: 'button', onclick: () => done(null) }, tt('取消')))));
    document.body.append(modal);
    document.addEventListener('keydown', onKey, true);
    choices[0]?.focus();
  });
}

setNotifier({ toast, dialog, chooseApp });
