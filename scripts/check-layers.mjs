// Checks that imports in public/js only go down the layers (docs/REFACTOR.md):
//
//   core/     imports core only (no DOM state, no running system)
//   kernel/   imports core and kernel
//   shell/    imports core, kernel and shell; the shared parts (shell/*.js)
//             do not import a layout, and the two layouts (shell/desktop/,
//             shell/tablet/) do not import each other
//   sdk/      the App SDK: imports core, kernel and shell (any layout); only apps import it
//   apps/<id> imports core, sdk and its own folder only (not kernel or shell, not another app)
//   main.js   the entry point: anything
//
// --strict-apps makes an app's import of kernel/ or shell/ an error; without it
// those are listed as warnings (while phase 4 moves the apps onto the SDK).
//
// Run: node scripts/check-layers.mjs   (also part of `npm run lint`).
// Exits with 1 and lists every import that goes the wrong way.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'js');

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
  const p = path.join(dir, d.name);
  return d.isDirectory() ? walk(p) : p.endsWith('.js') ? [p] : [];
});

// Which layer a file (path relative to public/js, with forward slashes) is in.
function layerOf(rel) {
  const [top, second] = rel.split('/');
  if (top === 'core' || top === 'kernel') return { name: top };
  if (top === 'shell') {
    if (second === 'desktop' || second === 'tablet') return { name: 'shell', layout: second };
    return { name: 'shell', layout: null };
  }
  if (top === 'apps') return { name: 'apps', app: second };
  if (top === 'sdk') return { name: 'sdk' };
  return { name: 'entry' };
}

// Every module a file imports: static imports, re-exports and import('...') with a plain string.
function importsOf(file) {
  const ast = parse(fs.readFileSync(file, 'utf8'), { ecmaVersion: 'latest', sourceType: 'module', locations: true });
  const found = [];
  const visit = (node) => {
    if (!node || typeof node.type !== 'string') return;
    if ((node.type === 'ImportDeclaration' || node.type === 'ExportAllDeclaration' || node.type === 'ExportNamedDeclaration') && node.source) {
      found.push({ spec: node.source.value, line: node.loc.start.line });
    } else if (node.type === 'ImportExpression' && node.source.type === 'Literal' && typeof node.source.value === 'string') {
      found.push({ spec: node.source.value, line: node.loc.start.line });
    }
    for (const key of Object.keys(node)) {
      const v = node[key];
      if (Array.isArray(v)) v.forEach(visit);
      else if (v && typeof v === 'object' && key !== 'loc') visit(v);
    }
  };
  visit(ast);
  return found;
}

// Resolves a specifier to a path relative to public/js, or null when it is outside (e.g. /xterm/…).
function resolve(fromRel, spec) {
  if (spec.startsWith('/js/')) return spec.slice(4);
  if (!spec.startsWith('.')) return null;
  return path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), spec));
}

// Why an import is not allowed, or null when it is.
function violation(from, to) {
  if (from.name === 'entry') return null;
  if (to.name === 'entry') return 'nothing imports the entry point';
  if (from.name === 'core' && to.name !== 'core') return `core imports ${to.name}`;
  if (from.name === 'kernel' && !['core', 'kernel'].includes(to.name)) return `kernel imports ${to.name}`;
  if (from.name === 'shell') {
    if (to.name === 'apps') return 'shell imports an app';
    if (to.name === 'shell' && to.layout) {
      if (!from.layout) return `a shared shell part imports the ${to.layout} layout`;
      if (from.layout !== to.layout) return `the ${from.layout} layout imports the ${to.layout} layout`;
    }
  }
  if (to.name === 'sdk' && !['apps', 'sdk'].includes(from.name)) return `${from.name} imports the SDK (only apps do)`;
  if (from.name === 'sdk' && to.name === 'apps') return 'the SDK imports an app';
  if (from.name === 'apps' && to.name === 'apps' && to.app !== from.app) return 'an app imports another app';
  if (from.name === 'apps' && (to.name === 'kernel' || to.name === 'shell')) return { soft: `an app imports ${to.name} (use the SDK)` };
  return null;
}
const strictApps = process.argv.includes('--strict-apps');

const problems = [];
const soft = [];
for (const file of walk(ROOT)) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  const from = layerOf(rel);
  for (const { spec, line } of importsOf(file)) {
    const target = resolve(rel, spec);
    if (!target) continue;
    const why = violation(from, layerOf(target));
    if (!why) continue;
    if (why.soft && !strictApps) soft.push(`public/js/${rel}:${line}  ${spec}  (${why.soft})`);
    else problems.push(`public/js/${rel}:${line}  ${spec}  (${why.soft || why})`);
  }
}

if (problems.length) {
  console.error(`Imports that go up a layer (see docs/REFACTOR.md):\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
if (soft.length) console.log(`layers: ok, but ${soft.length} app import(s) still bypass the SDK (--strict-apps to list them as errors)`);
else console.log('layers: ok');
