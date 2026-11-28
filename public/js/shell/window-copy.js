// Still copies of windows, for the pictures of them that both layouts show
// (the taskbar previews and workspaces on the desktop, the tablet's 多工).
import { winLayer } from '../kernel/wm.js';

// Size the window has, or would have once it is brought back.
export function windowSize(win) {
  const area = winLayer.getBoundingClientRect();
  if (win.maximized) return { w: area.width, h: area.height };
  if (win.snapped) return { w: area.width / 2, h: area.height };
  return { w: parseFloat(win.el.style.width) || win.el.offsetWidth, h: parseFloat(win.el.style.height) || win.el.offsetHeight };
}

// Where the window is, or would be once it is brought back, on the desktop area.
export function windowRect(win) {
  const area = winLayer.getBoundingClientRect();
  if (win.maximized) return { left: 0, top: 0, width: area.width, height: area.height };
  if (win.snapped) return { left: win.snapped === 'right' ? area.width / 2 : 0, top: 0, width: area.width / 2, height: area.height };
  const n = (v, d) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : d);
  const { w, h: hgt } = windowSize(win);
  return { left: n(win.el.style.left, 0), top: n(win.el.style.top, 0), width: w, height: hgt };
}

// A still copy of a window: placed at left/top, at its real size, then scaled.
export function cloneWindow(win, { left = 0, top = 0, width, height, scale = 1 }) {
  const copy = win.el.cloneNode(true);
  copy.classList.remove('minimized', 'maximized', 'snapped', 'animating', 'ws-hidden', 'peek-target');
  copy.inert = true;
  copy.setAttribute('aria-hidden', 'true');
  for (const el of [copy, ...copy.querySelectorAll('[id]')]) el.removeAttribute('id');
  Object.assign(copy.style, {
    left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px', zIndex: 'auto',
    transform: scale === 1 ? 'none' : `scale(${scale})`, transformOrigin: '0 0', boxShadow: 'none', ...(scale === 1 ? {} : { border: '0', borderRadius: '0' }),
  });
  // What cloning leaves out: drawn canvases and what has been typed.
  const pair = (sel, fn) => {
    const from = win.el.querySelectorAll(sel);
    const to = copy.querySelectorAll(sel);
    from.forEach((el, i) => to[i] && fn(el, to[i]));
  };
  pair('canvas', (a, b) => {
    try {
      if (a.width && a.height) b.getContext('2d').drawImage(a, 0, 0);
    } catch { /* a canvas that cannot be read stays empty */ }
  });
  pair('input, textarea, select', (a, b) => {
    if (a.type === 'checkbox' || a.type === 'radio') b.checked = a.checked;
    else if (a.type !== 'file') b.value = a.value;
  });
  return copy;
}

// Scroll positions only exist once the copy is in the page.
export function copyScroll(win, copy) {
  const from = win.el.querySelectorAll('*');
  const to = copy.querySelectorAll('*');
  if (from.length !== to.length) return;
  from.forEach((el, i) => {
    if (el.scrollTop) to[i].scrollTop = el.scrollTop;
    if (el.scrollLeft) to[i].scrollLeft = el.scrollLeft;
  });
}
