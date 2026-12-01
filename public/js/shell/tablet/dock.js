// The tablet dock, always at the bottom, in three parts, and the home button
// in the bottom right corner:
//   pinned apps | the three apps used most recently | 桌面模式, 多工, 應用程式庫     ⌂
// The pinned apps are the dock's own (settings: tablet.dock; a few everyday
// apps until it is changed). A pinned app that is running gets a dot instead
// of a second icon. Tapping the app in front again goes back home, as ⌂ does.
// Hold an app in the dock or in the library to drag it: onto the home screen
// for a shortcut there, onto the dock to pin it, onto the red bar at the top
// to take it off the dock. Only apps can be dropped on the dock (drag.js).
//   多工: every open app as a card; tap one to go to it, × to close it, an
//         empty spot for the home screen.
//   應用程式庫: every app, with a search box, the account and 登出.
import { h } from '../../core/dom.js';
import { on, EVENTS } from '../../core/events.js';
import { conn } from '../../kernel/rpc.js';
import { getSettings } from '../../kernel/settings.js';
import { tt, tm, translateDom } from '../../core/i18n.js';
import { wm, winLayer, onWindowsChange } from '../../kernel/wm.js';
import { listApps, getApp, launchApp, missingFor } from '../../kernel/apps.js';
import { cloneWindow, copyScroll } from '../window-copy.js';
import { screenEl } from '../screen.js';
import { hostLabel } from '../../kernel/sessions.js';
import { logout } from '../../kernel/lifecycle.js';
import { isTablet, askTablet } from '../../kernel/tablet-mode.js';
import { setTabletLayout } from './layout.js';
import { setEditing, setUnpin } from './home.js';
import { addDropZone, holdToDrag } from './drag.js';

const EVERYDAY = ['files', 'editor', 'terminal', 'settings'];
const RECENT = 3;
const svg = (body) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICON = {
  desktop: svg('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M9 20h6M12 16v4"/>'),
  switcher: svg('<rect x="3" y="7" width="12" height="13" rx="2"/><path d="M7 4h10a2 2 0 0 1 2 2v10"/>'),
  library: svg('<rect x="3.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.8"/>'),
  home: svg('<path d="M3.5 11 12 4l8.5 7"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-5.5h4V20"/>'),
};

// ---- which app a window is, and which windows were used last
const appOf = (win) => getApp(win.app) || null;
let order = []; // windows, the one used most recently first
onWindowsChange(() => {
  order = order.filter((w) => wm.wins.includes(w));
  for (const w of wm.wins) if (!order.includes(w)) order.push(w);
  if (wm.focused) order = [wm.focused, ...order.filter((w) => w !== wm.focused)];
  render();
  if (!switcher.hidden) showSwitcher(); // a window closed or opened meanwhile
});
const windowsOf = (id) => order.filter((w) => appOf(w)?.id === id);
const pinnedIds = () => (getSettings().tablet.dock ?? EVERYDAY).filter((id) => getApp(id));
const savePins = (dock) => setTabletLayout({ dock });
const pin = (id) => !pinnedIds().includes(id) && savePins([...pinnedIds(), id]);
setUnpin((id) => savePins(pinnedIds().filter((x) => x !== id)));

function goHome() {
  wm.focused?.minimize();
}

// Tap on an app in the dock: back to its last window, home if it is in front, or start it.
function openApp(id) {
  const win = windowsOf(id)[0];
  if (!win) return launchApp(id);
  if (wm.focused === win) return goHome();
  win.focus();
}

// ---- the dock
const pins = h('div', { class: 'td-part td-pins' });
const recent = h('div', { class: 'td-part td-recent' });
const tool = (cls, label, icon, run) => h('button', { type: 'button', class: 'td-btn ' + cls, title: label, 'aria-label': label, 'data-i18n-title': label, 'data-i18n-aria-label': label, html: icon, onclick: run });
const tools = h('div', { class: 'td-part td-tools' },
  tool('td-desktop', tm('桌面模式'), ICON.desktop, () => askTablet(false)),
  tool('td-switcher', tm('多工'), ICON.switcher, () => (switcher.hidden ? showSwitcher() : hideOverlays())),
  tool('td-library', tm('應用程式庫'), ICON.library, () => (library.hidden ? showLibrary() : hideOverlays())));
const homeBtn = tool('td-home', tm('回到主畫面'), ICON.home, () => {
  hideOverlays();
  goHome();
});
const dock = h('nav', { id: 'tablet-dock', 'aria-label': tm('Dock'), 'data-i18n-aria-label': tm('Dock') }, pins, h('span', { class: 'td-sep' }), recent, h('span', { class: 'td-sep' }), tools, homeBtn);
screenEl.append(dock);

// ---- dragging apps out of the dock and the library, and onto the dock
const appPayload = (el, from) => {
  const app = getApp(el.dataset.app);
  return app ? { payload: { type: 'app', app: app.id, from }, icon: app.icon() } : null;
};
// picking an app up shows the home screen in edit mode, where it can land
const toHomeEditing = () => {
  hideOverlays();
  goHome();
  setEditing(true);
};
holdToDrag(dock, '.td-app', { pick: (el) => appPayload(el, el.closest('.td-pins') ? 'dock' : 'recent'), started: toHomeEditing });
addDropZone({
  el: () => (isTablet() ? dock : null),
  accepts: (p) => !!p.app && !!getApp(p.app), // apps only: no files or folders
  over: (on) => dock.classList.toggle('drop-ok', on),
  drop: (p) => pin(p.app),
});

const appButton = (app, { running }) =>
  h('button', {
    type: 'button',
    class: 'td-app' + (running ? ' running' : '') + (wm.focused && appOf(wm.focused)?.id === app.id ? ' front' : '') + (missingFor(app).length ? ' needs' : ''),
    'data-app': app.id,
    title: tt(app.name),
    'aria-label': tt(app.name),
    onclick: () => {
      hideOverlays();
      openApp(app.id);
    },
  }, h('span', { class: 'ico', html: app.icon() }));

function render() {
  dock.dataset.size = getSettings().tablet.iconSize; // 設定 › 平板 › 桌面 › 介面大小: the dock and the home screen together
  homeBtn.disabled = !wm.focused;
  const pinned = pinnedIds();
  pins.replaceChildren(...pinned.map((id) => appButton(getApp(id), { running: windowsOf(id).length > 0 })));
  const others = [];
  for (const w of order) {
    const app = appOf(w);
    if (app && !pinned.includes(app.id) && !others.includes(app)) others.push(app);
  }
  recent.replaceChildren(...others.slice(0, RECENT).map((app) => appButton(app, { running: true })));
  recent.hidden = !recent.children.length;
  recent.previousElementSibling.hidden = recent.hidden; // no empty part between two separators
}

// ---- overlays (多工 and 應用程式庫)
const switcher = h('div', { id: 'tablet-switcher', class: 'tablet-overlay', hidden: true });
const library = h('div', { id: 'tablet-library', class: 'tablet-overlay', hidden: true });
winLayer.append(switcher, library);

function hideOverlays() {
  switcher.hidden = true;
  library.hidden = true;
  switcher.replaceChildren(); // the copies of the windows are not kept
}

const CARD_W = 300;
function showSwitcher() {
  library.hidden = true;
  const area = winLayer.getBoundingClientRect();
  const scale = Math.min(CARD_W / area.width, 1);
  const cards = order.map((win) => {
    const copy = cloneWindow(win, { width: area.width, height: area.height, scale });
    copy.classList.add('focused'); // shown as it looks in front, not hidden
    const stage = h('div', { class: 'ts-stage' }, copy);
    Object.assign(stage.style, { width: Math.round(area.width * scale) + 'px', height: Math.round(area.height * scale) + 'px' });
    const card = h('div', { class: 'ts-card', 'data-app': appOf(win)?.id || '' },
      h('div', { class: 'ts-title' },
        h('span', { class: 'ico', html: win.dockEl.querySelector('.ico').innerHTML }),
        h('span', { class: 'lbl' }, win.title),
        h('button', { type: 'button', class: 'ts-close', title: tt('關閉'), 'aria-label': tt('關閉'), onclick: async (ev) => {
          ev.stopPropagation();
          await win.close(); // asks first when there is unsaved work; the list redraws itself
        } }, '×')),
      stage);
    card.addEventListener('click', (ev) => {
      ev.stopPropagation();
      hideOverlays();
      win.focus();
    });
    return { card, win, copy };
  });
  switcher.replaceChildren(cards.length
    ? h('div', { class: 'ts-row' }, cards.map((c) => c.card))
    : h('div', { class: 'ts-empty' }, tt('沒有開啟的應用程式')));
  switcher.hidden = false;
  for (const c of cards) copyScroll(c.win, c.copy);
}
// an empty spot: the home screen, as on a phone
switcher.addEventListener('click', () => {
  hideOverlays();
  goHome();
});

const search = h('input', { type: 'search', class: 'tl-search', placeholder: tm('搜尋應用程式'), 'data-i18n-placeholder': tm('搜尋應用程式'), 'aria-label': tm('搜尋應用程式'), 'data-i18n-aria-label': tm('搜尋應用程式') });
const appGrid = h('div', { class: 'tl-grid' });
const who = h('span', { class: 'tl-who' });
const libraryBox = h('div', { class: 'tl-box' },
  h('div', { class: 'tl-head' }, search, who,
    h('button', { type: 'button', class: 'tl-logout', 'data-i18n': tm('登出'), onclick: () => {
      hideOverlays();
      logout();
    } }, tm('登出'))),
  appGrid);
library.append(libraryBox);
library.addEventListener('click', (ev) => ev.target === library && hideOverlays());
libraryBox.addEventListener('click', (ev) => ev.stopPropagation());

function paintLibrary() {
  const q = search.value.trim().toLowerCase();
  const apps = listApps().filter((app) => app.startMenu && (!q || tt(app.name).toLowerCase().includes(q) || app.id.includes(q)));
  appGrid.replaceChildren(...(apps.length ? apps.map((app) =>
    h('button', { type: 'button', class: 'tl-app' + (missingFor(app).length ? ' needs' : ''), 'data-app': app.id, onclick: () => {
      hideOverlays();
      openApp(app.id);
    } }, h('span', { class: 'ico', html: app.icon() }), h('span', { class: 'name' }, tt(app.name))))
    : [h('div', { class: 'tl-none' }, tt('找不到應用程式'))]));
}
search.addEventListener('input', paintLibrary);
holdToDrag(appGrid, '.tl-app', { pick: (el) => appPayload(el, 'library'), started: toHomeEditing });

function showLibrary() {
  hideOverlays();
  search.value = '';
  who.textContent = conn.info ? hostLabel(conn.info) : '';
  paintLibrary();
  library.hidden = false;
}

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && isTablet() && (!switcher.hidden || !library.hidden)) hideOverlays();
});
translateDom(dock);
translateDom(library);
on(EVENTS.settingsChanged, render);
on(EVENTS.appsRequirements, render);
on(EVENTS.appsChanged, render);
on(EVENTS.langChanged, render);
on(EVENTS.tabletChanged, hideOverlays);
on(EVENTS.sessionEnd, () => {
  hideOverlays();
  order = [];
  render();
});
render();
