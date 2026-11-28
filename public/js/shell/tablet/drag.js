// Dragging in tablet mode, with a finger or the mouse: an icon follows the
// pointer and is let go over a drop zone. The zones, in the order they are
// tried: the red bar at the top in edit mode (remove), the dock (only apps),
// the home screen (new app shortcuts). Each says what it accepts.
//
// What can be dragged (the payload):
//   { type: 'item', it, app }      an icon of the home screen (app: the app id of an app shortcut)
//   { type: 'app', app, from }     an app from the dock or the app library (from: 'dock' | 'library')
import { h } from '../../core/dom.js';

export const HOLD_MS = 450; // a press this long picks an icon up
export const SLOP = 8; // px a finger may wander before a press counts as a move

// a zone: { el: () => Element, accepts(payload), drop(payload, { x, y }), over?(on), hover?(payload, x, y) }
// (hover runs on every move while the pointer is over the zone, e.g. to show where it would land)
const zones = [];
const watchers = new Set();
let drag = null; // { payload, ghost, zone, id }

export const addDropZone = (zone) => zones.push(zone);
// fn(payload | null) whenever a drag starts or ends; returns a function that stops it
export const onDragChange = (fn) => {
  watchers.add(fn);
  return () => watchers.delete(fn);
};
export const dragging = () => drag?.payload || null;
const tell = () => watchers.forEach((fn) => fn(drag?.payload || null));

function zoneAt(x, y) {
  for (const z of zones) {
    const el = z.el();
    const r = el?.getBoundingClientRect();
    if (r && r.width && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return z.accepts(drag.payload) ? z : null;
  }
  return null;
}

function setZone(z) {
  if (drag.zone === z) return;
  drag.zone?.over?.(false);
  drag.zone = z;
  z?.over?.(true);
}

function move(ev) {
  if (!drag || ev.pointerId !== drag.id) return;
  ev.preventDefault();
  drag.ghost.style.transform = `translate(${ev.clientX}px, ${ev.clientY}px)`;
  setZone(zoneAt(ev.clientX, ev.clientY));
  drag.zone?.hover?.(drag.payload, ev.clientX, ev.clientY);
}

function end(ev, drop) {
  if (!drag || ev.pointerId !== drag.id) return;
  const { payload } = drag;
  if (drop) setZone(zoneAt(ev.clientX, ev.clientY));
  const target = drop ? drag.zone : null;
  setZone(null);
  drag.ghost.remove();
  drag = null;
  window.removeEventListener('pointermove', move, true);
  window.removeEventListener('pointerup', up, true);
  window.removeEventListener('pointercancel', cancel, true);
  tell();
  target?.drop(payload, { x: ev.clientX, y: ev.clientY });
}
const up = (ev) => end(ev, true);
const cancel = (ev) => end(ev, false);

// While an icon is held or dragged, a finger must not scroll the page instead.
let holding = 0;
document.addEventListener('touchmove', (ev) => {
  if (drag || holding) ev.preventDefault();
}, { passive: false });

export function startDrag({ payload, icon, x, y, pointerId }) {
  if (drag) return;
  const ghost = h('div', { class: 'th-ghost', html: icon });
  ghost.style.transform = `translate(${x}px, ${y}px)`;
  document.body.append(ghost);
  drag = { payload, ghost, zone: null, id: pointerId };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', cancel, true);
  tell();
  setZone(zoneAt(x, y));
  drag.zone?.hover?.(payload, x, y);
}

// Hold an icon in `container` (matching `selector`) to pick it up: pick(el)
// gives { payload, icon } (or null: nothing to drag), started(payload) runs
// just before the drag begins. A quick tap is still a tap.
export function holdToDrag(container, selector, { pick, started }) {
  let press = null;
  const stop = () => {
    if (!press) return;
    clearTimeout(press.timer);
    holding = Math.max(0, holding - 1);
    press = null;
  };
  container.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 || drag) return;
    const el = ev.target.closest(selector);
    if (!el || !container.contains(el)) return;
    stop();
    holding++;
    press = { el, x: ev.clientX, y: ev.clientY, id: ev.pointerId };
    press.timer = setTimeout(() => {
      const p = press && pick(press.el);
      const at = press;
      stop();
      if (!p) return;
      // the click that ends this press must not also open the app
      const swallow = (e) => {
        e.stopPropagation();
        e.preventDefault();
      };
      container.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => container.removeEventListener('click', swallow, true), 600);
      started?.(p.payload);
      startDrag({ ...p, x: at.x, y: at.y, pointerId: at.id });
    }, HOLD_MS);
  });
  container.addEventListener('pointermove', (ev) => {
    if (!press || ev.pointerId !== press.id) return;
    if (Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > SLOP) stop(); // a swipe, not a hold
  });
  for (const type of ['pointerup', 'pointercancel']) container.addEventListener(type, stop);
  container.addEventListener('contextmenu', (ev) => ev.preventDefault()); // a long touch brings up no browser menu
}
