// Tablet mode on or off. Kept in this browser (a tablet stays a tablet, a
// computer a computer), not in the settings on the host. While it is on,
// <html> has the class "tablet" and the window manager works one full-screen
// app at a time (wm.tablet); the rest of shell/tablet draws the home screen,
// its dock and overlays.
import { store } from '../../core/store.js';
import { emit } from '../../core/events.js';
import { wm, focusTop } from '../wm.js';

const KEY = 'tablet';
let on = store.get(KEY, false) === true;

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
  apply();
  // back on the desktop the windows are where they were; bring the top one forward
  if (!on && !wm.focused) focusTop();
  emit('tablet:changed', on);
}

apply();
