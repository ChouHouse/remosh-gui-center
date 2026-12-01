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
    await page.evaluate(() => import('/js/kernel/wm.js').then((m) => m.wm.wins.forEach((w) => w.minimize())));
    await reload();
    await page.waitForFunction(() => [...document.querySelectorAll('#tablet-home .th-item .name')].some((e) => e.textContent === 'tb-c.txt'));
    check((await homeNames()) === 'tb-a.txt,tb-app,tb-b,tb-c.txt', 'the home screen shows the desktop icons, by name', await homeNames());
    const hb = await page.locator('#tablet-home .th-item').first().boundingBox();
    const pg0 = await page.locator('#tablet-home .th-page').first().boundingBox();
    check(hb.x < pg0.x + pg0.width / 6 && hb.y < pg0.y + pg0.height / 4, 'the icons fill the cells from the top left');

    // the dock: pinned | recent | tools
    const dockPins = () => page.evaluate(() => import('/js/kernel/settings.js').then((m) => m.getSettings().tablet.dock));
    const pinned = (await dockPins()) ?? ['files', 'editor', 'terminal', 'settings'];
    check((await page.locator('#tablet-dock .td-pins .td-app').evaluateAll((els) => els.map((e) => e.dataset.app))).join() === pinned.join(),
      'the dock starts with its pinned apps (a few everyday ones until it is changed)');
    check((await page.locator('#tablet-dock .td-tools .td-btn').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).join() === '桌面模式,多工,應用程式庫',
      'and ends with 桌面模式, 多工 and 應用程式庫');

    // an app fills the screen, with its title bar at the top; it grows in
    // (animations follow 設定 › 動畫: when they are off, nothing moves)
    const animOn = (await page.evaluate(() => import('/js/kernel/settings.js').then((m) => m.animationMs()))) > 0;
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
    check(Math.abs(tbar.y - wa.y) < 1 && await fwin.locator('.titlebar .ttext').isVisible() && !(await fwin.locator('.traffic').isVisible()),
      'its title bar stays at the top, without the window buttons');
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
    check(await page.locator('#tablet-dock .td-home').isDisabled(), 'the home button (bottom right) has nothing to do on the home screen');
    await page.click('#tablet-dock .td-pins .td-app[data-app="files"]');
    await page.locator('#windows > .win.focused[data-app="檔案櫃"]').waitFor();
    const hbBtn = await page.locator('#tablet-dock .td-home').boundingBox();
    const dkBox = await page.locator('#tablet-dock').boundingBox();
    check(hbBtn.x + hbBtn.width > dkBox.x + dkBox.width - 40, 'the home button sits in the bottom right corner');
    await page.click('#tablet-dock .td-home');
    await page.waitForFunction(() => !document.querySelector('#windows > .win.focused'));
    check(true, 'and takes an app back to the home screen');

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

    // edit mode: a dark bar at the top says so; only while something is dragged
    // does it turn red and show remove
    const item = (name) => page.locator('#tablet-home .th-item', { has: page.locator('.name', { hasText: new RegExp('^' + name.replace(/[.]/g, '\\.') + '$') }) });
    const center = (b) => ({ x: b.x + b.width / 2, y: b.y + Math.min(b.height / 2, 24) });
    const dragTo = async (from, to, { hold = false } = {}) => {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      if (hold) await sleep(650);
      for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + (to.x - from.x) * i / 10, from.y + (to.y - from.y) * i / 10);
    };
    const homeHas = (cls) => page.locator('#tablet-home').evaluate((el, c) => el.classList.contains(c), cls);
    const barBox = () => page.locator('#tablet-home .th-edit-bar').boundingBox();
    const dockCenter = async () => {
      const d = await page.locator('#tablet-dock').boundingBox();
      return { x: d.x + d.width / 2, y: d.y + d.height / 2 };
    };
    const ib = await item('tb-c.txt').boundingBox();
    await page.mouse.move(ib.x + ib.width / 2, ib.y + 20);
    await page.mouse.down();
    await sleep(800);
    await page.mouse.up();
    check(await homeHas('editing') && (await page.locator('#tablet-home .th-note').textContent()) === '目前正在編輯模式' && !(await shown('#tablet-home .th-trash')),
      'holding an icon starts edit mode: a dark bar at the top says so, no remove yet');
    await sleep(150);
    const bb = await barBox();
    await dragTo(center(await item('tb-c.txt').boundingBox()), center(bb));
    check(await homeHas('dragging') && await page.locator('#tablet-home .th-edit-bar').evaluate((el) => el.classList.contains('over')) && await shown('#tablet-home .th-trash')
      && (await page.locator('#tablet-home .th-trash').textContent()) === '移除' && !(await shown('#tablet-home .th-note')),
      'dragging an icon: the bar turns red and shows remove');
    await page.mouse.up();
    await page.locator('.modal button', { hasText: '刪除' }).click();
    for (let i = 0; i < 30 && fs.existsSync(`${desk}/${mine.older}`); i++) await sleep(100);
    check(!fs.existsSync(`${desk}/${mine.older}`), 'let go over it: the icon is deleted (after asking)');
    await page.waitForFunction(() => ![...document.querySelectorAll('#tablet-home .th-item .name')].some((e) => e.textContent === 'tb-c.txt'));
    check(!(await homeHas('dragging')) && await shown('#tablet-home .th-note'), 'after the drag the bar is the dark one again');
    // a file cannot go on the dock
    const before = await dockPins();
    await dragTo(center(await item('tb-a.txt').boundingBox()), await dockCenter());
    check(!(await page.locator('#tablet-dock').evaluate((el) => el.classList.contains('drop-ok'))), 'a file held over the dock is not taken: only apps');
    await page.mouse.up();
    await sleep(200);
    check(JSON.stringify(await dockPins()) === JSON.stringify(before) && fs.existsSync(`${desk}/${mine.file}`), 'and stays where it was');
    // an app from the library onto the home screen: a new shortcut there
    await page.click('#tablet-home .th-done');
    await page.click('#tablet-dock .td-library');
    await page.locator('#tablet-library .tl-app[data-app="mounds"]').waitFor();
    const wa2 = await winArea();
    await dragTo(center(await page.locator('#tablet-library .tl-app[data-app="mounds"]').boundingBox()), { x: wa2.x + wa2.width / 2, y: wa2.y + wa2.height * 0.7 }, { hold: true });
    check(await page.isHidden('#tablet-library') && await homeHas('editing') && await homeHas('dragging') && await homeHas('drop-ok'),
      'holding an app in the library picks it up: the library makes way for the home screen in edit mode');
    await page.mouse.up();
    const mfile = `${desk}/Mounds.remosh_gui-app`;
    for (let i = 0; i < 30 && !fs.existsSync(mfile); i++) await sleep(100);
    check(fs.existsSync(mfile) && fs.readFileSync(mfile, 'utf8').trim() === 'app:mounds', 'let go on the home screen: a shortcut to that app is added');
    await item('Mounds').waitFor();
    // that shortcut onto the dock: pinned
    await dragTo(center(await item('Mounds').boundingBox()), await dockCenter());
    check(await page.locator('#tablet-dock').evaluate((el) => el.classList.contains('drop-ok')), 'an app held over the dock lights it up');
    await page.mouse.up();
    check(await waitSetting((st) => st.tablet?.dock?.includes('mounds')), 'let go there: it is pinned to the dock (and saved)');
    await page.locator('#tablet-dock .td-pins .td-app[data-app="mounds"]').waitFor();
    // a pinned app held and dragged to the red bar: off the dock, the shortcut stays
    await dragTo(center(await page.locator('#tablet-dock .td-pins .td-app[data-app="mounds"]').boundingBox()), center(await barBox()), { hold: true });
    check(await homeHas('dragging') && await page.locator('#tablet-home .th-edit-bar').evaluate((el) => el.classList.contains('over')), 'an app can be dragged out of the dock too');
    await page.mouse.up();
    check(await waitSetting((st) => Array.isArray(st.tablet?.dock) && !st.tablet.dock.includes('mounds')) && fs.existsSync(mfile), 'dropped on the red bar it leaves the dock; its shortcut stays');
    // the dock's app onto the home screen: a shortcut (here: files, already pinned)
    await dragTo(center(await page.locator('#tablet-dock .td-pins .td-app[data-app="files"]').boundingBox()), { x: wa2.x + wa2.width / 2, y: wa2.y + wa2.height * 0.7 }, { hold: true });
    await page.mouse.up();
    const ffile = `${desk}/檔案櫃.remosh_gui-app`;
    for (let i = 0; i < 30 && !fs.existsSync(ffile); i++) await sleep(100);
    check(fs.existsSync(ffile), 'an app dragged from the dock to the home screen gets a shortcut there');
    fs.rmSync(ffile, { force: true });
    await page.click('#tablet-home .th-done');
    check(!(await homeHas('editing')), '完成 leaves edit mode');
    // holding on an empty spot starts it too; a tap on an empty spot ends it
    const hb2 = await page.locator('#tablet-home').boundingBox();
    await page.mouse.move(hb2.x + hb2.width - 40, hb2.y + hb2.height - 40);
    await page.mouse.down();
    await sleep(800);
    await page.mouse.up();
    check(await page.locator('#tablet-home').evaluate((el) => el.classList.contains('editing')), 'holding an empty spot starts edit mode as well');
    await page.mouse.click(hb2.x + hb2.width - 40, hb2.y + hb2.height - 40);
    check(!(await page.locator('#tablet-home').evaluate((el) => el.classList.contains('editing'))), 'and a tap on an empty spot ends it');

    // ---- fixed cells and pages, as on an iPad
    {
      const shapeNow = () => page.locator('#tablet-home').evaluate((el) => [el.style.getPropertyValue('--cols'), el.style.getPropertyValue('--rows')].join('x'));
      check((await shapeNow()) === '6x4', 'landscape: 6 columns × 4 rows, as on an iPad');
      const sides = await page.evaluate(() => {
        const hm = document.querySelector('#tablet-home').getBoundingClientRect();
        const pg = document.querySelector('#tablet-home .th-pages').getBoundingClientRect();
        return { left: pg.left - hm.left, right: hm.right - pg.right, width: pg.width, screen: hm.width };
      });
      check(sides.left >= 60 && Math.abs(sides.left - sides.right) < 2 && sides.width <= 6 * 104 * 1.6 + 1,
        'the cells keep room at the left and right instead of spreading over the whole width', JSON.stringify(sides));
      const vp = page.viewportSize();
      const wasFull = await page.evaluate(() => !!document.fullscreenElement);
      if (wasFull) await page.evaluate(() => document.exitFullscreen());
      await page.waitForFunction(() => !document.fullscreenElement);
      await page.setViewportSize({ width: 800, height: 1180 });
      await page.waitForFunction(() => document.querySelector('#tablet-home').style.getPropertyValue('--cols') === '4');
      check((await shapeNow()) === '4x6', 'portrait: 4 columns × 6 rows');
      await page.setViewportSize(vp);
      await page.waitForFunction(() => document.querySelector('#tablet-home').style.getPropertyValue('--cols') === '6');
      if (wasFull) await page.evaluate(() => document.documentElement.requestFullscreen().catch(() => {}));
      const slotsOnHost = () => JSON.parse(fs.readFileSync(`${desk}/tablet.inv-remosh_gui-config`, 'utf8'));
      const cell = async (col, row) => {
        const pg = await page.locator('#tablet-home .th-pages').boundingBox(); // the page on screen
        return { x: pg.x + (col + 0.5) * pg.width / 6, y: pg.y + (row + 0.5) * pg.height / 4, w: pg.width / 6, h: pg.height / 4 };
      };
      const inCell = (b, c) => Math.abs(b.x + b.width / 2 - c.x) < c.w / 2 && Math.abs(b.y + b.height / 2 - c.y) < c.h / 2;
      // edit mode, then an icon to the last cell of the page: the cell it would land in shows
      const ia = await item('tb-a.txt').boundingBox();
      await page.mouse.move(ia.x + ia.width / 2, ia.y + 20);
      await page.mouse.down();
      await sleep(800);
      await page.mouse.up();
      const last = await cell(5, 3);
      await dragTo(center(await item('tb-a.txt').boundingBox()), last);
      const hintBox = await page.locator('#tablet-home .th-hint').boundingBox();
      check(hintBox && inCell(hintBox, last), 'dragging an icon shows the cell it would land in');
      await page.mouse.up();
      await sleep(300);
      check(inCell(await item('tb-a.txt').boundingBox(), last), 'let go: it stays in that cell, any cell will do');
      for (let i = 0; i < 20 && !fs.existsSync(`${desk}/tablet.inv-remosh_gui-config`); i++) await sleep(100);
      await sleep(400);
      check(slotsOnHost()['tb-a.txt'] === 23, 'the cell is remembered on the host (slot 23: the last of the first page)');
      // onto an icon: the two swap
      const bBefore = await item('tb-b').boundingBox();
      await dragTo(center(bBefore), last);
      await page.mouse.up();
      await sleep(300);
      check(inCell(await item('tb-b').boundingBox(), last) && Math.abs((await item('tb-a.txt').boundingBox()).x - bBefore.x) < 2, 'let go on another icon: the two swap places');
      // more icons than a page holds: pages, dots, swiping
      const many = Array.from({ length: 26 }, (_, i) => `tb-p${String(i).padStart(2, '0')}.txt`);
      for (const n of many) fs.writeFileSync(`${desk}/${n}`, 'p\n');
      for (const n of many) give(`${desk}/${n}`);
      await reload();
      await page.waitForFunction(() => document.querySelectorAll('#tablet-home .th-dot').length >= 2);
      const pageNow = () => page.locator('#tablet-home .th-dot').evaluateAll((els) => els.findIndex((e) => e.classList.contains('on')));
      check((await page.locator('#tablet-home .th-page').count()) >= 2 && (await pageNow()) === 0, 'more than 24 icons: a second page, with dots');
      await page.locator('#tablet-home .th-dot').nth(1).click();
      check((await pageNow()) === 1, 'a dot turns to its page');
      await page.click('#tablet-home .th-done');
      const hb3 = await page.locator('#tablet-home').boundingBox();
      await page.mouse.move(hb3.x + hb3.width * 0.3, hb3.y + hb3.height * 0.5);
      await page.mouse.down();
      await page.mouse.move(hb3.x + hb3.width * 0.7, hb3.y + hb3.height * 0.5, { steps: 6 });
      await page.mouse.up();
      check((await pageNow()) === 0, 'a sideways swipe turns the page');
      // dragged to the right edge, an icon turns the page and lands there
      await sleep(500); // the page turn above has finished
      const ic = await item('tb-a.txt').boundingBox();
      await page.mouse.move(ic.x + ic.width / 2, ic.y + 20);
      await page.mouse.down();
      await sleep(800);
      await page.mouse.up();
      await dragTo(center(await item('tb-a.txt').boundingBox()), { x: hb3.x + hb3.width - 10, y: hb3.y + hb3.height * 0.5 });
      await sleep(900);
      check((await pageNow()) === 1, 'held at the right edge, a dragged icon turns the page');
      const c2 = await cell(2, 1);
      for (let i = 1; i <= 6; i++) await page.mouse.move(hb3.x + hb3.width - 10 + (c2.x - hb3.x - hb3.width + 10) * i / 6, hb3.y + hb3.height * 0.5 + (c2.y - hb3.y - hb3.height * 0.5) * i / 6);
      await page.mouse.up();
      for (let i = 0; i < 20 && slotsOnHost()['tb-a.txt'] !== 24 + 6 + 2; i++) await sleep(100);
      check(slotsOnHost()['tb-a.txt'] === 32, 'and lands on that page (slot 32: page 2, row 2, column 3)', String(slotsOnHost()['tb-a.txt']));
      await page.click('#tablet-home .th-done');
      for (const n of many) fs.rmSync(`${desk}/${n}`, { force: true });
      await reload();
      await page.locator('#tablet-home .th-dot').first().click().catch(() => {});
    }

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
    check(await waitSetting((st) => st.tablet?.iconSize === 'large' && st.tablet?.labels === false), 'interface size and names too');
    await sw.locator('.traffic .close').evaluate((el) => el.click());
    await page.waitForFunction(() => !document.querySelector('#windows > .win.focused'));
    check((await page.locator('#tablet-home').getAttribute('data-size')) === 'large' && !(await page.locator('#tablet-home .th-item .name').first().isVisible()), 'the home screen follows: large icons, no names');
    const dockApp = await page.locator('#tablet-dock .td-app').first().boundingBox();
    check((await page.locator('#tablet-dock').getAttribute('data-size')) === 'large' && Math.round(dockApp.width) === 66,
      '介面大小 sizes the dock as well', String(dockApp?.width));
    // the order is for icons without a cell of their own: forget the cells the drags above gave them
    fs.rmSync(`${desk}/tablet.inv-remosh_gui-config`, { force: true });
    await page.evaluate(() => import('/js/core/events.js').then((m) => m.emit(m.EVENTS.tabletChanged, true)));
    await sleep(500);
    check((await page.locator('#tablet-home .th-item').evaluateAll((els) => els.map((e) => e.title).filter((n) => n.startsWith('tb-')))).join() === 'tb-b,tb-app,tb-a.txt',
      'icons without a cell of their own are ordered by kind: folders, apps, then files');
    // back to the desktop
    await page.click('#tablet-dock .td-desktop');
    await page.locator('.modal h2', { hasText: '切換到桌面模式？' }).waitFor();
    check(true, '桌面模式 asks first too');
    await page.locator('.modal button', { hasText: '切換' }).click();
    await page.waitForFunction(() => !document.documentElement.classList.contains('tablet'));
    check(await shown('#dock') && !(await shown('#tablet-dock')) && (await page.evaluate(() => localStorage.getItem('sshdesk.tablet'))) === 'false', '桌面模式 in the dock goes back to the desktop, and that is remembered');
    // what was sent home is minimised on the taskbar; brought back, it is an ordinary window
    await page.evaluate(() => import('/js/kernel/wm.js').then((m) => m.wm.wins.find((w) => w.el.dataset.app === '檔案櫃')?.focus()));
    const fb2 = await page.locator('#windows > .win.focused').boundingBox();
    check(fb2 && fb2.width < (await winArea()).width - 10 && await page.locator('#windows > .win.focused .titlebar').isVisible(), 'windows are ordinary windows again, title bar and all');
    // put the layout back, remove what was made here
    await page.evaluate(() => import('/js/shell/tablet/layout.js').then((m) => m.setTabletLayout({ iconSize: 'medium', sort: 'name', labels: true })));
    await page.evaluate(() => import('/js/shell/tablet/layout.js').then((m) => m.setTabletLayout({ dock: null })));
    for (const n of [...Object.values(mine), 'Mounds.remosh_gui-app', 'tablet.inv-remosh_gui-config']) fs.rmSync(`${desk}/${n}`, { recursive: true, force: true });
  },
};
