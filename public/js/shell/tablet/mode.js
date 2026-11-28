// Tablet mode on or off. Kept in this browser (a tablet stays a tablet, a
// computer a computer), not in the settings on the host. While it is on,
// <html> has the class "tablet" and the window manager works one full-screen
// app at a time (wm.tablet); the rest of shell/tablet draws the home screen,
// its dock and overlays.
import { store } from '../../core/store.js';
import { emit, EVENTS } from '../../core/events.js';
import { dialog } from '../../core/ui.js';
import { animationMs } from '../../core/settings.js';
import { tt } from '../../core/i18n.js';
import { wm, focusTop } from '../wm.js';

const KEY = 'tablet';
let on = store.get(KEY, false) === true;
let fadeTimer = 0;

export const isTablet = () => on;

function apply() {
  document.documentElement.classList.toggle('tablet', on);
  wm.tablet = on;
}

export function setTablet(next) {
  next = !!next;
  if (next === on) return;
  on = next;
  store.set(KEY, on);
  // the screen fades into the other mode (tablet.css; nothing when animations are off)
  const root = document.documentElement;
  clearTimeout(fadeTimer);
  root.classList.remove('mode-anim');
  void root.offsetWidth;
  root.classList.add('mode-anim');
  fadeTimer = setTimeout(() => root.classList.remove('mode-anim'), animationMs() + 60);
  apply();
  // back on the desktop the windows are where they were; bring the top one forward
  if (!on && !wm.focused) focusTop();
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

apply();
