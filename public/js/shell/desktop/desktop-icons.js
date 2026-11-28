// The desktop's icons for what is on the desktop (kernel/desktop-items.js
// keeps the list; this is how the desktop layout shows it). New icons fill
// columns from the top left; an icon dragged somewhere stays in that grid cell,
// remembered in desktop/config.inv-remosh_gui-config as an array of
// { name, col, row } (an invisible file: the GUI never lists it). Files and folders can be dropped here (move,
// Ctrl = copy, Alt = shortcut) and apps become app shortcuts.
import { h } from '../../core/dom.js';
import { P } from '../../core/path.js';
import { fromBase64 } from '../../core/text-codec.js';
import { errText } from '../../core/errors.js';
import { toast } from '../ui.js';
import { rpc } from '../../kernel/rpc.js';
import { on, EVENTS } from '../../core/events.js';
import { getApp, launchApp } from '../../kernel/apps.js';
import { winLayer } from '../../kernel/wm.js';
import { desktopItems, desktopActive, reloadDesktopItems, onDesktopListing, openDesktopItem as open, openDesktopItems as openMany, removeDesktopItems as remove, isFolderItem } from '../../kernel/desktop-items.js';
import { showContextMenu } from '../context-menu.js';
import { makeDraggable, registerDropTarget } from '../drag.js';
import { attachMarquee } from '../marquee.js';
import { acceptsDrop, dropAction, dropInto } from '../../kernel/file-drop.js';
import { openWithItems } from '../../kernel/file-open.js';
import { desktopDir, shortcutKind, writeText } from '../../kernel/shortcuts.js';
import { isPinned, pinApp } from '../../kernel/start-pins.js';
import { tt, tm } from '../../core/i18n.js';

const layer = h('div', { id: 'desktop-icons', tabindex: '0', 'aria-label': tm('桌面'), 'data-i18n-aria-label': tm('桌面') });
winLayer.prepend(layer);

let items = []; // desktopItems() as last drawn

// ---- placement
const CONFIG_NAME = 'config.inv-remosh_gui-config';
const CELL = 96; // px per grid cell
const PAD = 12;
let placed = new Map(); // file name -> { col, row }, only icons the user has put somewhere
let configSeen = ''; // mtime|size of the config last read
let saveTimer = 0;
let savePending = false; // positions changed here and are not on the host yet
let localEdits = 0; // counts moves made here, so a read that started before one is dropped
const gridSize = () => ({
  cols: Math.max(1, Math.floor((layer.clientWidth - PAD) / CELL)),
  rows: Math.max(1, Math.floor((layer.clientHeight - PAD) / CELL)),
});

// Where every icon goes: remembered cells first, the rest fill the free cells
// column by column from the top left.
function layout() {
  const { cols, rows } = gridSize();
  const used = new Set();
  const cells = new Map();
  for (const it of items) {
    const p = placed.get(it.entry.name);
    if (p && p.col < cols && p.row < rows && !used.has(`${p.col},${p.row}`)) {
      cells.set(it.entry.name, p);
      used.add(`${p.col},${p.row}`);
    }
  }
  let col = 0;
  let row = 0;
  for (const it of items) {
    if (cells.has(it.entry.name)) continue;
    while (used.has(`${col},${row}`)) {
      if (++row >= rows) {
        row = 0;
        col++;
      }
    }
    cells.set(it.entry.name, { col, row });
    used.add(`${col},${row}`);
  }
  return cells;
}

function saveConfig() {
  localEdits++;
  savePending = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const names = new Set(items.map((it) => it.entry.name));
    const list = [...placed].filter(([name]) => names.has(name)).map(([name, p]) => ({ name, col: p.col, row: p.row }));
    try {
      await writeText(P.join(desktopDir(), CONFIG_NAME), JSON.stringify(list, null, 2) + '\n');
    } catch (err) {
      toast(tt('無法記住圖示位置：{0}', errText(err)), true);
    }
    savePending = false;
  }, 300);
}

async function readConfig(entry) {
  if (savePending) return; // what is in memory is newer than the file
  const stamp = entry ? `${entry.mtime}|${entry.size}` : '';
  if (stamp === configSeen) return;
  configSeen = stamp;
  if (!entry) return;
  const edits = localEdits;
  try {
    const res = await rpc('read', { path: P.join(desktopDir(), CONFIG_NAME) });
    // An icon was moved here while the file was on its way: what is in memory is newer.
    if (edits !== localEdits || savePending) return;
    const list = JSON.parse(new TextDecoder().decode(fromBase64(res.data)));
    if (!Array.isArray(list)) return;
    placed = new Map(list
      .filter((x) => typeof x?.name === 'string' && Number.isInteger(x.col) && Number.isInteger(x.row) && x.col >= 0 && x.row >= 0)
      .map((x) => [x.name, { col: x.col, row: x.row }]));
  } catch {
    /* unreadable or not JSON: keep the positions already known */
  }
}

// Put `name` in the cell under a point; whatever was there takes its old place.
function placeAt(name, clientX, clientY) {
  const rect = layer.getBoundingClientRect();
  const { cols, rows } = gridSize();
  const col = Math.max(0, Math.min(cols - 1, Math.floor((clientX - rect.left - PAD) / CELL)));
  const row = Math.max(0, Math.min(rows - 1, Math.floor((clientY - rect.top - PAD) / CELL)));
  const cells = layout();
  const from = cells.get(name);
  for (const [other, p] of cells) {
    if (other !== name && p.col === col && p.row === row) {
      if (from) placed.set(other, from);
      else placed.delete(other); // a newcomer took its cell: it goes back to automatic placement
    }
  }
  placed.set(name, { col, row });
  render();
  saveConfig();
}
let sel = new Set(); // paths of the selected icons

function render() {
  const cells = layout();
  layer.replaceChildren(...items.map((it, i) =>
    h('div', {
      class: 'desk-item' + (sel.has(it.path) ? ' selected' : ''),
      'data-i': i,
      title: it.label,
      style: `left:${PAD + cells.get(it.entry.name).col * CELL}px;top:${PAD + cells.get(it.entry.name).row * CELL}px`,
    },
      h('span', { class: 'ico', html: it.icon }), h('span', { class: 'name' }, it.label))));
}

// Every listing of the folder comes here first: the positions file may have changed.
onDesktopListing(async (entries) => {
  const config = entries.find((e) => e.name === CONFIG_NAME);
  const stale = !savePending && (config ? `${config.mtime}|${config.size}` : '') !== configSeen;
  await readConfig(config);
  return stale;
});
const load = (force) => reloadDesktopItems(force);

// Several newcomers: the first is already where it was dropped; the others
// take the next free cells after it, going down and then across.
function placeAfter(first, rest) {
  const { cols, rows } = gridSize();
  const cells = layout();
  const moving = new Set(rest);
  const used = new Set([...cells].filter(([name]) => !moving.has(name)).map(([, p]) => `${p.col},${p.row}`));
  let { col, row } = cells.get(first);
  for (const name of rest) {
    do {
      if (++row >= rows) {
        row = 0;
        col++;
      }
    } while (used.has(`${col},${row}`) && col < cols);
    if (col >= cols) break; // no room left on screen: those stay automatic
    placed.set(name, { col, row });
    used.add(`${col},${row}`);
  }
  render();
  saveConfig();
}

const itemAt = (ev) => {
  const el = ev.target.closest?.('.desk-item');
  return el ? items[Number(el.dataset.i)] : null;
};
const paint = () => {
  for (const el of layer.querySelectorAll('.desk-item')) el.classList.toggle('selected', sel.has(items[Number(el.dataset.i)]?.path));
};
const setSel = (paths) => {
  sel = new Set(paths);
  paint();
};
const chosen = () => items.filter((it) => sel.has(it.path));
layer.addEventListener('click', (ev) => {
  const it = itemAt(ev);
  if (!it) return setSel([]);
  if (ev.ctrlKey || ev.metaKey || ev.shiftKey) setSel(sel.has(it.path) ? [...sel].filter((p) => p !== it.path) : [...sel, it.path]);
  else setSel([it.path]);
});
layer.addEventListener('dblclick', (ev) => {
  const it = itemAt(ev);
  if (it) open(it);
});
layer.addEventListener('keydown', (ev) => {
  const list = chosen();
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'a') {
    ev.preventDefault();
    return setSel(items.map((it) => it.path));
  }
  if (!list.length) return;
  if (ev.key === 'Enter') openMany(list);
  else if (ev.key === 'Delete') remove(list);
});
layer.addEventListener('contextmenu', (ev) => {
  const it = itemAt(ev);
  // Right-click inside a multi-selection acts on all of it.
  if (it && sel.has(it.path) && sel.size > 1) {
    const list = chosen();
    return showContextMenu(ev, [
      { label: tt('開啟 {0} 個項目', list.length), run: () => openMany(list) },
      null,
      { label: tt('刪除 {0} 個項目', list.length), danger: true, run: () => remove(list) },
    ]);
  }
  setSel(it ? [it.path] : []);
  if (!it) {
    return showContextMenu(ev, [
      { label: tt('重新整理'), run: () => load(true) },
      { label: tt('開啟桌面資料夾'), run: () => launchApp('files', { path: desktopDir() }) },
    ]);
  }
  const appId = it.shortcut?.kind === 'app' ? it.shortcut.id : null;
  const withApps = it.shortcut || shortcutKind(it.entry.name) ? [] : openWithItems(it.path, { isDir: it.entry.type === 'dir', size: it.entry.size });
  showContextMenu(ev, [
    { label: tt('開啟'), run: () => open(it) },
    appId && getApp(appId) ? { label: tt('釘選到開始'), enabled: !isPinned(appId), run: () => pinApp(appId) } : false,
    null,
    ...(withApps.length ? [...withApps, null] : []), // 「用 XXX 開啟」, in a group of its own
    { label: tt('刪除'), danger: true, run: () => remove(it) },
  ].filter((x) => x !== false));
});

makeDraggable(layer, (ev) => {
  const it = itemAt(ev);
  if (!it) return null;
  // Dragging one of several selected icons takes the whole selection along.
  const group = sel.has(it.path) && sel.size > 1 ? chosen() : [it];
  return {
    type: 'file',
    name: group.length > 1 ? tt('{0} 個項目', group.length) : it.label,
    icon: it.icon,
    data: { path: it.path, paths: group.map((g) => g.path), isDir: isFolderItem(it), size: it.entry.size },
  };
});
attachMarquee(layer, {
  itemSelector: '.desk-item',
  onChange(elements, { additive, first }) {
    if (first) marqueeBase = additive ? new Set(sel) : new Set();
    setSel([...marqueeBase, ...elements.map((el) => items[Number(el.dataset.i)].path)]);
  },
});

// Move a group of icons together: the dragged one goes to the cell under the
// pointer, the rest keep their distance from it.
function placeGroup(names, lead, clientX, clientY) {
  const rect = layer.getBoundingClientRect();
  const { cols, rows } = gridSize();
  const cells = layout();
  const from = cells.get(lead);
  const dc = Math.max(0, Math.min(cols - 1, Math.floor((clientX - rect.left - PAD) / CELL))) - from.col;
  const dr = Math.max(0, Math.min(rows - 1, Math.floor((clientY - rect.top - PAD) / CELL))) - from.row;
  const moving = new Set(names);
  const targets = new Map(names.map((n) => {
    const c = cells.get(n);
    return [n, { col: Math.max(0, Math.min(cols - 1, c.col + dc)), row: Math.max(0, Math.min(rows - 1, c.row + dr)) }];
  }));
  const wanted = new Set([...targets.values()].map((p) => `${p.col},${p.row}`));
  // Icons in the way give up their cell and are placed automatically again.
  for (const [other, p] of cells) if (!moving.has(other) && wanted.has(`${p.col},${p.row}`)) placed.delete(other);
  for (const [n, p] of targets) placed.set(n, p);
  render();
  saveConfig();
}
let marqueeBase = new Set();

registerDropTarget(layer, {
  accepts: acceptsDrop,
  action: dropAction,
  async onDrop(payload, drop) {
    // An icon already on the desktop is just being put somewhere else.
    const paths = payload.data?.paths || [];
    if (payload.type === 'file' && paths.every((p) => P.parent(p) === desktopDir()) && !drop.ctrlKey && !drop.altKey) {
      if (paths.length > 1) return placeGroup(paths.map((p) => P.base(p)), P.base(payload.data.path), drop.clientX, drop.clientY);
      return placeAt(P.base(payload.data.path), drop.clientX, drop.clientY);
    }
    const names = await dropInto(desktopDir(), payload, drop);
    if (!names.length) return;
    await load(true);
    // What was dropped lands where it was dropped (several: from that cell on).
    const present = names.filter((n) => items.some((it) => it.entry.name === n));
    if (!present.length) return;
    placeAt(present[0], drop.clientX, drop.clientY);
    if (present.length > 1) placeAfter(present[0], present.slice(1));
  },
});

// A renamed icon keeps its place.
on(EVENTS.fsMoved, (from, to) => {
  if (!desktopActive() || P.parent(from) !== desktopDir() || P.parent(to) !== desktopDir()) return;
  const p = placed.get(P.base(from));
  if (!p) return;
  placed.delete(P.base(from));
  placed.set(P.base(to), p);
  saveConfig();
});
new ResizeObserver(() => desktopActive() && render()).observe(layer);

on(EVENTS.desktopItems, () => {
  items = desktopItems();
  render();
});
on(EVENTS.sessionEnd, () => {
  sel = new Set();
  placed = new Map();
  configSeen = '';
  clearTimeout(saveTimer);
  render();
});
