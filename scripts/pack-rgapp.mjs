// Packs a folder into an app package (.rgapp: a zip, see docs/REFACTOR.md).
//   node scripts/pack-rgapp.mjs <folder> <out.rgapp>
// Every file in the folder goes in (hidden files are left out); the folder
// must hold manifest.json and icon.svg. The package is checked fully when it
// is installed; this only catches the obvious.
import fs from 'node:fs';
import path from 'node:path';
import { writeZip } from '../src/zip.js';

const [dir, out] = process.argv.slice(2);
if (!dir || !out) {
  console.error('usage: node scripts/pack-rgapp.mjs <folder> <out.rgapp>');
  process.exit(2);
}
const files = [];
(function walk(rel) {
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const name = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walk(name);
    else if (e.isFile()) files.push({ name, data: fs.readFileSync(path.join(dir, name)) });
  }
})('');
for (const need of ['manifest.json', 'icon.svg']) {
  if (!files.some((f) => f.name === need)) {
    console.error(`${dir} has no ${need}`);
    process.exit(1);
  }
}
const manifest = JSON.parse(files.find((f) => f.name === 'manifest.json').data.toString('utf8'));
fs.writeFileSync(out, writeZip(files));
console.log(`${out}: ${manifest.id} ${manifest.version}, ${files.length} files`);
