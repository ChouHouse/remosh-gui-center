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
- [x] **2. Window core.** Windows carry their app id (`win.app`,
      `data-app-id`) and the taskbar, the tablet dock and the previews match
      apps by it; a documented window object with `win.on('beforeclose' |
      'close' | 'focus' | 'minimize' | 'resize' | 'navigate')` instead of
      hooks; the window manager has a layout policy (`setWindowPolicy({ move,
      resize, maximize, autoFocusNext })`) instead of a tablet flag. No files
      moved.
- [x] **3. Kernel and shell split.** Modules moved into `kernel/` and
      `shell/desktop/` (map below); imports only go down, checked by
      `scripts/check-layers.mjs` in `npm run lint`; every element id is used
      by one module only. The static markup stays in `index.html`.
- [x] **4. SDK.** `sdk/index.js`; then each built-in app moves to it (one app
      per subagent: files, editor, notepad, graphoto, mounds, filex, terminal,
      tmux, taskman, sqlite, settings). 設定 gets its options through kernel
      APIs, not shell internals.
- [x] **5. Server per app.** `server/apps/<id>/ops.js` (tmux, sqlite, procoder,
      account, stats …), found by folder; op names `<app>.<op>`.
- [x] **6. Packages.** `.rgapp`: install (ask, unpack), load after login,
      sandboxed iframe + postMessage SDK with permission checks, 設定 ›
      應用程式 to list and uninstall, `/pkg/` serving. A sample package and its
      e2e area. (Built: see "Phase 6: packages as built" below; listing and
      uninstalling live in the 應用程式安裝 app rather than 設定.)

## Phase 6: packages as built

- **Format.** Package id `/^[a-z][a-z0-9-]{2,31}$/`, not a built-in app id
  (the folders in `public/js/apps` and the ids their `index.js` register, plus
  `packages`). Manifest fields as above (`entry` defaults to `index.js`, `icon`
  to `icon.svg`, which is required); `opens.extensions` may not claim `rgapp`;
  `permissions` ⊆ `fs`, `exec`, `terminal`; `minRemogui` is compared with
  `PRODUCT.version`. Limits: 20 MB (archive and unpacked), 500 files, 256 KB
  icon; every name a plain relative path (no `..`, no absolute path, no
  backslash, no hidden segment, no doubles). `src/zip.js` reads stored and
  deflate entries (CRC checked) and refuses encrypted, zip64 and multi-disk
  archives; it also writes zips (`scripts/pack-rgapp.mjs`, the tests).
- **Server** (`server/apps/packages/`, only `src/app-api.js`, which gained
  `execRun`, `removeAll`, `readZip`/`writeZip`, `openPackageFiles`/
  `closePackageFiles`, `safeRelPath`, `builtInApps`, `remoguiVersion`):
  `packages.inspect` / `install` / `list` / `uninstall` / `open` / `close` /
  `exec`. Install unpacks beside the old version and swaps by renaming, and
  writes the checked manifest (defaults filled in). Refusals are code
  `bad-package`, message `"<reason>: <detail>"`; the installer turns the
  reason into Chinese. `packages.exec` checks again that the package is
  installed and lists `exec`. `Session.info` keeps the login info.
- **Serving** (`src/pkg-serve.js`, route in `server/main.js`):
  `/pkg/<48 hex>/` is a generated runner (the init data as a JSON
  `<script type="application/json">`, `/js/sdk/client.js`, `style.css` if
  present, the entry as a module); other paths are read from the host over
  SFTP per request. Tickets are per session (32 at most), dropped on
  `packages.close` and when the session ends. No gate-cookie check: the frame
  has an opaque origin and sends no cookies; the ticket is the key. Every
  `/pkg/` response has `Access-Control-Allow-Origin: *` (so is
  `/js/sdk/client.js`) and `Content-Security-Policy: default-src 'none';
  script-src <origin>/pkg/<t>/ <origin>/js/sdk/client.js; style-src <own>
  'unsafe-inline'; img-src <own> data: blob:; font-src <own> data:; media-src
  <own> data: blob:; connect-src <own>; base-uri 'none'; form-action 'none';
  frame-ancestors <origin>; sandbox allow-scripts`.
- **Page.** `kernel/packages.js` lists packages after login (and after a
  reconnect), registers each (`registerApp`, icon drawn as an SVG `<image>`
  from a data: URL, never inline markup; name from `i18n.json` `name`), and
  re-registers after install / uninstall (`unregisterApp`,
  `EVENTS.appsChanged`, which the start menu and the tablet dock follow).
  Launching opens a window with `<iframe sandbox="allow-scripts">`; what it was
  opened with (`{ path, folder }`) and the theme go in the `#` part.
  `kernel/package-bridge.js` hears only that iframe's messages
  (`{ rg: 1, id, call, args }` → `{ rg: 1, id, ok, result | error }`; pushes
  `terminal.data` / `terminal.exit` / `event`), checks the permission of each
  call (`permission-denied` otherwise), and stops answering if the frame
  loads a second page. `kernel/notify.js` gained `pickPath`; `appStore`
  gained `all()` and loads at once when made after login.
- **SDK client** (`sdk/client.js`, no imports): `sdk.app` (`id, name,
  version, permissions, args`), `sdk.session`, `sdk.fs` (stat, list, read,
  write, readText, writeText, mkdir, remove, copy, move, readFile, writeFile,
  changed, onChanged), `sdk.exec.run`, `sdk.terminal.open`, `sdk.window`,
  `sdk.ui` (toast, dialog, pickPath), `sdk.storage` (in
  `~/.remosh-gui/app/<id>/` like built-in apps), `sdk.i18n` (`lang`, `t` from
  the package's `i18n.json`), `sdk.events.on` (lang, tablet, resume; fs events
  need `fs`). The built-in SDK gained `packages` (for 應用程式安裝).
- **Limits / open questions.** A frame can still navigate itself to another
  site (CSP cannot forbid that); the bridge then stops, but whatever was in
  the address has left. `fs` means every path the account can reach (no
  per-folder grants yet). Packages are not signed. Opening a `.rgapp` asks
  which app the first time, because the text editors take every extension.
  `sdk.terminal` gives raw output, no terminal view inside the frame.

## Phase 3: the module map

```
core/     dom, path, format, text-codec, i18n (+ i18n/), events, store, errors, icons, clipboard, version
kernel/   rpc            the connection (was core/)
          settings       the system settings (was core/)
          app-store      an app's own saved data (was core/)
          file-io        big files in pieces (was core/)
          apps           the app registry (was shell/)
          wm             windows and workspaces; owns #windows (winLayer); the layout puts the
                         taskbar entries where it wants through onWindowOpen (was shell/)
          file-open      「用 … 開啟」, double-click; asks through notify.chooseApp (was shell/)
          shortcuts      .remosh_gui-app / -lnk files, the desktop folder (was shell/)
          file-drop      move / copy / shortcut when something is dropped (was shell/)
          file-clipboard copy / cut / paste of files (was shell/; no DOM)
          sessions       several signed-in users, hostLabel (was shell/)
          navigation     back / forward to the window in front (was shell/)
          fullscreen     enter / leave, onFullscreenChange; the start menu has the button (was shell/)
          lifecycle      autostart, logout, the leave-page warning (was shell/desktop.js)
          desktop-items  what is in ~/.remosh-gui/desktop, for both layouts (new, from desktop-icons)
          start-pins     the start menu's pinned apps (new, from start-menu)
          tablet-mode    tablet mode on/off and askTablet (new, from tablet/mode)
          notify         toast / dialog / chooseApp for the kernel; shell/ui.js plugs in the real ones (new)
shell/    screen         owns #desktop (screenEl); shows it after login, autostarts, hides it on logout (new)
          ui             toasts (#toasts), dialogs, the app chooser (was core/ui.js)
          window-copy    still pictures of windows (cloneWindow, copyScroll, windowRect), for both layouts (new, from preview)
          context-menu, drag, marquee, picker, menubar, terminal-view, style, language, login, gate (stayed)
  desktop/ index (loads the layout), taskbar (owns #dock, #dock-items, #show-desktop), dock (menus, pins,
           reordering), preview, clock (owns #clock and its own menu), workspaces (owns #ws-btn), start-menu
           (owns #start-btn, #start-menu and the #sm-* inside, the full-screen button), desktop-icons (moved from shell/)
  tablet/  index, mode (what changes on screen when tablet mode switches), windows, home, dock, drag, layout
```

Element ids: each one is looked up by the module that owns it, and the others
use what it exports (`winLayer`, `screenEl`, `taskbarEl`, `taskbarItems`,
`home`). The start button, the workspaces button and the clock handle their own
right-click menus (and stop the event) instead of the taskbar testing for
their ids. `kernel/settings.js` still sets the animation class and `--anim` on
`<html>`.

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
