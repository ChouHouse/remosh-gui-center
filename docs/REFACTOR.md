# Refactor plan (branch `beta`)

The work happens on the `beta` branch; pushing it publishes the Docker image
`ghcr.io/chouhouse/remosh-gui-center:beta` (`main` keeps publishing `:latest`
and is not touched until the refactor is done). Every phase ends with the
whole browser test green and a commit; tick the box here in the same commit.

## Why

The system grew fast and the seams are showing:

1. **Apps reach into the internals.** Every app imports `../../core/*.js` and
   `../../shell/*.js` directly (Procoder touches 25 internal modules; 設定
   calls `shell/taskbar.js`, `shell/tablet/layout.js`, `shell/style.js`; the
   file cabinet calls the start menu's `pinApp`). Any internal change can
   break any app, and a third-party app cannot work that way at all.
2. **Windows know their app by its display name** (`data-app="檔案櫃"`); the
   taskbar and the tablet dock match apps by translated names.
3. **The window object is ad hoc**: apps hang `destroy`, `onClose`, `onFocus`,
   `relocate` … on it; tablet mode is a flag (`wm.tablet`) inside the window
   manager instead of a layout of its own.
4. **The request format is a trap**: `{ id, op, ...args }` lets an argument
   named `id` overwrite the request id (this broke the SQLite viewer once).
5. **The server's ops are one hand-kept list** (`src/ops/index.js`) mixing the
   core (files, terminal, streams) with app-only parts (tmux, sqlite,
   Procoder, accounts, stats), while the page finds its apps by folder.
6. **The shell's HTML is fixed in `index.html`** and modules find each other
   through element ids (`#desktop`, `#dock`, `#sm-user` …).
7. **Event names are loose strings** (`fs:changed`, `session:end` …, 14 kinds).

## Target

### Layers (imports only go down)

```
public/js/
  core/      no DOM state: dom helpers, path, format, text-codec, i18n, events (+ names), store, errors
  kernel/    the running system: rpc (connection), settings, app registry, window manager (one core),
             app storage, file open / associations, sessions
  sdk/       the one API apps use (see below); built-in apps import only sdk/
  shell/     what is on screen: common parts (context menu, drag, picker, dialogs, terminal view)
    desktop/ the desktop layout: taskbar, start menu, desktop icons, workspaces, previews, snapping
    tablet/  the tablet layout: home screen, dock, overlays
  apps/<id>/ built-in apps
```

`shell/desktop` and `shell/tablet` are two layouts over the same window core:
the window manager has no `tablet` flag; a layout decides how windows are
placed, focused and decorated. The shell builds its own DOM; `index.html` keeps
only the outer containers and the login / gate screens.

### App SDK (`public/js/sdk/index.js`)

One object, the same for built-in apps (in the page) and installed packages
(in a sandboxed iframe, over postMessage):

```js
import { sdk } from '../../sdk/index.js';   // built-in; a package gets it as a global
sdk.app        // { id, version, folder (its storage folder on the host) }
sdk.fs         // stat, list, read, write, readChunk, writeChunk, mkdir, remove, copy, move, chmod, watch(dir, fn)
sdk.exec       // run(command, { stdin, timeoutMs }) -> { stdout, stderr, code }   (permission: exec)
sdk.terminal   // open(el, { cwd, run }) -> view                                   (permission: terminal)
sdk.windows    // open({ title, width, height, icon }) -> window with a defined lifecycle
               //   win.on('close' | 'focus' | 'resize', fn), win.setTitle, win.setTools, win.setMenu, win.close()
sdk.storage    // the app's own settings (today's appStore), per account
sdk.ui         // dialog, toast, contextMenu, pickPath, confirm
sdk.i18n       // t(text, ...args), lang, on('change')
sdk.events     // on(name, fn) for the public events (EVENTS)
sdk.files      // openWith: register what the app opens (extensions, folders)
```

Requests to the server: `{ id, op, args }` (args never mixed with the envelope).

### Server

```
src/core/            session, backends (ssh, mcp), rpc dispatch, streams, util
src/ops/             the core ops: files, manage, terminal, streams, requires
server/apps/<id>/    an app's own server side (ops.js exporting { opName: handler }),
                     found by folder like the page's apps; op names are "<app>.<op>"
```

### Packages: `.rgapp`

A `.rgapp` file is a zip:

```
manifest.json   { "id": "com.example.notes", "name": "…", "version": "1.0.0",
                  "entry": "index.js", "icon": "icon.svg",
                  "opens": { "extensions": ["md"], "folders": false },
                  "permissions": ["fs", "exec", "terminal"],
                  "requires": [{ "command": "git", "install": "sudo apt install git" }],
                  "i18n": "i18n.json", "minRemogui": "1.0" }
icon.svg        required (icon.png optional, for places that want a bitmap)
index.js        the entry; may import the package's other files
style.css, i18n.json, other assets   optional
```

- Installing: double-click (or right-click › 安裝) a `.rgapp` in the file
  cabinet. Remogui shows the name, icon and permissions and asks; it unpacks
  into `~/.remosh-gui/apps/<id>/` on the host (so it follows the account), and
  loads every installed package after login. Uninstall from 設定 › 應用程式.
- Running: a package runs in an `<iframe sandbox="allow-scripts">` (opaque
  origin: no access to the page, the connection or other apps) and talks to the
  SDK over postMessage; every call is checked against the permissions it was
  given. Built-in apps keep running in the page (Monaco, xterm need it) but use
  the same SDK.
- A package never runs code on the Remogui server. Anything that must run on
  the host goes through `sdk.exec` (permission `exec`), on the user's own host.
- Served from the host through the server: `/pkg/<ticket>/<path>` streams the
  unpacked files for that session only (like `/api/stream`).

## Phases

- [x] **0. Ground.** Branch `beta`; CI publishes `:beta`; the translation tool
      (`npm run i18n`) and ESLint (`npm run lint`) are in the repo; this plan.
- [x] **1. Envelope and events.** `{ id, op, args }` on both sides; event names
      in `core/events.js` (`EVENTS`), every `emit` / `on` uses them.
- [ ] **2. Window core.** Windows carry their app id (`data-app-id`); a
      documented window object with events instead of hooks; `kernel/wm.js`
      without layout knowledge; `shell/desktop/` and `shell/tablet/` as layouts.
- [ ] **3. Kernel and shell split.** Move modules into `kernel/` and
      `shell/desktop/`; the shell builds its DOM; no cross-module element ids.
- [ ] **4. SDK.** `sdk/index.js`; then each built-in app moves to it (one app
      per subagent: files, editor, notepad, graphoto, mounds, filex, terminal,
      tmux, taskman, sqlite, settings). 設定 gets its options through kernel
      APIs, not shell internals.
- [ ] **5. Server per app.** `server/apps/<id>/ops.js` (tmux, sqlite, procoder,
      account, stats …), found by folder; op names `<app>.<op>`.
- [ ] **6. Packages.** `.rgapp`: install (ask, unpack), load after login,
      sandboxed iframe + postMessage SDK with permission checks, 設定 ›
      應用程式 to list and uninstall, `/pkg/` serving. A sample package and its
      e2e area.

## Working rules

- Work on `beta`. Commit per phase (or per app in phase 4). Do not push
  without being asked; when pushed, wait for the `:beta` image build.
- The browser test must stay green: `test/e2e.cjs` (all areas, about 4 min)
  before every commit; `--only=<area>` while working on one area. Behaviour
  does not change in phases 1–5: the checks stay the same unless a selector
  has to follow a moved element.
- `npm run lint` clean (errors), `npm run i18n` complete; new texts go through
  `npm run i18n -- --add new.json` then `npm run i18n -- --build`.
- Comments say what the code is for, in plain words. The UI speaks
  Traditional Chinese; user-facing wording stays product-like.
- Nothing is installed on the hosts; app data stays in `~/.remosh-gui/`.

## Test environment (the development container)

- Repo: `/root/workspace/ssh-desk`. Playwright: `/root/pw-test/node_modules`.
- Test SSH host: `127.0.0.1:2222`, users `deskuser` / `deskuser2`, passwords in
  `/root/.sshdesk-test-pw` and `/root/.sshdesk-test-pw2` (never commit them).
- Start the server: `(WEB_PASSWORD='gate-Test-123' PORT=8080 nohup node server/main.js > /tmp/srv.log 2>&1 &)`.
  Stop it by matching the exact process (`pgrep -x node`, then check its
  cmdline for `server/main.js`); never `pkill -f` a pattern that also appears
  in your own command.
- Run the browser test: `/root/run-e2e.sh [--only=area,…]` (writes `/tmp/e2e.out`,
  ends with `EXIT n`). What it does:
  ```
  printf 'export function add(a: number, b: number) {\n  return a + b;\n}\n' > /home/deskuser/project/src/math.ts
  cp /home/deskuser/docs/legacy.orig /home/deskuser/docs/legacy.asp
  SSH_USER2=deskuser2 SSH_PW2="$(cat /root/.sshdesk-test-pw2)" WEB_PASSWORD=gate-Test-123 \
    NODE_PATH=/root/pw-test/node_modules timeout 300 node test/e2e.cjs http://127.0.0.1:8080 \
    127.0.0.1 2222 deskuser "$(cat /root/.sshdesk-test-pw)" /home/deskuser [--only=area,…] > /tmp/e2e.out 2>&1
  ```
  `node test/e2e.cjs --list` names the areas. Only one test run at a time
  (they share the test account). `node test/mcp-smoke.mjs` tests MCP mode.
