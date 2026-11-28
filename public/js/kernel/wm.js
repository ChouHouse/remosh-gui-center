// Window manager: draggable/resizable windows with a taskbar entry each, and
// the workspaces they belong to. It owns the window layer (#windows, exported
// as winLayer); where the taskbar entries go is up to the layout, which hears
// of each new window through onWindowOpen.
//
// ---- The window object (what createWindow returns)
//
// createWindow({ app, title, appName, iconHtml, width, height })
//   app       the id of the app the window belongs to (e.g. 'files'); the
//             taskbar, the dock and the previews find the app by it
//   title     the short name, shown in the taskbar; the title bar shows
//             "title — appName"
//   appName   the app's display name as registered (translated when shown)
//   iconHtml  the icon, as SVG markup
//   width, height   the size it opens at (kept inside the desktop)
//
// Properties (read them, do not assign them; only the window changes them):
//   win.app         the app id; also on the element as data-app-id
//   win.appName     the display name as given; also on the element as data-app
//   win.title       the current short title
//   win.el          the window's <section class="win">
//   win.body        the window's content area: the app fills this
//   win.dockEl      its taskbar entry
//   win.minimized, win.maximized   its state
//   win.snapped     'left' / 'right' while it fills half of the desktop, else null
//   win.workspace   the id of the workspace it belongs to
//
// Methods:
//   win.on(name, fn)   listen to one of the events below; returns a function
//                      that stops listening
//   win.setTitle(t), win.setIcon(html), win.setDirty(bool) (the dot on the
//   taskbar entry: unsaved changes), win.setTools(...nodes) (the app's own
//   buttons in the title bar)
//   win.focus(), win.minimize(), win.toggleMax(), win.snap('left' | 'right')
//   win.close(force)   resolves to true when the window is gone; false when a
//                      'beforeclose' handler kept it open (not asked with force)
//
// Events:
//   'beforeclose'  before closing (not when forced). Handlers may be async;
//                  one that returns (or resolves to) false keeps it open.
//   'close'        after the window is gone: let go of what it held
//   'focus'        it came to the front
//   'minimize'     it went down to the taskbar
//   'resize'       its size changed (maximised, snapped, resized by hand)
//   'navigate'     back / forward (mouse side buttons, Alt+←/→), with -1 or 1;
//                  see kernel/navigation.js
//
// An app may keep its own helpers on the window object (files keeps
// navigate / getPath there), but the shell reads only what is listed above.
//
// ---- The layout policy
//
// The layout on screen (the desktop, or another one) decides what the user may
// do with windows, through setWindowPolicy({ move, resize, maximize, autoFocusNext }):
//   move           drag a window by its title bar
//   resize         drag its edges and corners
//   maximize       double-click the title bar to maximise or restore
//   autoFocusNext  when the window in front closes or goes down, the next one
//                  comes forward by itself
// Every field left out takes the desktop's value (all true).
import { $, h } from '../core/dom.js';
import { animationMs } from './settings.js';
import { tt } from '../core/i18n.js';
import { PRODUCT } from '../core/version.js';

export const winLayer = $('#windows');
export const setActiveTitle = (t) => {
  document.title = t ? `${t} — ${PRODUCT.name}` : PRODUCT.name;
};
// workspaces: ids in display order; ws: the one on screen. Every window
// belongs to one workspace; the others' windows and taskbar entries are hidden.
export const wm = { wins: [], z: 10, focused: null, cascade: 0, workspaces: [1], ws: 1, nextWs: 2 };
export const MAX_WORKSPACES = 5;

const DESKTOP_POLICY = Object.freeze({ move: true, resize: true, maximize: true, autoFocusNext: true });
let policy = DESKTOP_POLICY;
export function setWindowPolicy(next = {}) {
  policy = Object.freeze({ ...DESKTOP_POLICY, ...next });
}
export const windowPolicy = () => policy;

// Called with each new window before it shows, so the layout can put its
// taskbar entry (win.dockEl) where it keeps them (shell/desktop/taskbar.js).
const openWatchers = new Set();
export const onWindowOpen = (fn) => openWatchers.add(fn);

// Called after a window opens, closes, is minimised or takes the focus.
const watchers = new Set();
export const onWindowsChange = (fn) => watchers.add(fn);
const changed = () => {
  for (const fn of watchers) fn();
};

// Each window's listeners, by event name.
const listeners = new WeakMap();
const WINDOW_EVENTS = new Set(['beforeclose', 'close', 'focus', 'minimize', 'resize', 'navigate']);

// Runs a window's listeners for one event; resolves to their results. For the
// shell (kernel/navigation.js sends 'navigate'); apps only listen.
export function fireWindowEvent(win, name, ...args) {
  return [...(listeners.get(win)?.get(name) || [])].map((fn) => {
    try {
      return fn(...args);
    } catch (err) {
      console.error(err); // one app's mistake must not stop the window manager
      return undefined;
    }
  });
}
// Whether anything listens to that event on the window.
export const windowListens = (win, name) => !!listeners.get(win)?.get(name)?.size;

// The title bar: | window buttons (system) | title (system) | the app's own
// tools | — with 設定 › 樣式 › 視窗按鈕 on the right, the buttons go to the far
// right, after the tools. An app puts its tools there with win.setTools(...).
export function createWindow({ app, title, appName, iconHtml, width, height }) {
  // appName stays as written (it identifies the app); what is shown is translated.
  const fullTitle = (t) => (appName && t !== appName && t !== tt(appName) ? `${t} — ${tt(appName)}` : t);
  const win = { app: app || null, appName: appName || null, title, minimized: false, maximized: false, snapped: null, workspace: wm.ws };
  const own = new Map();
  listeners.set(win, own);
  win.on = (name, fn) => {
    if (!WINDOW_EVENTS.has(name)) throw new Error(`Unknown window event "${name}"`);
    if (!own.has(name)) own.set(name, new Set());
    own.get(name).add(fn);
    return () => own.get(name)?.delete(fn);
  };
  const fire = (name, ...args) => fireWindowEvent(win, name, ...args);
  const titleIcon = h('span', { class: 'ticon', html: iconHtml });
  const titleText = h('span', { class: 'ttext' }, fullTitle(title));
  const titleEl = h('div', { class: 'title' }, titleIcon, titleText);
  const bar = h('div', { class: 'titlebar' },
    h('div', { class: 'traffic' },
      h('button', { type: 'button', class: 'close', title: tt('關閉'), 'aria-label': tt('關閉'), onclick: () => win.close() }),
      h('button', { type: 'button', class: 'min', title: tt('縮到工作列'), 'aria-label': tt('縮到工作列'), onclick: () => win.minimize() }),
      h('button', { type: 'button', class: 'max', title: tt('放大'), 'aria-label': tt('放大'), onclick: () => win.toggleMax() })),
    titleEl,
    h('div', { class: 'win-tools' }));
  win.setTools = (...nodes) => bar.querySelector('.win-tools').replaceChildren(...nodes.flat());
  win.body = h('div', { class: 'win-body' });
  win.el = h('section', { class: 'win', 'data-app': appName || null, 'data-app-id': app || null }, bar, win.body,
    ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map((d) => h('div', { class: 'rs ' + d, 'data-dir': d })));

  const area = winLayer.getBoundingClientRect();
  const w = Math.min(width, area.width - 16);
  const hgt = Math.min(height, area.height - 16);
  const off = (wm.cascade++ % 8) * 26;
  Object.assign(win.el.style, {
    width: w + 'px',
    height: hgt + 'px',
    left: Math.max(8, Math.min((area.width - w) / 2 - 90 + off, area.width - w - 8)) + 'px',
    top: Math.max(8, Math.min(24 + off, area.height - hgt - 8)) + 'px',
  });

  const lbl = h('span', { class: 'lbl' }, title);
  const ico = h('span', { class: 'ico', html: iconHtml });
  win.setIcon = (html) => {
    ico.innerHTML = html;
    titleIcon.innerHTML = html;
  };
  win.dockEl = h('button', { type: 'button', class: 'dock-item open', 'data-app': appName || null, 'data-app-id': app || null, title },
    ico, lbl, h('span', { class: 'dirty', title: tt('尚未儲存') }));
  win.dockEl.addEventListener('click', () => {
    if (win.minimized) win.focus();
    else if (wm.focused === win) win.minimize();
    else win.focus();
  });
  for (const fn of openWatchers) fn(win);

  win.setTitle = (t) => {
    win.title = t;
    titleText.textContent = fullTitle(t);
    lbl.textContent = t;
    win.dockEl.title = t;
    if (wm.focused === win) setActiveTitle(fullTitle(t));
  };
  win.setDirty = (d) => win.dockEl.classList.toggle('is-dirty', d);
  win.focus = () => {
    // A window on another workspace takes the user there.
    if (win.workspace !== wm.ws) switchWorkspace(win.workspace);
    if (win.minimized) {
      win.minimized = false;
      win.el.classList.remove('minimized');
      win.dockEl.classList.remove('minimized');
    }
    win.el.style.zIndex = ++wm.z;
    if (wm.focused !== win) {
      wm.focused?.el.classList.remove('focused');
      wm.focused?.dockEl.classList.remove('active');
      wm.focused = win;
      win.el.classList.add('focused');
      win.dockEl.classList.add('active');
      setActiveTitle(fullTitle(win.title));
    }
    changed();
    fire('focus');
  };
  win.minimize = () => {
    win.minimized = true;
    win.el.classList.add('minimized');
    win.dockEl.classList.add('minimized');
    win.dockEl.classList.remove('active');
    win.el.classList.remove('focused');
    if (wm.focused === win) {
      wm.focused = null;
      setActiveTitle('');
      focusTop();
    }
    changed();
    fire('minimize');
  };
  let animTimer = null;
  win.toggleMax = () => {
    // Animate only this change of size; dragging and resizing must stay instant.
    const ms = animationMs(); // 0 when animations are off in the settings
    clearTimeout(animTimer);
    win.el.classList.toggle('animating', ms > 0);
    if (ms) animTimer = setTimeout(() => win.el.classList.remove('animating'), ms + 60);
    win.maximized = !win.maximized;
    win.el.classList.toggle('maximized', win.maximized);
    win.focus();
    fire('resize');
  };
  // Fill the left or right half of the desktop; the previous size comes back
  // when the window is dragged away again.
  win.snap = (side) => {
    if (!win.snapped) {
      const el = win.el;
      win.restoreRect = { w: el.offsetWidth, h: el.offsetHeight };
    }
    const ms = animationMs();
    clearTimeout(animTimer);
    win.el.classList.toggle('animating', ms > 0);
    if (ms) animTimer = setTimeout(() => win.el.classList.remove('animating'), ms + 60);
    win.snapped = side;
    win.el.classList.add('snapped');
    Object.assign(win.el.style, { left: side === 'left' ? '0' : '50%', top: '0', width: '50%', height: '100%' });
    fire('resize');
  };
  win.close = async (force) => {
    if (!wm.wins.includes(win)) return true; // already closed
    // One at a time: each may ask the user something, and a no stops the rest.
    if (!force) for (const fn of [...(own.get('beforeclose') || [])]) if ((await fn()) === false) return false;
    if (!wm.wins.includes(win)) return true; // closed meanwhile
    win.el.remove();
    win.dockEl.remove();
    wm.wins.splice(wm.wins.indexOf(win), 1);
    // The app lets go of what the window held before another one comes forward.
    fire('close');
    own.clear();
    if (wm.focused === win) {
      wm.focused = null;
      setActiveTitle('');
      focusTop();
    }
    changed();
    return true;
  };

  win.el.addEventListener('pointerdown', () => {
    if (wm.focused !== win) win.focus();
  }, true);
  bar.addEventListener('dblclick', (ev) => {
    if (policy.maximize && !ev.target.closest('.traffic, .win-tools button')) win.toggleMax();
  });
  bar.addEventListener('pointerdown', (ev) => {
    if (!policy.move || ev.button !== 0 || ev.target.closest('.traffic, .win-tools button')) return;
    dragRect(ev, win, 'move');
  });
  for (const handle of win.el.querySelectorAll('.rs')) {
    handle.addEventListener('pointerdown', (ev) => {
      if (ev.button === 0 && policy.resize) dragRect(ev, win, handle.dataset.dir);
    });
  }

  winLayer.append(win.el);
  wm.wins.push(win);
  win.focus();
  return win;
}

// Brings the top window of this workspace forward, when the layout wants that.
export function focusTop() {
  if (!policy.autoFocusNext) return;
  const next = wm.wins.filter((w) => !w.minimized && w.workspace === wm.ws).sort((a, b) => b.el.style.zIndex - a.el.style.zIndex)[0];
  if (next) next.focus();
}

const SNAP_EDGE = 6; // px from an edge of the desktop that counts as "at the edge"

function snapZone(e, area) {
  const x = e.clientX - area.left;
  const y = e.clientY - area.top;
  if (y <= SNAP_EDGE) return 'max';
  if (x <= SNAP_EDGE) return 'left';
  if (x >= area.width - SNAP_EDGE) return 'right';
  return null;
}

export function dragRect(ev, win, mode) {
  ev.preventDefault();
  const el = win.el;
  const area = winLayer.getBoundingClientRect();
  let start = { x: ev.clientX, y: ev.clientY, l: el.offsetLeft, t: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
  const before = { w: el.offsetWidth, h: el.offsetHeight };
  const MIN_W = 320;
  const MIN_H = 200;
  let zone = null;
  let preview = null;
  let lifted = false; // a maximised or snapped window has been pulled back to its normal size
  if (mode !== 'move' && win.snapped) {
    // Resizing a snapped window makes it an ordinary window of that size.
    win.snapped = null;
    el.classList.remove('snapped');
    Object.assign(el.style, { left: start.l + 'px', top: start.t + 'px', width: start.w + 'px', height: start.h + 'px' });
  }
  document.body.classList.add('dragging');
  const showPreview = (z) => {
    if (z === zone) return;
    zone = z;
    if (!z) {
      preview?.remove();
      preview = null;
      return;
    }
    if (!preview) {
      // Grow out of the window's own outline.
      preview = document.createElement('div');
      preview.className = 'snap-preview';
      Object.assign(preview.style, { left: el.offsetLeft + 'px', top: el.offsetTop + 'px', width: el.offsetWidth + 'px', height: el.offsetHeight + 'px' });
      winLayer.append(preview);
      void preview.offsetWidth;
    }
    Object.assign(preview.style, { left: z === 'right' ? '50%' : '0', top: '0', width: z === 'max' ? '100%' : '50%', height: '100%' });
  };
  const move = (e) => {
    if (mode === 'move' && !lifted && (win.maximized || win.snapped)) {
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < 5) return;
      // Pull it off the edge: back to its normal size, kept under the pointer.
      const ratio = (start.x - area.left - el.offsetLeft) / el.offsetWidth;
      const w = win.snapped ? win.restoreRect.w : parseFloat(el.style.width) || 640;
      const hgt = win.snapped ? win.restoreRect.h : parseFloat(el.style.height) || 420;
      win.maximized = false;
      win.snapped = null;
      el.classList.remove('maximized', 'snapped', 'animating');
      const l = e.clientX - area.left - ratio * w;
      const t = Math.max(0, e.clientY - area.top - 17);
      Object.assign(el.style, { left: l + 'px', top: t + 'px', width: w + 'px', height: hgt + 'px' });
      start = { x: e.clientX, y: e.clientY, l, t, w, h: hgt };
      lifted = true;
    }
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    let { l, t, w, h: hh } = start;
    if (mode === 'move') {
      l += dx;
      t += dy;
      l = Math.max(80 - w, Math.min(l, area.width - 80));
      t = Math.max(0, Math.min(t, area.height - 34));
      if (dx || dy) showPreview(snapZone(e, area));
    } else {
      if (mode.includes('e')) w = Math.max(MIN_W, start.w + dx);
      if (mode.includes('s')) hh = Math.max(MIN_H, start.h + dy);
      if (mode.includes('w')) {
        w = Math.max(MIN_W, start.w - dx);
        l = start.l + start.w - w;
      }
      if (mode.includes('n')) {
        hh = Math.max(MIN_H, Math.min(start.h - dy, start.t + start.h));
        t = start.t + start.h - hh;
      }
    }
    Object.assign(el.style, { left: l + 'px', top: t + 'px', width: w + 'px', height: hh + 'px' });
  };
  const up = () => {
    document.body.classList.remove('dragging');
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    const z = zone;
    showPreview(null);
    if (z === 'max') {
      // Keep a sensible size to come back to, then maximise.
      Object.assign(el.style, { left: Math.max(8, start.l) + 'px', top: '24px', width: start.w + 'px', height: start.h + 'px' });
      if (!win.maximized) win.toggleMax();
    } else if (z) {
      Object.assign(el.style, { width: start.w + 'px', height: start.h + 'px' });
      win.snap(z);
    } else if (el.offsetWidth !== before.w || el.offsetHeight !== before.h) {
      fireWindowEvent(win, 'resize'); // resized by hand, or pulled off an edge
    }
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

// "Show desktop": minimise everything, or bring back what was minimised that way.
let tuckedAway = [];
export function toggleShowDesktop() {
  const visible = wm.wins.filter((w) => !w.minimized && w.workspace === wm.ws);
  if (visible.length) {
    tuckedAway = visible.sort((a, b) => a.el.style.zIndex - b.el.style.zIndex);
    for (const w of tuckedAway) w.minimize();
  } else {
    for (const w of tuckedAway) if (wm.wins.includes(w)) w.focus();
    tuckedAway = [];
  }
}

// ---- workspaces
function applyWorkspace() {
  for (const w of wm.wins) {
    const away = w.workspace !== wm.ws;
    w.el.classList.toggle('ws-hidden', away);
    w.dockEl.classList.toggle('ws-other', away);
  }
}
function dropFocus() {
  if (!wm.focused || wm.focused.workspace === wm.ws) return;
  wm.focused.el.classList.remove('focused');
  wm.focused.dockEl.classList.remove('active');
  wm.focused = null;
  setActiveTitle('');
}

export function switchWorkspace(id) {
  if (!wm.workspaces.includes(id) || id === wm.ws) return;
  wm.ws = id;
  dropFocus();
  applyWorkspace();
  focusTop();
  changed();
}

// Resolves to the new workspace's id, or null when there are already five.
export function addWorkspace() {
  if (wm.workspaces.length >= MAX_WORKSPACES) return null;
  const id = wm.nextWs++;
  wm.workspaces.push(id);
  changed();
  return id;
}

// Its windows move to the workspace before it (or after it, for the first).
export function removeWorkspace(id) {
  const i = wm.workspaces.indexOf(id);
  if (i < 0 || wm.workspaces.length === 1) return;
  const to = wm.workspaces[i - 1] ?? wm.workspaces[i + 1];
  for (const w of wm.wins) if (w.workspace === id) w.workspace = to;
  wm.workspaces.splice(i, 1);
  if (wm.ws === id) {
    wm.ws = null;
    switchWorkspace(to);
  } else {
    applyWorkspace();
    changed();
  }
}

export function moveToWorkspace(win, id) {
  if (!wm.workspaces.includes(id) || win.workspace === id) return;
  win.workspace = id;
  dropFocus();
  applyWorkspace();
  if (!wm.focused) focusTop();
  changed();
}

// After logout: back to a single workspace.
export function resetWorkspaces() {
  wm.workspaces = [1];
  wm.ws = 1;
  wm.nextWs = 2;
  applyWorkspace();
  changed();
}
