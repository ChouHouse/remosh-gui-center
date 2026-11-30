// The App SDK inside an installed package's frame (.rgapp). The runner page
// (/pkg/<ticket>/, made by src/pkg-serve.js) loads this first, then the
// package's entry, which finds the SDK as the global `sdk` (or imports it from
// here). The frame is sandboxed with an opaque origin: everything goes to the
// page over postMessage (kernel/package-bridge.js), and the page checks each
// call against the package's permissions. This file stands alone: no imports.
//
//   sdk.app        { id, name, version, permissions, args }   args: what it was opened with ({ path, folder })
//   sdk.session    { home, user }
//   sdk.fs         stat, list, read, write, readText, writeText, mkdir, remove, copy, move,
//                  readFile -> { bytes: Uint8Array, size, mtime }, writeFile, changed, onChanged (permission fs)
//   sdk.exec       run(command, { stdin, timeoutMs }) -> { stdout, stderr, code } (permission exec)
//   sdk.terminal   open({ cols, rows, cwd }) -> { write, resize, close, onData, onExit } (permission terminal)
//   sdk.window     setTitle(text), close()
//   sdk.ui         toast(text, isError), dialog({ title, message, buttons, input }), pickPath({ mode, title, start, name })
//   sdk.storage    get(key), set(key, value), remove(key), all()   this package's own saved data
//   sdk.i18n       { lang, t(text, ...args) }   t looks the text up in the package's i18n.json
//   sdk.events     on(name, fn) -> stop   'lang:changed', 'tablet:changed', 'session:resume',
//                                         'fs:changed', 'fs:moved' (the last two need fs)
// Every call returns a promise; a refused one rejects with an Error whose
// .code is e.g. 'permission-denied'.

const readInit = () => {
  try {
    return JSON.parse(document.getElementById('remogui-init')?.textContent || '{}');
  } catch {
    return {};
  }
};
const readHash = () => {
  try {
    return JSON.parse(decodeURIComponent(location.hash.slice(1)) || '{}');
  } catch {
    return {};
  }
};
const init = readInit();
const extra = readHash();
const host = window.parent;

let seq = 0;
const pending = new Map();
const listeners = new Map(); // event name -> Set of functions
const terms = new Map(); // tid -> { data: Set, exit: Set, decoder }

function call(name, args = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    host.postMessage({ rg: 1, id, call: name, args }, '*');
  });
}

window.addEventListener('message', (ev) => {
  if (ev.source !== host) return;
  const m = ev.data;
  if (!m || m.rg !== 1) return;
  if (m.event === 'event') {
    for (const fn of [...(listeners.get(m.name) || [])]) fn(...(m.data || []));
    return;
  }
  if (m.event === 'terminal.data' || m.event === 'terminal.exit') {
    const t = terms.get(m.tid);
    if (!t) return;
    if (m.event === 'terminal.exit') {
      terms.delete(m.tid);
      for (const fn of [...t.exit]) fn();
    } else {
      const bin = atob(m.data || '');
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      const text = t.decoder.decode(bytes, { stream: true });
      for (const fn of [...t.data]) fn(text);
    }
    return;
  }
  const p = pending.get(m.id);
  if (!p) return;
  pending.delete(m.id);
  if (m.ok) p.resolve(m.result);
  else p.reject(Object.assign(new Error(m.error?.message || 'Error'), { code: m.error?.code || 'error' }));
});

const subscribed = new Set();
function onEvent(name, fn) {
  if (!listeners.has(name)) listeners.set(name, new Set());
  listeners.get(name).add(fn);
  if (!subscribed.has(name)) {
    subscribed.add(name);
    call('events.subscribe', { name }).catch((err) => {
      subscribed.delete(name);
      console.warn(`sdk.events.on("${name}"):`, err.message);
    });
  }
  return () => listeners.get(name)?.delete(fn);
}

const toB64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

const strings = init.strings || {};
const app = init.app || {};

export const sdk = {
  app: Object.freeze({
    id: app.id || '',
    name: app.name || '',
    version: app.version || '',
    permissions: Object.freeze([...(app.permissions || [])]),
    args: Object.freeze({ ...(extra.launch || {}) }),
  }),
  session: Object.freeze({ home: init.session?.home || '/', user: init.session?.user || '' }),
  fs: {
    stat: (path) => call('fs.stat', { path }),
    list: (path) => call('fs.list', { path }), //                    -> { path, entries: [{ name, type, size, mtime, mode }] }
    read: (path) => call('fs.read', { path }), //                    -> { data (base64), size, mtime }
    write: (path, data, { expectMtime, force } = {}) => call('fs.write', { path, data, expectMtime, force }),
    readText: async (path) => new TextDecoder().decode(fromB64((await call('fs.read', { path })).data)),
    writeText: (path, text, opts = {}) => call('fs.write', { path, data: toB64(new TextEncoder().encode(String(text))), ...opts }),
    mkdir: (path, mode) => call('fs.mkdir', { path, mode }),
    remove: (path) => call('fs.remove', { path }),
    copy: (from, to) => call('fs.copy', { from, to }),
    move: (from, to) => call('fs.move', { from, to }),
    readFile: (path) => call('fs.readFile', { path }), //            -> { bytes: Uint8Array, size, mtime }, any size
    writeFile: (path, bytes, { expectMtime, force } = {}) => call('fs.writeFile', { path, bytes, expectMtime, force }),
    changed: (dir) => call('fs.changed', { dir }), //                tell the other windows that folder changed
    onChanged: (fn) => onEvent('fs:changed', fn),
  },
  exec: {
    run: (command, { stdin, timeoutMs } = {}) => call('exec.run', { command, stdin, timeoutMs }),
  },
  terminal: {
    async open({ cols = 80, rows = 24, cwd } = {}) {
      const { tid } = await call('terminal.open', { cols, rows, cwd });
      const t = { data: new Set(), exit: new Set(), decoder: new TextDecoder() };
      terms.set(tid, t);
      return {
        tid,
        write: (data) => call('terminal.write', { tid, data: String(data) }),
        resize: (c, r) => call('terminal.resize', { tid, cols: c, rows: r }),
        close: () => call('terminal.close', { tid }),
        onData: (fn) => (t.data.add(fn), () => t.data.delete(fn)),
        onExit: (fn) => (t.exit.add(fn), () => t.exit.delete(fn)),
      };
    },
  },
  window: {
    setTitle: (title) => call('window.setTitle', { title: String(title) }),
    close: () => call('window.close'),
  },
  ui: {
    toast: (text, error = false) => call('ui.toast', { text: String(text), error: !!error }),
    dialog: (options = {}) => call('ui.dialog', options),
    pickPath: (options = {}) => call('ui.pickPath', options),
  },
  storage: {
    get: (key) => call('storage.get', { key }),
    set: (key, value) => call('storage.set', { key, value }),
    remove: (key) => call('storage.remove', { key }),
    all: () => call('storage.all'),
  },
  i18n: Object.freeze({
    lang: init.lang || 'zh-TW',
    t: (text, ...args) => {
      const found = Object.hasOwn(strings, text) ? strings[text] : text;
      return args.length ? String(found).replace(/\{(\d+)\}/g, (m, i) => (i in args ? args[i] : m)) : found;
    },
  }),
  events: { on: onEvent },
};
globalThis.sdk = sdk;

// A plain look that matches the system's colours; the package's style.css comes after it.
{
  const dark = !!extra.theme?.dark;
  const accent = /^[#\w(),.%\s-]{1,40}$/.test(extra.theme?.accent || '') ? extra.theme.accent : (dark ? '#4c9bff' : '#0a64d6');
  const style = document.createElement('style');
  style.textContent = `:root { color-scheme: ${dark ? 'dark' : 'light'}; --accent: ${accent};
  --text: ${dark ? '#e6e9ee' : '#1c2026'}; --muted: ${dark ? '#9aa4b2' : '#5b6573'}; --surface: ${dark ? '#202a38' : '#ffffff'}; }
html, body { margin: 0; height: 100%; }
body { font: 14px/1.5 system-ui, -apple-system, "Segoe UI", "Noto Sans TC", "PingFang TC", sans-serif; color: var(--text); background: var(--surface); }`;
  document.head.prepend(style);
  document.documentElement.lang = init.lang || 'zh-TW';
}
