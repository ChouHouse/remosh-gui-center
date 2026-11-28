// The screen the shell draws on (#desktop in index.html): the window layer,
// and whatever the layout on show puts around it (the desktop's taskbar and
// start menu, the tablet's dock). Hidden until login, hidden again on logout.
// Other modules use screenEl rather than looking the element up.
import { $ } from '../core/dom.js';
import { on, EVENTS } from '../core/events.js';
import { autostartApps } from '../kernel/lifecycle.js';

export const screenEl = $('#desktop');

on(EVENTS.sessionStart, () => {
  screenEl.hidden = false; // must be visible before any window measures itself
  autostartApps();
});
on(EVENTS.sessionEnd, () => {
  screenEl.hidden = true;
});
