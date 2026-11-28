// The page's side of an installed package's SDK (the frame's side is
// public/js/sdk/client.js). One bridge per package window:
//
//   frame -> page   { rg: 1, id, call: 'fs.list', args: { path } }
//   page -> frame   { rg: 1, id, ok: true, result } | { rg: 1, id, ok: false, error: { code, message } }
//   page -> frame   { rg: 1, event: 'terminal.data' | 'terminal.exit' | 'event', … }
//
// Only messages whose source is that window's own iframe are heard. Every
// call is checked against the permissions the package was installed with
// (the manifest the server gave when the window opened); a call it may not
// make answers code 'permission-denied'. If the frame loads another page
// (it navigated away from the runner), the bridge stops answering.
//
// Permissions: fs (files on the host, any path the account can reach), exec
// (run commands on the host; the server checks it again), terminal (open a
// shell). Windows, dialogs, its own storage and the language need none.
import { h } from '../core/dom.js';
import { on, emit, EVENTS } from '../core/events.js';
import { tt, getLang } from '../core/i18n.js';
import { appError } from '../core/errors.js';
import { rpc } from './rpc.js';
import { toast, dialog, pickPath } from './notify.js';
import { readFile, writeFile } from './file-io.js';
import { appStore } from './app-store.js';

const bridges = new Set();
window.addEventListener('message', (ev) => {
  for (const b of bridges) {
    if (ev.source && ev.source === b.iframe.contentWindow) return b.receive(ev.data);
  }
});

const MAX_VALUE = 256 * 1024; // one stored value, as JSON
const str = (v, max = 4096) => {
  if (typeof v !== 'string' || v.length > max) throw appError('bad-request', 'Invalid argument');
  return v;
};
const path = (v) => {
  if (typeof v !== 'string' || !v.startsWith('/') || v.includes('\0') || v.length > 4096) throw appError('bad-request', 'Invalid path');
  return v;
};
const primitive = (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v);

// The public events a package may listen to, and the permission each needs.
const EVENT_PERMS = {
  [EVENTS.langChanged]: null,
  [EVENTS.tabletChanged]: null,
  [EVENTS.sessionResume]: null,
  [EVENTS.fsChanged]: 'fs',
  [EVENTS.fsMoved]: 'fs',
};

// name -> [permission | null, (args, bridge) => result]
const CALLS = {
  'fs.stat': ['fs', (a) => rpc('stat', { path: path(a.path) }).then((r) => r.entry)],
  'fs.list': ['fs', (a) => rpc('list', { path: path(a.path) })],
  'fs.read': ['fs', (a) => rpc('read', { path: path(a.path) })],
  'fs.write': ['fs', (a) => rpc('write', { path: path(a.path), data: str(a.data, 24 * 1024 * 1024), ...(a.expectMtime != null ? { expectMtime: a.expectMtime } : {}), ...(a.force ? { force: true } : {}) })],
  'fs.mkdir': ['fs', (a) => rpc('mkdir', { path: path(a.path), mode: Number.isInteger(a.mode) ? a.mode : 0o755 })],
  'fs.remove': ['fs', (a) => rpc('remove', { path: path(a.path) })],
  'fs.copy': ['fs', (a) => rpc('copy', { from: path(a.from), to: path(a.to) })],
  'fs.move': ['fs', (a) => rpc('move', { from: path(a.from), to: path(a.to) })],
  'fs.readFile': ['fs', (a) => readFile(path(a.path))],
  'fs.writeFile': ['fs', (a) => {
    if (!(a.bytes instanceof Uint8Array)) throw appError('bad-request', 'Invalid data');
    return writeFile(path(a.path), a.bytes, { expectMtime: a.expectMtime, force: !!a.force });
  }],
  'fs.changed': ['fs', (a) => {
    emit(EVENTS.fsChanged, path(a.dir));
    return {};
  }],
  'exec.run': ['exec', (a, b) => rpc('packages.exec', {
    id: b.manifest.id,
    command: str(a.command, 64 * 1024),
    ...(a.stdin != null ? { stdin: str(a.stdin, 1024 * 1024) } : {}),
    ...(Number.isFinite(a.timeoutMs) ? { timeoutMs: a.timeoutMs } : {}),
  })],
  'terminal.open': ['terminal', async (a, b) => {
    const r = await rpc('termOpen', { cols: a.cols, rows: a.rows });
    b.terms.add(r.tid);
    if (a.cwd != null) {
      const cwd = path(a.cwd);
      await rpc('termInput', { tid: r.tid, data: `cd '${cwd.replace(/'/g, `'\\''`)}' && clear\n` });
    }
    return r;
  }],
  'terminal.write': ['terminal', (a, b) => rpc('termInput', { tid: b.term(a.tid), data: str(a.data, 256 * 1024) })],
  'terminal.resize': ['terminal', (a, b) => rpc('termResize', { tid: b.term(a.tid), cols: a.cols, rows: a.rows })],
  'terminal.close': ['terminal', (a, b) => rpc('termClose', { tid: b.term(a.tid) })],
  'window.setTitle': [null, (a, b) => {
    b.win.setTitle(str(a.title, 200));
    return {};
  }],
  'window.close': [null, (a, b) => {
    b.win.close();
    return {};
  }],
  'ui.toast': [null, (a) => {
    toast(str(a.text, 500), !!a.error);
    return {};
  }],
  'ui.dialog': [null, async (a, b) => {
    const buttons = (Array.isArray(a.buttons) && a.buttons.length ? a.buttons : [{ label: tt('確定'), value: true, default: true }]).slice(0, 4).map((x) => {
      if (!x || !primitive(x.value)) throw appError('bad-request', 'Invalid button');
      return { label: str(x.label, 60), value: x.value, default: !!x.default, cancel: !!x.cancel, danger: !!x.danger };
    });
    b.win.focus();
    return dialog({ title: str(a.title ?? b.title(), 200), message: str(a.message ?? '', 2000), buttons, input: a.input == null ? undefined : str(a.input, 2000) });
  }],
  'ui.pickPath': [null, (a) => pickPath({
    mode: ['file', 'folder', 'save'].includes(a.mode) ? a.mode : 'file',
    ...(a.title != null ? { title: str(a.title, 200) } : {}),
    ...(a.start != null ? { start: path(a.start) } : {}),
    ...(a.name != null ? { name: str(a.name, 255) } : {}),
  })],
  'storage.get': [null, async (a, b) => {
    await b.store().ready();
    return b.store().get(str(a.key, 200)) ?? null;
  }],
  'storage.set': [null, async (a, b) => {
    const json = JSON.stringify(a.value);
    if (json === undefined || json.length > MAX_VALUE) throw appError('too-large', 'Value too large');
    await b.store().ready();
    b.store().set(str(a.key, 200), JSON.parse(json));
    return {};
  }],
  'storage.remove': [null, async (a, b) => {
    await b.store().ready();
    b.store().remove(str(a.key, 200));
    return {};
  }],
  'storage.all': [null, async (a, b) => {
    await b.store().ready();
    return b.store().all();
  }],
  'events.subscribe': [null, (a, b) => {
    const name = str(a.name, 64);
    if (!Object.hasOwn(EVENT_PERMS, name)) throw appError('bad-request', `Unknown event: ${name}`);
    const need = EVENT_PERMS[name];
    if (need && !b.may(need)) throw appError('permission-denied', `This app has no "${need}" permission`);
    if (!b.events.has(name)) b.events.set(name, on(name, (...data) => b.post({ event: 'event', name, data: name === EVENTS.langChanged ? [getLang()] : data })));
    return {};
  }],
};

// win: the window; iframe: its frame (not yet loaded); manifest: as installed;
// url: the runner's address (its ticket is let go when the window closes).
export function attachBridge({ win, iframe, manifest, url }) {
  let loads = 0;
  const b = {
    win, iframe, manifest,
    dead: false,
    terms: new Set(),
    events: new Map(), // event name -> stop listening
    may: (perm) => manifest.permissions.includes(perm),
    title: () => win.title,
    store: () => appStore(manifest.id),
    term(tid) {
      if (!b.terms.has(tid)) throw appError('no-terminal', 'Not a terminal of this app');
      return tid;
    },
    post(msg) {
      if (!b.dead) iframe.contentWindow?.postMessage({ rg: 1, ...msg }, '*');
    },
    async receive(msg) {
      if (b.dead || !msg || msg.rg !== 1 || typeof msg.call !== 'string') return;
      const { id, call } = msg;
      const args = msg.args && typeof msg.args === 'object' && !Array.isArray(msg.args) ? msg.args : {};
      try {
        const entry = Object.hasOwn(CALLS, call) ? CALLS[call] : null;
        if (!entry) throw appError('bad-request', `Unknown call: ${call}`);
        const [perm, run] = entry;
        if (perm && !b.may(perm)) throw appError('permission-denied', `This app has no "${perm}" permission`);
        const result = await run(args, b);
        b.post({ id, ok: true, result: result ?? null });
      } catch (err) {
        b.post({ id, ok: false, error: { code: err?.code || 'error', message: String(err?.message || err) } });
      }
    },
  };
  // A frame shows its runner page once; a second page means it went elsewhere.
  iframe.addEventListener('load', () => {
    if (++loads > 1 && !b.dead) {
      stop();
      win.body.replaceChildren(h('div', { class: 'pkg-failed' }, tt('這個應用程式離開了自己的頁面，已停止執行。')));
    }
  });
  const offData = on(EVENTS.termData, (m) => b.terms.has(m.tid) && b.post({ event: 'terminal.data', tid: m.tid, data: m.data }));
  const offExit = on(EVENTS.termExit, (m) => {
    if (!b.terms.delete(m.tid)) return;
    b.post({ event: 'terminal.exit', tid: m.tid });
  });
  // A click inside the frame does not reach the page: bring the window forward when the frame takes the focus.
  const onBlur = () => setTimeout(() => document.activeElement === iframe && win.focus());
  window.addEventListener('blur', onBlur);
  function stop() {
    if (b.dead) return;
    b.dead = true;
    bridges.delete(b);
    offData();
    offExit();
    window.removeEventListener('blur', onBlur);
    for (const off of b.events.values()) off();
    for (const tid of b.terms) rpc('termClose', { tid }).catch(() => {});
    b.terms.clear();
    rpc('packages.close', { url }).catch(() => {});
  }
  win.on('close', stop);
  bridges.add(b);
  return b;
}
