// Tablet mode on or off: which of the two layouts is on screen. Kept in this
// browser (a tablet stays a tablet, a computer a computer), not in the
// settings on the host. Both layouts and 設定 read it here; switching emits
// EVENTS.tabletChanged, and the tablet layout (shell/tablet/mode.js) does the
// rest: the window policy, the class on <html>, the fade.
import { store } from '../core/store.js';
import { emit, EVENTS } from '../core/events.js';
import { dialog } from './notify.js';
import { tt } from '../core/i18n.js';

const KEY = 'tablet';
let on = store.get(KEY, false) === true;

export const isTablet = () => on;

export function setTablet(next) {
  next = !!next;
  if (next === on) return;
  on = next;
  store.set(KEY, on);
  emit(EVENTS.tabletChanged, on);
}

// What the buttons call: asks first, then switches.
export async function askTablet(next) {
  if (!!next === on) return false;
  const ok = await dialog(next
    ? {
      title: tt('切換到平板模式？'),
      message: tt('應用程式會一次一個填滿畫面，工作列換成平板的 Dock。之後可以從 Dock 的「桌面模式」切回來。'),
      buttons: [{ label: tt('取消'), value: false, cancel: true }, { label: tt('切換'), value: true, default: true }],
    }
    : {
      title: tt('切換到桌面模式？'),
      message: tt('應用程式會回到可以移動、調整大小的視窗，Dock 換回工作列。'),
      buttons: [{ label: tt('取消'), value: false, cancel: true }, { label: tt('切換'), value: true, default: true }],
    });
  if (ok) setTablet(next);
  return ok;
}
