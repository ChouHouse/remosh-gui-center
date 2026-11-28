// Op registry: the name the page sends -> handler(ctx, args).
// The core ops (files, terminals, streams, what the host has) are listed here;
// an app's own ops live in server/apps/<id>/ops.js and are found by folder,
// under the name "<id>.<op>" (see src/app-api.js).
import { readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { realpath, list, stat, read, write, readChunk, writeChunk, mkdir } from './files.js';
import { remove, copy, move, chmod } from './manage.js';
import { termOpen, termInput, termResize, termClose } from './terminal.js';
import { streamOpen, streamClose } from '../streams.js';
import { hasCommands } from './requires.js';

export const ops = {
  realpath, list, stat, read, write, readChunk, writeChunk, mkdir,
  remove, copy, move, chmod,
  termOpen, termInput, termResize, termClose,
  streamOpen, streamClose,
  hasCommands,
};
const disposers = [];

const APPS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'server', 'apps');
for (const id of existsSync(APPS) ? readdirSync(APPS).sort() : []) {
  const file = join(APPS, id, 'ops.js');
  if (!/^[a-z0-9-]{1,32}$/.test(id) || !existsSync(file)) continue;
  const mod = await import(pathToFileURL(file).href);
  for (const [name, fn] of Object.entries(mod.ops || {})) {
    if (typeof fn === 'function') ops[`${id}.${name}`] = fn;
  }
  if (typeof mod.dispose === 'function') disposers.push(mod.dispose);
}

// TEMPORARY (refactor phase 5): the names apps used before their ops moved
// into server/apps. Removed once every app calls "<app>.<op>".
const LEGACY = {
  tmuxList: 'tmux.list', tmuxDo: 'tmux.do',
  sqliteOpen: 'sqlite.open', sqliteClose: 'sqlite.close', sqliteRows: 'sqlite.rows', sqliteQuery: 'sqlite.query',
  pyCollect: 'editor.pyCollect', jsCollect: 'editor.jsCollect',
  stats: 'taskman.stats', procInfo: 'taskman.procInfo', kill: 'taskman.kill',
  accountInfo: 'settings.accountInfo', changePassword: 'settings.changePassword', createUser: 'settings.createUser', sysInfo: 'settings.sysInfo',
};
for (const [old, now] of Object.entries(LEGACY)) if (ops[now]) ops[old] = ops[now];

// The session ended: every app lets go of what it held for it.
export function disposeApps(session) {
  for (const fn of disposers) {
    try {
      fn(session);
    } catch (err) {
      console.error('an app did not let go of a session:', err);
    }
  }
}
