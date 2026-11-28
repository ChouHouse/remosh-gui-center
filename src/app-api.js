// What an app's server side (server/apps/<id>/) may use from the server: a
// small, fixed set, so the server's own files can change underneath. Each app
// folder has an ops.js exporting
//   ops       { name: handler(ctx, args) }  -> called by the page as "<app id>.<name>"
//             ctx = { client, sftp, env, session }; args = the request's arguments
//   dispose?  (session) => void  -> the session ended: let go of what it held
//
// Also for app packages (server/apps/packages, refactor phase 6):
//   execRun(client, command, { stdin, timeoutMs, limit }) -> { stdout, stderr, code, truncated }
//   removeAll(sftp, path)        delete a file or a whole folder
//   readZip(buffer, limits) / writeZip(files)   (src/zip.js)
//   openPackageFiles(session, { dir, manifest, init, hasStyle }) -> { ticket, url }
//   closePackageFiles(session, url)             (src/pkg-serve.js: what /pkg/<ticket>/ serves)
//   safeRelPath(rel)             whether a path inside a package is a plain one
//   builtInApps()                the ids of the apps that come with Remogui (public/js/apps)
//   remoguiVersion()             this Remogui's version (PRODUCT.version in public/js/core/version.js)
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export { execCapture, execRun } from './ssh.js';
export { removeAll } from './ops/manage.js';
export { readZip, writeZip } from './zip.js';
export { openPackageFiles, closePackageFiles, safeRelPath } from './pkg-serve.js';
export { call, codeError, reqPath, joinPath, baseName, typeOf, entry } from './util.js';

// The built-in apps: the folders in public/js/apps with an index.js (the same
// list /api/apps gives the page). A package may not take one of these ids.
const PAGE_APPS = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'js', 'apps');
// The ids an app registers under can differ from its folder (taskman is
// 'tasks'), so the ids written in each index.js count too.
export function builtInApps() {
  const ids = new Set(['packages']);
  for (const e of readdirSync(PAGE_APPS, { withFileTypes: true })) {
    const file = join(PAGE_APPS, e.name, 'index.js');
    if (!e.isDirectory() || !statSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    ids.add(e.name);
    for (const m of readFileSync(file, 'utf8').matchAll(/\bid:\s*'([a-z][a-z0-9-]*)'/g)) ids.add(m[1]);
  }
  return [...ids];
}

const VERSION_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'js', 'core', 'version.js');
export const remoguiVersion = () => /version:\s*'([^']+)'/.exec(readFileSync(VERSION_FILE, 'utf8'))?.[1] || '0';
