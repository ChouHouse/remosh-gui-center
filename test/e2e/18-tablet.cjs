// e2e area "tablet": 平板模式. Run alone with --only=tablet (see test/e2e.cjs).
module.exports = {
  needs: ['setup'],
  async run(shared) {
    const { check, fs, give, home, page, sleep, waitSetting } = shared;
    // ---- tablet mode: the home screen, the dock in three parts, one app at a time
    const desk = home + '/.remosh-gui/desktop';
    const mine = { file: 'tb-a.txt', older: 'tb-c.txt', folder: 'tb-b', app: 'tb-app.remosh_gui-app' };
    // (an earlier area may have removed ~/.remosh-gui)
    for (const dir of [home + '/.remosh-gui', desk]) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
      give(dir);
    }
    fs.writeFileSync(`${desk}/${mine.file}`, 'a\n');
    fs.writeFileSync(`${desk}/${mine.older}`, 'c\n');
    fs.mkdirSync(`${desk}/${mine.folder}`, { recursive: true });
    fs.writeFileSync(`${desk}/${mine.app}`, 'app:files\n');
    for (const n of Object.values(mine)) give(`${desk}/${n}`);
    const now = Date.now() / 1000;
    fs.utimesSync(`${desk}/${mine.older}`, now - 9000, now - 9000);
    fs.utimesSync(`${desk}/${mine.app}`, now - 6000, now - 6000);
    fs.utimesSync(`${desk}/${mine.folder}`, now - 3000, now - 3000);
    fs.utimesSync(`${desk}/${mine.file}`, now, now);
    const reload = () => page.evaluate((d) => import('/js/core/events.js').then((m) => m.emit('fs:changed', d)), desk);
    const homeNames = () => page.locator('#tablet-home .th-item .name').allTextContents().then((all) => all.filter((n) => n.startsWith('tb-')).join());
    const winArea = () => page.locator('#windows').boundingBox();
    const shown = (sel) => page.locator(sel).isVisible();

    // switching it on from the user card
    const toTablet = async () => {
      await page.click('#start-btn');
      await page.click('#sm-user');
      await page.click('#sm-tablet');
      await page.locator('.modal h2').waitFor();
    };
    await toTablet();
    check((await page.locator('.modal h2').textContent()) === '切換到平板模式？' && (await page.locator('.modal .btns button').allTextContents()).join() === '取消,切換',
      '平板模式 asks first');
    await page.locator('.modal button', { hasText: '取消' }).click();
    check(!(await page.evaluate(() => document.documentElement.classList.contains('tablet'))), '取消 keeps the desktop');
    await toTablet();
    await page.locator('.modal button', { hasText: '切換' }).click();
    await page.waitForFunction(() => document.documentElement.classList.contains('tablet'));
    check(await shown('#tablet-dock') && !(await shown('#dock')) && !(await shown('#start-menu')), '平板模式 on the user card: the tablet dock replaces the taskbar');
    check((await page.evaluate(() => localStorage.getItem('sshdesk.tablet'))) === 'true', 'the mode is remembered in this browser');
    // every window goes out of sight: the home screen shows
    await page.evaluate(() => import('/js/shell/wm.js').then((m) => m.wm.wins.forEach((w) => w.minimize())));
    await reload();
    await page.waitForFunction(() => [...document.querySelectorAll('#tablet-home .th-item .name')].some((e) => e.textContent === 'tb-c.txt'));
    check((await homeNames()) === 'tb-a.txt,tb-app,tb-b,tb-c.txt', 'the home screen shows the desktop icons, by name', await homeNames());
    const hb = await page.locator('#tablet-home .th-item').first().boundingBox();
    const area = await winArea();
    check(hb.x < area.x + 60 && hb.y < area.y + 60, 'the grid fills from the top left');

    // the dock: pinned | recent | tools
    const taskbarPins = await page.evaluate(() => import('/js/core/settings.js').then((m) => m.getSettings().taskbar.pinned));
    const pinned = taskbarPins.length ? taskbarPins : ['files', 'editor', 'terminal', 'settings'];
    check((await page.locator('#tablet-dock .td-pins .td-app').evaluateAll((els) => els.map((e) => e.dataset.app))).join() === pinned.join(),
      'the dock starts with the pinned apps (a few everyday ones while none are pinned)');
    check((await page.locator('#tablet-dock .td-tools .td-btn').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).join() === '桌面模式,多工,應用程式庫',
      'and ends with 桌面模式, 多工 and 應用程式庫');

    // an app fills the screen, with its title bar at the top; it grows in
    // (animations follow 設定 › 動畫: when they are off, nothing moves)
    const animOn = (await page.evaluate(() => import('/js/core/settings.js').then((m) => m.animationMs()))) > 0;
    await page.click('#tablet-dock .td-pins .td-app[data-app="files"]');
    const fwin = page.locator('#windows > .win.focused[data-app="檔案櫃"]');
    await fwin.waitFor();
    const grow = await fwin.evaluate((el) => [getComputedStyle(el).animationName, getComputedStyle(el).animationDuration]);
    check(grow[0] === 'tb-open' && (animOn ? grow[1] !== '0s' : grow[1] === '0s'), 'an app coming to the front grows in (an animation, as long as 設定 › 動畫 says)', grow.join());
    await sleep(600);
    const fb = await fwin.boundingBox();
    const wa = await winArea();
    check(Math.abs(fb.x - wa.x) < 1 && Math.abs(fb.y - wa.y) < 1 && Math.abs(fb.width - wa.width) < 1 && Math.abs(fb.height - wa.height) < 1, 'an app fills the whole screen above the dock');
    const tbar = await fwin.locator('.titlebar').boundingBox();
    check(Math.abs(tbar.y - wa.y) < 1 && await fwin.locator('.traffic .close').isVisible() && await fwin.locator('.traffic .min').isVisible() && !(await fwin.locator('.traffic .max').isVisible()),
      'its title bar stays at the top: close and back home, no maximise');
    await page.mouse.move(tbar.x + tbar.width / 2, tbar.y + tbar.height / 2);
    await page.mouse.down();
    await page.mouse.move(tbar.x + tbar.width / 2 + 120, tbar.y + 140, { steps: 5 });
    await page.mouse.up();
    const fbMoved = await fwin.boundingBox();
    check(Math.abs(fbMoved.x - wa.x) < 1 && Math.abs(fbMoved.y - wa.y) < 1, 'dragging the title bar does not move it');
    check(await page.locator('#tablet-dock .td-app[data-app="files"]').evaluate((el) => el.classList.contains('running') && el.classList.contains('front')), 'the pinned app shows that it runs and is in front');

    // tapping the app in front again: home
    await page.click('#tablet-dock .td-pins .td-app[data-app="files"]');
    await page.waitForFunction(() => !document.querySelector('#windows > .win.focused'));
    const leaving = await page.evaluate(() => [document.querySelector('#windows > .win[data-app="檔案櫃"]').classList.contains('tb-leave'), document.querySelector('#tablet-home').classList.contains('tb-back')]);
    check(leaving.join() === (animOn ? 'true,true' : 'false,false'), 'going home: the app shrinks away and the icons come up (animations)', leaving.join());
    await sleep(600);
    check(await page.locator('#tablet-home .th-item').first().isVisible(), 'tapping the app in front again goes back to the home screen');

    // 應用程式庫: search, open
    await page.click('#tablet-dock .td-library');
    await page.locator('#tablet-library').waitFor();
    check((await page.locator('#tablet-library .tl-who').textContent()).includes('@') && await shown('#tablet-library .tl-logout'), 'the app library shows the account and 登出');
    await page.fill('#tablet-library .tl-search', 'mou');
    check((await page.locator('#tablet-library .tl-app .name').allTextContents()).join() === 'Mounds', 'its search narrows the apps');
    await page.click('#tablet-library .tl-app[data-app="mounds"]');
    await page.locator('#windows > .win.focused[data-app="Mounds"]').waitFor();
    check(await page.isHidden('#tablet-library'), 'an app from the library opens, the library closes');
    check((await page.locator('#tablet-dock .td-recent .td-app').evaluateAll((els) => els.map((e) => e.dataset.app))).join() === 'mounds',
      'a running app that is not pinned shows in the middle part');
    check(!(await page.locator('#windows > .win[data-app="檔案櫃"]').isVisible()), 'only one app is on screen at a time');

    // 多工: the open apps as cards
    await page.click('#tablet-dock .td-switcher');
    await page.locator('#tablet-switcher .ts-card').first().waitFor();
    const cards = () => page.locator('#tablet-switcher .ts-card').evaluateAll((els) => els.map((e) => e.dataset.app));
    const openCount = await page.locator('#windows > .win').count();
    check((await cards()).length === openCount && (await cards())[0] === 'mounds', '多工 shows every open app, the last used first', (await cards()).join());
    await page.locator('#tablet-switcher .ts-card[data-app="files"]').first().click();
    await page.locator('#windows > .win.focused[data-app="檔案櫃"]').waitFor();
    check(await page.isHidden('#tablet-switcher'), 'tapping a card goes to that app');
    await page.click('#tablet-dock .td-switcher');
    await page.locator('#tablet-switcher .ts-card[data-app="mounds"] .ts-close').click();
    await page.waitForFunction(() => !document.querySelector('#windows > .win[data-app="Mounds"]'));
    check(!(await cards()).includes('mounds'), '× on a card closes that app; the others stay');
    await page.locator('#tablet-switcher').click({ position: { x: 10, y: 10 } });
    await page.waitForFunction(() => !document.querySelector('#windows > .win.focused'));
    check(await page.isHidden('#tablet-switcher'), 'an empty spot in 多工 goes to the home screen');

    // edit mode: hold, then drag an icon to the trash
    const item = (name) => page.locator('#tablet-home .th-item', { has: page.locator('.name', { hasText: new RegExp('^' + name.replace(/[.]/g, '\\.') + '$') }) });
    const ib = await item('tb-c.txt').boundingBox();
    await page.mouse.move(ib.x + ib.width / 2, ib.y + 20);
    await page.mouse.down();
    await sleep(800);
    await page.mouse.up();
    check(await page.locator('#tablet-home').evaluate((el) => el.classList.contains('editing')) && await shown('#tablet-home .th-trash'), 'holding an icon starts edit mode, with the trash at the top');
    await sleep(150);
    const tb = await page.locator('#tablet-home .th-trash').boundingBox();
    const ib2 = await item('tb-c.txt').boundingBox(); // the icons moved down to make room for the trash
    Object.assign(ib, { x: ib2.x, y: ib2.y });
    await page.mouse.move(ib.x + ib.width / 2, ib.y + 20);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(ib.x + ib.width / 2 + (tb.x + tb.width / 2 - ib.x - ib.width / 2) * i / 8, ib.y + 20 + (tb.y + tb.height / 2 - ib.y - 20) * i / 8);
    check(await page.locator('#tablet-home .th-trash').evaluate((el) => el.classList.contains('over')), 'dragging an icon over the trash lights it up');
    await page.mouse.up();
    await page.locator('.modal button', { hasText: '刪除' }).click();
    for (let i = 0; i < 30 && fs.existsSync(`${desk}/${mine.older}`); i++) await sleep(100);
    check(!fs.existsSync(`${desk}/${mine.older}`), 'dropping it there deletes it (after asking)');
    await page.waitForFunction(() => ![...document.querySelectorAll('#tablet-home .th-item .name')].some((e) => e.textContent === 'tb-c.txt'));
    await page.click('#tablet-home .th-done');
    check(!(await page.locator('#tablet-home').evaluate((el) => el.classList.contains('editing'))), '完成 leaves edit mode');
    // holding on an empty spot starts it too; a tap on an empty spot ends it
    const hb2 = await page.locator('#tablet-home').boundingBox();
    await page.mouse.move(hb2.x + hb2.width - 40, hb2.y + hb2.height - 40);
    await page.mouse.down();
    await sleep(800);
    await page.mouse.up();
    check(await page.locator('#tablet-home').evaluate((el) => el.classList.contains('editing')), 'holding an empty spot starts edit mode as well');
    await page.mouse.click(hb2.x + hb2.width - 40, hb2.y + hb2.height - 40);
    check(!(await page.locator('#tablet-home').evaluate((el) => el.classList.contains('editing'))), 'and a tap on an empty spot ends it');

    // 設定 › 平板 › 桌面
    await page.click('#tablet-dock .td-library');
    await page.click('#tablet-library .tl-app[data-app="settings"]');
    const sw = page.locator('#windows > .win.focused[data-app="設定"]');
    await sw.waitFor();
    await sw.locator('.set-nav button[data-cat="tablet-home"]').click();
    check((await sw.locator('.set-pane h2').textContent()) === '平板的桌面', '設定 › 平板 › 桌面 has the home screen layout');
    await sw.locator('#tb-home-sort button[data-value="kind"]').click();
    check(await waitSetting((st) => st.tablet?.sort === 'kind'), 'it is saved at once');
    await sw.locator('#tb-home-size button[data-value="large"]').click();
    await sw.locator('#tb-home-labels button[data-value="false"]').click();
    check(await waitSetting((st) => st.tablet?.iconSize === 'large' && st.tablet?.labels === false), 'icon size and names too');
    await sw.locator('.traffic .close').evaluate((el) => el.click());
    await page.waitForFunction(() => !document.querySelector('#windows > .win.focused'));
    check((await page.locator('#tablet-home').getAttribute('data-size')) === 'large' && !(await page.locator('#tablet-home .th-item .name').first().isVisible()), 'the home screen follows: large icons, no names');
    check((await page.locator('#tablet-home .th-item').evaluateAll((els) => els.map((e) => e.title).filter((n) => n.startsWith('tb-')))).join() === 'tb-b,tb-app,tb-a.txt',
      'ordered by kind: folders, apps, then files');
    // back to the desktop
    await page.click('#tablet-dock .td-desktop');
    await page.locator('.modal h2', { hasText: '切換到桌面模式？' }).waitFor();
    check(true, '桌面模式 asks first too');
    await page.locator('.modal button', { hasText: '切換' }).click();
    await page.waitForFunction(() => !document.documentElement.classList.contains('tablet'));
    check(await shown('#dock') && !(await shown('#tablet-dock')) && (await page.evaluate(() => localStorage.getItem('sshdesk.tablet'))) === 'false', '桌面模式 in the dock goes back to the desktop, and that is remembered');
    // what was sent home is minimised on the taskbar; brought back, it is an ordinary window
    await page.evaluate(() => import('/js/shell/wm.js').then((m) => m.wm.wins.find((w) => w.el.dataset.app === '檔案櫃')?.focus()));
    const fb2 = await page.locator('#windows > .win.focused').boundingBox();
    check(fb2 && fb2.width < (await winArea()).width - 10 && await page.locator('#windows > .win.focused .titlebar').isVisible(), 'windows are ordinary windows again, title bar and all');
    // put the layout back, remove what was made here
    await page.evaluate(() => import('/js/shell/tablet/layout.js').then((m) => m.setTabletLayout({ iconSize: 'medium', sort: 'name', labels: true })));
    for (const n of Object.values(mine)) fs.rmSync(`${desk}/${n}`, { recursive: true, force: true });
  },
};
