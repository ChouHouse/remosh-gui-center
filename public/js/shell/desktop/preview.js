// Taskbar previews: rest the pointer on an entry and a small picture of that
// window comes up above it, also for a window that is minimised. The picture
// is a copy of the window taken at that moment; it does not keep updating.
import { h } from '../../core/dom.js';
import { wm } from '../../kernel/wm.js';
import { cloneWindow, copyScroll, windowSize } from '../window-copy.js';
import { groupOf, grouping } from './dock.js';
import { taskbarEl, taskbarItems as dockItems } from './taskbar.js';
import { tt } from '../../core/i18n.js';

const SHOW_AFTER_MS = 450;
const MAX_W = 240;
const MAX_H = 160;

let timer = 0;
let popup = null;
let shownFor = null;
let muted = null; // entry that was just clicked: nothing until the pointer has left it

let hideTimer = 0;
let peeked = null;

// Peek: while the pointer is on the picture only that window is shown on the
// desktop (also when it is minimised); everything comes back afterwards.
function peek(win) {
  if (peeked === win) return;
  peeked?.el.classList.remove('peek-target');
  peeked = win;
  win?.el.classList.add('peek-target');
  document.documentElement.classList.toggle('peeking', !!win);
}

// Leaving the entry or the picture: a moment to cross the gap between them.
function hideSoon() {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hide, 220);
}

function hide() {
  clearTimeout(timer);
  clearTimeout(hideTimer);
  peek(null);
  popup?.remove();
  popup = null;
  shownFor = null;
}

const snapshot = (win, w, hgt, scale) => cloneWindow(win, { width: w, height: hgt, scale });

// The windows an entry stands for: itself, or its whole app when entries are merged.
const membersOf = (win) => (grouping() ? groupOf(win) : [win]);

function card(win) {
  const { w, h: hgt } = windowSize(win);
  if (!w || !hgt) return null;
  const scale = Math.min(MAX_W / w, MAX_H / hgt);
  const copy = snapshot(win, w, hgt, scale);
  const stage = h('div', { class: 'win-preview-stage' }, copy);
  Object.assign(stage.style, { width: Math.round(w * scale) + 'px', height: Math.round(hgt * scale) + 'px' });
  const el = h('div', { class: 'win-preview-card' },
    h('div', { class: 'win-preview-title' },
      h('span', { class: 'ico', html: win.dockEl.querySelector('.ico').innerHTML }),
      h('span', { class: 'lbl' }, win.title),
      h('button', { type: 'button', class: 'win-preview-close', title: tt('關閉'), 'aria-label': tt('關閉'), onclick: (ev) => closeFrom(ev, win, el) }, '×')),
    stage);
  el.addEventListener('pointerenter', () => peek(win));
  el.addEventListener('click', () => {
    hide();
    win.focus();
  });
  return { el, win, copy };
}

// The × on a picture closes just that window; the other pictures stay up.
async function closeFrom(ev, win, cardEl) {
  ev.stopPropagation();
  peek(null);
  const mine = popup;
  if ((await win.close()) === false || popup !== mine) return; // kept open (unsaved work), or the pictures are gone
  cardEl.remove();
  if (!mine.querySelector('.win-preview-card')) return hide();
  shownFor = wm.wins.find((w) => mine.anchor.includes(w) && !w.dockEl.classList.contains('grouped')) || shownFor; // the entry the pictures hang above
  place(mine);
}

function place(el) {
  const item = (shownFor?.dockEl.isConnected ? shownFor.dockEl : taskbarEl).getBoundingClientRect();
  const dock = taskbarEl.getBoundingClientRect();
  const pw = el.offsetWidth;
  const left = Math.max(6, Math.min(item.left + item.width / 2 - pw / 2, window.innerWidth - pw - 6));
  Object.assign(el.style, { left: left + 'px', bottom: window.innerHeight - dock.top + 8 + 'px' });
}

function show(win) {
  hide();
  if (!wm.wins.includes(win) || document.body.classList.contains('dragging')) return;
  const cards = membersOf(win).map(card).filter(Boolean);
  if (!cards.length) return;
  popup = h('div', { class: 'win-preview' }, cards.map((c) => c.el));
  popup.addEventListener('pointerenter', () => clearTimeout(hideTimer));
  popup.addEventListener('pointerleave', () => {
    peek(null);
    hideSoon();
  });
  document.body.append(popup);
  for (const c of cards) copyScroll(c.win, c.copy);
  popup.anchor = cards.map((c) => c.win);
  shownFor = win;
  place(popup);
}

const winOf = (target) => {
  const el = target.closest?.('.dock-item');
  return el ? wm.wins.find((w) => w.dockEl === el) : null;
};

dockItems.addEventListener('pointerover', (ev) => {
  if (ev.pointerType === 'touch') return;
  const win = winOf(ev.target);
  if (!win || win.dockEl === muted) return;
  clearTimeout(hideTimer);
  if (win === shownFor) return;
  clearTimeout(timer);
  // Moving along the bar with a preview already up: the next one comes at once.
  timer = setTimeout(() => show(win), shownFor ? 80 : SHOW_AFTER_MS);
});
dockItems.addEventListener('pointerout', (ev) => {
  const el = ev.target.closest?.('.dock-item');
  if (!el || el.contains(ev.relatedTarget)) return;
  if (el === muted) muted = null;
  clearTimeout(timer);
  if (!ev.relatedTarget?.closest?.('.dock-item')) hideSoon();
});
// A click acts on the window itself; the picture gets out of the way. An
// entry that stands for several windows cannot know which one is meant, so
// its click brings up the pictures to choose from.
dockItems.addEventListener('pointerdown', (ev) => {
  const win = winOf(ev.target);
  if (win && membersOf(win).length > 1) return;
  muted = ev.target.closest?.('.dock-item') || null;
  hide();
}, true);
dockItems.addEventListener('click', (ev) => {
  const win = winOf(ev.target);
  if (!win || membersOf(win).length < 2) return;
  ev.stopPropagation();
  clearTimeout(timer);
  if (shownFor !== win) show(win);
}, true);
dockItems.addEventListener('wheel', hide, { passive: true });
window.addEventListener('blur', hide);
