// 應用程式安裝: installs app packages (.rgapp) and manages the installed ones.
// Opening a .rgapp shows what it is (icon, name, version, id) and, in plain
// words, what it will be allowed to do, then asks 安裝 / 取消. From the start
// menu it lists the installed packages, with 開啟 and 解除安裝.
// The packages themselves are handled by the kernel (kernel/packages.js) and
// the server (server/apps/packages); this app only uses the SDK.
import './i18n.js'; // this app's texts in the other languages
import { h } from '../../core/dom.js';
import { errText } from '../../core/errors.js';
import { tt, tm } from '../../core/i18n.js';
import { apps, windows, ui, packages } from '../../sdk/index.js';
import { installerSvg } from './icon.js';

apps.useStyle(import.meta.url);

const APP_NAME = tm('應用程式安裝');

// What each permission lets a package do, in plain words.
const PERMISSIONS = {
  fs: { label: tm('讀寫主機上的檔案'), detail: tm('可以讀取、修改和刪除你的帳號能存取的檔案') },
  exec: { label: tm('在主機上執行指令'), detail: tm('可以用你的帳號在主機上執行任何指令') },
  terminal: { label: tm('開啟終端機'), detail: tm('可以開啟一個以你的帳號登入的終端機') },
};

// Why a package was refused: the server says "<reason>: <detail>".
const REASONS = {
  'not-zip': tm('這不是有效的應用程式套件。'),
  'multi-disk': tm('這個套件的壓縮格式不受支援。'),
  zip64: tm('這個套件的壓縮格式不受支援。'),
  encrypted: tm('這個套件的壓縮格式不受支援。'),
  unsupported: tm('這個套件的壓縮格式不受支援。'),
  damaged: tm('套件檔案已損毀。'),
  'too-large': tm('套件太大（上限 20 MB）。'),
  'too-many-files': tm('套件裡的檔案太多（上限 500 個）。'),
  'bad-path': tm('套件裡有不安全的檔案路徑：{0}'),
  'bad-name': tm('套件裡有不允許的檔案名稱：{0}'),
  'no-manifest': tm('套件裡缺少 manifest.json。'),
  'bad-manifest': tm('manifest.json 的內容有誤：{0}'),
  'bad-id': tm('應用程式代號「{0}」不符合規則：須以小寫英文字母開頭，由 3 到 32 個小寫英文字母、數字或連字號組成。'),
  'builtin-id': tm('代號「{0}」已被內建的應用程式使用。'),
  'no-entry': tm('套件裡找不到程式檔 {0}。'),
  'no-icon': tm('套件裡缺少圖示 {0}。'),
  'bad-icon': tm('套件的圖示不是有效的 SVG。'),
  'bad-permission': tm('套件要求了不支援的權限「{0}」。'),
  'too-new': tm('這個應用程式需要 Remogui {0} 以上的版本。'),
};
function reasonText(err) {
  if (err?.code !== 'bad-package') return errText(err);
  const msg = String(err.detail?.message || err.message || '');
  const at = msg.indexOf(': ');
  const [reason, detail] = at < 0 ? [msg, ''] : [msg.slice(0, at), msg.slice(at + 2)];
  return REASONS[reason] ? tt(REASONS[reason], detail) : msg;
}

const permissionList = (perms) => (perms.length
  ? h('ul', { class: 'ins-perms' }, perms.map((p) => h('li', { 'data-perm': p },
    h('strong', null, tt(PERMISSIONS[p]?.label || p)), h('small', null, PERMISSIONS[p] ? tt(PERMISSIONS[p].detail) : ''))))
  : h('p', { class: 'ins-none' }, tt('這個應用程式不需要特別的權限。')));

// ---- installing one .rgapp
function openPackage(path) {
  const win = windows.open({ app: 'installer', title: tt(APP_NAME), appName: APP_NAME, iconHtml: installerSvg(), width: 520, height: 520 });
  win.body.classList.add('ins-body');
  const show = (...kids) => win.body.replaceChildren(h('div', { class: 'ins-page' }, ...kids));
  show(h('p', { class: 'ins-wait' }, tt('正在讀取套件…')));
  const refuse = (err) => show(
    h('div', { class: 'ins-head' }, h('span', { class: 'ins-ico', html: installerSvg() }), h('h2', null, tt('無法安裝這個套件'))),
    h('p', { class: 'ins-error' }, reasonText(err)),
    h('div', { class: 'ins-btns' }, h('button', { type: 'button', class: 'default', onclick: () => win.close() }, tt('關閉'))));

  packages.inspect(path).then(({ manifest, icon, installed }) => {
    win.setTitle(manifest.name);
    const install = h('button', { type: 'button', class: 'default ins-install' }, tt('安裝'));
    const cancel = h('button', { type: 'button', class: 'ins-cancel', onclick: () => win.close() }, tt('取消'));
    install.addEventListener('click', async () => {
      install.disabled = cancel.disabled = true;
      install.textContent = tt('正在安裝…');
      try {
        const done = await packages.install(path);
        ui.toast(tt('已安裝「{0}」', done.name));
        show(
          h('div', { class: 'ins-head' }, h('span', { class: 'ins-ico', html: packages.iconHtml(icon) }),
            h('div', null, h('h2', { class: 'ins-name' }, done.name), h('div', { class: 'ins-meta' }, tt('版本 {0}', done.version)))),
          h('p', { class: 'ins-done' }, tt('安裝完成，可以從開始選單開啟。')),
          h('div', { class: 'ins-btns' },
            h('button', { type: 'button', onclick: () => win.close() }, tt('完成')),
            h('button', { type: 'button', class: 'default ins-open', onclick: () => {
              win.close();
              apps.launch(done.id);
            } }, tt('開啟'))));
      } catch (err) {
        refuse(err);
      }
    });
    const requires = manifest.requires.map((r) => r.command);
    show(
      h('div', { class: 'ins-head' }, h('span', { class: 'ins-ico', html: packages.iconHtml(icon) }),
        h('div', null, h('h2', { class: 'ins-name' }, manifest.name),
          h('div', { class: 'ins-meta' }, tt('版本 {0}', manifest.version), ' · ', h('code', { class: 'ins-id' }, manifest.id)))),
      manifest.description ? h('p', { class: 'ins-desc' }, manifest.description) : null,
      installed ? h('p', { class: 'ins-replace' }, tt('已經安裝了版本 {0}，安裝後會取代它。', installed.version)) : null,
      h('h3', null, tt('這個應用程式可以：')),
      permissionList(manifest.permissions),
      requires.length ? h('p', { class: 'ins-requires' }, tt('需要主機上有：{0}', requires.join('、'))) : null,
      h('p', { class: 'ins-note' }, tt('只安裝你信任的來源提供的應用程式。')),
      h('div', { class: 'ins-btns' }, cancel, install));
    install.focus();
  }, refuse);
  return win;
}

// ---- the installed packages
let manager = null;
function openManager() {
  if (manager) return manager.focus();
  const win = windows.open({ app: 'installer', title: tt(APP_NAME), appName: APP_NAME, iconHtml: installerSvg(), width: 560, height: 480 });
  manager = win;
  win.body.classList.add('ins-body');
  const list = h('div', { class: 'ins-list' });
  const fromFile = async () => {
    const path = await ui.pickPath({ mode: 'file', title: tt('選擇應用程式套件（.rgapp）') });
    if (path) openPackage(path);
  };
  win.body.append(h('div', { class: 'ins-page' },
    h('div', { class: 'ins-toolbar' }, h('h2', { class: 'grow' }, tt('已安裝的應用程式')),
      h('button', { type: 'button', class: 'ins-from-file', onclick: fromFile }, tt('從檔案安裝…'))),
    list));
  function paint() {
    const items = packages.list();
    const broken = packages.broken();
    list.replaceChildren(
      ...(items.length ? items.map(({ manifest, icon, name }) => h('div', { class: 'ins-row', 'data-id': manifest.id },
        h('span', { class: 'ins-ico', html: packages.iconHtml(icon) }),
        h('div', { class: 'grow' }, h('div', { class: 'ins-row-name' }, name),
          h('small', null, tt('版本 {0}', manifest.version), ' · ', manifest.id, ' · ',
            manifest.permissions.length ? manifest.permissions.map((p) => tt(PERMISSIONS[p]?.label || p)).join('、') : tt('不需要特別的權限'))),
        h('button', { type: 'button', class: 'ins-row-open', onclick: () => apps.launch(manifest.id) }, tt('開啟')),
        h('button', { type: 'button', class: 'danger ins-uninstall', onclick: () => uninstall(manifest.id, name) }, tt('解除安裝'))))
        : [h('p', { class: 'ins-none' }, tt('還沒有安裝任何應用程式。在檔案櫃裡打開 .rgapp 檔就能安裝。'))]),
      ...broken.map((b) => h('div', { class: 'ins-row broken', 'data-id': b.id },
        h('div', { class: 'grow' }, h('div', { class: 'ins-row-name' }, b.id), h('small', null, tt('這個應用程式已損毀，無法開啟。'))),
        h('button', { type: 'button', class: 'danger ins-uninstall', onclick: () => uninstall(b.id, b.id) }, tt('解除安裝')))));
  }
  async function uninstall(id, name) {
    const ok = await ui.dialog({
      title: tt('解除安裝「{0}」？', name),
      message: tt('這個應用程式和它的檔案會從主機上移除，開著的視窗也會關閉。'),
      buttons: [{ label: tt('取消'), value: false, cancel: true, default: true }, { label: tt('解除安裝'), value: true, danger: true }],
    });
    if (!ok) return;
    try {
      await packages.uninstall(id);
      ui.toast(tt('已解除安裝「{0}」', name));
    } catch (err) {
      ui.toast(tt('無法解除安裝：{0}', errText(err)), true);
    }
  }
  const off = packages.onChange(paint);
  win.on('close', () => {
    off();
    manager = null;
  });
  paint();
  return win;
}

apps.register({
  id: 'installer',
  order: 880,
  name: APP_NAME,
  icon: installerSvg,
  startMenu: true,
  extensions: ['rgapp'],
  launch: (args) => (args?.path ? openPackage(args.path) : openManager()),
});
