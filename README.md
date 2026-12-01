# Remogui

Version 1.0, code name Sandbox (`public/js/core/version.js`). The repository is still called Remosh GUI Center.

A desktop in the browser for SSH hosts. A small Node server logs in to an SSH
server and shows its files as a desktop: a file cabinet, a code editor
(Procoder, built on Monaco), a terminal, a task manager and settings, with a
taskbar at the bottom. It ships as a Docker image, or runs on your own
computer without Docker.

## Without Docker (Windows, macOS, Linux)

Install [Node.js](https://nodejs.org/) 22.13 or newer (the LTS version; on
Windows also `winget install OpenJS.NodeJS.LTS`), download this repository,
then double-click `start.bat` on Windows, or run `./start.sh` on macOS / Linux.

The first start installs the packages and copies the editor files (a few
minutes); later starts take seconds. It opens `http://localhost:8080/` in the
browser; stop it with Ctrl+C.

| Option | |
| :--- | :--- |
| `--port <n>` | Port to use (default 8080; the next free one when it is taken) |
| `--lan` | Let other computers on the network in. An access password is then always asked: the one given, or a new one printed at start |
| `--password <pw>` | The access password (or the environment variable `WEB_PASSWORD`) |
| `--no-open` | Do not open the browser |

Without `--lan` the server listens on 127.0.0.1 only, so no other computer
can reach it and no access password is needed. Both scripts only check for
Node and hand over to `scripts/start-local.mjs`.

## Docker

```bash
docker run -d \
  --name=remosh-gui \
  --restart always \
  -e WEB_PASSWORD=your_access_password \
  -p 8080:8080 \
  ghcr.io/chouhouse/remosh-gui-center:latest
```

| Variable | Description | Default |
| :--- | :--- | :--- |
| `WEB_PASSWORD` | Access password asked before the SSH login screen. Leave it empty and anyone who can reach the port can use the site. | *None* |
| `cloudflared` | (Optional) Cloudflare Tunnel token; the tunnel should point at `http://localhost:8080`. | *None* |
| `ALLOWED_HOSTS` | (Optional) Comma-separated SSH targets that may be reached, e.g. `10.0.0.5,example.com:2222`. | *None* |
| `PORT` | Port inside the container. | `8080` |
| `HOST` | Address to listen on. | `0.0.0.0` |

The image is based on `ccp-base-debian`, runs as a non-root user, and keeps
the tunnel token in `/ccp/flags` like Remosh. It can reach anything the
container can reach, LAN addresses included.

The access password is checked by the server: `/ws` is refused without the
cookie it sets (HttpOnly, 12 hours), and five wrong tries from one address
lock it for a minute.

## MCP mode

Besides SSH, the login screen can connect to a remote MCP server (Streamable
HTTP) that offers the Remogui tools, so a machine without an SSH daemon can be
used too. The login screen offers the agent for download (Python `mcp.py` or
Node.js `mcp.mjs`, no packages needed); run it on the machine:

```bash
python3 mcp.py --key 'a-long-random-secret'
```

It opens a Cloudflare quick tunnel by itself (downloading cloudflared when it
is missing) and prints the address to log in with; `--tunnel <token>` runs
your own tunnel instead. Then pick **MCP** on the login screen and enter that
address and the key (`--no-key` runs it without one). Details
and the tool contract: [docs/MCP.md](docs/MCP.md).

## How it works

```
browser ──WebSocket /ws──▶ Node server ──TCP──▶ SSH server
  UI + Monaco               ssh2 client + SFTP, one session per connection
```

Nothing is bundled for the browser: the page loads native ES modules.

```
server/main.js          entry: static files, /ws, /api/gate, /api/apps (the app folders), /download/mcp.py|mjs
agent/                  MCP mode agents for the machine: remogui_agent.py (Python), remogui-agent.mjs (Node.js)
docs/MCP.md             MCP mode and the tool contract
docker/                 run.sh, cloudflared supervisor
src/
  session.js            one session per WebSocket: login through a backend, op dispatch
  backends/             ssh.js (ssh2 login), mcp.js (MCP client + sftp / exec / shell look-alikes), index.js (picks by `mode`)
  net.js                opens the TCP connection to the SSH server
  ssh.js                run-a-command helper
  gate.js               optional access password (WEB_PASSWORD)
  util.js               shared helpers
  streams.js            /api/stream/<ticket>: a host file over HTTP with byte ranges, for players
  ops/                  one handler per request name
    procoder/           server side of Procoder's add-ons (python.js + python-collect.py, node.js)
    index.js            the registry (files, manage, stats, process, terminal, account)
    files.js  manage.js  stats.js  terminal.js
public/
  index.html
  css/                  base, login, shell (the system's own styles)
  js/
    main.js             loads every app folder the server lists, then boots
                        (imports only go down: core < kernel < shell < apps; `npm run lint` checks it
                        with scripts/check-layers.mjs, see docs/REFACTOR.md)
    core/               no DOM state: dom, store, errors, format, path, icons, clipboard, events, text-codec, version,
                        i18n (+ i18n/en.js, ja.js)
    kernel/             the running system, nothing on screen: rpc (connection), settings, app-store, file-io,
                        apps (registry), wm (windows and workspaces), file-open (「用 … 開啟」), shortcuts, file-drop,
                        file-clipboard, desktop-items, start-pins, sessions (several users), lifecycle (autostart,
                        logout), fullscreen, navigation (back / forward), tablet-mode (on/off, per browser),
                        notify (how the kernel reaches the shell's toasts and dialogs)
    shell/              what is on screen, shared by both layouts: screen (#desktop), ui (toasts, dialogs), context-menu,
                        drag, marquee, picker, menubar, terminal-view (a shell in an element), window-copy (pictures
                        of windows), style, language, login, gate
      desktop/          the desktop layout: taskbar, dock (its menus and pinned launchers), preview, clock,
                        workspaces, start-menu, desktop-icons
      tablet/           平板模式: mode (what changes on screen), home (icon grid, edit mode), dock (+ 多工, 應用程式庫),
                        windows (one app full screen)
    apps/               one folder per app: index.js, icon.js, style.css, i18n.js (its texts in English and Japanese)
      files/            檔案櫃
      editor/           Procoder: windows with tabs, a file tree and a terminal panel (index.js, window.js, tree.js, terminal-panel.js, welcome.js, prefs.js, monaco.js, modules.js)
        modules/        Procoder add-ons: python/, node/ (language analysers)
      notepad/          記事本
      graphoto/         Graphoto (image viewer)
      mounds/           Mounds (music and video player, streamed; tags.js reads MP3 titles and artists)
      sqlite/           SQLite 檢視器 (read-only database viewer; server side server/apps/sqlite/)
      filex/            Filex (upload files from this computer)
      terminal/         終端機
      tmux/             tmux 終端管理器 (requires tmux; server side server/apps/tmux/)
      taskman/          工作管理員 (index.js, stats.js, chart.js, process.js)
      settings/         設定
  vs/  xterm/           Monaco and xterm.js, copied by `npm run assets` (not committed)
```

### Languages

The interface is written in Traditional Chinese; English and Japanese come from
dictionaries keyed by the Chinese text. Code writes `tt('開啟')` (or
`tt('已另存為 {0}', path)`) from `core/i18n.js`; a text kept in a constant is
marked with `tm()` and passed through `tt()` where it is shown; static HTML uses
`data-i18n`. Shared texts live in `core/i18n/en.js` and `ja.js`, an app's own in
its `i18n.js` (`addStrings({ en, ja })`). The language is the system setting
`system.lang` (設定 › 系統), `auto` following the browser.

### Adding an app

1. Create `public/js/apps/<name>/index.js`. Build the window with
   `windows.open({ app: '<id>', … })` from the SDK (and `ui.menuBar()` if it
   needs menus), then register it:

   ```js
   import { apps, windows } from '../../sdk/index.js';
   apps.register({ id: 'notes', name: '記事本', icon: () => svg, startMenu: true, launch: openNotes });
   ```

   Optional fields: `order` (place in the start menu, lowest first), `autostart`, `extensions` (`'all'` or a list such as
   `['txt', 'md']`; `launch({ path, size })` then opens a remote file),
   `folders`, `unsavedCount()` (asked before logout) and `requires`: what the
   host must have, e.g. `requires: [{ command: 'tmux', install: 'sudo apt install tmux' }]`
   (or just `['tmux']`). After login the host is asked once for every required
   command (`hasCommands`, which also tries a login shell, so nvm / pyenv /
   ~/.local/bin installs count). An app missing one stays in the start menu,
   dimmed with what it needs as its tooltip, and opening it explains what is
   missing and how to get it instead of starting.
2. That is all: the folder is found by itself (the server lists `js/apps/*/index.js`
   and the page loads each one), nothing else has to be edited. Everything belongs in the app's folder:
   its icon (`icon.js`) and its styles (`style.css`, loaded by the app with
   `apps.useStyle(import.meta.url)`). An app talks to the system only through
   the App SDK, `public/js/sdk/index.js` (apps, session, fs, server, windows,
   ui, files, storage, events, i18n; `system` is for 設定), plus the pure
   helpers in `core/`; `npm run lint` refuses an app that imports `kernel/` or
   `shell/`. What an app saves goes through `storage('<app id>')` into
   `~/.remosh-gui/app/<app id>/` on the host; only the system's own settings
   sit directly in `~/.remosh-gui/`.
3. If it needs its own functions on the server, put them in
   `server/apps/<app id>/ops.js` (`export const ops = { name: async (ctx, args) => result }`,
   optionally `export function dispose(session)`), using only `src/app-api.js`
   from the server. The folder is found by itself; the page calls them with
   `server.call('<app id>.<name>', args)` from the SDK.

### Packages (.rgapp)

Apps can also be installed without touching the server: a `.rgapp` is a zip
with `manifest.json` (`id`, `name`, `version`, `entry`, `icon`,
`opens: { extensions, folders }`, `permissions`, `requires`, optional `i18n`,
`minRemogui`), `icon.svg`, the entry script and optional `style.css`,
`i18n.json` and assets. Open one in the file cabinet: **應用程式安裝** shows its
name, version, id and what it may do (`fs` 讀寫主機上的檔案, `exec` 在主機上執行指令,
`terminal` 開啟終端機) and installs it into `~/.remosh-gui/apps/<id>/` on the
host, so it follows the account; it is in the start menu at once. 應用程式安裝
from the start menu lists the installed packages and uninstalls them.

A package runs in an `<iframe sandbox="allow-scripts">` (opaque origin: no
access to the page, the connection, cookies or other apps), loaded from
`/pkg/<ticket>/` for that session only, under a Content-Security-Policy that
allows only its own files and `/js/sdk/client.js`. It uses the global `sdk`
(`public/js/sdk/client.js`: `sdk.fs`, `sdk.exec.run`, `sdk.terminal.open`,
`sdk.window`, `sdk.ui`, `sdk.storage`, `sdk.i18n`, `sdk.events`), and the page
checks every call against the permissions it was installed with. Nothing of a
package runs on the Remogui server. Limits: 20 MB, 500 files, plain file names.

Sample: `examples/hello-rgapp/`; pack a folder with
`node scripts/pack-rgapp.mjs examples/hello-rgapp hello.rgapp`.

### Drag and drop

`shell/drag.js` is the one drag API. `makeDraggable(element, (ev) => payload)`
makes things draggable; the payload is `{ type, name, icon, data }` and the
card that follows the pointer always shows that icon and name.
`registerDropTarget(element, { accepts, action, onDrop })` receives them.
Built-in payload types are `file` (`data.path`) and `app` (`data.id`);
`kernel/file-drop.js` holds the move / copy / shortcut rules shared by the file
cabinet and the desktop.

### Selection

The file cabinet and the desktop support several selected items: Ctrl+click,
Shift+click (file cabinet), Ctrl+A, and a rubber-band box drawn from empty
space (`shell/marquee.js`, `attachMarquee(container, { itemSelector, onChange })`).
Copy, cut, delete and drag act on the whole selection; a drag payload lists
every file in `data.paths`.

### System colour and light/dark

`shell/style.js` owns the one system colour and the light/dark mode chosen in
設定 → 樣式. A system app follows them just by using the CSS variables
(`--accent`, `--accent-text`, `--select`, `--folder`, `--surface`, ...). An app
that needs the values in code calls `systemColor()` / `effectiveMode()` and
listens for `settings:changed`. An app that does neither keeps its own colours:
the code editor only switches between its own light and dark theme.

Apps do not import each other. They talk through `core/events.js`
(`session:start`, `session:resume`, `session:end`, `conn:lost`, `fs:changed`,
`fs:moved`, `settings:changed`)
`kernel/apps.js` (`launchApp`) and `kernel/file-open.js` (`openFile`, `openWith`).

Log in with a password or a private key file (OpenSSH / PEM / PPK; RSA, ECDSA
or Ed25519, optionally passphrase-protected). Neither is stored; the key text is
sent to the server over the WebSocket for the login and kept only in memory. Host keys are not remembered or checked, so a host that is recreated with a new key
connects without a warning (and a changed key is not detected).

## Run

Needs Node.js 22.13 or newer (the SQLite viewer uses Node's built-in SQLite).

```bash
npm install
npm run assets && WEB_PASSWORD=secret npm start   # http://localhost:8080
```

## Login screen

The access-password and SSH login screens are split: a picture on the left
(`public/img/login.jpg`, photo from Pexels, free to use under the Pexels license)
and the form on the right. Servers logged in to before are listed under the form.
On a narrow screen only the form is shown.

## Desktop

- **Installable**: a web app manifest and icons let Safari ("Add to Dock",
  "Add to Home Screen") and Chrome/Edge install it as an app.
- **Full screen** after a successful login (and from the start menu); logging
  out leaves it.
- **Start menu** (bottom left): pinned apps and 所有應用程式; right-click an app to
  pin or unpin it, or drag it onto the desktop. Click the user for 切換使用者,
  full screen and 登出.
- **Several users at once**: 切換使用者 signs another user in while the current one
  stays connected; signed-in users are listed on the user card and at the bottom
  left of the login screen, and one click switches back without a password.
  Each extra user is the same page in a full-size frame (`kernel/sessions.js`).
- **平板模式** (tablet mode): 開始 › the user card › 平板模式; the dock's 桌面模式
  button goes back; both ask first. This browser remembers which mode it is in.
  Apps fill the screen one at a time, their title bar at the top without the
  window buttons (no moving or resizing; close them in 多工). Apps grow in and
  shrink away, overlays fade in, the dock slides up (as long as 設定 › 動畫 has
  animations on). The home screen shows the desktop's icons on pages of fixed cells, as on an
  iPad: 6 × 4 in landscape, 4 × 6 in portrait (swipe or tap the dots for more
  pages). An icon stays in the cell it was put in (remembered in
  desktop/tablet.inv-remosh_gui-config); new ones take the first free cell in
  the order 設定 › 平板 › 桌面 sets (also icon size and names). A tap opens one;
  in edit mode a dragged icon shows the cell it would land in, swaps with an
  icon already there, and turns the page when held at the left or right edge. Hold the
  screen or an icon for edit mode: a dark bar at the top says so. Dragging
  turns it red with a remove icon: an icon let go there is deleted (after
  asking), an app from the dock leaves the dock. Hold an app in the dock or in
  the app library to drag it: on the home screen it becomes a shortcut, on the
  dock it is pinned (the dock takes apps only, also app shortcuts from the home
  screen). The dock: its pinned apps (settings: tablet.dock; a few everyday
  ones until changed) | the three apps used last | 桌面模式, 多工 (the open apps
  as cards: tap to go there, × to close, an empty spot for home) and 應用程式庫
  (every app, search, the account and 登出); ⌂ in the bottom right corner (or
  tapping the app in front again) goes home.
- **Desktop**: shows whatever is in `~/.remosh-gui/desktop`. New icons fill
  columns from the top left; an icon dragged to another grid cell stays there
  (positions are an array of `{ name, col, row }` in
  `desktop/config.inv-remosh_gui-config`). Files whose extension starts with
  `inv-` are internal and never listed anywhere in the GUI. Drop a file or folder on it to move it there (Ctrl = copy, Alt =
  shortcut). Shortcuts are one-line text files: `name.remosh_gui-app` holds
  `app:<id>`, `name.remosh_gui-lnk` holds `lnk:<path>`.
- **Windows**: drag to the left or right edge for half the screen, to the top to
  maximise; the strip at the far right of the taskbar shows the desktop.
  The title bar is | window buttons | title | the app's own tools |: the system
  owns the buttons and the title, an app puts its tools at the right with
  `win.setTools(...)`. With the window buttons set to the right (設定 › 樣式)
  they come after the tools.
- **Taskbar**: one entry per open window; 設定 → 工作列 sets its size, icons only
  or with titles, left or centred (dock mode: start button included), and auto-hide (3 s after
  the pointer leaves). More entries than fit scroll
  with the wheel. Clicking the clock opens a calendar.
- **Accounts** (設定 → 帳號): change your password; with root or sudo, create
  users (`passwd` / `chpasswd` / `useradd` run on the host, passwords on stdin).
- **Task manager**: two pages. 進程 is the process list (double-click one for
  details and force close); 圖表 charts CPU (with the processor's name), memory
  and network over the last three minutes and shows how full the storage is.
  Refreshed every 3 s by a fixed read-only script run over SSH. When the host is a
  container it reads the container's own cgroup usage and limits (v2 or v1)
  instead of `/proc` totals, which would describe the Docker host.

- **File cabinet** (檔案櫃): any number of windows; each re-reads its folder every 4 s. Right-click a file
  for 開啟 / 開啟程式… / 複製 / 剪下 / 貼上 / 重新命名 / 刪除 / 內容, empty space for
  新增資料夾 / 在這裡開啟終端機; right-click the sidebar to add or remove folders.
  Copy and cut put `remosh/file:<path><<id>>` on the clipboard; the id names the
  server and account, and pasting files with another id is refused.
- **Open with**: an app declares what it opens when it registers: `extensions` for files and
  `folders: true` for folders. Right-clicking a file or folder then offers 「用 XXX 開啟」 for every
  app that fits (`openWithItems` in `kernel/file-open.js`), and 設定 › 系統 switches each one on or off.
  A double-click opens the only app that fits; with several it asks the first time, then uses the
  app that last opened that kind of file. That record is kept quietly (`system.openWith` in the
  settings file) and has no settings page; opening with another app from the right-click menu
  changes it.
- **tmux 終端管理器**: the tmux sessions on the host and their windows, listed
  on the left; choosing one attaches to it in a terminal on the right (choosing
  a window switches to it). New session / new window, rename, close window and
  end session from the buttons and right-click menus. tmux keeps sessions
  running on the host: closing the window or logging out only detaches, and
  they are there again next time. Needs tmux on the host.
- **SQLite 檢視器** (SQLite Viewer): opens a SQLite database on the host (.db,
  .sqlite, .sqlite3, .db3, .s3db, .sl3) with nothing installed there. The server
  copies the file (and its -wal journal) over SFTP into a private temp folder
  and reads the copy with Node's built-in SQLite; the copy is deleted when the
  window closes or the session ends. The left side lists the tables and views
  with their row counts; 資料 shows the rows 200 to a page (click a column to
  sort), 結構 the columns, the CREATE statement and the indexes, and SQL 查詢
  runs one read-only query at a time (SELECT / WITH / VALUES / EXPLAIN and
  pragmas that only read; ATTACH and anything that writes are refused). What is
  shown is the file as it was when opened; 重新讀取 takes a fresh copy. The
  file on the host is never changed. Up to 512 MB.
- **Graphoto**: the image viewer (png, jpg, gif, webp, avif, bmp, ico, svg).
  Wheel or +/- to zoom, drag to move, R to rotate, 0 to fit, 1 for actual size;
  ← / → (or the mouse side buttons) step through the pictures in the same folder.
- **Notepad** (記事本): a plain textarea editor, no Monaco.
- **Terminal** (終端機): an interactive shell (xterm.js + an SSH PTY channel).
  Opening a file with it sets the file to mode 777 and runs it as `./name`
  from its folder.
- **Settings** (設定): categories on the left (動畫: on/off and speed; 檔案關聯; 樣式: light/dark mode, which side the window
  buttons sit on, one system colour, and a wallpaper — the last five uploads are
  kept in `~/.remosh-gui/wallpaper`). 儲存 writes `~/.remosh-gui/setting.inv-remosh_gui-config` (JSON; `setting.json` from
  earlier versions is moved over at login) on the SSH host, so settings
  follow the account, and they are read back at login. Add a setting in
  `kernel/settings.js` and a category in `apps/settings/index.js`.

## Editor shortcuts

Everything Monaco ships with (Ctrl+C / Ctrl+V / Ctrl+X, Ctrl+Z / Ctrl+Y,
Ctrl+F / Ctrl+H, Ctrl+/, Alt+↑↓, Ctrl+D, multi-cursor, F1 command palette ...)
plus:

| Key | Action |
| --- | --- |
| Ctrl+S | Save the file back to the SSH host |
| Ctrl+Shift+S | Save as (the window switches to the new file) |
| Alt+Z | Toggle word wrap |
| Ctrl+= / Ctrl+- / Ctrl+0 | Larger / smaller / default text size |
| Ctrl+B | Show / hide the file tree |
| Ctrl+` | Show / hide the terminal panel (also inside the terminal) |
| Alt+W | Close the tab |

Each editor window has three menus: 檔案 (new window, open, undo, redo, save,
save as, close), 介面 (welcome page, language, light/dark, file tree, terminal,
text size, minimap, word wrap) and 效能 (語言解析器, see below). Its settings
apply to every editor window and are saved in `~/.remosh-gui/app/editor/`.

The two buttons at the right of the title bar show and hide the file tree and
the terminal panel. The panel (`editor/terminal-panel.js`) sits under the
editor; the list on its left holds several terminals (+ adds one, × closes it),
each a shell on the host that starts in the folder open in the tree. Its height
is dragged from its top edge. The ⋯ at the end of the tab bar closes all tabs
or only the saved ones (unsaved changes are asked about).

Files are read and written as UTF-8 (BOM kept) or Big5, with the original line
endings; binary files are not opened. Large files travel in pieces
(`kernel/file-io.js`, `readChunk` / `writeChunk`), so there is no fixed limit;
above 200 MB the window asks before opening, unless 效能 › 允許 200M 檔案 is on.
Full-width punctuation (，。：) is not boxed as a character that "looks like
ASCII" (Monaco's `unicodeHighlight.ambiguousCharacters` is off); invisible
characters still are.

## Language features

TypeScript, JavaScript, JSON, CSS and HTML get diagnostics, completion and hover
from Monaco's built-in language services, which run in the browser. Each file is
analysed on its own — imports of other remote files are not resolved.

Across files, the language analysers take over. They are Procoder's add-on
modules: each folder in `public/js/apps/editor/modules/` with an `index.js` is
one (listed by `/api/apps/editor/modules`, loaded by `editor/modules.js`), and
its server side, if any, is in `server/apps/editor/`. They run while Procoder's
**效能 › 語言解析器** is on (the default; saved with Procoder's settings), and
the status bar says what they are doing for the file in front. Nothing is
installed or run on the host.

- **Python** (`modules/python`): completion, parameter hints, hover, errors and
  go to definition (F12, also into installed packages) from pyright —
  basedpyright's browser build (`browser-basedpyright`, MIT, pinned dev
  dependency, copied to `public/pyright/` with a gzipped copy), in Web Workers.
  The files a program imports are found by `pyCollect`
  (`server/apps/editor/python.js`), which runs `python-collect.py` with the host's
  own `python3 -I`: it looks in the project, a `.venv`/`venv` in it and the
  interpreter's site-packages, reads the files and follows their imports with
  `ast` — it never imports or runs them. pyright gets these files when it
  starts; an edit that adds an import needing more fetches them and starts it
  again. Without `python3` on the host, Python files get no analysis (and the
  status bar says nothing).
- **Node.js** (`modules/node`): JavaScript and TypeScript files get the files
  they import from `jsCollect` (`server/apps/editor/node.js`), which follows
  Node's lookup over SFTP: the project's own files, the packages' declarations
  (`types`/`typings` in package.json, else `@types/<name>`) and `@types/node`
  for Node's own modules. They are given to Monaco's TypeScript service as extra
  libraries under the files' own names, so imports resolve as on the host.
  Packages that ship only JavaScript, without declarations or `@types`, are not
  analysed. A project without `@types/node` of its own (usual for plain
  JavaScript) still knows Node's modules and globals when a file uses them:
  Remogui carries `@types/node` (pinned dev dependency, built into
  `public/types/node.json` for the TypeScript version Monaco has, honouring
  `typesVersions`), fetched only then.

One analyser session runs per project folder (the folder open in the file tree,
else the file's own folder) and ends when its last file is closed.

## Limits worth knowing

- **Restrict who can use it.** With `ALLOWED_HOSTS` empty, anyone who can open
  the page can use the server to try logins against any SSH server it can
  reach, the container's own network included. Set `WEB_PASSWORD`, and
  `ALLOWED_HOSTS` where the targets are known.
- A dropped connection is logged in again by the page (the login is kept in
  memory while the page is open); a running terminal does not come back.

## Tests

```bash
node test/ws-smoke.mjs ws://127.0.0.1:8080/ws <host> <port> <user> <password>
NODE_PATH=<playwright>/node_modules node test/e2e.cjs http://127.0.0.1:8080 <host> <port> <user> <password> <home>
npm run test:mcp
```

The browser test is split by area in `test/e2e/` (`node test/e2e.cjs --list`
names them). Add `--only=sqlite,mcp` to run just those areas: setup (logging
in) runs first, then the areas each one needs. Without it every area runs, in
order.

Both expect the test account's home to contain `project/src/math.ts`,
`project/README.md`, `docs/notes.txt`, `docs/blob.bin` and a Big5
`docs/legacy.asp` with a copy at `docs/legacy.orig`.
