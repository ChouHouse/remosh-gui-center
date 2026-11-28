// The tablet home screen: the desktop's icons (~/.remosh-gui/desktop, read by
// kernel/desktop-items.js) in a grid that fills from the top left, ordered and
// sized as 設定 › 平板 › 桌面 says. A tap opens an icon.
//
// Edit mode: hold a finger (or the mouse button) on the screen or on an icon.
// The icons wiggle and a dark bar at the top says so (完成, a tap on an empty
// spot or Escape leaves). While something is dragged the bar turns red: let go
// over it to remove (an icon is deleted after asking, an app leaves the dock,
// an app from the library is just not added). An app let go on the home screen
// becomes an app shortcut there. See drag.js.
import { h } from '../../core/dom.js';
import { on, EVENTS } from '../../core/events.js';
import { getSettings } from '../../kernel/settings.js';
import { tm, translateDom } from '../../core/i18n.js';
import { getApp } from '../../kernel/apps.js';
import { dropInto } from '../../kernel/file-drop.js';
import { desktopDir } from '../../kernel/shortcuts.js';
import { desktopItems, openDesktopItem, removeDesktopItems, isFolderItem } from '../../kernel/desktop-items.js';
import { winLayer } from '../../kernel/wm.js';
import { isTablet } from '../../kernel/tablet-mode.js';
import { HOLD_MS, SLOP, addDropZone, onDragChange, startDrag } from './drag.js';

const TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5"/></svg>';

const grid = h('div', { class: 'th-grid', role: 'list' });
const note = h('span', { class: 'th-note', 'data-i18n': tm('目前正在編輯模式') }, tm('目前正在編輯模式'));
const trash = h('span', { class: 'th-trash' }, h('span', { class: 'ico', html: TRASH }), h('span', { 'data-i18n': tm('移除') }, tm('移除')));
const done = h('button', { type: 'button', class: 'th-done', 'data-i18n': tm('完成') }, tm('完成'));
const bar = h('div', { class: 'th-edit-bar' }, note, trash, done);
// The home screen element; windows.js animates it.
export const home = h('div', { id: 'tablet-home', 'aria-label': tm('主畫面'), 'data-i18n-aria-label': tm('主畫面') }, bar, grid);
winLayer.prepend(home);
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

export function setEditing(next) {
  editing = next;
  home.classList.toggle('editing', next);
}

// ---- drop zones: the bar at the top (remove) and the home screen (add an app)
addDropZone({
  el: () => (editing ? bar : null),
  accepts: () => true,
  over: (on) => bar.classList.toggle('over', on),
  drop(p) {
    if (p.type === 'item') removeDesktopItems([p.it]);
    else if (p.from === 'dock') unpin(p.app);
    // an app from the library: let go here, it is just not added
  },
});
let unpin = () => {};
export const setUnpin = (fn) => (unpin = fn); // dock.js: how an app comes off the dock
addDropZone({
  el: () => (isTablet() ? home : null),
  accepts: (p) => p.type === 'app' && !!getApp(p.app),
  over: (on) => home.classList.toggle('drop-ok', on),
  drop: (p) => dropInto(desktopDir(), { type: 'app', name: getApp(p.app).name, data: { id: p.app } }, {}),
});
onDragChange((p) => home.classList.toggle('dragging', !!p));

// ---- pressing, holding, dragging the icons here
const itemAt = (target) => {
  const el = target.closest?.('.th-item');
  return el ? { el, it: shown[Number(el.dataset.i)] } : null;
};
let press = null; // { x, y, hit, timer, held, id }

function endPress() {
  if (!press) return;
  clearTimeout(press.timer);
  press = null;
}

function pickUp(hit, x, y, pointerId) {
  const app = hit.it.shortcut?.kind === 'app' ? hit.it.shortcut.id : null;
  hit.el.classList.add('dragging');
  const off = onDragChange((p) => {
    if (p) return;
    hit.el.classList.remove('dragging');
    off();
  });
  startDrag({ payload: { type: 'item', it: hit.it, app }, icon: hit.it.icon, x, y, pointerId });
}

home.addEventListener('pointerdown', (ev) => {
  if (ev.button !== 0 || ev.target.closest('.th-edit-bar')) return;
  endPress();
  const hit = itemAt(ev.target);
  press = { x: ev.clientX, y: ev.clientY, hit, held: false, timer: 0, id: ev.pointerId };
  // holding still starts edit mode (on an icon or on the screen itself)
  if (!editing) {
    press.timer = setTimeout(() => {
      if (!press) return;
      press.held = true;
      setEditing(true);
    }, HOLD_MS);
  }
});

home.addEventListener('pointermove', (ev) => {
  if (!press || ev.pointerId !== press.id) return;
  if (Math.hypot(ev.clientX - press.x, ev.clientY - press.y) <= SLOP) return;
  const { hit } = press;
  endPress();
  // an icon moves only in edit mode (which a hold has just started, or was on)
  if (editing && hit) pickUp(hit, ev.clientX, ev.clientY, ev.pointerId);
});

home.addEventListener('pointerup', (ev) => {
  if (!press || ev.pointerId !== press.id) return;
  const { hit, held } = press;
  endPress();
  if (held) return; // that press started edit mode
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

on(EVENTS.desktopItems, render);
on(EVENTS.settingsChanged, render);
on(EVENTS.langChanged, render);
on(EVENTS.tabletChanged, (tablet) => !tablet && setEditing(false));
on(EVENTS.sessionEnd, () => {
  endPress();
  setEditing(false);
});
render();
