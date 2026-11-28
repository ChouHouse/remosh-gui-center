// One Procoder window: tabs sharing a single Monaco editor, with the file tree
// down the left side. index.js keeps track of the windows.
import { h } from '../../core/dom.js';
import { errText } from '../../core/errors.js';
import { toast, dialog } from '../../shell/ui.js';
import { P } from '../../core/path.js';
import { fileSvg, stroke } from '../../core/icons.js';
import { copyText } from '../../core/clipboard.js';
import { procoderSvg } from './icon.js';
import { conn, rpc } from '../../kernel/rpc.js';
import { readFile, writeFile } from '../../kernel/file-io.js';
import { emit, EVENTS } from '../../core/events.js';
import { decodeText, encodeText } from '../../core/text-codec.js';
import { createWindow, wm } from '../../kernel/wm.js';
import { attachMenuBar } from '../../shell/menubar.js';
import { showContextMenu } from '../../shell/context-menu.js';
import { registerDropTarget } from '../../shell/drag.js';
import { pickPath } from '../../shell/picker.js';
import { loadMonaco, themeName, procoderMode, NAME_LANG, EXT_LANG } from './monaco.js';
import { buildWelcome } from './welcome.js';
import { createTree } from './tree.js';
import { createTerminalPanel, panelStartDir } from './terminal-panel.js';
import { moduleStatus, onModuleStatus, rehomeModules, analysisOn, setAnalysis } from './modules.js';
import { pickLanguage, langName } from './lang-picker.js';
import {
  APP_NAME, UNTITLED, WELCOME, LARGE_FILE_BYTES, allowLarge, toggleAllowLarge, FONT_DEFAULT, FONT_MIN, FONT_MAX, SIDE_DEFAULT, clampSide,
  data, prefs, setFontSize, setMinimap, toggleWrap, recentList, remember, forget, sideShown, toggleSide, isFolderRef, chosenLang, setChosenLang, setTheme,
} from './prefs.js';
import { tt } from '../../core/i18n.js';

// ---- documents
const SIDE_ICON = stroke('<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M6 3v10"/>');
const PANEL_ICON = stroke('<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M2 9.5h12"/>');
const isDirty = (doc) => !!doc.model && doc.model.getAlternativeVersionId() !== doc.savedVersion;
const docIcon = (doc) => (doc.kind === 'welcome' ? procoderSvg() : fileSvg(doc.name));

function langFor(monaco, fileName) {
  const lower = fileName.toLowerCase();
  const known = NAME_LANG[lower] || EXT_LANG[P.ext(fileName)];
  if (known) return known;
  const hit = monaco.languages.getLanguages().find((l) =>
    l.filenames?.some((f) => f.toLowerCase() === lower) || l.extensions?.some((x) => lower.endsWith(x.toLowerCase())));
  return hit?.id || 'plaintext';
}

const movedPath = (path, from, to) => (path === from ? to : path?.startsWith(from + '/') ? to + path.slice(from.length) : null);

// hub (index.js) knows every Procoder window:
//   hub.owner(path)     -> { inst, doc } when some window has that file open
//   hub.newWindow()     open another Procoder window
//   hub.nextUntitled()  number for a new, unsaved document
//   hub.used(inst)      this window was just used (files open in the last one)
//   hub.closed(inst)    this window is gone
// folder: the folder to show in the file tree from the start.
export function createProcoder(hub, { folder = null } = {}) {
  let app = null; // { win, tabsEl, pane, host, main, tree, editor, monaco, s: status-bar parts }
  const docs = []; // open tabs, in tab order
  let active = null;
  const findDoc = (path) => docs.find((d) => d.path === path);

  function applySide() {
    if (!app) return;
    app.win.el.dataset.pcTheme = procoderMode();
    app.main.classList.toggle('no-side', !sideShown());
    app.tree.el.style.width = clampSide(data.get('sideWidth')) + 'px';
    app.panel.applyHeight();
    paintTools();
  }
  // The title bar's buttons show what is open.
  function paintTools() {
    if (!app) return;
    app.tools.side.setAttribute('aria-pressed', String(sideShown()));
    app.tools.panel.setAttribute('aria-pressed', String(app.panel.shown));
  }
  function togglePanel(show) {
    ensureWindow();
    app.panel.toggle(show);
  }
  // Preferences changed (in any window): follow them.
  function onPrefs() {
    applySide();
    app?.editor?.updateOptions({ fontSize: prefs.fontSize, minimap: { enabled: prefs.minimap }, wordWrap: prefs.wordWrap });
    if (active?.kind === 'welcome') show();
    else refresh();
  }

  // ---- the window
  function ensureWindow() {
    if (app) {
      app.win.focus();
      return app;
    }
    const win = createWindow({ app: 'editor', title: APP_NAME, appName: APP_NAME, iconHtml: procoderSvg(), width: 980, height: 620 });
    const s = {
      state: h('span'),
      path: h('span', { class: 'path' }),
      pos: h('span'),
      wrap: h('button', { type: 'button', title: tt('切換自動換行（Alt+Z）'), onclick: toggleWrap }),
      eol: h('span'),
      enc: h('span'),
      lang: h('button', { type: 'button', class: 'pc-lang-btn', title: tt('切換語言'), onclick: chooseLanguage }),
      mod: h('span', { class: 'pc-mod' }),
    };
    const menubar = h('div', { class: 'ed-menubar' });
    const tabsEl = h('div', { class: 'pc-tabs', role: 'tablist' });
    // The tab strip hides its scrollbar, so let the mouse wheel scroll it sideways.
    tabsEl.addEventListener('wheel', (e) => {
      if (e.ctrlKey || tabsEl.scrollWidth <= tabsEl.clientWidth) return;
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!d) return;
      e.preventDefault();
      tabsEl.scrollLeft += e.deltaMode === 1 ? d * 16 : d;
    }, { passive: false });
    const host = h('div', { class: 'editor-host' });
    const pane = h('div', { class: 'pc-pane' });
    const tree = createTree({ openFile, openFolder: askOpenFolder, closeFolder, removed });
    const panel = createTerminalPanel({
      startDir: () => panelStartDir(tree.root, active?.path, conn.info.home),
      changed: () => paintTools(),
      focusBack: () => focusEditor(),
    });
    // The title bar's own tools (right of the title): file tree and terminal panel.
    const tools = {
      side: h('button', { type: 'button', class: 'pc-tool-side', title: tt('顯示／隱藏檔案樹（{0}）', 'Ctrl+B'), 'aria-label': tt('顯示／隱藏檔案樹'), html: SIDE_ICON, onclick: toggleSide }),
      panel: h('button', { type: 'button', class: 'pc-tool-panel', title: tt('顯示／隱藏終端機（{0}）', 'Ctrl+`'), 'aria-label': tt('顯示／隱藏終端機'), html: PANEL_ICON, onclick: () => togglePanel() }),
    };
    win.setTools(tools.side, tools.panel);
    const grip = h('div', { class: 'pc-side-grip', title: tt('拖曳調整寬度，點兩下還原') });
    const main = h('div', { class: 'pc-main' }, tree.el, grip,
      h('div', { class: 'pc-work' },
        h('div', { class: 'pc-tabbar' }, tabsEl,
          h('button', { type: 'button', class: 'pc-tab-add', title: tt('新增檔案'), 'aria-label': tt('新增檔案'), onclick: () => openFile() }, '+'),
          h('button', { type: 'button', class: 'pc-tab-more', title: tt('更多'), 'aria-label': tt('更多'), onclick: tabsMenu }, '⋯')),
        h('div', { class: 'pc-stage' }, host, pane),
        panel.el));
    grip.addEventListener('pointerdown', (down) => {
      if (down.button !== 0) return;
      down.preventDefault();
      const start = tree.el.offsetWidth;
      let width = start;
      document.body.classList.add('dragging', 'col-resizing');
      const move = (ev) => {
        width = clampSide(start + ev.clientX - down.clientX);
        tree.el.style.width = width + 'px';
      };
      const up = () => {
        document.body.classList.remove('dragging', 'col-resizing');
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        if (width !== start) data.set('sideWidth', width);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    });
    grip.addEventListener('dblclick', () => data.set('sideWidth', SIDE_DEFAULT));
    win.body.append(menubar, main,
      h('div', { class: 'statusbar' }, s.state, s.path, h('span', { class: 'spacer' }), s.mod, s.pos, s.wrap, s.eol, s.enc, s.lang));
    const me = (app = { win, tabsEl, host, pane, s, main, tree, panel, tools, editor: null, monaco: null });
    applySide();
    if (folder) tree.setRoot(folder);
    attachMenuBar(menubar, buildMenus(), focusEditor);

    // Files dragged onto the window (from the file cabinet or the desktop) open
    // as tabs; a dropped folder becomes the folder in the file tree.
    const offDrop = registerDropTarget(win.el, {
      accepts: (payload) => payload.type === 'file',
      action: () => tt('用 Procoder 開啟'),
      onDrop: (payload) => openDropped(payload.data.paths || [payload.data.path]),
    });
    win.on('focus', () => {
      hub.used(inst);
      focusEditor();
    });
    win.on('beforeclose', async () => {
      for (const doc of docs.filter(isDirty)) if (!(await confirmDiscard(doc))) return false;
      return true;
    });
    const offMod = onModuleStatus(() => app === me && refresh());
    win.on('close', () => {
      offDrop();
      offMod();
      panel.dispose();
      tree.destroy();
      me.editor?.dispose();
      for (const doc of docs) doc.model?.dispose();
      docs.length = 0;
      active = null;
      if (app === me) app = null;
      hub.closed(inst);
    });
    return app;
  }

  // The keyboard goes to the editor, unless someone is working in the file
  // tree (arrow keys, F2): they stay there.
  function focusEditor() {
    if (app?.editor && active?.model && !app.tree.el.contains(document.activeElement)) app.editor.focus();
  }

  // Monaco and the window's single editor, made the first time a file needs it.
  async function ensureEditor() {
    const me = app;
    const monaco = await loadMonaco();
    if (!me || me !== app || me.editor) return monaco;
    me.monaco = monaco;
    const editor = (me.editor = monaco.editor.create(me.host, {
      model: null,
      theme: themeName(),
      automaticLayout: true,
      fontSize: prefs.fontSize,
      minimap: { enabled: prefs.minimap },
      wordWrap: prefs.wordWrap,
      scrollBeyondLastLine: false,
      fixedOverflowWidgets: true,
      renderWhitespace: 'selection',
      smoothScrolling: true,
      // Full-width punctuation (，。：) is not marked as "looks like ASCII";
      // invisible characters still are.
      unicodeHighlight: { ambiguousCharacters: false },
    }));
    // Two lines of room below the last line (space, not extra lines), kept at
    // two lines when the text size changes.
    const { EditorOption } = monaco.editor;
    const roomBelow = () => editor.updateOptions({ padding: { bottom: 2 * editor.getOption(EditorOption.lineHeight) } });
    roomBelow();
    editor.onDidChangeConfiguration((e) => e.hasChanged(EditorOption.lineHeight) && roomBelow());
    const { KeyMod, KeyCode } = monaco;
    const act = (id, label, keybindings, run) => editor.addAction({ id: 'sshdesk.' + id, label, keybindings, run });
    act('save', tt('儲存到主機'), [KeyMod.CtrlCmd | KeyCode.KeyS], () => active && saveDoc(active));
    act('saveAs', tt('另存新檔…'), [KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.KeyS], () => active && saveDocAs(active));
    act('fontLarger', tt('放大文字'), [KeyMod.CtrlCmd | KeyCode.Equal, KeyMod.CtrlCmd | KeyCode.NumpadAdd], () => setFontSize(prefs.fontSize + 1));
    act('fontSmaller', tt('縮小文字'), [KeyMod.CtrlCmd | KeyCode.Minus, KeyMod.CtrlCmd | KeyCode.NumpadSubtract], () => setFontSize(prefs.fontSize - 1));
    act('fontReset', tt('重設文字大小'), [KeyMod.CtrlCmd | KeyCode.Digit0, KeyMod.CtrlCmd | KeyCode.Numpad0], () => setFontSize(FONT_DEFAULT));
    act('toggleMinimap', tt('顯示／隱藏右側縮圖'), undefined, () => setMinimap(!prefs.minimap));
    act('toggleWordWrap', tt('切換自動換行'), [KeyMod.Alt | KeyCode.KeyZ], toggleWrap);
    act('toggleSide', tt('顯示／隱藏檔案樹'), [KeyMod.CtrlCmd | KeyCode.KeyB], toggleSide);
    act('closeTab', tt('關閉分頁'), [KeyMod.Alt | KeyCode.KeyW], () => active && closeDoc(active));
    // Ctrl+` everywhere: Monaco's WinCtrl is Ctrl on a Mac, CtrlCmd is Ctrl elsewhere
    act('togglePanel', tt('顯示／隱藏終端機'), [(/Mac|iPhone|iPad/.test(navigator.platform) ? KeyMod.WinCtrl : KeyMod.CtrlCmd) | KeyCode.Backquote], () => togglePanel());
    editor.addCommand(KeyMod.CtrlCmd | KeyCode.KeyY, () => editor.trigger('keyboard', 'redo', null));
    editor.onDidChangeCursorPosition(refresh);
    return monaco;
  }

  // ---- menu bar: 檔案 / 介面
  function buildMenus() {
    const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';
    const file = () => !!active?.model;
    const edit = (what) => app.editor.trigger('menu', what, null);
    return [
      {
        label: tt('檔案'),
        items: [
          { label: tt('開新視窗'), run: () => hub.newWindow() },
          null,
          { label: tt('新增檔案'), run: () => openFile() },
          { label: tt('開啟檔案…'), run: askOpen },
          { label: tt('開啟資料夾…'), run: askOpenFolder },
          { label: tt('關閉資料夾'), enabled: () => !!app.tree.root, run: closeFolder },
          null,
          { label: tt('上一步（復原）'), key: mod + 'Z', enabled: () => file() && active.model.canUndo(), run: () => edit('undo') },
          { label: tt('下一步（重做）'), key: mod + 'Y', enabled: () => file() && active.model.canRedo(), run: () => edit('redo') },
          null,
          { label: tt('存檔'), key: mod + 'S', enabled: file, run: () => saveDoc(active) },
          { label: tt('另存新檔…'), key: mod + (mod === '⌘' ? '⇧S' : 'Shift+S'), enabled: file, run: () => saveDocAs(active) },
          null,
          { label: tt('關閉分頁'), key: 'Alt+W', enabled: () => !!active, run: () => closeDoc(active) },
          { label: tt('結束 Procoder'), run: () => app.win.close() },
        ],
      },
      {
        label: tt('介面'),
        items: [
          { label: tt('歡迎頁面'), run: openWelcome },
          { label: tt('切換語言…'), enabled: () => !!active?.model, run: chooseLanguage },
          null,
          { label: tt('亮色'), checked: () => procoderMode() === 'light', run: () => setTheme('light') },
          { label: tt('暗色'), checked: () => procoderMode() === 'dark', run: () => setTheme('dark') },
          { label: tt('顯示檔案樹'), key: mod + 'B', checked: sideShown, run: toggleSide },
          { label: tt('終端機'), key: 'Ctrl+`', checked: () => !!app?.panel.shown, run: () => togglePanel() },
          null,
          { label: tt('放大文字'), key: mod + '+', enabled: () => prefs.fontSize < FONT_MAX, run: () => setFontSize(prefs.fontSize + 1) },
          { label: tt('縮小文字'), key: mod + '-', enabled: () => prefs.fontSize > FONT_MIN, run: () => setFontSize(prefs.fontSize - 1) },
          { label: () => tt('重設文字大小（目前 {0}）', prefs.fontSize), key: mod + '0', enabled: () => prefs.fontSize !== FONT_DEFAULT, run: () => setFontSize(FONT_DEFAULT) },
          null,
          { label: tt('顯示右側縮圖'), checked: () => prefs.minimap, run: () => setMinimap(!prefs.minimap) },
          { label: tt('自動換行'), key: 'Alt+Z', checked: () => prefs.wordWrap === 'on', run: toggleWrap },
        ],
      },
      {
        label: tt('效能'),
        items: [
          // The language analysers (./modules): completion, errors, go to
          // definition, with the files a program imports read from the host.
          { label: tt('語言解析器'), checked: analysisOn, run: () => setAnalysis(!analysisOn()) },
          // Files over 200 MB open straight away instead of asking first.
          { label: tt('允許 200M 檔案'), checked: allowLarge, run: toggleAllowLarge },
        ],
      },
    ];
  }

  // ---- tabs
  function addDoc(doc) {
    const close = h('button', { type: 'button', class: 'pc-tab-close', title: tt('關閉'), 'aria-label': tt('關閉'), onclick: () => closeDoc(doc) }, '×');
    doc.icoEl = h('span', { class: 'pc-tab-ico' });
    doc.nameEl = h('span', { class: 'pc-tab-name' });
    const tab = (doc.tabEl = h('div', { class: 'pc-tab', role: 'tab' }, doc.icoEl, doc.nameEl, close));
    tab.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || ev.target.closest('.pc-tab-close')) return;
      activate(doc);
      dragTab(ev, doc);
    });
    // Middle click closes the tab. On Linux the browser would also paste the
    // selection into whatever has the focus (the next file), so hold that back.
    for (const type of ['mousedown', 'mouseup']) {
      tab.addEventListener(type, (ev) => {
        if (ev.button === 1) ev.preventDefault();
      });
    }
    tab.addEventListener('auxclick', (ev) => {
      if (ev.button !== 1) return;
      ev.preventDefault();
      closeDoc(doc);
    });
    tab.addEventListener('contextmenu', (ev) => {
      const others = docs.filter((d) => d !== doc);
      const right = docs.slice(docs.indexOf(doc) + 1);
      showContextMenu(ev, [
        { label: tt('關閉'), run: () => closeDoc(doc) },
        { label: tt('關閉其他分頁'), enabled: others.length > 0, run: () => closeMany(others) },
        { label: tt('關閉右側分頁'), enabled: right.length > 0, run: () => closeMany(right) },
        { label: tt('關閉全部分頁'), run: () => closeMany([...docs]) },
        doc.path ? null : false,
        doc.path ? { label: tt('複製路徑'), run: () => copyText(doc.path) } : false,
      ].filter((item) => item !== false));
    });
    docs.push(doc);
    app.tabsEl.append(tab);
    paintTab(doc);
    return doc;
  }

  function paintTab(doc) {
    doc.icoEl.innerHTML = docIcon(doc);
    doc.nameEl.textContent = doc.name;
    doc.tabEl.title = doc.path || doc.name;
    doc.tabEl.dataset.name = doc.name;
    doc.tabEl.classList.toggle('dirty', isDirty(doc));
  }

  // Drag a tab sideways to change the order.
  function dragTab(ev, doc) {
    const startX = ev.clientX;
    let moving = false;
    const move = (e) => {
      if (!moving && Math.abs(e.clientX - startX) < 6) return;
      moving = true;
      doc.tabEl.classList.add('moving');
      const from = docs.indexOf(doc);
      const to = docs.findIndex((o, i) => {
        if (o === doc) return false;
        const r = o.tabEl.getBoundingClientRect();
        const mid = r.left + r.width / 2;
        return i > from ? e.clientX > mid && e.clientX < r.right + 40 : e.clientX < mid && e.clientX > r.left - 40;
      });
      if (to < 0) return;
      const over = docs[to];
      docs.splice(from, 1);
      docs.splice(to, 0, doc);
      if (to > from) over.tabEl.after(doc.tabEl);
      else over.tabEl.before(doc.tabEl);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      doc.tabEl.classList.remove('moving');
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
  }

  function activate(doc) {
    if (active === doc) return;
    if (active?.model && app.editor?.getModel() === active.model) active.view = app.editor.saveViewState();
    active = doc;
    show();
    doc.tabEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  // Put the active tab on screen: the editor for a loaded file, otherwise its
  // own page (welcome, loading, "too large").
  function show() {
    if (!app || !active) return;
    for (const d of docs) {
      d.tabEl.classList.toggle('active', d === active);
      d.tabEl.setAttribute('aria-selected', d === active);
    }
    const doc = active;
    if (doc.model && app.editor) {
      if (app.editor.getModel() !== doc.model) {
        app.editor.setModel(doc.model);
        if (doc.view) app.editor.restoreViewState(doc.view);
      }
      app.pane.style.display = 'none';
      app.pane.replaceChildren();
      if (wm.focused === app.win) focusEditor();
    } else {
      if (doc.kind === 'welcome') {
        doc.page = buildWelcome(recentList(), { newFile: () => openFile(), openFile: askOpen, openFolder: askOpenFolder, openRecent: openPath, forget });
      }
      app.pane.replaceChildren(doc.page || '');
      app.pane.style.display = '';
    }
    app.tree.setCurrent(doc.path);
    refresh();
  }

  function refresh() {
    if (!app || !active) return;
    const { win, s, editor } = app;
    const doc = active;
    const dirty = isDirty(doc);
    win.setTitle((dirty ? '● ' : '') + doc.name);
    win.setIcon(docIcon(doc));
    win.setDirty(docs.some(isDirty));
    const ready = !!doc.model && editor?.getModel() === doc.model;
    s.state.textContent = !doc.model ? '' : doc.saving ? tt('儲存中…') : dirty ? tt('已修改') : tt('已儲存');
    s.state.className = dirty ? 'dirty-flag' : '';
    s.path.textContent = s.path.title = doc.path || '';
    const pos = ready && editor.getPosition();
    s.pos.textContent = pos ? tt('第 {0} 行，第 {1} 欄', pos.lineNumber, pos.column) : '';
    s.lang.textContent = ready ? langName(app.monaco, doc.model.getLanguageId()) : '';
    s.lang.style.display = ready ? '' : 'none';
    s.enc.textContent = ready ? doc.encoding + (doc.bom ? ' BOM' : '') : '';
    s.eol.textContent = ready ? (doc.model.getEOL() === '\r\n' ? 'CRLF' : 'LF') : '';
    s.wrap.textContent = ready ? (prefs.wordWrap === 'on' ? tt('換行：開') : tt('換行：關')) : '';
    s.wrap.style.display = ready ? '' : 'none';
    const mod = ready ? moduleStatus(doc.model) : null; // what a language analyser says about this file
    s.mod.textContent = mod ? mod.text : '';
    s.mod.title = mod ? mod.title : '';
    s.mod.style.display = mod ? '' : 'none';
  }

  // Take a tab away without asking. The neighbour becomes active; when a file
  // was the last tab the welcome page comes back, and closing the welcome page
  // as the last tab closes Procoder.
  function removeDoc(doc, { keepWindow = true } = {}) {
    const at = docs.indexOf(doc);
    if (at < 0) return;
    docs.splice(at, 1);
    doc.tabEl.remove();
    if (doc.model) {
      if (app.editor?.getModel() === doc.model) app.editor.setModel(null);
      doc.model.dispose();
    }
    if (active !== doc) return refresh();
    active = null;
    const next = docs[at] || docs[at - 1];
    if (next) activate(next);
    else if (doc.kind === 'welcome' || !keepWindow) app.win.close(true);
    else openWelcome();
  }

  // Ask about unsaved changes. true = the tab may go.
  async function confirmDiscard(doc) {
    if (!isDirty(doc)) return true;
    app.win.focus();
    activate(doc);
    const choice = await dialog({
      title: tt('要儲存「{0}」的修改嗎？', doc.name),
      message: tt('不儲存的話，修改的內容會遺失。'),
      buttons: [
        { label: tt('不儲存'), value: 'discard', danger: true },
        { label: tt('取消'), value: 'cancel', cancel: true },
        { label: tt('儲存'), value: 'save', default: true },
      ],
    });
    if (choice === 'discard') return true;
    if (choice === 'save') return saveDoc(doc);
    return false;
  }

  async function closeDoc(doc) {
    if (!docs.includes(doc) || !(await confirmDiscard(doc))) return false;
    removeDoc(doc);
    return true;
  }

  async function closeMany(list) {
    for (const doc of list) if (!(await closeDoc(doc))) return;
  }

  // The ⋯ at the end of the tab bar.
  function tabsMenu(ev) {
    const files = docs.filter((d) => d.kind === 'file');
    const saved = files.filter((d) => !isDirty(d));
    showContextMenu(ev, [
      { label: tt('關閉所有分頁'), enabled: files.length > 0, run: () => closeMany(files) },
      { label: tt('關閉已儲存分頁'), enabled: saved.length > 0, run: () => closeMany(saved) },
    ]);
  }

  // ---- opening
  function openWelcome() {
    ensureWindow();
    activate(docs.find((d) => d.kind === 'welcome') || addDoc({ kind: 'welcome', name: tt(WELCOME), path: null }));
  }

  // With a path: that remote file (its tab, when it is already open). Without: a
  // new, unsaved document.
  function openFile(path = null, size = 0) {
    ensureWindow();
    // A file is open in one place only: if another Procoder window has it, go there.
    const owner = path && hub.owner(path);
    if (owner) return owner.inst.showDoc(owner.doc);
    const seq = path ? 0 : hub.nextUntitled();
    const doc = addDoc({ kind: 'file', path, name: path ? P.base(path) : seq > 1 ? `${tt(UNTITLED)} ${seq}` : tt(UNTITLED), seq, model: null, saving: false });
    activate(doc);
    return loadDoc(doc, size);
  }

  async function loadDoc(doc, size) {
    const setPage = (page) => {
      doc.page = page;
      if (active === doc) show();
    };
    // A very large file is not opened straight away: the tab says so and waits
    // for the user to insist.
    if (size > LARGE_FILE_BYTES && !allowLarge()) {
      const open = h('button', { type: 'button', class: 'ed-large-open', onclick: () => loadDoc(doc, 0) }, tt('仍要開啟'));
      setPage(h('div', { class: 'ed-large' }, h('p', null, tt('此檔案大小超過上限 ({0} MB)', Math.round(size / 1024 / 1024))), open));
      return;
    }
    const loading = h('div', { class: 'editor-loading' }, tt('開啟中…'));
    setPage(loading);
    const fail = (message) => {
      if (docs.includes(doc)) removeDoc(doc, { keepWindow: docs.length > 1 });
      toast(message, true);
    };
    let monaco, res;
    try {
      [monaco, res] = await Promise.all([ensureEditor(), doc.path ? readFile(doc.path, {
        onProgress: (done, total) => {
          loading.textContent = tt('開啟中… {0}%', Math.floor((done / total) * 100));
        },
      }) : null]);
    } catch (err) {
      return fail(tt('無法開啟「{0}」：{1}', doc.name, errText(err)));
    }
    if (!docs.includes(doc)) return; // closed while loading
    const decoded = res ? decodeText(res.bytes) : { text: '', encoding: 'UTF-8', bom: false };
    if (!decoded) return fail(tt('「{0}」不是文字檔，無法在 Procoder 中開啟', doc.name));
    Object.assign(doc, { encoding: decoded.encoding, bom: decoded.bom, mtime: res ? res.mtime : null });

    const uri = monaco.Uri.from({ scheme: 'sftp', authority: 'remote', path: doc.path || `/untitled-${doc.seq}` });
    monaco.editor.getModel(uri)?.dispose();
    const model = (doc.model = monaco.editor.createModel(decoded.text, doc.path ? chosenLang(doc.path) || langFor(monaco, doc.name) : undefined, uri));
    doc.savedVersion = model.getAlternativeVersionId();
    doc.page = null;
    model.onDidChangeContent(() => {
      paintTab(doc);
      if (active === doc) refresh();
      else app?.win.setDirty(docs.some(isDirty));
    });
    model.onDidChangeLanguage(() => active === doc && refresh());
    if (doc.path) remember(doc.path);
    if (active === doc) show();
  }

  // A path from the welcome page or a dialog: a file opens as a tab, a folder
  // (also written with a trailing slash) opens in the file tree.
  async function openPath(ref) {
    const path = isFolderRef(ref) ? ref.slice(0, -1) : ref;
    try {
      const { entry } = await rpc('stat', { path });
      if (entry.type === 'dir') return openFolder(path);
      await openFile(path, entry.size);
    } catch (err) {
      if (err.code === 'not-found') forget(ref);
      toast(tt('無法開啟「{0}」：{1}', P.base(path), errText(err)), true);
    }
  }

  function openFolder(path) {
    ensureWindow();
    data.set('folder', path);
    data.set('sideShown', true);
    app.tree.setRoot(path);
    remember(path === '/' ? '/' : path + '/');
    rehomeModules(); // the language analysers: files now belong to this project
  }

  function closeFolder() {
    if (data.get('folder') === app?.tree.root) data.set('folder', null);
    app?.tree.setRoot(null);
    rehomeModules();
  }

  // Something was deleted from the file tree: its tabs go too, unless they
  // hold changes that were never saved.
  function removed(path) {
    for (const doc of [...docs]) if (movedPath(doc.path, path, path) && !isDirty(doc)) removeDoc(doc);
  }

  const startDir = () => (active?.path ? P.parent(active.path) : app?.tree.root || conn.info.home);

  async function askOpen() {
    const path = await pickPath({ mode: 'file', start: startDir() });
    if (path) await openPath(path);
  }

  async function askOpenFolder() {
    const path = await pickPath({ mode: 'folder', start: app?.tree.root || startDir() });
    if (path) openFolder(path);
  }

  async function openDropped(paths) {
    let folder = null;
    for (const path of paths) {
      try {
        const { entry } = await rpc('stat', { path });
        if (entry.type === 'dir') folder = folder || path;
        else await openFile(path, entry.size);
      } catch (err) {
        toast(tt('無法開啟「{0}」：{1}', P.base(path), errText(err)), true);
      }
    }
    if (folder) openFolder(folder);
  }
  // ---- saving
  async function saveDoc(doc, force) {
    if (!doc?.model || doc.saving) return false;
    if (!doc.path) return saveDocAs(doc); // a new document needs a place first
    let bytes;
    try {
      bytes = encodeText(doc.model.getValue(), doc.encoding, doc.bom);
    } catch (err) {
      toast(tt('無法儲存「{0}」：{1}', doc.name, err.message), true);
      return false;
    }
    const version = doc.model.getAlternativeVersionId();
    doc.saving = true;
    refresh();
    try {
      const r = await writeFile(doc.path, bytes, { expectMtime: doc.mtime, force });
      doc.mtime = r.mtime;
      doc.savedVersion = version;
      return true;
    } catch (err) {
      if (err.code === 'changed-on-server') {
        doc.saving = false;
        const choice = await dialog({
          title: tt('主機上的檔案已被修改'),
          message: tt('「{0}」在你開啟之後，主機上的內容有變動。要用你的版本覆寫嗎？', doc.name),
          buttons: [{ label: tt('取消'), value: false, cancel: true }, { label: tt('覆寫'), value: true, danger: true, default: true }],
        });
        return choice ? saveDoc(doc, true) : false;
      }
      toast(tt('無法儲存「{0}」：{1}', doc.name, errText(err)), true);
      return false;
    } finally {
      doc.saving = false;
      if (docs.includes(doc)) paintTab(doc);
      refresh();
    }
  }

  // Point a tab at another path (after "save as", or when the file is renamed or moved).
  function relocate(doc, target) {
    // A language the user chose for this file stays with it under the new name.
    const chosen = doc.path ? chosenLang(doc.path) : doc.lang;
    if (doc.path) setChosenLang(doc.path, null);
    doc.path = target;
    doc.name = P.base(target);
    doc.lang = null;
    if (chosen) setChosenLang(target, chosen);
    if (app?.monaco && doc.model) app.monaco.editor.setModelLanguage(doc.model, chosen || langFor(app.monaco, doc.name));
    paintTab(doc);
    refresh();
  }

  // The language of the tab in front: the file name decides at first, the
  // user can say otherwise (an .html that is really PHP), and that is remembered.
  async function chooseLanguage() {
    const doc = active;
    if (!doc?.model || !app.monaco || document.querySelector('.pc-lang')) return;
    const auto = doc.path ? langFor(app.monaco, doc.name) : 'plaintext';
    const picked = await pickLanguage(app.monaco, app.s.lang, doc.model.getLanguageId(), auto);
    if (!picked || !docs.includes(doc) || !doc.model) return focusEditor();
    const lang = picked === 'auto' ? null : picked;
    if (doc.path) setChosenLang(doc.path, lang);
    else doc.lang = lang;
    app.monaco.editor.setModelLanguage(doc.model, lang || auto);
    refresh();
    focusEditor();
  }

  async function saveDocAs(doc) {
    if (!doc?.model || doc.saving) return false;
    const target = await pickPath({ mode: 'save', start: doc.path ? P.parent(doc.path) : app?.tree.root || conn.info.home, name: doc.path ? doc.name : tt(UNTITLED) + '.txt' });
    if (!target) return false;
    if (target === doc.path) return saveDoc(doc);
    if (hub.owner(target)) {
      toast(tt('「{0}」已經在另一個分頁開啟，請先關閉它', P.base(target)), true);
      return false;
    }
    try {
      const existing = await rpc('stat', { path: target });
      if (existing.entry.type === 'dir') {
        toast(tt('「{0}」是資料夾，請輸入檔名', target), true);
        return false;
      }
      const overwrite = await dialog({
        title: tt('「{0}」已經存在', P.base(target)),
        message: tt('要取代 {0} 嗎？原本的內容會被覆蓋。', target),
        buttons: [{ label: tt('取消'), value: false, cancel: true, default: true }, { label: tt('取代'), value: true, danger: true }],
      });
      if (!overwrite) return false;
    } catch (err) {
      if (err.code !== 'not-found') {
        toast(tt('無法另存到「{0}」：{1}', target, errText(err)), true);
        return false;
      }
    }
    let bytes;
    try {
      bytes = encodeText(doc.model.getValue(), doc.encoding, doc.bom);
    } catch (err) {
      toast(tt('無法儲存：{0}', err.message), true);
      return false;
    }
    const version = doc.model.getAlternativeVersionId();
    doc.saving = true;
    refresh();
    try {
      const r = await writeFile(target, bytes);
      // The tab now edits the new file, like "Save As" in a desktop editor.
      doc.mtime = r.mtime;
      doc.savedVersion = version;
      relocate(doc, target);
      remember(target);
      emit(EVENTS.fsChanged, P.parent(target));
      toast(tt('已另存為 {0}', target));
      return true;
    } catch (err) {
      toast(tt('無法另存到「{0}」：{1}', target, err.code === 'not-found' ? tt('資料夾不存在') : errText(err)), true);
      return false;
    } finally {
      doc.saving = false;
      refresh();
    }
  }

  // ---- what index.js uses
  const inst = {
    get win() {
      return app?.win;
    },
    docs,
    findDoc,
    root: () => app?.tree.root || null,
    togglePanel: () => togglePanel(),
    ownsEditor: (editor) => !!editor && app?.editor === editor,
    // Open a file and put the cursor at a place in it (go to definition).
    async openAt(path, pos) {
      const owner = hub.owner(path);
      if (owner && owner.inst !== inst) return owner.inst.openAt(path, pos);
      await openFile(path);
      const doc = findDoc(path);
      if (!doc?.model || !app?.editor) return;
      activate(doc);
      if (pos) {
        app.editor.setPosition(pos);
        app.editor.revealPositionInCenter(pos);
      }
      app.editor.focus();
    },
    onPrefs,
    openFile,
    openFolder,
    openWelcome,
    showDoc(doc) {
      app.win.focus();
      activate(doc);
    },
    save: (as) => active && (as ? saveDocAs : saveDoc)(active),
    closeActive: () => active && closeDoc(active),
    moved(from, to) {
      for (const doc of docs) {
        const next = movedPath(doc.path, from, to);
        if (next && !hub.owner(next)) relocate(doc, next);
      }
    },
    refreshTree: (dir) => app?.tree.refresh(dir),
    dirtyCount: () => docs.filter(isDirty).length,
  };
  ensureWindow();
  return inst;
}
