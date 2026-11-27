// Apps in tablet mode fill the screen, one at a time (the CSS in tablet.css
// does the sizing; wm.tablet stops moving and resizing). Their title bar is
// tucked away above the top edge; the thin strip left at the top brings it
// down (title, the app's own tools, close and back to the home screen), and a
// tap in the app puts it away again.
import { $, h } from '../../core/dom.js';
import { tm, translateDom } from '../../core/i18n.js';
import { wm, onWindowsChange } from '../wm.js';

const pull = h('button', { type: 'button', id: 'tablet-pull', title: tm('顯示標題列'), 'aria-label': tm('顯示標題列'), 'data-i18n-title': tm('顯示標題列'), 'data-i18n-aria-label': tm('顯示標題列') }, h('span', { class: 'grip' }));
$('#windows').append(pull);
translateDom(pull);

let barFor = null; // the window whose title bar is down
const tuck = () => {
  barFor?.el.classList.remove('bar-out');
  barFor = null;
};

pull.addEventListener('click', () => {
  const win = wm.focused;
  if (!win) return;
  if (barFor === win) return tuck();
  tuck();
  barFor = win;
  win.el.classList.add('bar-out');
});
// a tap in the app puts the bar away
$('#windows').addEventListener('pointerdown', (ev) => {
  if (barFor && !ev.target.closest('.titlebar, #tablet-pull')) tuck();
}, true);

onWindowsChange(() => {
  if (barFor && (wm.focused !== barFor || !wm.wins.includes(barFor))) tuck();
  pull.hidden = !wm.focused;
});
pull.hidden = true;
