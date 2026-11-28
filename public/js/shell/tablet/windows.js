// Apps in tablet mode fill the screen, one at a time; tablet.css does the
// sizing and the tablet's window policy (mode.js) stops moving and resizing. The title bar stays at the
// top as usual (close, back to the home screen, the app's own tools).
//
// The animations when the app in front changes: the new one grows in (CSS,
// on .focused), the one leaving shrinks away (.tb-leave, added here for as
// long as the animation runs), and going home brings the icons in (.tb-back).
// Their length follows 設定 › 動畫; with animations off nothing moves.
import { animationMs } from '../../kernel/settings.js';
import { wm, onWindowsChange } from '../../kernel/wm.js';
import { isTablet } from '../../kernel/tablet-mode.js';
import { home } from './home.js';

let last = null; // the window that was in front
const flash = (el, cls) => {
  const ms = animationMs();
  if (!ms) return;
  el.classList.remove(cls);
  void el.offsetWidth; // start again when it is still running
  el.classList.add(cls);
  clearTimeout(el[`_${cls}`]);
  el[`_${cls}`] = setTimeout(() => el.classList.remove(cls), ms + 40);
};

onWindowsChange(() => {
  const prev = last;
  last = wm.focused;
  if (!isTablet() || prev === wm.focused) return;
  if (prev && wm.wins.includes(prev)) flash(prev.el, 'tb-leave');
  if (!wm.focused) flash(home, 'tb-back');
});
