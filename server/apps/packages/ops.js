// App packages (.rgapp) on the server: checking, installing, listing and
// removing them in ~/.remosh-gui/apps/<id>/ on the host, the ticket that
// serves a package's files to its frame (/pkg/<ticket>/, src/pkg-serve.js),
// and running a command for a package that may (permission "exec").
// A package's code never runs here: its files are only read and sent.
//
//   packages.inspect({ path })    -> { manifest, icon, installed: { version } | null }
//   packages.install({ path })    -> { manifest }  (replaces an older version)
//   packages.list()               -> { packages: [{ manifest, icon }], broken: [{ id, error }] }
//   packages.uninstall({ id })
//   packages.open({ id, lang? }) -> { url, manifest }   the runner page for the frame
//   packages.close({ url })       the window closed: the ticket goes
//   packages.exec({ id, command, stdin?, timeoutMs? }) -> { stdout, stderr, code }
import {
  call, codeError, joinPath, typeOf, reqPath, readZip, removeAll, execRun,
  openPackageFiles, closePackageFiles, builtInApps, remoguiVersion,
} from '../../../src/app-api.js';
import { ID, LIMITS, fail, checkPackage, checkManifest, checkIcon, checkI18n } from './package.js';

const EXEC_MAX_MS = 120000;

const homeOf = async ({ session, sftp }) => session.info?.home || call(sftp, 'realpath', '.');
const appsDir = async (ctx) => joinPath(await homeOf(ctx), '.remosh-gui/apps');
const rules = () => ({ builtIns: builtInApps(), remogui: remoguiVersion() });
const isDir = (sftp, path) => call(sftp, 'stat', path).then((st) => typeOf(st) === 'dir', () => false);
const exists = (sftp, path) => call(sftp, 'lstat', path).then(() => true, () => false);

async function ensureDir(sftp, path) {
  try {
    await call(sftp, 'mkdir', path, { mode: 0o700 });
  } catch (err) {
    if (!(await isDir(sftp, path))) throw err;
  }
}

// A .rgapp on the host, read and checked (nothing is written).
async function readPackage({ sftp }, path) {
  const st = await call(sftp, 'stat', reqPath(path));
  if (typeOf(st) !== 'file') throw codeError('not-a-file', 'Not a regular file');
  if (st.size > LIMITS.bytes) throw fail('too-large', String(st.size));
  const buf = await call(sftp, 'readFile', path);
  let files;
  try {
    files = readZip(buf, { maxFiles: LIMITS.files, maxBytes: LIMITS.bytes });
  } catch (err) {
    throw fail(err.reason || 'damaged', err.message);
  }
  return checkPackage(files, rules());
}

// An installed package's manifest (checked again: the folder is the user's to change).
async function readInstalled(ctx, id) {
  if (typeof id !== 'string' || !ID.test(id)) throw codeError('bad-request', 'Invalid package id');
  const dir = joinPath(await appsDir(ctx), id);
  let parsed;
  try {
    parsed = JSON.parse((await call(ctx.sftp, 'readFile', joinPath(dir, 'manifest.json'))).toString('utf8'));
  } catch (err) {
    if (err.code === 2) throw codeError('not-found', 'Package is not installed');
    throw fail('bad-manifest', err.message);
  }
  const manifest = checkManifest(parsed, rules()); // files are looked at when they are served
  if (manifest.id !== id) throw fail('bad-id', manifest.id);
  return { dir, manifest };
}

const readText = (sftp, path) => call(sftp, 'readFile', path);

export async function inspect(ctx, args) {
  const { manifest, icon } = await readPackage(ctx, args.path);
  let installed = null;
  try {
    installed = { version: (await readInstalled(ctx, manifest.id)).manifest.version };
  } catch {
    /* not installed (or broken: installing replaces it) */
  }
  return { manifest, icon, installed };
}

export async function install(ctx, args) {
  const { sftp } = ctx;
  const { manifest, files } = await readPackage(ctx, args.path);
  const home = await homeOf(ctx);
  await ensureDir(sftp, joinPath(home, '.remosh-gui'));
  const root = await appsDir(ctx);
  await ensureDir(sftp, root);
  const tag = Date.now().toString(36);
  const fresh = joinPath(root, `.${manifest.id}.new-${tag}`);
  const target = joinPath(root, manifest.id);
  const old = joinPath(root, `.${manifest.id}.old-${tag}`);
  // Unpack beside the old version, then swap, so a failure leaves the old one working.
  try {
    await ensureDir(sftp, fresh);
    const made = new Set([fresh]);
    for (const [name, data] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
      const parts = name.split('/');
      for (let i = 1; i < parts.length; i++) {
        const dir = joinPath(fresh, parts.slice(0, i).join('/'));
        if (!made.has(dir)) {
          await ensureDir(sftp, dir);
          made.add(dir);
        }
      }
      await call(sftp, 'writeFile', joinPath(fresh, name), data, { mode: 0o644 });
    }
    // The manifest as checked (with the defaults filled in) is what the page reads later.
    await call(sftp, 'writeFile', joinPath(fresh, 'manifest.json'), Buffer.from(JSON.stringify(manifest, null, 2) + '\n'), { mode: 0o644 });
    const replacing = await exists(sftp, target);
    if (replacing) await call(sftp, 'rename', target, old);
    try {
      await call(sftp, 'rename', fresh, target);
    } catch (err) {
      if (replacing) await call(sftp, 'rename', old, target).catch(() => {});
      throw err;
    }
    if (replacing) await removeAll(sftp, old).catch(() => {});
  } catch (err) {
    await removeAll(sftp, fresh).catch(() => {});
    throw err;
  }
  return { manifest };
}

export async function list(ctx) {
  const { sftp } = ctx;
  const root = await appsDir(ctx);
  let items;
  try {
    items = await call(sftp, 'readdir', root);
  } catch {
    return { packages: [], broken: [] }; // nothing installed yet
  }
  const packages = [];
  const broken = [];
  for (const it of items.sort((a, b) => a.filename.localeCompare(b.filename))) {
    if (!ID.test(it.filename) || typeOf(it.attrs) !== 'dir') continue; // leftovers of an install start with "."
    try {
      const { dir, manifest } = await readInstalled(ctx, it.filename);
      const icon = checkIcon(await readText(sftp, joinPath(dir, manifest.icon)));
      let names = null;
      if (manifest.i18n) {
        const strings = checkI18n(await readText(sftp, joinPath(dir, manifest.i18n)));
        names = Object.fromEntries(Object.entries(strings).filter(([, map]) => typeof map.name === 'string').map(([lang, map]) => [lang, map.name.slice(0, 60)]));
      }
      packages.push({ manifest, icon, names });
    } catch (err) {
      broken.push({ id: it.filename, error: err.message });
    }
  }
  return { packages, broken };
}

export async function uninstall(ctx, args) {
  const { dir } = await readInstalled(ctx, args.id).catch(async (err) => {
    // a broken package can still be removed
    if (err.code !== 'bad-package') throw err;
    return { dir: joinPath(await appsDir(ctx), args.id) };
  });
  await removeAll(ctx.sftp, dir);
  return { id: args.id };
}

export async function open(ctx, args) {
  const { sftp, session } = ctx;
  const { dir, manifest } = await readInstalled(ctx, args.id);
  const lang = typeof args.lang === 'string' && /^[a-zA-Z-]{2,10}$/.test(args.lang) ? args.lang : 'zh-TW';
  let strings = {};
  if (manifest.i18n) {
    try {
      const all = checkI18n(await readText(sftp, joinPath(dir, manifest.i18n)));
      strings = all[lang] || all[lang.split('-')[0]] || {};
    } catch {
      /* no translations then */
    }
  }
  const hasStyle = await exists(sftp, joinPath(dir, 'style.css'));
  const init = {
    app: { id: manifest.id, name: manifest.name, version: manifest.version, permissions: manifest.permissions },
    session: { home: session.info?.home || (await homeOf(ctx)), user: session.info?.username || '' },
    lang,
    strings,
  };
  const { url } = openPackageFiles(session, { dir, manifest, init, hasStyle });
  return { url, manifest };
}

export function close({ session }, args) {
  closePackageFiles(session, args.url);
  return {};
}

export async function exec(ctx, args) {
  const { manifest } = await readInstalled(ctx, args.id);
  if (!manifest.permissions.includes('exec')) throw codeError('permission-denied', 'This package may not run commands');
  if (typeof args.command !== 'string' || !args.command.trim() || args.command.length > 64 * 1024) throw codeError('bad-request', 'Invalid command');
  if (args.stdin != null && (typeof args.stdin !== 'string' || args.stdin.length > 1024 * 1024)) throw codeError('bad-request', 'Invalid input');
  const ms = Number(args.timeoutMs);
  const timeoutMs = Number.isFinite(ms) && ms > 0 ? Math.min(ms, EXEC_MAX_MS) : 30000;
  return execRun(ctx.client, args.command, { stdin: args.stdin ?? null, timeoutMs });
}

export const ops = { inspect, install, list, uninstall, open, close, exec };
