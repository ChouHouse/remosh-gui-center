// User settings, stored on the SSH host in ~/.remosh-gui/setting.inv-remosh_gui-config
// (JSON) so they follow the account rather than the browser. Like every
// .inv-* file it is never listed in the GUI. Earlier versions used
// setting.json; it is moved over at the first login.
//
// Only system settings belong here; an app keeps its own data with
// kernel/app-store.js, in ~/.remosh-gui/app/<app id>/.
//
// To add a setting: give it a default in DEFAULTS, validate it in normalise(),
// and react to it in apply() or by listening for the `settings:changed` event.
import { conn, rpc } from './rpc.js';
import { P } from '../core/path.js';
import { on, emit, EVENTS } from '../core/events.js';
import { toast } from './notify.js';
import { toBase64, fromBase64 } from '../core/text-codec.js';
import { tt } from '../core/i18n.js';

export const SETTINGS_DIR = '.remosh-gui';
export const SETTINGS_FILE = 'setting.inv-remosh_gui-config';
const LEGACY_FILE = 'setting.json';
export const ANIMATION_SPEEDS = { fast: 120, normal: 200, slow: 350 }; // milliseconds

const DEFAULTS = {
  system: {
    lang: 'auto', // 'auto' (follow the browser) or a language id from core/i18n.js
    hiddenOpenWith: [], // ids of the apps whose 「用 … 開啟」 is left out of the right-click menus
    openWith: {}, // extension → id of the app that last opened it; kept quietly, there is no page for it
  },
  animation: { enabled: true, speed: 'normal' },
  taskbar: {
    autoHide: false, // slide away until the pointer reaches the bottom edge
    size: 'medium', // 'small' | 'medium' | 'large'
    labels: true, // show window titles next to the icons
    float: false, // off: a bar along the bottom edge; on: a floating dock
    align: 'left', // 'left' | 'center'
    clock: true, // show the time
    workspaces: true, // show the workspace button next to the clock
    pinned: [], // app ids kept on the taskbar as launchers
    group: false, // one entry per app instead of one per window
  },
  start: {
    pinned: null, // app ids pinned to the start menu, in order; null = every app
  },
  tablet: {
    // the home screen of tablet mode (shell/tablet); whether a browser is in
    // tablet mode is kept in that browser, not here
    iconSize: 'medium', // 'small' | 'medium' | 'large'
    sort: 'name', // 'name' | 'kind' (folders, apps, shortcuts, files) | 'date' (newest first)
    labels: true, // names under the icons
    dock: null, // app ids pinned to the tablet dock, in order; null = a few everyday apps
  },
  style: {
    mode: 'auto', // 'auto' (follow the device), 'light' or 'dark'
    controls: 'left', // which end of the title bar holds close / minimise / maximise
    color: 'default', // the system colour; see shell/style.js
    wallpaper: null, // file name in ~/.remosh-gui/wallpaper currently shown, or null
    wallpapers: [], // the last few uploads, most recently used first
  },
};

export const WALLPAPER_DIR = 'wallpaper';
export const MAX_WALLPAPERS = 5;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;


let raw = {}; // the file as last read, so keys this version does not know survive a save
let current = structuredClone(DEFAULTS);

function normalise(obj) {
  const a = obj?.animation;
  return {
    system: {
      lang: ['zh-TW', 'en', 'ja'].includes(obj?.system?.lang) ? obj.system.lang : DEFAULTS.system.lang,
      hiddenOpenWith: Array.isArray(obj?.system?.hiddenOpenWith)
        ? [...new Set(obj.system.hiddenOpenWith.filter((id) => typeof id === 'string' && /^[a-z0-9-]{1,32}$/.test(id)))]
        : [],
      openWith: Object.fromEntries(Object.entries(obj?.system?.openWith && typeof obj.system.openWith === 'object' ? obj.system.openWith : {})
        .filter(([ext, id]) => /^[a-z0-9_+-]{1,24}$/.test(ext) && typeof id === 'string' && /^[a-z0-9-]{1,32}$/.test(id)).slice(0, 300)),
    },
    animation: {
      enabled: typeof a?.enabled === 'boolean' ? a.enabled : DEFAULTS.animation.enabled,
      speed: Object.hasOwn(ANIMATION_SPEEDS, a?.speed) ? a.speed : DEFAULTS.animation.speed,
    },
    start: {
      pinned: Array.isArray(obj?.start?.pinned)
        ? [...new Set(obj.start.pinned.filter((id) => typeof id === 'string' && /^[a-z0-9-]{1,32}$/.test(id)))]
        : null,
    },
    style: normaliseStyle(obj?.style),
    tablet: {
      iconSize: ['small', 'medium', 'large'].includes(obj?.tablet?.iconSize) ? obj.tablet.iconSize : DEFAULTS.tablet.iconSize,
      sort: ['name', 'kind', 'date'].includes(obj?.tablet?.sort) ? obj.tablet.sort : DEFAULTS.tablet.sort,
      labels: obj?.tablet?.labels !== false,
      dock: Array.isArray(obj?.tablet?.dock)
        ? [...new Set(obj.tablet.dock.filter((id) => typeof id === 'string' && /^[a-z0-9-]{1,32}$/.test(id)))].slice(0, 12)
        : null,
    },
    taskbar: {
      autoHide: obj?.taskbar?.autoHide === true,
      size: ['small', 'medium', 'large'].includes(obj?.taskbar?.size) ? obj.taskbar.size : DEFAULTS.taskbar.size,
      labels: obj?.taskbar?.labels !== false,
      // Before there was a separate switch, 'center' meant the floating dock.
      float: typeof obj?.taskbar?.float === 'boolean' ? obj.taskbar.float : obj?.taskbar?.align === 'center',
      align: obj?.taskbar?.align === 'center' ? 'center' : 'left',
      clock: obj?.taskbar?.clock !== false,
      workspaces: obj?.taskbar?.workspaces !== false,
      group: obj?.taskbar?.group === true,
      pinned: [...new Set((Array.isArray(obj?.taskbar?.pinned) ? obj.taskbar.pinned : []).filter((v) => typeof v === 'string' && /^[a-z0-9-]{1,32}$/.test(v)))].slice(0, 20),
    },
  };
}

const COLOR_ID = /^[a-z-]{1,24}$/;

function normaliseStyle(st) {
  const wallpapers = [...new Set((Array.isArray(st?.wallpapers) ? st.wallpapers : []).filter((n) => typeof n === 'string' && FILE_NAME.test(n)))].slice(0, MAX_WALLPAPERS);
  return {
    mode: ['auto', 'light', 'dark'].includes(st?.mode) ? st.mode : DEFAULTS.style.mode,
    controls: st?.controls === 'right' ? 'right' : 'left',
    // Earlier files kept the colour as `tint`, then per app in `tints`.
    color: [st?.color, st?.tints?.files, st?.tint].find((v) => typeof v === 'string' && COLOR_ID.test(v)) || DEFAULTS.style.color,
    wallpaper: wallpapers.includes(st?.wallpaper) ? st.wallpaper : null,
    wallpapers,
  };
}

function apply() {
  const root = document.documentElement;
  root.classList.toggle('no-anim', !current.animation.enabled);
  root.style.setProperty('--anim', animationMs() + 'ms');
  emit(EVENTS.settingsChanged, getSettings());
}

export const getSettings = () => structuredClone(current);
// The file as read, including keys this version no longer uses (for moving them elsewhere).
export const rawSettings = () => structuredClone(raw);
export const settingsDir = () => P.join(conn.info.home, SETTINGS_DIR);
export const settingsPath = () => P.join(settingsDir(), SETTINGS_FILE);
export const wallpaperDir = () => P.join(settingsDir(), WALLPAPER_DIR);
// Duration of UI transitions; 0 when animations are switched off.
export const animationMs = () => (current.animation.enabled ? ANIMATION_SPEEDS[current.animation.speed] : 0);

let legacy = false; // loaded from setting.json: move it to the new name

async function readSettingsFile() {
  try {
    return await rpc('read', { path: settingsPath() });
  } catch (err) {
    if (err.code !== 'not-found') throw err;
    const res = await rpc('read', { path: P.join(settingsDir(), LEGACY_FILE) });
    legacy = true;
    return res;
  }
}

export async function loadSettings() {
  raw = {};
  legacy = false;
  try {
    const res = await readSettingsFile();
    const parsed = JSON.parse(new TextDecoder().decode(fromBase64(res.data)));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) raw = parsed;
    else throw new SyntaxError('not an object');
  } catch (err) {
    if (err instanceof SyntaxError) toast(tt('設定檔的格式不正確，先使用預設設定'), true);
    else if (err.code !== 'not-found') toast(tt('無法讀取設定檔：{0}', err.message), true);
  }
  current = normalise(raw);
  apply();
}

// Writes go to the host one at a time, in the order they were asked for.
let saveQueue = Promise.resolve();
function writeFile(clean) {
  const run = async () => {
    await ready; // never write before the file on the host has been read
    const file = { ...raw, version: 1, ...clean };
    delete file.files; // earlier versions kept file associations and the file cabinet's sidebar here
    if (file.style) {
      delete file.style.tint; // both replaced by style.color
      delete file.style.tints;
    }
    await rpc('mkdir', { path: settingsDir() });
    await rpc('write', { path: settingsPath(), data: toBase64(new TextEncoder().encode(JSON.stringify(file, null, 2) + '\n')) });
    raw = raw.files ? { ...file, files: raw.files } : file; // still readable this session, for the file cabinet's one-time move
    emit(EVENTS.fsChanged, settingsDir());
  };
  const result = saveQueue.then(run);
  saveQueue = result.catch(() => {});
  return result;
}

// Writes the file first; the new values take effect only if that succeeded.
export async function saveSettings(next) {
  const clean = normalise(next);
  await writeFile(clean);
  current = clean;
  apply();
}

// Change one thing and save, e.g. updateSettings((s) => { s.system.lang = 'en'; }).
// With { optimistic: true } the change shows at once and is saved in the
// background; if the save fails it is undone and the returned promise rejects.
export async function updateSettings(mutate, { optimistic = false } = {}) {
  await ready;
  const next = getSettings();
  mutate(next);
  if (!optimistic) return saveSettings(next);
  const before = current;
  const clean = normalise(next);
  current = clean;
  apply();
  try {
    await writeFile(clean);
  } catch (err) {
    if (current === clean) {
      current = before;
      apply();
    }
    throw err;
  }
}

let ready = Promise.resolve();
export const whenSettingsReady = () => ready;
on(EVENTS.sessionStart, () => {
  ready = loadSettings();
  // Settings found under the old name: write them under the new one, then drop the old file.
  ready.then(async () => {
    if (!legacy) return;
    legacy = false;
    try {
      await writeFile(normalise(raw));
      await rpc('remove', { path: P.join(settingsDir(), LEGACY_FILE) });
    } catch {
      /* stays where it was; tried again at the next login */
    }
  });
});
on(EVENTS.sessionEnd, () => {
  raw = {};
  current = structuredClone(DEFAULTS);
  apply();
});
apply();
