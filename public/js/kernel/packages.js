// Installed app packages (.rgapp, see docs/REFACTOR.md). After login the host
// is asked which packages are in ~/.remosh-gui/apps/ (op packages.list), and
// each one is registered as an app like the built-in ones: start menu, file
// associations, requirements. Launching one opens a window holding a
// sandboxed <iframe sandbox="allow-scripts"> (no allow-same-origin: the
// package gets an opaque origin, and no access to this page, the connection
// or other apps). The frame loads the package from /pkg/<ticket>/ and talks
// to the system only over postMessage, through kernel/package-bridge.js,
// which checks every call against the permissions the package was installed
// with.
//
// For the installer (apps/installer, through the SDK's `packages`):
//   packages.inspect(path)   -> { manifest, icon, installed }  what a .rgapp holds
//   packages.install(path)   -> manifest; the app is in the start menu right after
//   packages.uninstall(id)   closes its windows, removes it
//   packages.list()          -> [{ manifest, icon }] installed now
//   packages.broken()        -> [{ id, error }] folders that are not valid packages
//   packages.refresh()       asks the host again
//   packages.iconHtml(svg)   an icon as safe markup (a picture, never inline SVG)
//   packages.onChange(fn)    after the list changed; returns a function that stops it
import { h } from '../core/dom.js';
import { on, emit, EVENTS } from '../core/events.js';
import { getLang } from '../core/i18n.js';
import { toBase64 } from '../core/text-codec.js';
import { rpc, conn } from './rpc.js';
import { registerApp, unregisterApp, getApp, checkRequirements } from './apps.js';
import { createWindow, wm } from './wm.js';
import { attachBridge } from './package-bridge.js';

let installed = []; // [{ manifest, icon, names }]
let broken = [];
const registered = new Set(); // package ids registered as apps now

// An icon as markup the page can show anywhere an app icon goes. The package's
// SVG is drawn as an <image> from a data: address, where it cannot run scripts
// or reach the page.
export function iconHtml(svg) {
  const src = 'data:image/svg+xml;base64,' + toBase64(new TextEncoder().encode(String(svg || '')));
  return `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><image href="${src}" width="24" height="24"/></svg>`;
}

// The colours the frame starts with, so it fits the system's look.
function theme() {
  const attr = document.documentElement.dataset.theme;
  const dark = attr === 'dark' || (attr !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  return { dark, accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() };
}

async function launchPackage(pkg, args = {}) {
  const { manifest } = pkg;
  const name = displayName(pkg);
  const win = createWindow({ app: manifest.id, title: name, appName: name, iconHtml: iconHtml(pkg.icon), width: 760, height: 520 });
  win.body.classList.add('pkg-body');
  let opened;
  try {
    opened = await rpc('packages.open', { id: manifest.id, lang: getLang() });
  } catch (err) {
    win.body.append(h('div', { class: 'pkg-failed' }, String(err.message || err)));
    return win;
  }
  // What it was opened with travels in the address's #part (never sent to the server).
  const launch = {};
  if (typeof args.path === 'string') launch.path = args.path;
  if (args.folder) launch.folder = true;
  const iframe = h('iframe', {
    class: 'pkg-frame',
    sandbox: 'allow-scripts',
    title: name,
    referrerpolicy: 'no-referrer',
    src: opened.url + '#' + encodeURIComponent(JSON.stringify({ launch, theme: theme() })),
  });
  attachBridge({ win, iframe, manifest: opened.manifest, url: opened.url });
  win.body.append(iframe);
  return win;
}

const displayName = (pkg) => pkg.names?.[getLang()] || pkg.manifest.name;

function registerPackage(pkg) {
  const { manifest } = pkg;
  if (getApp(manifest.id)) return; // a built-in app of that name won; the server refuses those ids anyway
  registerApp({
    id: manifest.id,
    get name() {
      return displayName(pkg);
    },
    icon: () => iconHtml(pkg.icon),
    startMenu: true,
    package: { version: manifest.version, permissions: [...manifest.permissions] },
    extensions: manifest.opens.extensions.length ? [...manifest.opens.extensions] : undefined,
    folders: manifest.opens.folders || undefined,
    requires: manifest.requires,
    launch: (args) => launchPackage(pkg, args),
  });
  registered.add(manifest.id);
}

function unregisterAll() {
  for (const id of registered) unregisterApp(id);
  registered.clear();
}

// Asks the host which packages are installed and registers them again.
// A package that cannot be read is left out; login goes on regardless.
export async function refresh() {
  let res;
  try {
    res = await rpc('packages.list');
  } catch (err) {
    console.warn('installed packages could not be listed:', err);
    res = { packages: [], broken: [] };
  }
  unregisterAll();
  installed = res.packages || [];
  broken = res.broken || [];
  for (const pkg of installed) {
    try {
      registerPackage(pkg);
    } catch (err) {
      console.warn(`package "${pkg.manifest?.id}" was not loaded:`, err);
    }
  }
  emit(EVENTS.appsChanged);
  if (installed.some((p) => p.manifest.requires?.length)) checkRequirements();
}

export const packages = {
  inspect: (path) => rpc('packages.inspect', { path }),
  async install(path) {
    const { manifest } = await rpc('packages.install', { path });
    await refresh();
    return manifest;
  },
  async uninstall(id) {
    for (const win of wm.wins.filter((w) => w.app === id)) await win.close(true);
    await rpc('packages.uninstall', { id });
    await refresh();
  },
  list: () => installed.map((p) => ({ manifest: structuredClone(p.manifest), icon: p.icon, name: displayName(p) })),
  broken: () => broken.map((b) => ({ ...b })),
  refresh,
  iconHtml,
  onChange: (fn) => on(EVENTS.appsChanged, fn),
};

on(EVENTS.sessionStart, () => {
  if (conn.info) refresh();
});
on(EVENTS.sessionResume, () => refresh());
on(EVENTS.sessionEnd, () => {
  unregisterAll();
  installed = [];
  broken = [];
  emit(EVENTS.appsChanged);
});
