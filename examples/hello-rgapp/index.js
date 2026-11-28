// 哈囉套件: a sample Remogui app package (.rgapp). It runs in a sandboxed
// frame and reaches the system only through the global `sdk`
// (public/js/sdk/client.js). Its manifest grants only "fs", so listing the
// home folder works and running a command is refused.
//   node scripts/pack-rgapp.mjs examples/hello-rgapp hello.rgapp
/* global sdk */
const { t } = sdk.i18n;
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
};

const list = el('ul', { className: 'files' });
const result = el('p', { className: 'result', hidden: true });
const tryExec = el('button', { type: 'button', className: 'try-exec', textContent: t('試著執行指令') });
document.body.append(el('main', {},
  el('h1', { className: 'hello', textContent: t('哈囉，{0}！', sdk.session.user) }),
  el('div', { className: 'home', textContent: `${t('家目錄')}: ${sdk.session.home}` }),
  list, tryExec, result));

sdk.window.setTitle(t('哈囉，{0}！', sdk.session.user));

async function showHome() {
  try {
    const { entries } = await sdk.fs.list(sdk.session.home);
    list.replaceChildren(...entries
      .filter((e) => !e.name.startsWith('.'))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((e) => el('li', { className: e.type === 'dir' ? 'dir' : 'file', textContent: e.name })));
  } catch (err) {
    list.replaceChildren(el('li', { textContent: t('無法列出家目錄：{0}', err.message) }));
  }
}

tryExec.addEventListener('click', async () => {
  result.hidden = false;
  try {
    const r = await sdk.exec.run('id');
    result.textContent = r.stdout;
  } catch (err) {
    result.textContent = err.code === 'permission-denied' ? t('沒有權限執行指令：這個套件只拿到讀寫檔案的權限。') : err.message;
    result.dataset.code = err.code;
  }
});

showHome();
