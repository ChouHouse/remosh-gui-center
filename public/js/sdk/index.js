// The App SDK: the one API an app uses to talk to the system. Built-in apps
// import it (and the pure helpers in core/); they never import kernel/ or
// shell/ directly (scripts/check-layers.mjs enforces this). Installed packages
// (.rgapp, phase 6 of docs/REFACTOR.md) get the same shape over postMessage.
//
//   import { apps, fs, windows, ui, storage, session, events, i18n } from '../../sdk/index.js';
//
// Everything here is a thin, stable front: the kernel and the shell may change
// underneath, the names below may not (add, do not rename).
import { rpc, conn } from '../kernel/rpc.js';
import { on, emit, EVENTS } from '../core/events.js';
import { tt, tm, addStrings, getLang } from '../core/i18n.js';
import { registerApp, useAppStyle, getApp, listApps, launchApp } from '../kernel/apps.js';
import { createWindow, wm, windowPolicy } from '../kernel/wm.js';
import { readFile, writeFile } from '../kernel/file-io.js';
import { appStore } from '../kernel/app-store.js';
import { openFile, openWithItems } from '../kernel/file-open.js';
import { readShortcut, shortcutKind } from '../kernel/shortcuts.js';
import { acceptsDrop, dropAction, dropInto } from '../kernel/file-drop.js';
import { putFiles, takeFiles, clearFiles, cutPaths } from '../kernel/file-clipboard.js';
import { isPinned, pinApp } from '../kernel/start-pins.js';
import { getSettings, rawSettings, saveSettings, updateSettings } from '../kernel/settings.js';
import { toast, dialog } from '../shell/ui.js';
import { showContextMenu } from '../shell/context-menu.js';
import { pickPath } from '../shell/picker.js';
import { attachMenuBar } from '../shell/menubar.js';
import { attachMarquee } from '../shell/marquee.js';
import { makeDraggable, registerDropTarget } from '../shell/drag.js';
import { createTerminalView, shellQuote, COPY_KEY, PASTE_KEY } from '../shell/terminal-view.js';
import { COLORS, MODES, effectiveMode, systemColor, setColor, setMode, setControls, onDeviceModeChange, wallpaperUrl, uploadWallpaper, useWallpaper, clearWallpaper } from '../shell/style.js';
import { setTaskbar } from '../shell/desktop/taskbar.js';
import { setTabletLayout } from '../shell/tablet/layout.js';

// ---- apps: registering this app, finding and starting others
//   register({ id, name, icon, launch, order?, startMenu?, autostart?, extensions?, folders?, unsavedCount?, requires? })
//   (see kernel/apps.js for every field)
export const apps = {
  register: registerApp,
  useStyle: useAppStyle, //  useStyle(import.meta.url[, 'style.css']): the app's stylesheet, next to its code
  get: getApp,
  list: listApps,
  launch: launchApp, //      launch(id, args)
};

// ---- session: who is logged in where
export const session = {
  get home() {
    return conn.info?.home || '/';
  },
  get user() {
    return conn.info?.username || '';
  },
  get info() {
    return conn.info ? { ...conn.info } : null; // { home, username, host, port, mode, domain }
  },
  get connected() {
    return !!conn.ws && !!conn.info;
  },
};

// ---- fs: files on the host. Paths are absolute. Errors carry .code
// ('not-found', 'permission-denied', 'exists', 'changed-on-server' …).
const op = (name) => (args) => rpc(name, args);
export const fs = {
  realpath: (path) => rpc('realpath', { path }).then((r) => r.path),
  stat: (path) => rpc('stat', { path }).then((r) => r.entry),
  list: (path) => rpc('list', { path }), //                 -> { path, entries: [{ name, type, size, mtime, mode, … }] }
  read: op('read'), //                                      ({ path }) -> { data (base64), size, mtime, … }
  write: op('write'), //                                    ({ path, data, expectMtime?, force? }) -> { size, mtime }
  readChunk: op('readChunk'), //                            ({ path, offset, length }) -> { data, eof, size }
  writeChunk: op('writeChunk'), //                          ({ path, offset, data, last? })
  mkdir: (path, mode) => rpc('mkdir', mode == null ? { path } : { path, mode }), // -> { path, created }
  remove: (path) => rpc('remove', { path }),
  copy: (from, to) => rpc('copy', { from, to }),
  move: (from, to) => rpc('move', { from, to }),
  chmod: (path, mode) => rpc('chmod', { path, mode }),
  readFile, //                                              (path, { onProgress }) -> Uint8Array (any size, in pieces)
  writeFile, //                                             (path, bytes, { expectMtime, force, onProgress })
  stream: { open: op('streamOpen'), close: op('streamClose') }, // a URL a <video>/<audio> can play
  // tell the others what changed, and hear about it
  changed: (dir) => emit(EVENTS.fsChanged, dir),
  moved: (from, to) => emit(EVENTS.fsMoved, from, to),
  onChanged: (fn) => on(EVENTS.fsChanged, fn), //           fn(dir); returns a function that stops listening
  onMoved: (fn) => on(EVENTS.fsMoved, fn), //               fn(from, to)
};

// ---- server: an app's own server functions (src/ops; server/apps/<id>/ from phase 5 on)
export const server = {
  call: (name, args = {}) => rpc(name, args),
};

// ---- windows
//   open({ app, title, appName, iconHtml, width, height }) -> a window (see the comment at the top of kernel/wm.js:
//   win.on('beforeclose' | 'close' | 'focus' | 'minimize' | 'resize' | 'navigate', fn), setTitle, setTools, close …)
export const windows = {
  open: createWindow,
  focused: () => wm.focused,
  list: () => [...wm.wins],
  policy: () => ({ ...windowPolicy() }), // what the current layout allows (move, resize, maximize …)
};

// ---- ui: dialogs, menus and the other shared parts
export const ui = {
  toast, //                 toast(text, isError?)
  dialog, //                dialog({ title, message, buttons: [{ label, value, default?, cancel?, danger? }], input? }) -> value
  contextMenu: showContextMenu, // contextMenu(event, [{ label, run, enabled?, danger?, checked? } | null])
  pickPath, //              pickPath({ mode: 'file' | 'folder' | 'save', title?, start?, name? }) -> path | null
  menuBar: attachMenuBar, //     menuBar(element, menus, onClose)
  marquee: attachMarquee, //     rubber-band selection
  drag: { makeDraggable, registerDropTarget },
  terminal: { view: createTerminalView, quote: shellQuote, COPY_KEY, PASTE_KEY },
  // the look in use, to read (設定 changes it through system.style)
  theme: { mode: effectiveMode, onDeviceModeChange }, // mode() -> 'light' | 'dark'
};

// ---- files: opening files with apps, shortcuts, the file clipboard, drops
export const files = {
  open: openFile, //                 open(path, size): with the app chosen for its kind
  openWithItems, //                  the 「用 … 開啟」 entries for a context menu
  shortcut: { read: readShortcut, kind: shortcutKind },
  drop: { accepts: acceptsDrop, action: dropAction, into: dropInto },
  clipboard: { put: putFiles, take: takeFiles, clear: clearFiles, cutPaths },
  pins: { isPinned, pin: pinApp }, //  the start menu's pinned apps
};

// ---- storage: this app's own saved data, on the host (~/.remosh-gui/app/<id>/)
//   storage(appId, { defaults, migrate? }) -> { get, set, remove, onChange, folder }
export const storage = appStore;

// ---- events: what happens in the system (EVENTS in core/events.js)
export const events = { on, EVENTS };

// ---- i18n: the interface language (source texts are Traditional Chinese)
export const i18n = {
  t: tt, //            t('文字 {0}', arg)
  mark: tm, //         mark('文字'): a text translated later, where it is shown
  add: addStrings, //  add({ en: {…}, ja: {…} }): this app's translations
  get lang() {
    return getLang();
  },
  onChange: (fn) => on(EVENTS.langChanged, fn),
};

// ---- system: what only 設定 changes (the system settings and how the shell looks)
export const system = {
  settings: { get: getSettings, raw: rawSettings, save: saveSettings, update: updateSettings },
  style: { COLORS, MODES, effectiveMode, systemColor, setColor, setMode, setControls, onDeviceModeChange, wallpaperUrl, uploadWallpaper, useWallpaper, clearWallpaper },
  setTaskbar,
  setTabletLayout,
};

export const sdk = { apps, session, fs, server, windows, ui, files, storage, events, i18n, system };

// packages: the installed app packages (.rgapp, kernel/packages.js), for 應用程式安裝.
//   inspect(path), install(path), uninstall(id), list(), broken(), refresh(), iconHtml(svg), onChange(fn)
import { packages as installedPackages } from '../kernel/packages.js';
export const packages = installedPackages;
sdk.packages = packages;
