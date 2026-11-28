// The tablet home screen: the desktop's icons (~/.remosh-gui/desktop, read by
// kernel/desktop-items.js) on pages of fixed cells, as on an iPad: 6 columns ×
// 4 rows in landscape, 4 × 6 in portrait (24 per page; swipe, or the dots,
// for the next page). A tap opens an icon.
//
// Where an icon sits is remembered as its slot (page × 24 + its place in
// reading order), so turning the screen reflows the same order. The slots are
// kept in ~/.remosh-gui/desktop/tablet.inv-remosh_gui-config (invisible, it
// follows the account). An icon without a slot takes the first free cell, in
// the order 設定 › 平板 › 桌面 says (name, kind or date).
//
// Edit mode: hold a finger (or the mouse button) on the screen or on an icon.
// The icons wiggle and a dark bar at the top says so (完成, a tap on an empty
// spot or Escape leaves). Drag an icon: the cell it would land in is shown;
// let go there (an icon already there swaps places), or at the left / right
// edge to turn the page first. While something is dragged the bar turns red:
// let go over it to remove (an icon is deleted after asking, an app leaves the
// dock, an app from the library is just not added). An app from the library or
// the dock let go on a cell becomes an app shortcut in that cell. See drag.js.
import { h } from '../../core/dom.js';
import { P } from '../../core/path.js';
import { on, EVENTS } from '../../core/events.js';
import { toBase64, fromBase64 } from '../../core/text-codec.js';
import { tm, tt, translateDom } from '../../core/i18n.js';
import { rpc } from '../../kernel/rpc.js';
import { getSettings } from '../../kernel/settings.js';
import { getApp } from '../../kernel/apps.js';
import { dropInto } from '../../kernel/file-drop.js';
import { desktopDir } from '../../kernel/shortcuts.js';
import { desktopItems, openDesktopItem, removeDesktopItems, isFolderItem } from '../../kernel/desktop-items.js';
import { winLayer } from '../../kernel/wm.js';
import { isTablet } from '../../kernel/tablet-mode.js';
import { HOLD_MS, SLOP, addDropZone, onDragChange, startDrag } from './drag.js';

const PER_PAGE = 24;
const EDGE = 36; // px at the left / right edge where a dragged icon turns the page
const EDGE_MS = 600;
const SWIPE = 60; // px a sideways swipe needs to turn the page
const SLOTS_FILE = 'tablet.inv-remosh_gui-config';
const TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5"/></svg>';

const track = h('div', { class: 'th-track' });
const pages = h('div', { class: 'th-pages' }, track);
const dots = h('div', { class: 'th-dots' });
const note = h('span', { class: 'th-note', 'data-i18n': tm('目前正在編輯模式') }, tm('目前正在編輯模式'));
const trash = h('span', { class: 'th-trash' }, h('span', { class: 'ico', html: TRASH }), h('span', { 'data-i18n': tm('移除') }, tm('移除')));
const done = h('button', { type: 'button', class: 'th-done', 'data-i18n': tm('完成') }, tm('完成'));
const bar = h('div', { class: 'th-edit-bar' }, note, trash, done);
// The home screen element; windows.js animates it.
export const home = h('div', { id: 'tablet-home', 'aria-label': tm('主畫面'), 'data-i18n-aria-label': tm('主畫面') }, bar, pages, dots);
winLayer.prepend(home);
translateDom(home);

let editing = false;
let page = 0; // the page on screen
let slots = new Map(); // file name -> slot, as remembered
let cells = new Map(); // file name -> slot, as drawn (remembered ones and the rest)
let byName = new Map(); // file name -> item
let pageCount = 1;
let dragPayload = null;

// ---- the grid: columns and rows for the screen's shape
const shape = () => (home.clientWidth >= home.clientHeight ? { cols: 6, rows: 4 } : { cols: 4, rows: 6 });

// ---- order of the icons without a slot
const KIND = (it) => (isFolderItem(it) ? 0 : it.shortcut?.kind === 'app' ? 1 : it.kind ? 2 : 3);
const byLabel = (a, b) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' });
const SORTS = {
  name: byLabel,
  kind: (a, b) => KIND(a) - KIND(b) || byLabel(a, b),
  date: (a, b) => (b.entry.mtime || 0) - (a.entry.mtime || 0) || byLabel(a, b),
};

// Every icon's cell: remembered slots first, then the rest in the chosen order.
function layout() {
  const items = desktopItems();
  byName = new Map(items.map((it) => [it.entry.name, it]));
  const next = new Map();
  const used = new Set();
  for (const [name, slot] of slots) {
    if (byName.has(name) && !used.has(slot)) {
      next.set(name, slot);
      used.add(slot);
    }
  }
  let free = 0;
  for (const it of items.filter((x) => !next.has(x.entry.name)).sort(SORTS[getSettings().tablet.sort] || byLabel)) {
    while (used.has(free)) free++;
    next.set(it.entry.name, free);
    used.add(free);
  }
  cells = next;
  const last = Math.max(-1, ...cells.values());
  // while something is dragged there is one empty page more, to drop on
  pageCount = Math.max(1, Math.floor(last / PER_PAGE) + 1 + (dragPayload ? 1 : 0));
  page = Math.min(page, pageCount - 1);
}

function render() {
  const t = getSettings().tablet;
  home.dataset.size = t.iconSize;
  home.dataset.labels = t.labels ? 'on' : 'off';
  layout();
  const { cols, rows } = shape();
  home.style.setProperty('--cols', cols);
  home.style.setProperty('--rows', rows);
  const byPage = Array.from({ length: pageCount }, () => []);
  for (const [name, slot] of [...cells].sort((a, b) => a[1] - b[1])) byPage[Math.floor(slot / PER_PAGE)]?.push([name, slot % PER_PAGE]);
  track.replaceChildren(...byPage.map((list, p) =>
    h('div', { class: 'th-page', 'data-page': p, role: 'list' }, list.map(([name, at]) => {
      const it = byName.get(name);
      return h('div', {
        class: 'th-item', role: 'listitem', 'data-name': name, title: it.label,
        style: `grid-column:${(at % cols) + 1};grid-row:${Math.floor(at / cols) + 1}`,
      }, h('span', { class: 'ico', html: it.icon }), h('span', { class: 'name' }, it.label));
    }))));
  dots.replaceChildren(...(pageCount > 1 ? Array.from({ length: pageCount }, (_, p) =>
    h('button', { type: 'button', class: 'th-dot' + (p === page ? ' on' : ''), 'aria-label': tt('第 {0} 頁', p + 1), onclick: () => showPage(p) })) : []));
  track.style.transform = `translateX(${-page * 100}%)`;
}

function showPage(p) {
  page = Math.max(0, Math.min(pageCount - 1, p));
  track.style.transform = `translateX(${-page * 100}%)`;
  dots.querySelectorAll('.th-dot').forEach((d, i) => d.classList.toggle('on', i === page));
}

export function setEditing(next) {
  editing = next;
  home.classList.toggle('editing', next);
}

// ---- remembering the slots
let saveTimer = 0;
function remember() {
  slots = new Map(cells);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const text = JSON.stringify(Object.fromEntries(slots), null, 1) + '\n';
    rpc('write', { path: P.join(desktopDir(), SLOTS_FILE), data: toBase64(new TextEncoder().encode(text)) }).catch(() => {});
  }, 300);
}
async function loadSlots() {
  try {
    const res = await rpc('read', { path: P.join(desktopDir(), SLOTS_FILE) });
    const obj = JSON.parse(new TextDecoder().decode(fromBase64(res.data)));
    slots = new Map(Object.entries(obj).filter(([, v]) => Number.isInteger(v) && v >= 0 && v < 100000));
  } catch {
    slots = new Map(); // none yet, or unreadable: every icon takes a free cell
  }
  render();
}

// The slot under a point of the page on screen.
function slotAt(x, y) {
  const el = track.children[page];
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const { cols, rows } = shape();
  if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
  const col = Math.min(cols - 1, Math.floor(((x - r.left) / r.width) * cols));
  const row = Math.min(rows - 1, Math.floor(((y - r.top) / r.height) * rows));
  return page * PER_PAGE + row * cols + col;
}

// Puts `name` in `slot`; whatever was there takes `name`'s old cell (or the first free one).
function place(name, slot) {
  const from = cells.get(name);
  const other = [...cells].find(([n, s]) => s === slot && n !== name)?.[0];
  if (other) {
    if (from != null) cells.set(other, from);
    else {
      const used = new Set(cells.values());
      let free = 0;
      while (used.has(free)) free++;
      cells.set(other, free);
    }
  }
  cells.set(name, slot);
  remember();
  render();
}

// ---- where a dragged icon would land
const hint = h('div', { class: 'th-hint' });
let edgeTimer = 0;
let edgeSide = 0;
function showHint(slot) {
  if (slot == null) return hint.remove();
  const { cols } = shape();
  const at = slot % PER_PAGE;
  hint.style.gridColumn = String((at % cols) + 1);
  hint.style.gridRow = String(Math.floor(at / cols) + 1);
  const pageEl = track.children[Math.floor(slot / PER_PAGE)];
  if (pageEl && hint.parentElement !== pageEl) pageEl.append(hint);
}
function edge(x) {
  const r = home.getBoundingClientRect();
  const side = x < r.left + EDGE ? -1 : x > r.right - EDGE ? 1 : 0;
  if (side === edgeSide) return;
  edgeSide = side;
  clearTimeout(edgeTimer);
  if (!side) return;
  edgeTimer = setTimeout(() => {
    edgeSide = 0;
    if (page + side >= 0 && page + side < pageCount) showPage(page + side);
  }, EDGE_MS);
}
const stopHint = () => {
  hint.remove();
  clearTimeout(edgeTimer);
  edgeSide = 0;
};

// ---- drop zones: the bar at the top (remove) and the cells (move / add)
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
  accepts: (p) => p.type === 'item' || (p.type === 'app' && !!getApp(p.app)),
  over: (on) => {
    home.classList.toggle('drop-ok', on);
    if (!on) stopHint();
  },
  hover: (p, x, y) => {
    edge(x);
    showHint(slotAt(x, y));
  },
  async drop(p, { x, y }) {
    const slot = slotAt(x, y);
    stopHint();
    if (slot == null) return;
    if (p.type === 'item') return place(p.it.entry.name, slot);
    const made = await dropInto(desktopDir(), { type: 'app', name: getApp(p.app).name, data: { id: p.app } }, {});
    if (made[0]) {
      slots.set(made[0], slot); // the new icon comes in the next listing; it takes this cell
      for (const [n, s] of cells) if (s === slot && n !== made[0]) slots.delete(n);
      remember();
    }
  },
});
onDragChange((p) => {
  dragPayload = p;
  home.classList.toggle('dragging', !!p);
  if (!p) stopHint();
  render(); // one page more while dragging, none after
});

// ---- pressing, holding, swiping, dragging
const itemAt = (target) => {
  const el = target.closest?.('.th-item');
  return el ? { el, it: byName.get(el.dataset.name) } : null;
};
let press = null; // { x, y, hit, timer, held, id, moved }

function endPress() {
  if (!press) return;
  clearTimeout(press.timer);
  press = null;
}

function pickUp(hit, x, y, pointerId) {
  const app = hit.it.shortcut?.kind === 'app' ? hit.it.shortcut.id : null;
  const name = hit.it.entry.name;
  const off = onDragChange((p) => {
    if (p) return;
    off();
    home.querySelector(`.th-item[data-name="${CSS.escape(name)}"]`)?.classList.remove('dragging');
  });
  startDrag({ payload: { type: 'item', it: hit.it, app }, icon: hit.it.icon, x, y, pointerId });
  home.querySelector(`.th-item[data-name="${CSS.escape(name)}"]`)?.classList.add('dragging');
}

home.addEventListener('pointerdown', (ev) => {
  if (ev.button !== 0 || ev.target.closest('.th-edit-bar, .th-dots')) return;
  endPress();
  const hit = itemAt(ev.target);
  press = { x: ev.clientX, y: ev.clientY, hit, held: false, timer: 0, id: ev.pointerId, moved: false };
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
  if (!press || ev.pointerId !== press.id || press.moved) return;
  if (Math.hypot(ev.clientX - press.x, ev.clientY - press.y) <= SLOP) return;
  clearTimeout(press.timer);
  press.moved = true;
  // an icon moves only in edit mode (which a hold has just started, or was on);
  // anything else is a swipe, which may turn the page when the pointer is let go
  if (editing && press.hit) {
    const { hit } = press;
    endPress();
    pickUp(hit, ev.clientX, ev.clientY, ev.pointerId);
  }
});

home.addEventListener('pointerup', (ev) => {
  if (!press || ev.pointerId !== press.id) return;
  const { hit, held, moved, x, y } = press;
  endPress();
  if (held) return; // that press started edit mode
  if (moved) {
    const dx = ev.clientX - x;
    if (Math.abs(dx) > SWIPE && Math.abs(dx) > Math.abs(ev.clientY - y)) showPage(page + (dx < 0 ? 1 : -1));
    return;
  }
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
  if (!isTablet() || ev.target.closest?.('input, textarea, [contenteditable]')) return;
  if (ev.key === 'Escape' && editing) setEditing(false);
});
// turning the screen: the same order in the other shape
let lastShape = '';
new ResizeObserver(() => {
  const s = JSON.stringify(shape());
  if (s !== lastShape) {
    lastShape = s;
    render();
  }
}).observe(home);

on(EVENTS.desktopItems, render);
on(EVENTS.settingsChanged, render);
on(EVENTS.langChanged, render);
on(EVENTS.sessionStart, loadSlots);
on(EVENTS.tabletChanged, (tablet) => {
  if (!tablet) setEditing(false);
  else loadSlots();
});
on(EVENTS.sessionEnd, () => {
  endPress();
  setEditing(false);
  slots = new Map();
  page = 0;
});
render();
