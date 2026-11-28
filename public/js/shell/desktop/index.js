// The desktop layout: the taskbar (taskbar.js, with its pinned launchers and
// menus in dock.js, the previews in preview.js, the clock and the workspaces
// button), the start menu, and the icons on the desktop. The tablet layout is
// shell/tablet/; the two do not import each other.
import './clock.js';
import './taskbar.js';
import './dock.js';
import './workspaces.js';
import './preview.js';
import './start-menu.js';
import './desktop-icons.js';
