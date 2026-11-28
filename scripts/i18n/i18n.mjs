// Translations. The source text is Traditional Chinese, written in the code as
// tt('…') / tm('…') and in index.html as data-i18n / data-i18n-<attr>. This
// finds every such text, looks it up in dict.json ({ text: [English, 日本語] })
// and writes the translation files:
//   public/js/core/i18n/en.js, ja.js   texts outside the apps (and those shared by several apps)
//   public/js/apps/<app>/i18n.js       each app's own texts
//
//   node scripts/i18n/i18n.mjs                 lists the texts dict.json lacks
//   node scripts/i18n/i18n.mjs --add new.json  adds { text: [en, ja] } to dict.json
//   node scripts/i18n/i18n.mjs --build         writes the files (fails while texts are missing)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as acorn from 'acorn';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..', '..', 'public', 'js');
const DICT = path.join(HERE, 'dict.json');
const args = process.argv.slice(2);

const dict = JSON.parse(fs.readFileSync(DICT, 'utf8'));
const addAt = args.indexOf('--add');
if (addAt >= 0) {
  Object.assign(dict, JSON.parse(fs.readFileSync(args[addAt + 1], 'utf8')));
  fs.writeFileSync(DICT, JSON.stringify(dict, null, 1) + '\n');
}

// ---- every text, by where it is used ('core' or an app id)
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (p.endsWith('.js') && !/i18n(\.js|\/)/.test(p.slice(ROOT.length))) files.push(p);
  }
})(ROOT);
const keys = {};
const add = (group, text) => (keys[group] ||= new Set()).add(text);
for (const file of files) {
  const rel = path.relative(ROOT, file).split(path.sep);
  const group = rel[0] === 'apps' ? rel[1] : 'core';
  const ast = acorn.parse(fs.readFileSync(file, 'utf8'), { ecmaVersion: 'latest', sourceType: 'module' });
  (function visit(n) {
    if (!n || typeof n.type !== 'string') return;
    if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && (n.callee.name === 'tt' || n.callee.name === 'tm')
      && n.arguments[0]?.type === 'Literal' && typeof n.arguments[0].value === 'string') add(group, n.arguments[0].value);
    for (const v of Object.values(n)) {
      if (Array.isArray(v)) v.forEach(visit);
      else if (v && typeof v.type === 'string') visit(v);
    }
  })(ast);
}
const html = fs.readFileSync(path.join(ROOT, '..', 'index.html'), 'utf8');
for (const m of html.matchAll(/data-i18n-[a-z-]+="([^"]*)"/g)) add('core', m[1]);
for (const m of html.matchAll(/data-i18n>([^<]*)</g)) add('core', m[1]);
keys.core ||= new Set();
// a text used by more than one app belongs to core; one core uses belongs to core only
const seen = {};
for (const g of Object.keys(keys)) if (g !== 'core') for (const k of keys[g]) (seen[k] ||= []).push(g);
for (const [k, gs] of Object.entries(seen)) if (gs.length > 1) keys.core.add(k);
for (const g of Object.keys(keys)) if (g !== 'core') for (const k of keys[g]) if (keys.core.has(k)) keys[g].delete(k);

// ---- check
const ph = (s) => (s.match(/\{\d+\}/g) || []).sort().join();
const missing = [];
for (const list of Object.values(keys)) {
  for (const k of list) {
    if (!dict[k]) missing.push(k);
    else if (ph(dict[k][0]) !== ph(k) || ph(dict[k][1]) !== ph(k)) console.log('PLACEHOLDER MISMATCH', JSON.stringify(k));
  }
}
if (missing.length) {
  console.log('MISSING\n' + missing.map((k) => JSON.stringify(k)).join('\n'));
  process.exit(args.includes('--build') ? 1 : 0);
}
if (!args.includes('--build')) {
  console.log('complete');
  process.exit(0);
}

// ---- write
const q = (s) => "'" + JSON.stringify(s).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'") + "'";
for (const [group, set] of Object.entries(keys)) {
  const list = [...set];
  const body = (i, pad) => list.map((k) => `${pad}${q(k)}: ${q(dict[k][i])},`).join('\n');
  if (group === 'core') {
    fs.writeFileSync(path.join(ROOT, 'core/i18n/en.js'), `// English, for everything outside the apps (each app has its own i18n.js).\nexport default {\n${body(0, '  ')}\n};\n`);
    fs.writeFileSync(path.join(ROOT, 'core/i18n/ja.js'), `// 日本語, for everything outside the apps (each app has its own i18n.js).\nexport default {\n${body(1, '  ')}\n};\n`);
  } else {
    fs.writeFileSync(path.join(ROOT, 'apps', group, 'i18n.js'), `// This app's texts in the other languages (the source text is Traditional Chinese).\nimport { addStrings } from '../../core/i18n.js';\n\naddStrings({\n  en: {\n${body(0, '    ')}\n  },\n  ja: {\n${body(1, '    ')}\n  },\n});\n`);
  }
}
console.log('built');
