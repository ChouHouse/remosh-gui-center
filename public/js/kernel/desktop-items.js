// What is on the desktop: the files, folders and shortcuts in
// ~/.remosh-gui/desktop, read after login and every few seconds (while the
// page is on show), and again when something there changes. Both layouts show
// them: the desktop's icons (shell/desktop/desktop-icons.js) and the tablet's
// home screen (shell/tablet/home.js). EVENTS.desktopItems is emitted whenever
// the list changes.
//
// Each item: { entry, path, label, icon, kind, shortcut }
//   entry     the listing entry (name, type, size, mtime …)
//   kind      'app' / 'lnk' for a shortcut file, else null
//   shortcut  what a shortcut points at ({ kind: 'app', id } / { kind: 'lnk', target })
import { P, isInvisible } from '../core/path.js';
import { errText } from '../core/errors.js';
import { folderSvg, fileSvg } from '../core/icons.js';
import { on, emit, EVENTS } from '../core/events.js';
import { tt } from '../core/i18n.js';
import { toast, dialog } from './notify.js';
import { conn, rpc } from './rpc.js';
import { settingsDir, whenSettingsReady } from './settings.js';
import { getApp, launchApp } from './apps.js';
import { openFile } from './file-open.js';
import { desktopDir, shortcutKind, displayName, readShortcut } from './shortcuts.js';

let items = [];
let listed = ''; // signature of the last listing, to skip needless updates
let timer = 0;
let active = false; // signed in: the folder is being watched
const resolved = new Map(); // `${name}|${mtime}|${size}` -> { shortcut, icon }

// The desktop layout keeps its icon positions in a file in the same folder; it
// sees every listing first and returns true when the icons must be drawn again.
let listingHook = async () => false;
export const onDesktopListing = (fn) => {
  listingHook = fn;
};

const isDir = (e) => e.type === 'dir' || (e.type === 'link' && e.targetType === 'dir');
const badge = '<svg class="lnk-badge" viewBox="0 0 16 16" aria-hidden="true"><rect x="1" y="1" width="14" height="14" rx="3.5" fill="#ffffff" stroke="#8a93a0"/><path d="M5 11l6-6M6.5 5H11v4.5" fill="none" stroke="#1f2429" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// Work out what a shortcut shows: the app's icon, or its target's.
async function resolve(entry, path) {
  const key = `${entry.name}|${entry.mtime}|${entry.size}`;
  if (resolved.has(key)) return resolved.get(key);
  let out = { shortcut: null, icon: fileSvg('') };
  try {
    const shortcut = await readShortcut(path);
    if (shortcut?.kind === 'app') out = { shortcut, icon: getApp(shortcut.id)?.icon() || fileSvg('') };
    else if (shortcut?.kind === 'lnk') {
      const target = await rpc('stat', { path: shortcut.target }).catch(() => null);
      out = { shortcut, icon: (target?.entry.type === 'dir' ? folderSvg() : fileSvg(P.base(shortcut.target))) + badge };
    }
  } catch {
    /* unreadable: shown as a plain file */
  }
  resolved.set(key, out);
  return out;
}

// Reads the folder again; `force` updates the list even when nothing seems changed.
async function load(force) {
  if (!active || !conn.ws) return;
  try {
    const dir = desktopDir();
    const { entries } = await rpc('list', { path: dir });
    const stale = await listingHook(entries);
    const shown = entries.filter((e) => !isInvisible(e.name) && !e.name.startsWith('.'));
    const signature = shown.map((e) => `${e.name}|${e.type}|${e.size}|${e.mtime}`).sort().join('\n');
    if (!force && !stale && signature === listed) return;
    const next = await Promise.all(shown
      .sort((a, b) => isDir(b) - isDir(a) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
      .map(async (entry) => {
        const path = P.join(dir, entry.name);
        const kind = shortcutKind(entry.name);
        const base = { entry, path, kind, label: displayName(entry.name), shortcut: null };
        if (kind) return { ...base, ...(await resolve(entry, path)) };
        return { ...base, icon: isDir(entry) ? folderSvg() : fileSvg(entry.name) };
      }));
    if (!active) return;
    listed = signature;
    items = next;
    emit(EVENTS.desktopItems);
  } catch {
    /* keep what is shown; the next round tries again */
  }
}

function open(it) {
  if (it.kind) return openFile(it.path, it.entry.size); // shortcuts resolve themselves
  if (isDir(it.entry)) return launchApp('files', { path: it.path });
  return openFile(it.path, it.entry.size);
}

// Delete one item or a list of them (asks once).
async function remove(what) {
  const list = [what].flat();
  if (!list.length) return;
  const one = list.length === 1 ? list[0] : null;
  const ok = await dialog({
    title: one ? tt('確定要刪除「{0}」嗎？', one.label) : tt('確定要刪除這 {0} 個項目嗎？', list.length),
    message: list.every((it) => it.kind) ? tt('只會刪除捷徑，不會影響它指向的東西。') : list.some((it) => isDir(it.entry)) ? tt('資料夾裡的所有內容都會一起刪除，而且無法復原。') : tt('刪除後無法復原。'),
    buttons: [{ label: tt('取消'), value: false, cancel: true, default: true }, { label: tt('刪除'), value: true, danger: true }],
  });
  if (!ok) return;
  for (const it of list) {
    try {
      await rpc('remove', { path: it.path });
    } catch (err) {
      toast(tt('無法刪除「{0}」：{1}', it.label, errText(err)), true);
    }
  }
  emit(EVENTS.fsChanged, desktopDir());
}

export const desktopItems = () => items;
export const desktopActive = () => active;
export const reloadDesktopItems = (force) => load(force);
export const openDesktopItem = (it) => open(it);
export async function openDesktopItems(list) {
  for (const it of list) await open(it); // one at a time, in case one asks which app to use
}
export const removeDesktopItems = (what) => remove(what);
export const isFolderItem = (it) => isDir(it.entry);

on(EVENTS.fsChanged, (dir) => {
  if (active && dir === desktopDir()) load(true);
});
on(EVENTS.sessionStart, async () => {
  active = true;
  await whenSettingsReady();
  try {
    await rpc('mkdir', { path: settingsDir() });
    await rpc('mkdir', { path: desktopDir(), mode: 0o755 });
  } catch {
    /* read-only home: the desktop just stays empty */
  }
  load(true);
  clearInterval(timer);
  timer = setInterval(() => !document.hidden && load(false), 4000);
});
on(EVENTS.sessionEnd, () => {
  active = false;
  clearInterval(timer);
  items = [];
  listed = '';
  resolved.clear();
  emit(EVENTS.desktopItems);
});
