// What makes a valid app package (.rgapp): the rules for its files and its
// manifest.json (see docs/REFACTOR.md, "Packages: .rgapp"). Every problem is
// thrown as code 'bad-package' with a message "<reason>: <detail>"; the
// installer on the page turns the reason into a sentence.
import { codeError, safeRelPath } from '../../../src/app-api.js';

export const ID = /^[a-z][a-z0-9-]{2,31}$/;
export const PERMISSIONS = ['fs', 'exec', 'terminal'];
export const LIMITS = { bytes: 20 * 1024 * 1024, files: 500, icon: 256 * 1024, manifest: 64 * 1024 };
const EXT = /^[a-z0-9_+]{0,16}$/;
const COMMAND = /^[A-Za-z0-9._+-]{1,64}$/;
const VERSION = /^[0-9A-Za-z.+-]{1,32}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;
const RESERVED_EXT = ['rgapp']; // opened by the installer only

export const fail = (reason, detail = '') => codeError('bad-package', detail ? `${reason}: ${detail}` : reason);

const text = (v, max) => typeof v === 'string' && v.trim() && v.length <= max && !CONTROL.test(v);

// Compares dotted versions ("1.0" < "1.2" < "1.10"); non-numbers count as 0.
export function versionLess(a, b) {
  const pa = String(a).split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b).split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) < (pb[i] || 0);
  }
  return false;
}

// The manifest, checked and with every optional field filled in.
// `has(name)` says whether the package holds that file.
export function checkManifest(m, { builtIns = [], has = () => true, remogui = '0' } = {}) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) throw fail('bad-manifest', 'not an object');
  if (typeof m.id !== 'string' || !ID.test(m.id)) throw fail('bad-id', String(m.id ?? ''));
  if (builtIns.includes(m.id)) throw fail('builtin-id', m.id);
  if (!text(m.name, 60)) throw fail('bad-manifest', 'name');
  if (typeof m.version !== 'string' || !VERSION.test(m.version)) throw fail('bad-manifest', 'version');
  const entry = m.entry ?? 'index.js';
  if (typeof entry !== 'string' || !safeRelPath(entry) || !/\.m?js$/.test(entry)) throw fail('bad-manifest', 'entry');
  if (!has(entry)) throw fail('no-entry', entry);
  const icon = m.icon ?? 'icon.svg';
  if (typeof icon !== 'string' || !safeRelPath(icon) || !icon.endsWith('.svg')) throw fail('bad-manifest', 'icon');
  if (!has(icon)) throw fail('no-icon', icon);
  const opens = m.opens ?? {};
  if (typeof opens !== 'object' || Array.isArray(opens)) throw fail('bad-manifest', 'opens');
  const extensions = opens.extensions ?? [];
  if (!Array.isArray(extensions) || extensions.length > 50 || !extensions.every((e) => typeof e === 'string' && EXT.test(e))) throw fail('bad-manifest', 'opens.extensions');
  const reserved = extensions.find((e) => RESERVED_EXT.includes(e));
  if (reserved != null) throw fail('bad-manifest', `opens.extensions: ${reserved}`);
  const permissions = m.permissions ?? [];
  if (!Array.isArray(permissions)) throw fail('bad-manifest', 'permissions');
  const unknown = permissions.find((p) => !PERMISSIONS.includes(p));
  if (unknown !== undefined) throw fail('bad-permission', String(unknown));
  const requires = m.requires ?? [];
  if (!Array.isArray(requires) || requires.length > 20) throw fail('bad-manifest', 'requires');
  const req = requires.map((r) => {
    if (typeof r === 'string' && COMMAND.test(r)) return { command: r };
    if (r && typeof r === 'object' && typeof r.command === 'string' && COMMAND.test(r.command) && (r.install == null || text(r.install, 200))) {
      return r.install ? { command: r.command, install: r.install } : { command: r.command };
    }
    throw fail('bad-manifest', 'requires');
  });
  if (m.i18n != null && (typeof m.i18n !== 'string' || !safeRelPath(m.i18n) || !m.i18n.endsWith('.json') || !has(m.i18n))) throw fail('bad-manifest', 'i18n');
  if (m.minRemogui != null) {
    if (typeof m.minRemogui !== 'string' || !VERSION.test(m.minRemogui)) throw fail('bad-manifest', 'minRemogui');
    if (versionLess(remogui, m.minRemogui)) throw fail('too-new', m.minRemogui);
  }
  if (m.description != null && !text(m.description, 300)) throw fail('bad-manifest', 'description');
  const out = {
    id: m.id, name: m.name.trim(), version: m.version, entry, icon,
    opens: { extensions: [...new Set(extensions)], folders: opens.folders === true },
    permissions: [...new Set(permissions)], requires: req,
  };
  if (m.i18n != null) out.i18n = m.i18n;
  if (m.minRemogui != null) out.minRemogui = m.minRemogui;
  if (m.description != null) out.description = m.description.trim();
  return out;
}

// An icon is shown as a picture (never put into the page as markup), but it
// still has to be an SVG.
export function checkIcon(data) {
  if (data.length > LIMITS.icon) throw fail('bad-icon', 'too large');
  const svg = data.toString('utf8');
  if (!/<svg[\s>]/.test(svg)) throw fail('bad-icon', 'not an SVG');
  return svg;
}

// i18n.json: { "en": { "text": "translation" }, "ja": { … } }
export function checkI18n(data) {
  let v;
  try {
    v = JSON.parse(data.toString('utf8'));
  } catch {
    throw fail('bad-manifest', 'i18n');
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw fail('bad-manifest', 'i18n');
  const out = {};
  for (const [lang, map] of Object.entries(v)) {
    if (!/^[a-zA-Z-]{2,10}$/.test(lang) || !map || typeof map !== 'object' || Array.isArray(map)) continue;
    out[lang] = Object.fromEntries(Object.entries(map).filter(([, s]) => typeof s === 'string'));
  }
  return out;
}

// The files of a package as read from its zip: every name a plain relative
// path, no doubles, a manifest that holds up. -> { manifest, files, icon }
export function checkPackage(files, opts = {}) {
  if (files.length > LIMITS.files) throw fail('too-many-files', String(files.length));
  const byName = new Map();
  for (const f of files) {
    if (f.name.includes('\\') || f.name.startsWith('/') || /^[a-zA-Z]:/.test(f.name) || f.name.split('/').includes('..')) throw fail('bad-path', f.name);
    if (!safeRelPath(f.name)) throw fail('bad-name', f.name);
    if (byName.has(f.name)) throw fail('bad-name', f.name);
    byName.set(f.name, f.data);
  }
  const raw = byName.get('manifest.json');
  if (!raw) throw fail('no-manifest');
  if (raw.length > LIMITS.manifest) throw fail('bad-manifest', 'too large');
  let parsed;
  try {
    parsed = JSON.parse(raw.toString('utf8'));
  } catch (err) {
    throw fail('bad-manifest', err.message);
  }
  if (!byName.has('icon.svg')) throw fail('no-icon', 'icon.svg');
  const manifest = checkManifest(parsed, { ...opts, has: (name) => byName.has(name) });
  const icon = checkIcon(byName.get(manifest.icon));
  const i18n = manifest.i18n ? checkI18n(byName.get(manifest.i18n)) : null;
  return { manifest, files: byName, icon, i18n };
}
