// What changes on screen when tablet mode (kernel/tablet-mode.js) is on: <html>
// has the class "tablet" and the window manager gets the tablet's policy
// (TABLET_POLICY): apps fill the screen one at a time; the rest of shell/tablet
// draws the home screen, its dock and overlays. Switching fades the screen.
import { on, EVENTS } from '../../core/events.js';
import { animationMs } from '../../kernel/settings.js';
import { wm, focusTop, setWindowPolicy } from '../../kernel/wm.js';
import { isTablet } from '../../kernel/tablet-mode.js';

let fadeTimer = 0;

// Windows fill the screen (tablet.css does the sizing): no moving, resizing or
// maximising, and nothing comes forward by itself when the one in front is
// closed or minimised (the home screen shows instead).
const TABLET_POLICY = { move: false, resize: false, maximize: false, autoFocusNext: false };

function apply(tablet) {
  document.documentElement.classList.toggle('tablet', tablet);
  setWindowPolicy(tablet ? TABLET_POLICY : {}); // {}: the desktop's own policy
}

// Registered before the other tablet parts listen (they import this module
// first), so the policy is in place when they hear of the switch.
on(EVENTS.tabletChanged, (tablet) => {
  // the screen fades into the other mode (tablet.css; nothing when animations are off)
  const root = document.documentElement;
  clearTimeout(fadeTimer);
  root.classList.remove('mode-anim');
  void root.offsetWidth;
  root.classList.add('mode-anim');
  fadeTimer = setTimeout(() => root.classList.remove('mode-anim'), animationMs() + 60);
  apply(tablet);
  // back on the desktop the windows are where they were; bring the top one forward
  if (!tablet && !wm.focused) focusTop();
});

apply(isTablet());
