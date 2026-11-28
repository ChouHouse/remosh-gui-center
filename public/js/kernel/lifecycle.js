// The signed-in session's lifecycle: the apps that start by themselves after
// login, logging out (closing every window), and the browser's warning before
// leaving the page with unsaved work. Showing and hiding the screen is the
// shell's part (shell/screen.js).
import { dialog } from './notify.js';
import { conn } from './rpc.js';
import { emit, EVENTS } from '../core/events.js';
import { wm } from './wm.js';
import { listApps, launchApp, unsavedCount } from './apps.js';
import { tt } from '../core/i18n.js';

// Opens every app registered with `autostart`. The shell calls it once the
// screen is visible, since a window measures the screen when it opens.
export function autostartApps() {
  for (const app of listApps()) if (app.autostart) launchApp(app.id);
}

export async function logout() {
  const dirty = unsavedCount();
  if (dirty) {
    const ok = await dialog({
      title: tt('確定要登出嗎？'),
      message: tt('還有 {0} 個檔案尚未儲存，登出後修改會遺失。', dirty),
      buttons: [{ label: tt('取消'), value: false, cancel: true, default: true }, { label: tt('登出'), value: true, danger: true }],
    });
    if (!ok) return;
  }
  conn.closing = true;
  conn.info = null;
  conn.ws?.close();
  for (const win of [...wm.wins]) await win.close(true);
  wm.cascade = 0;
  emit(EVENTS.sessionEnd);
}

window.addEventListener('beforeunload', (ev) => {
  if (unsavedCount()) {
    ev.preventDefault();
    ev.returnValue = '';
  }
});
