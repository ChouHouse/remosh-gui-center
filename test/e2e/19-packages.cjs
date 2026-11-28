// e2e area "packages": installing, running and removing an app package
// (.rgapp). Run alone with --only=packages (see test/e2e.cjs).
const path = require('node:path');

module.exports = {
  needs: ['setup'],
  async run(shared) {
    const { base, check, errors, fs, give, home, page, sleep, user } = shared;
    const ROOT = path.join(__dirname, '..', '..');
    const { writeZip } = await import(path.join(ROOT, 'src', 'zip.js'));
    const installedDir = home + '/.remosh-gui/apps/hello-rgapp';
    const files = { good: home + '/hello.rgapp', traversal: home + '/bad-path.rgapp', noManifest: home + '/bad-nomanifest.rgapp', badId: home + '/bad-id.rgapp' };
    const sample = path.join(ROOT, 'examples', 'hello-rgapp');
    const sampleFiles = fs.readdirSync(sample).map((name) => ({ name, data: fs.readFileSync(path.join(sample, name)) }));
    const withManifest = (m) => sampleFiles.map((f) => (f.name === 'manifest.json' ? { name: f.name, data: Buffer.from(JSON.stringify(m)) } : f));
    const manifest = JSON.parse(fs.readFileSync(path.join(sample, 'manifest.json'), 'utf8'));
    require('node:child_process').execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'pack-rgapp.mjs'), sample, files.good]);
    fs.writeFileSync(files.traversal, writeZip([...sampleFiles, { name: '../evil.js', data: Buffer.from('x') }]));
    fs.writeFileSync(files.noManifest, writeZip(sampleFiles.filter((f) => f.name !== 'manifest.json')));
    fs.writeFileSync(files.badId, writeZip(withManifest({ ...manifest, id: 'Bad_ID' })));
    for (const f of Object.values(files)) give(f);
    fs.rmSync(installedDir, { recursive: true, force: true });

    const closeAll = () => page.evaluate(() => import('/js/kernel/wm.js').then((m) => Promise.all([...m.wm.wins].map((w) => w.close(true)))));
    const launch = (id, args) => page.evaluate(([i, a]) => import('/js/kernel/apps.js').then((m) => { m.launchApp(i, a); }), [id, args]);
    const ins = page.locator('.win[data-app-id="installer"]');
    await closeAll();

    // ---- opening a .rgapp from the file cabinet shows what it is and what it may do
    await launch('files', { path: home });
    await page.locator('.files .item .name', { hasText: /^hello\.rgapp$/ }).dblclick();
    // the text editors open any file, so the first time the system asks which app to use
    const choice = page.locator('.modal .app-choice[data-app="installer"]');
    await choice.waitFor({ timeout: 10000 });
    await choice.click();
    await ins.locator('.ins-install').waitFor({ timeout: 15000 });
    const perms = await ins.locator('.ins-perms li').allTextContents();
    check((await ins.locator('.ins-name').textContent()) === '哈囉套件' && (await ins.locator('.ins-id').textContent()) === 'hello-rgapp' && (await ins.locator('.ins-meta').textContent()).includes('1.0.0'),
      'double-clicking a .rgapp opens 應用程式安裝 with its name, id and version');
    check(perms.length === 1 && perms[0].includes('讀寫主機上的檔案') && (await ins.locator('.ins-ico svg image').count()) === 1,
      'it lists the permissions in plain words (only file access here) and shows the icon as a picture', perms.join(' | '));
    check(!(await ins.locator('.ins-replace').count()), 'nothing is said about replacing when it is not installed yet');

    // ---- installing
    await ins.locator('.ins-install').click();
    await ins.locator('.ins-done').waitFor({ timeout: 15000 });
    const landed = ['manifest.json', 'index.js', 'icon.svg', 'style.css'].every((f) => fs.existsSync(`${installedDir}/${f}`));
    check(landed && JSON.parse(fs.readFileSync(`${installedDir}/manifest.json`, 'utf8')).permissions.join() === 'fs', 'installing unpacks it into ~/.remosh-gui/apps/<id>/ on the host');
    await page.click('#start-btn');
    await page.locator('#sm-all-btn').click();
    await page.locator('#sma-hello-rgapp').waitFor({ timeout: 5000 });
    check((await page.locator('#sma-hello-rgapp').textContent()).includes('哈囉套件'), 'the app is in the start menu at once, without a reload');
    await page.locator('#sma-hello-rgapp').click();

    // ---- running: a sandboxed frame that talks to the system only through the SDK
    const win = page.locator('.win[data-app-id="hello-rgapp"]');
    await win.locator('iframe').waitFor({ timeout: 10000 });
    const sandbox = await win.locator('iframe').getAttribute('sandbox');
    check(sandbox === 'allow-scripts', 'the package runs in an iframe sandboxed with allow-scripts only (no allow-same-origin)', sandbox);
    const frame = page.frameLocator('.win[data-app-id="hello-rgapp"] iframe');
    await frame.locator('ul.files li', { hasText: /^project$/ }).waitFor({ timeout: 15000 });
    const listed = await frame.locator('ul.files li').allTextContents();
    check(listed.includes('docs') && (await frame.locator('h1.hello').textContent()).includes(user), 'inside, the package shows the user and lists the home folder through sdk.fs', listed.join(','));
    check((await win.locator('.titlebar .ttext').textContent()).startsWith('哈囉，' + user), 'sdk.window.setTitle sets the window title');
    await frame.locator('.try-exec').click();
    await frame.locator('.result:not([hidden])').waitFor();
    check((await frame.locator('.result').getAttribute('data-code')) === 'permission-denied' && (await frame.locator('.result').textContent()).includes('沒有權限'),
      'a call it has no permission for (exec) is refused with permission-denied, and it says so');

    // the frame cannot reach the page, the cookies or the network
    const pkgFrame = page.frames().find((f) => f.url().includes('/pkg/'));
    const reach = await pkgFrame.evaluate(async () => {
      const out = {};
      try {
        out.parent = String(parent.document.title);
      } catch (e) {
        out.parent = 'blocked:' + e.name;
      }
      try {
        out.cookie = document.cookie;
      } catch (e) {
        out.cookie = 'blocked:' + e.name;
      }
      try {
        await fetch('/api/apps');
        out.net = 'reachable';
      } catch {
        out.net = 'blocked';
      }
      out.origin = String(self.origin);
      return out;
    });
    check(reach.parent.startsWith('blocked') && reach.cookie.startsWith('blocked') && reach.origin === 'null', 'the frame has an opaque origin: parent.document and cookies are out of reach', JSON.stringify(reach));
    check(reach.net === 'blocked', 'its policy keeps it off the network (fetch outside its own files is refused)', reach.net);
    // (the refused fetch is reported by the browser as a policy error: expected here)
    for (let i = errors.length - 1; i >= 0; i--) if (/Content Security Policy|api\/apps/.test(errors[i])) errors.splice(i, 1);
    const src = await win.locator('iframe').getAttribute('src');
    const res = await fetch(base + src.split('#')[0]);
    const csp = res.headers.get('content-security-policy') || '';
    check(res.ok && res.headers.get('access-control-allow-origin') === '*' && /connect-src [^;]*\/pkg\/[0-9a-f]{48}\//.test(csp) && csp.includes('sandbox allow-scripts') && csp.includes("default-src 'none'"),
      '/pkg/<ticket>/ serves the runner with CORS for the opaque frame and a strict policy', csp);
    const sdkRes = await fetch(base + '/js/sdk/client.js');
    check(sdkRes.headers.get('access-control-allow-origin') === '*', 'the SDK client is served with CORS too');
    check((await fetch(base + '/pkg/' + '0'.repeat(48) + '/index.js')).status === 404, 'an unknown ticket gets nothing');

    // ---- a package granted exec and terminal: the calls go through; fs stays refused
    await closeAll();
    const power = home + '/power.rgapp';
    const powerJs = `
      const out = (k, v) => { document.body.dataset[k] = typeof v === 'string' ? v : JSON.stringify(v); };
      (async () => {
        try { out('exec', (await sdk.exec.run('echo PKG-$((6*7)); echo oops >&2; exit 3'))); } catch (e) { out('exec', 'ERR ' + e.code); }
        try { await sdk.fs.list(sdk.session.home); out('fs', 'allowed'); } catch (e) { out('fs', e.code); }
        await sdk.storage.set('n', { v: 7 });
        out('storage', await sdk.storage.get('n'));
        const term = await sdk.terminal.open({ cols: 80, rows: 24, cwd: sdk.session.home });
        let seen = '';
        term.onData((d) => { seen += d; if (seen.includes('TERM-42')) out('term', 'ok'); });
        term.write('echo TERM-$((6*7))\\n');
        out('perms', sdk.app.permissions.join());
      })();`;
    fs.writeFileSync(power, writeZip([
      { name: 'manifest.json', data: Buffer.from(JSON.stringify({ id: 'power-test', name: 'Power', version: '2.0', permissions: ['exec', 'terminal'] })) },
      { name: 'icon.svg', data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="red"/></svg>') },
      { name: 'index.js', data: Buffer.from(powerJs) },
    ]));
    give(power);
    await launch('installer', { path: power });
    await ins.locator('.ins-install').waitFor({ timeout: 10000 });
    const powerPerms = await ins.locator('.ins-perms li').allTextContents();
    check(powerPerms.length === 2 && powerPerms[0].includes('在主機上執行指令') && powerPerms[1].includes('開啟終端機'), 'exec and terminal are explained in plain words', powerPerms.join(' | '));
    await ins.locator('.ins-install').click();
    await ins.locator('.ins-done').waitFor({ timeout: 15000 });
    await ins.locator('.ins-open').click();
    const pf = page.frameLocator('.win[data-app-id="power-test"] iframe');
    await pf.locator('body[data-term="ok"]').waitFor({ timeout: 15000 });
    const data = await pf.locator('body').evaluate((b) => ({ ...b.dataset }));
    const ex = JSON.parse(data.exec || '{}');
    check(ex.stdout === 'PKG-42\n' && ex.stderr === 'oops\n' && ex.code === 3, 'with the exec permission sdk.exec.run gives stdout, stderr and the exit code', data.exec);
    check(data.fs === 'permission-denied', 'without the fs permission sdk.fs is refused', data.fs);
    check(data.storage === '{"v":7}' && data.term === 'ok' && data.perms === 'exec,terminal', 'sdk.storage keeps values, sdk.terminal runs a shell', JSON.stringify(data));
    const savedPower = home + '/.remosh-gui/app/power-test/config.inv-remosh_gui-config';
    let saved = null;
    for (let i = 0; i < 30 && !saved; i++) {
      try { saved = JSON.parse(fs.readFileSync(savedPower, 'utf8')); } catch { await sleep(100); }
    }
    check(saved?.n?.v === 7, 'its storage is saved in ~/.remosh-gui/app/<id>/ like a built-in app\'s');
    await closeAll();
    await page.evaluate(() => import('/js/kernel/packages.js').then((m) => m.packages.uninstall('power-test')));
    fs.rmSync(power, { force: true });

    // ---- packages that are refused, with a clear message
    for (const [file, want, label] of [
      [files.traversal, '不安全的檔案路徑', 'a path that climbs out (../)'],
      [files.noManifest, '缺少 manifest.json', 'no manifest.json'],
      [files.badId, '不符合規則', 'an id that breaks the rules'],
    ]) {
      await launch('installer', { path: file });
      await ins.locator('.ins-error').waitFor({ timeout: 10000 });
      const msg = await ins.locator('.ins-error').textContent();
      check(msg.includes(want) && !(await ins.locator('.ins-install').count()), `a package with ${label} is refused and says why`, msg);
      await closeAll();
    }
    check(!fs.existsSync(home + '/.remosh-gui/apps/Bad_ID') && !fs.existsSync(home + '/.remosh-gui/evil.js') && !fs.existsSync(home + '/.remosh-gui/apps/evil.js'), 'nothing of a refused package is written');

    // ---- opening it again says it replaces the installed version
    await launch('installer', { path: files.good });
    await ins.locator('.ins-replace').waitFor({ timeout: 10000 });
    check((await ins.locator('.ins-replace').textContent()).includes('1.0.0'), 'installing an id that is there says which version it replaces');
    await ins.locator('.ins-cancel').click();

    // ---- the manager: list and uninstall
    await launch('hello-rgapp');
    await win.locator('iframe').waitFor();
    await launch('installer');
    const row = ins.locator('.ins-row[data-id="hello-rgapp"]');
    await row.waitFor({ timeout: 10000 });
    check((await row.textContent()).includes('讀寫主機上的檔案'), '應用程式安裝 from the start menu lists the installed packages and their permissions');
    await row.locator('.ins-uninstall').click();
    await page.locator('.modal button.danger').click();
    await row.waitFor({ state: 'detached', timeout: 10000 });
    await sleep(300);
    check(!fs.existsSync(installedDir) && !(await win.count()), '解除安裝 removes its files from the host and closes its windows');
    await page.click('#start-btn');
    await page.locator('#sm-all-btn').click();
    check(!(await page.locator('#sma-hello-rgapp').count()), 'and it leaves the start menu');
    await page.keyboard.press('Escape');
    let gone = false;
    for (let i = 0; i < 20 && !gone; i++) {
      gone = (await fetch(base + src.split('#')[0])).status === 404;
      if (!gone) await sleep(150);
    }
    check(gone, 'the closed window\'s ticket no longer serves anything');
    await closeAll();
    for (const f of Object.values(files)) fs.rmSync(f, { force: true });
  },
};
