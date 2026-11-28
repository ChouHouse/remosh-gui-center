// Publish/subscribe bus, so modules do not import each other in circles.
// Every event is listed here; use the names, not strings:
//   import { on, emit, EVENTS } from '../core/events.js';
//   on(EVENTS.fsChanged, (dir) => …);
export const EVENTS = Object.freeze({
  sessionStart: 'session:start', //   first successful login; the desktop appears
  sessionResume: 'session:resume', // logged in again after the connection dropped (windows kept)
  sessionEnd: 'session:end', //       the user logged out
  connLost: 'conn:lost', //           the connection dropped unexpectedly
  fsChanged: 'fs:changed', //         (dir) something in that remote folder was created, replaced or removed
  fsMoved: 'fs:moved', //             (from, to) a file or folder was renamed or moved
  settingsChanged: 'settings:changed', // (settings) the system settings changed (loaded or saved)
  langChanged: 'lang:changed', //     (lang) the interface language changed
  appsRequirements: 'apps:requirements', // the host was asked what the apps need (kernel/apps.js)
  appsChanged: 'apps:changed', //     apps were added or removed after start-up (installed packages, kernel/packages.js)
  desktopItems: 'desktop:items', //   what is on the desktop changed (kernel/desktop-items.js)
  tabletChanged: 'tablet:changed', // (on) tablet mode switched
  termData: 'remote:term:data', //    ({ tid, data }) output of a terminal, pushed by the server
  termExit: 'remote:term:exit', //    ({ tid }) a terminal ended
});
const KNOWN = new Set(Object.values(EVENTS));

const handlers = new Map();
const check = (name) => KNOWN.has(name) || name.startsWith('remote:') || console.warn(`unknown event "${name}" (see EVENTS in core/events.js)`);

export function on(name, fn) {
  check(name);
  if (!handlers.has(name)) handlers.set(name, new Set());
  handlers.get(name).add(fn);
  return () => handlers.get(name).delete(fn);
}

export function emit(name, ...args) {
  check(name);
  for (const fn of [...(handlers.get(name) || [])]) {
    try {
      fn(...args);
    } catch (err) {
      console.error(`handler for "${name}" failed`, err);
    }
  }
}
