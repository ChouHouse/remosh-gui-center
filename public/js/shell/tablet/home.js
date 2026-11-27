// The tablet home screen: the desktop's icons (~/.remosh-gui/desktop, read by
// shell/desktop-icons.js) in a grid that fills from the top left, ordered and
// sized as 設定 › 平板 › 桌面 says. A tap opens an icon.
//
// Edit mode: hold a finger (or the mouse button) on the screen or on an icon.
// The icons wiggle and a trash bar shows at the top; drag an icon onto it to
// delete it (after asking). 完成, a tap on an empty spot or Escape leaves.
import { $, h } from '../../core/dom.js';
import { on } from '../../core/events.js';
import { getSettings } from '../../core/settings.js';
import { tm, translateDom } from '../../core/i18n.js';
import { desktopItems, openDesktopItem, removeDesktopItems, isFolderItem } from '../desktop-icons.js';
import { isTablet } from './mode.js';

const HOLD_MS = 550; // how long a press lasts before it starts edit mode
const SLOP = 8; // px a finger may wander before a press counts as a move
const TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5"/></svg>';

const grid = h('div', { class: 'th-grid', role: 'list' });
const trash = h('div', { class: 'th-trash' }, h('span', { class: 'ico', html: TRASH }), h('span', { 'data-i18n': tm('拖到這裡刪除') }, tm('拖到這裡刪除')));
const done = h('button', { type: 'button', class: 'th-done', 'data-i18n': tm('完成') }, tm('完成'));
const bar = h('div', { class: 'th-edit-bar' }, trash, done);
const home = h('div', { id: 'tablet-home', 'aria-label': tm('主畫面'), 'data-i18n-aria-label': tm('主畫面') }, bar, grid);
$('#windows').prepend(home);
translateDom(home);

let shown = []; // the items in the order on screen
let editing = false;

// ---- order and drawing
const KIND = (it) => (isFolderItem(it) ? 0 : it.shortcut?.kind === 'app' ? 1 : it.kind ? 2 : 3);
const byName = (a, b) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' });
const SORTS = {
  name: byName,
  kind: (a, b) => KIND(a) - KIND(b) || byName(a, b),
  date: (a, b) => (b.entry.mtime || 0) - (a.entry.mtime || 0) || byName(a, b),
};

function render() {
  const t = getSettings().tablet;
  home.dataset.size = t.iconSize;
  home.dataset.labels = t.labels ? 'on' : 'off';
  shown = [...desktopItems()].sort(SORTS[t.sort] || byName);
  grid.replaceChildren(...shown.map((it, i) =>
    h('div', { class: 'th-item', role: 'listitem', 'data-i': i, title: it.label },
      h('span', { class: 'ico', html: it.icon }), h('span', { class: 'name' }, it.label))));
}

function setEditing(next) {
  editing = next;
  home.classList.toggle('editing', next);
}

// ---- pressing, holding, dragging
const itemAt = (target) => {
  const el = target.closest?.('.th-item');
  return el ? { el, it: shown[Number(el.dataset.i)] } : null;
};
let press = null; // { x, y, hit, timer, held, drag }

function endPress() {
  if (!press) return;
  clearTimeout(press.timer);
  press.drag?.ghost.remove();
  press.drag?.hit.el.classList.remove('dragging');
  trash.classList.remove('over');
  press = null;
}

const overTrash = (x, y) => {
  const r = trash.getBoundingClientRect();
  return r.width > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
};

home.addEventListener('pointerdown', (ev) => {
  if (ev.button !== 0 || ev.target.closest('.th-edit-bar')) return;
  endPress();
  const hit = itemAt(ev.target);
  press = { x: ev.clientX, y: ev.clientY, hit, held: false, drag: null, timer: 0, id: ev.pointerId };
  // holding still starts edit mode (on an icon or on the screen itself)
  if (!editing) {
    press.timer = setTimeout(() => {
      if (!press) return;
      press.held = true;
      setEditing(true);
    }, HOLD_MS);
  }
  if (hit) {
    try {
      home.setPointerCapture(ev.pointerId);
    } catch {
      /* not capturable: the press still works while the pointer stays put */
    }
  }
});

home.addEventListener('pointermove', (ev) => {
  if (!press || ev.pointerId !== press.id) return;
  const far = Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > SLOP;
  if (!press.drag && far) {
    clearTimeout(press.timer);
    // an icon only moves in edit mode (which a hold has just started, or was on)
    if (editing && press.hit) {
      const ghost = h('div', { class: 'th-ghost', html: press.hit.it.icon });
      document.body.append(ghost);
      press.hit.el.classList.add('dragging');
      press.drag = { ghost, hit: press.hit };
    }
  }
  if (press.drag) {
    ev.preventDefault();
    press.drag.ghost.style.transform = `translate(${ev.clientX}px, ${ev.clientY}px)`;
    trash.classList.toggle('over', overTrash(ev.clientX, ev.clientY));
  }
});

home.addEventListener('pointerup', (ev) => {
  if (!press || ev.pointerId !== press.id) return;
  const { drag, hit, held } = press;
  const far = Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > SLOP;
  endPress();
  if (drag) {
    if (overTrash(ev.clientX, ev.clientY)) removeDesktopItems([drag.hit.it]);
    return;
  }
  if (held || far) return; // that press started edit mode, or was a swipe
  if (editing) {
    if (!hit) setEditing(false); // a tap on an empty spot leaves edit mode
    return;
  }
  if (hit) openDesktopItem(hit.it);
});
home.addEventListener('pointercancel', endPress);
// no browser menu (a long touch would bring one up), and no desktop menu either
home.addEventListener('contextmenu', (ev) => ev.preventDefault());
done.addEventListener('click', () => setEditing(false));
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && editing && isTablet()) setEditing(false);
});

on('desktop:items', render);
on('settings:changed', render);
on('lang:changed', render);
on('tablet:changed', (tablet) => !tablet && setEditing(false));
on('session:end', () => {
  endPress();
  setEditing(false);
});
render();
