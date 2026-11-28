// Entry point. The apps are not listed here: the server says which folders
// are in js/apps (see /api/apps) and each one is loaded and registers itself.
// An app's `order` (kernel/apps.js) decides its place in the start menu.
// The layers (core, kernel, shell, apps) are described in docs/REFACTOR.md.
import './shell/language.js'; // first: everything after it is shown in the chosen language
import './shell/ui.js'; // the toasts and dialogs the kernel uses (kernel/notify.js)
import './shell/picker.js'; // and the file chooser
import './kernel/sessions.js';
import './shell/screen.js';
import './shell/context-menu.js';
import './shell/style.js';
import './shell/desktop/index.js';
import './kernel/navigation.js';
import './kernel/fullscreen.js';
import './shell/tablet/index.js';
import './kernel/packages.js'; // installed app packages (.rgapp), loaded after login
import { initStartMenu } from './shell/desktop/start-menu.js';
import { initLogin } from './shell/login.js';
import { ensureGate } from './shell/gate.js';

const appIds = await fetch('/api/apps').then((r) => (r.ok ? r.json() : []), () => []);
await Promise.all(appIds.map((id) => import(`./apps/${id}/index.js`).catch((err) => console.error(`App "${id}" did not load:`, err))));

initStartMenu();
await ensureGate(); // access password first, when the server asks for one
initLogin();
