// 视图侧几处入口的检查（vendor/open-artifacts/CHANGES.md 2026-12-17 一节）：外壳栏文件名的下拉（版本历史）、批注总览和「全部发给助手」、
// 隐藏批注标记、锁的标记、批注卡片里的「回到这条之前」。由 harness.mjs 在编辑器改造的检查之后调用（`h` 是 harness() 交来的测试台工具）。
// 每一处在桌面宽度和 --ios（390 宽）各截一张图，存到 HARNESS_SHOTS_DIR（环境变量，默认 .cache/harness/b2-shots）。
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** 把当前画面存成 `<名字>-<desktop|phone>.png`，回答完整路径。 */
async function shotOf(h, name) {
  const dir = process.env.HARNESS_SHOTS_DIR || join(h.WORK, 'b2-shots');
  await mkdir(dir, { recursive: true });
  const { data } = await h.cdp.send('Page.captureScreenshot', { format: 'png' }, h.page);
  const file = join(dir, `${name}-${h.IOS ? 'phone' : 'desktop'}.png`);
  await writeFile(file, Buffer.from(data, 'base64'));
  return file;
}

/** 键盘按一下（带字符，按钮才会因 Enter、空格触发点击）；发给页面，和 harness 的 key 一样。 */
async function press(h, key, code, keyCode, text = undefined) {
  const send = (event) => h.cdp.send('Input.dispatchKeyEvent', { key, code, windowsVirtualKeyCode: keyCode, ...event }, h.page);
  await send({ type: 'rawKeyDown' });
  if (text) await send({ type: 'char', text });
  await send({ type: 'keyUp' });
}

export async function b2Checks(h) {
  const { until, evaluate, view, sleep } = h;
  // 不通过时留一张图（.cache/harness/b2-fail-<编号>.png），看得出当时画面是什么样。
  const step = (id, label, run) => h.step(id, label, async () => {
    try {
      return await run();
    } catch (error) {
      await h.shot(`b2-fail-${id}.png`).catch(() => {});
      throw error;
    }
  });
  const DEEP = h.DEEP;
  /** 点掉所有提示条（它们会盖住工具栏，也让截图乱）。 */
  const dismissToasts = () => evaluate(view(), `${DEEP}('[data-toast] button').forEach((button) => button.click())`);
  /** 截图前先收掉提示条。 */
  const shot = async (name) => {
    await dismissToasts();
    await sleep(250);
    return shotOf(h, name);
  };
  const menuOpen = () => evaluate(view(), "!document.querySelector('#ca-shell .ca-file-menu').hidden");
  const historyOpen = () => h.deepHas('.wb-history-panel');

  await step('title-menu', '文件名是个下拉：里面有「版本历史」，缩放菜单里不再有；键盘可达，点按区不小于 44px', async () => {
    await h.closeHistoryPanel().catch(() => {});
    await h.key('Escape', 'Escape', 27);
    // 平时的样子：名字没变，只多一个很小的箭头；按钮可点；名字的文字还是标题本身。
    const seen = await evaluate(view(), `(() => {
      const button = document.querySelector('#ca-shell .ca-title-btn'), name = button.querySelector('.ca-name'), caret = button.querySelector('.ca-caret');
      const box = button.getBoundingClientRect(), c = caret.getBoundingClientRect();
      const tabbable = [...document.querySelectorAll('#ca-shell button, #ca-shell select')].filter((node) => !node.disabled && node.getClientRects().length);
      return { disabled: button.disabled, name: name.innerText, caret: [Math.round(c.width), Math.round(c.height)], first: tabbable[0] === button,
        expanded: button.getAttribute('aria-expanded'), popup: button.getAttribute('aria-haspopup'), nameWeight: getComputedStyle(name).fontWeight,
        menuHidden: document.querySelector('#ca-shell .ca-file-menu').hidden, center: [box.x + box.width / 2, box.y + box.height / 2], width: box.width };
    })()`);
    if (seen.disabled || !seen.first || seen.caret[0] > 10 || seen.caret[1] > 8 || seen.caret[0] === 0 || seen.popup !== 'menu' || seen.expanded !== 'false' || !seen.menuHidden || Number(seen.nameWeight) < 600) {
      throw new Error(`平时的样子不对：${JSON.stringify(seen)}`);
    }
    // 点按区：伪元素撑到 44px 高；按钮中心上下各 21px（共 44px，贴着屏幕顶边的那一头截在屏幕内）处点到的都是它。
    const hits = await evaluate(view(), `(() => {
      const button = document.querySelector('#ca-shell .ca-title-btn'), [x, y] = ${JSON.stringify(seen.center)};
      const area = parseFloat(getComputedStyle(button, '::before').height);
      return { area, hits: [Math.max(0.5, y - 21), y, y + 21].map((at) => button.contains(document.elementFromPoint(x, at))) };
    })()`);
    if (hits.area < 44 || hits.hits.includes(false)) throw new Error(`点按区不足 44px 高：${JSON.stringify(hits)}`);
    // 键盘：Enter 打开（焦点进菜单），Esc 收起（焦点回按钮）；空格也能打开。
    await evaluate(view(), "document.querySelector('#ca-shell .ca-title-btn').focus()");
    await press(h, 'Enter', 'Enter', 13, '\r');
    await until('Enter 打开文件菜单', menuOpen);
    const focused = await evaluate(view(), "document.activeElement?.dataset?.action ?? document.activeElement?.className");
    if (focused !== 'history') throw new Error(`键盘打开后焦点应在「版本历史」上：${focused}`);
    await h.key('Escape', 'Escape', 27);
    await until('Esc 收起文件菜单', async () => !(await menuOpen()));
    if (!(await evaluate(view(), "document.activeElement?.classList.contains('ca-title-btn')"))) throw new Error('Esc 之后焦点没回到文件名按钮');
    await press(h, ' ', 'Space', 32, ' ');
    await until('空格打开文件菜单', menuOpen);
    await h.key('Escape', 'Escape', 27);
    await until('再次收起', async () => !(await menuOpen()));
    // 鼠标：点开，截图，点「版本历史」打开面板，再点开再点关闭。
    await h.mouseClick(await h.center('#ca-shell .ca-title-btn'));
    await until('点文件名打开菜单', menuOpen);
    const shotFile = await shot('1-title-menu');
    await h.mouseClick(await h.center('#ca-shell .ca-file-menu [data-action="history"]'));
    await until('点「版本历史」打开面板', historyOpen);
    await until('选一次菜单就收起', async () => !(await menuOpen()));
    const checked = await evaluate(view(), "document.querySelector('#ca-shell .ca-file-menu [data-action=\"history\"]').getAttribute('aria-checked')");
    if (checked !== 'true') throw new Error(`面板开着时菜单项应是勾上的：${checked}`);
    await h.mouseClick(await h.center('#ca-shell .ca-title-btn'));
    await h.mouseClick(await h.center('#ca-shell .ca-file-menu [data-action="history"]'));
    await until('再选一次关闭面板', async () => !(await historyOpen()));
    // 点菜单外面收起。
    await h.mouseClick(await h.center('#ca-shell .ca-title-btn'));
    await until('菜单再次打开', menuOpen);
    await h.mouseClick(await h.center('button[aria-label^="缩放 "]'));
    await until('点菜单外面收起', async () => !(await menuOpen()));
    // 缩放菜单里没有「版本历史」了。
    await sleep(700);
    const zoomItems = await evaluate(view(), `${h.DEEP}('[role^="menuitem"]').filter((node) => node.getClientRects().length).map((node) => node.textContent.trim())`);
    await h.key('Escape', 'Escape', 27);
    if (zoomItems.some((text) => text.includes('版本历史'))) throw new Error(`缩放菜单里还有「版本历史」：${zoomItems.join(' | ')}`);
    if (!zoomItems.some((text) => text.startsWith('放大'))) throw new Error(`缩放菜单没打开：${zoomItems.join(' | ')}`);
    return `按钮可点、箭头 ${seen.caret.join('×')}px、点按区上中下都点得到；Enter、空格打开、Esc 收起并还焦点；点「版本历史」开关面板、点外面收起；缩放菜单只剩 ${zoomItems.length} 项且没有版本历史；截图 ${shotFile}`;
  });

  // ---- 批注：总览、全部发给助手、隐藏标记 ----
  const deepCount = (selector) => evaluate(view(), `${DEEP}(${JSON.stringify(selector)}).length`);
  const panelOpen = () => h.deepHas('[data-comments-panel]');
  const NOTE_WORDS = /队列|信的|条目|轮次|ifMatch/;
  const toastText = () => evaluate(view(), `${DEEP}('[data-toast]').map((node) => node.innerText.replace(/\\s+/g, ' ')).join(' | ')`);
  /** 点开批注按钮旁的小菜单（iPhone 尺寸的跑法里刚点过别的东西时第一下会被吞：没展开就再点一下）。 */
  const openCommentMenu = async () => {
    const expanded = () => evaluate(view(), `document.querySelector('button[aria-label="批注选项"]').getAttribute('aria-expanded') === 'true'`);
    await dismissToasts(); // 窄屏上提示条盖在工具栏上
    await sleep(200);
    await h.mouseClick(await h.center('button[aria-label="批注选项"]'));
    await sleep(h.IOS ? 600 : 150);
    if (!(await expanded())) {
      await h.mouseClick(await h.center('button[aria-label="批注选项"]'));
      await sleep(h.IOS ? 600 : 150);
    }
    await until('小菜单展开', expanded);
  };
  /** 点工具栏批注按钮旁的小菜单，再点其中文字含 `text` 的一项。 */
  const commentMenu = async (text) => {
    await openCommentMenu();
    await h.clickDeep('[role^="menuitem"]', text);
  };
  const menuItems = () => evaluate(view(), `${DEEP}('[role^="menuitem"]').filter((node) => node.getClientRects().length).map((node) => node.textContent.trim() + ':' + (node.querySelector('svg') ? 'true' : 'false'))`);
  const anchorOfE8 = async () => {
    const [one] = (await h.comments.list(h.fileId())).threads.filter((thread) => thread.location?.ids?.includes('e8'));
    return { anchor: one.anchor, label: one.label, location: one.location };
  };
  let made = 0;
  /** 模块里新建一个人写的批注线程（锚在 e8）；`send` 为真时随即发给助手（和视图里「发给助手」同一条路）。 */
  const newThread = async (text, { send = false } = {}) => {
    const base = await anchorOfE8();
    const thread = await h.comments.create(h.fileId(), { ...base, text: `${text} ${++made}`, session: h.SESSION });
    if (send) await h.comments.send(h.fileId(), thread.id, { session: h.SESSION });
    return thread;
  };
  const closeAllCards = async () => {
    await h.key('Escape', 'Escape', 27);
    await h.key('Escape', 'Escape', 27);
    await until('批注模式和卡片都收了', async () => (await evaluate(view(), `document.querySelector('button[aria-label="批注"]').getAttribute('aria-pressed')`)) !== 'true' && !(await h.deepHas('[data-comment-card]')));
  };
  // 之前的检查留下的：工具在批注、冲突提示条、批注卡片。回到选择，收卡片，关提示。
  await h.mouseClick(await h.center('button[aria-label="选择"]')).catch(() => {});
  await evaluate(view(), "document.querySelector('#ca-notice [data-action=\"dismiss\"]')?.click()");
  await closeAllCards().catch(() => {});
  await dismissToasts();

  await step('comments-overview', '批注总览：工具栏批注按钮旁的小菜单里「显示全部批注」打开列表，再点关闭；默认不展开；和版本面板互斥', async () => {
    if (await panelOpen()) throw new Error('默认就展开了批注列表');
    const a = await newThread('总览里的第一条');
    await newThread('总览里的第二条');
    await until('模块新建的线程出现在视图的图钉里', () => h.deepHas(`[data-comment-pin="${a.id}"]`));
    await openCommentMenu();
    const items = await until('小菜单列出两项', async () => { const list = await menuItems(); return list.length >= 2 && list; }).catch(async (error) => {
      const seen = await evaluate(view(), `(() => {
        const button = document.querySelector('button[aria-label="批注选项"]'), box = button.getBoundingClientRect(), hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return { box: [box.x, box.y, box.width, box.height].map(Math.round), expanded: button.getAttribute('aria-expanded'), hit: hit?.outerHTML.slice(0, 160), popups: ${DEEP}('[role="menu"]').length, vw: innerWidth };
      })()`);
      throw new Error(`${error.message}；${JSON.stringify(seen)}`);
    });
    if (!items.some((text) => text.startsWith('显示全部批注:false')) || !items.some((text) => text.startsWith('隐藏批注标记:false'))) throw new Error(`小菜单里的项不对：${items.join(' | ')}`);
    await h.clickDeep('[role^="menuitem"]', '显示全部批注');
    await until('点「显示全部批注」打开列表', panelOpen);
    const rows = await deepText('[data-comments-panel]');
    if (!rows.includes('总览里的第一条') || !rows.includes('总览里的第二条') || !rows.includes('全部批注')) throw new Error(`列表里没有这两条批注：${rows}`);
    const shotFile = await shot('2-comments-overview');
    // 开着时和版本面板互斥：打开版本面板，列表收起；再打开列表，版本面板收起。
    await h.openHistoryPanel();
    await until('打开版本面板时列表收起', async () => !(await panelOpen()));
    await commentMenu('显示全部批注');
    await until('再打开列表时版本面板收起', async () => (await panelOpen()) && !(await h.deepHas('.wb-history-panel')));
    // 再点一次关闭，菜单里这一项的勾也没了。
    await commentMenu('显示全部批注');
    await until('再点一次关闭列表', async () => !(await panelOpen()));
    return `默认没有列表；小菜单有「${items.join('」「')}」；点开后列出新建的两条；版本面板和列表互斥；再点关闭；截图 ${shotFile}`;

    async function deepText(selector) {
      return evaluate(view(), `${DEEP}(${JSON.stringify(selector)}).map((node) => node.innerText).join('\\n')`);
    }
  });

  await step('send-all', '「全部发给助手」：把还没交出的批注合成一次交给选中的会话，按钮上写条数，已交出的不重复，没有可交的不可点，失败可再点', async () => {
    await closeAllCards().catch(() => {});
    // 已经交出过的一条（不该被重复交）；再两条还没交的。前面「总览」那两条也还没交。
    const sent = await newThread('已经交出过的', { send: true });
    const fileId = h.fileId();
    const expectedIds = async () => {
      const [{ threads }, { threads: stations }] = await Promise.all([h.comments.list(fileId), h.comments.queue(fileId)]);
      return threads.filter((thread) => thread.status === 'open' && thread.messages.at(-1)?.author?.kind === 'person' && ['draft', 'queued'].includes(stations[thread.id]?.state)).map((thread) => thread.id);
    };
    const expected = await expectedIds();
    if (expected.length < 2 || expected.includes(sent.id)) throw new Error(`准备的线程不对：应交 ${expected.join('、')}，已交出的 ${sent.id}`);
    await commentMenu('显示全部批注');
    await until('列表打开', panelOpen);
    const button = `${DEEP}('[data-comments-send-all]')[0]`;
    const label = () => evaluate(view(), `(${button})?.innerText ?? null`);
    const shown = await until('按钮上写着会交出几条', async () => (await label())?.includes(`（${expected.length}）`) && await label());
    const disabled = () => evaluate(view(), `(${button}).getAttribute('aria-disabled') === 'true'`);
    if (await disabled()) throw new Error(`有 ${expected.length} 条可交，按钮却不可点`);
    // 目标会话选「同目录的会话」，一次点击：tell 恰好多一次，发到那个会话，信里是这几条。
    await evaluate(view(), `document.querySelector('#ca-shell .ca-target select').value = ${JSON.stringify(h.OTHER)}`);
    const before = h.told.length;
    await h.mouseClick(await h.deepCenter('[data-comments-send-all]'));
    await until('tell 多了一次', () => h.told.length === before + 1);
    await sleep(500);
    if (h.told.length !== before + 1) throw new Error(`一次点击 tell 了 ${h.told.length - before} 次`);
    const letter = h.told.at(-1);
    if (letter.session !== h.OTHER) throw new Error(`应发到选定的 ${h.OTHER}，实际发到 ${letter.session}`);
    if (!new RegExp(`共 ${expected.length} 条`).test(letter.text)) throw new Error(`信里的条数不对：${letter.text.split('\n').slice(0, 3).join(' / ')}`);
    if (letter.text.includes('已经交出过的')) throw new Error('已交出过的又被交了一次');
    const now = await h.comments.list(fileId);
    const states = Object.fromEntries(now.threads.map((thread) => [thread.id, thread.agent?.status ?? null]));
    for (const id of expected) if (states[id] !== 'delivered') throw new Error(`线程 ${id} 交出后状态是 ${states[id]}`);
    // 界面上：每条交出的批注和单条「发给助手」之后一样，列表里的行带「已发给助手」的小标记。
    await until('列表里交出的每一行都带「已发给助手」', async () => (await deepCount('[data-comments-panel] [role="img"][aria-label^="已发给"]')) >= expected.length + 1);
    await until('按钮变成不可点、不再写条数', async () => (await disabled()) && !(await label()).includes('（'));
    const after = h.told.length;
    await h.mouseClick(await h.deepCenter('[data-comments-send-all]'));
    await sleep(500);
    if (h.told.length !== after) throw new Error('没有可交的时候点了按钮，仍然发了');
    const shotFile = await shot('2-send-all');
    // 失败：会话收不到。给一行人看得懂的提示，线程仍待交，按钮还可点，再点一次送到。
    const failing = await newThread('这次送不到的');
    h.setTell({ told: false });
    await until('新线程出现、按钮写着 1 条', async () => (await label())?.includes('（1）'));
    const tellsBefore = h.told.length;
    await h.mouseClick(await h.deepCenter('[data-comments-send-all]'));
    await until('提示出现', async () => (await toastText()).includes('没有交给'));
    const text = await toastText();
    if (NOTE_WORDS.test(text) || !text.includes('可以再点一次')) throw new Error(`失败提示不对：${text}`);
    if (await disabled()) throw new Error('失败之后按钮应仍可点');
    if ((await h.comments.thread(fileId, failing.id)).agent) throw new Error('没送到，线程却记成了已交出');
    h.setTell({ told: true });
    await dismissToasts();
    await h.mouseClick(await h.deepCenter('[data-comments-send-all]'));
    await until('再点一次送到了', async () => (await h.comments.thread(fileId, failing.id)).agent?.status === 'delivered');
    await commentMenu('显示全部批注');
    await until('关闭列表', async () => !(await panelOpen()));
    return `按钮「${shown}」，一次点击 tell 一次到 ${letter.session}、信里共 ${expected.length} 条、没带已交出的；交出后每行带「已发给助手」、按钮不可点；失败提示「${text.slice(0, 60)}」，按钮仍可点，再点送到（试了 ${h.told.length - tellsBefore} 次 tell）；截图 ${shotFile}`;
  });

  await step('hide-markers', '隐藏批注标记：勾上后画布上的标记全不显示、批注本身不变；开始批注时自动回来；偏好只存在浏览器里', async () => {
    await closeAllCards().catch(() => {});
    await evaluate(view(), `document.querySelector('#ca-shell .ca-target select').value = ${JSON.stringify(h.SESSION)}`);
    const pins = () => deepCount('[data-comment-pin]');
    const shownBefore = await until('有图钉', async () => (await pins()) > 0 && (await pins()));
    const threadsBefore = JSON.stringify((await h.comments.list(h.fileId())).threads.map((thread) => [thread.id, thread.status, thread.messages.length]));
    const stored = () => evaluate(view(), "(() => { try { return localStorage.getItem('open-artifacts-whiteboard-hide-comment-marks'); } catch { return 'unreadable'; } })()");
    await commentMenu('隐藏批注标记');
    await until('图钉全不见了', async () => (await pins()) === 0);
    const items = await (async () => { await openCommentMenu(); return until('菜单打开', async () => { const list = await menuItems(); return list.length && list; }); })();
    if (!items.some((text) => text.startsWith('隐藏批注标记') && text.endsWith(':true'))) throw new Error(`菜单里「隐藏批注标记」应是勾上的：${items.join(' | ')}`);
    await h.key('Escape', 'Escape', 27);
    if ((await stored()) !== '1') throw new Error(`偏好没写进浏览器存储：${await stored()}`);
    const threadsHidden = JSON.stringify((await h.comments.list(h.fileId())).threads.map((thread) => [thread.id, thread.status, thread.messages.length]));
    if (threadsHidden !== threadsBefore) throw new Error('隐藏标记改动了批注本身');
    const shotFile = await shot('3-hide-markers');
    // 进入批注模式：标记自动回来，勾也没了。
    await h.mouseClick(await h.center('button[aria-label="批注"]'));
    await until('进批注模式后标记回来', async () => (await pins()) > 0);
    if ((await stored()) !== '0') throw new Error(`标记回来后偏好应写成不隐藏：${await stored()}`);
    await closeAllCards();
    // 再隐藏；打开列表点「添加批注」（开始写一条）：标记也回来。
    await commentMenu('隐藏批注标记');
    await until('再次隐藏', async () => (await pins()) === 0);
    await commentMenu('显示全部批注');
    await until('列表打开', panelOpen);
    await h.clickDeep('[data-comments-compose]', '添加批注');
    await until('开始写批注时标记回来', async () => (await pins()) > 0);
    await h.key('Escape', 'Escape', 27);
    await commentMenu('显示全部批注').catch(() => {});
    await closeAllCards().catch(() => {});
    if (await panelOpen()) await commentMenu('显示全部批注');
    await until('列表关了', async () => !(await panelOpen()));
    // 批注模式开着时隐藏：批注模式同时结束（勾和画面一致）。
    await h.mouseClick(await h.center('button[aria-label="批注"]'));
    await until('批注模式开着', async () => (await evaluate(view(), `document.querySelector('button[aria-label="批注"]').getAttribute('aria-pressed')`)) === 'true');
    await commentMenu('隐藏批注标记');
    await until('隐藏的同时结束了批注模式', async () => (await pins()) === 0 && (await evaluate(view(), `document.querySelector('button[aria-label="批注"]').getAttribute('aria-pressed')`)) !== 'true');
    await commentMenu('隐藏批注标记');
    await until('恢复显示', async () => (await pins()) > 0);
    if ((await stored()) !== '0') throw new Error(`恢复后偏好应是 0：${await stored()}`);
    return `有 ${shownBefore} 个图钉；勾上后 0 个，批注本身没变；偏好写进了浏览器存储（'1'）；进批注模式、开始写批注都让标记回来；批注模式开着时隐藏会结束批注模式；再点恢复；截图 ${shotFile}`;
  });

  // ---- 锁的标记 ----
  await step('lock-badge', '锁着的元素角上有一个很小、低对比度的锁形标记：平时就在、缩放时大小合理、不挡点击；解锁后没有；导出的画布不带它', async () => {
    await closeAllCards().catch(() => {});
    await dismissToasts();
    // 挑屏幕上最大的、整个露在视口里的普通元素（分区、箭头、笔画不算）。
    const id = await evaluate(view(), `(() => {
      const fits = [...document.querySelectorAll('#root [data-wb-id]')].filter((node) => !['container', 'arrow', 'stroke'].includes(node.getAttribute('data-wb-type'))).map((node) => ({ id: node.getAttribute('data-wb-id'), box: node.getBoundingClientRect() }))
        .filter(({ box }) => box.left > 0 && box.top > 80 && box.right < innerWidth && box.bottom < innerHeight - 80);
      fits.sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height);
      return fits[0]?.id ?? null;
    })()`);
    if (!id) throw new Error('找不到可见的元素');
    const marks = (which = id) => deepCount(`[data-wb-lock-mark="${which}"]`);
    if ((await marks()) !== 0) throw new Error(`${id} 没锁就有锁标记`);
    await h.agentWrite(`elements/${id}`, { locked: true });
    await until(`${id} 上出现锁标记`, async () => (await marks()) === 1);
    const measure = () => evaluate(view(), `(() => {
      const mark = document.querySelector('#root [data-wb-lock-mark="${id}"]'), icon = mark.querySelector('svg'), el = document.querySelector('#root [data-wb-id="${id}"]');
      if (!mark || !icon || !el) return { missing: [!mark && 'mark', !icon && 'icon', !el && 'element'].filter(Boolean), html: mark?.outerHTML.slice(0, 200) };
      const m = mark.getBoundingClientRect(), i = icon.getBoundingClientRect(), e = el.getBoundingClientRect(), style = getComputedStyle(icon);
      const cx = i.x + i.width / 2, cy = i.y + i.height / 2, hit = document.elementFromPoint(cx, cy);
      return { icon: [i.width, i.height], element: [e.width, e.height], top: i.top - e.top, right: e.right - i.right, inside: i.left >= e.left - 0.5 && i.right <= e.right + 0.5 && i.top >= e.top - 0.5 && i.bottom <= e.bottom + 0.5,
        opacity: Number(style.opacity), pointer: getComputedStyle(mark).pointerEvents, hidden: mark.getAttribute('aria-hidden'), passesThrough: !hit?.closest('.wb-lock-mark'), zoom: document.querySelector('.wb-elements').style.getPropertyValue('--wb-zoom') };
    })()`);
    const first = await measure();
    if (first.missing) throw new Error(`量不到：${JSON.stringify(first)}`);
    // 缩放：用缩放菜单放大两次、缩小四次，图标始终约 12 屏幕像素（元素够大时），没有超过元素短边的四分之一。
    const sizes = [first.icon[0]];
    const zoomMenu = async (...texts) => {
      await h.mouseClick(await h.center('button[aria-label^="缩放 "]'));
      if (h.IOS) await sleep(500);
      for (const text of texts) {
        await h.clickDeep('[role^="menuitem"]', text);
        await sleep(300);
        if (text === '放大') sizes.push((await measure()).icon[0]);
      }
      await h.key('Escape', 'Escape', 27);
      await sleep(300);
    };
    await zoomMenu('放大', '放大');
    await zoomMenu('缩小', '缩小', '缩小', '缩小', '缩小');
    const small = await measure();
    sizes.push(small.icon[0]);
    // 屏幕上的大小 = min(12, 元素屏幕短边 / 3)：元素够大就是 12px，小就按比例缩，不会盖住元素。
    const expectedSize = (box) => Math.min(12, Math.min(...box) / 3);
    if (Math.abs(small.icon[0] - expectedSize(small.element)) > 0.6 || Math.abs(first.icon[0] - expectedSize(first.element)) > 0.6) {
      throw new Error(`图标大小不合理：${sizes.map((size) => size.toFixed(1)).join('、')}（缩小前元素屏幕短边 ${Math.min(...first.element).toFixed(1)}，缩小后 ${Math.min(...small.element).toFixed(1)}）`);
    }
    if (first.opacity > 0.5 || first.pointer !== 'none' || first.hidden !== 'true' || !first.inside || !first.passesThrough) throw new Error(`标记的样子不对：${JSON.stringify(first)}`);
    // 回到合适的大小再截图（适合窗口）。
    await zoomMenu('适合窗口');
    const shotFile = await shot('4-lock-badge');
    // 解锁后标记消失。
    await h.agentWrite(`elements/${id}`, { locked: false });
    await until(`${id} 解锁后标记没了`, async () => (await marks()) === 0);
    return `${id} 锁上后有标记（透明度 ${first.opacity}、不吃点击、在元素里右上角、屏幕上 ${sizes.map((size) => size.toFixed(1)).join('、')}px，不超过元素屏幕短边的三分之一、不超过 12px）；解锁后没有；截图 ${shotFile}`;
  });

  // ---- 批注卡片里的「回到这条之前」、预览里的「之后还有…」、恢复时跳过锁着的元素 ----
  const fileId = h.fileId();
  const shared = {}; // 后一项检查接着用前一项建的线程（它的图钉在窄屏上也看得见）
  /** 模块列出的全部版本（全部范围，新的在前）。 */
  const allVersions = async () => (await h.files(`files/${fileId}/history`, { session: h.SESSION, scope: 'all' })).versions;
  /** 预览横幅里「之后还有」一行该是什么：和视图一样按身份分组数次数（助手、你在前，其余按出现的先后）。 */
  const laterLine = (versions, after) => {
    const counts = new Map();
    for (const one of versions.filter((entry) => entry.version > after)) {
      const name = one.actor === 'external' ? '外部改动' : one.actor === 'agent' ? (one.session === h.SESSION ? '助手' : '助手（别的会话）') : one.session === h.SESSION ? '你' : '我（别的会话）';
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const rank = (name) => (name === '助手' ? 0 : name === '你' ? 1 : 2);
    return counts.size ? `之后还有：${[...counts].sort(([a], [b]) => rank(a) - rank(b)).map(([name, count]) => `${name} ${count} 次改动`).join('、')}` : null;
  };
  const openCard = async (id) => {
    await closeAllCards().catch(() => {});
    await h.mouseClick(await h.deepCenter(`[data-comment-pin="${id}"]`));
    await until(`线程 ${id} 的卡片打开`, () => h.deepHas('[data-comment-card] [data-cds-part="more"]'));
  };
  const cardMenu = async () => {
    await h.mouseClick(await h.deepCenter('[data-comment-card] [data-cds-part="more"]'));
    if (h.IOS) await sleep(500);
    await sleep(300);
    return evaluate(view(), `${DEEP}('[role="menuitem"]').filter((node) => node.getClientRects().length).map((node) => node.textContent.trim())`);
  };
  const banner = () => evaluate(view(), `document.querySelector('#root .wb-history-banner, .wb-history-banner')?.innerText ?? ${DEEP}('.wb-history-banner')[0]?.innerText ?? null`);
  const laterOnScreen = () => evaluate(view(), `${DEEP}('[data-wb-later-changes]')[0]?.innerText ?? null`);

  await step('restore-before', '批注卡片「⋯」里的「回到这条之前」：助手写过东西才有、多轮用最近一轮；点了预览那个版本并写明「之后还有谁的改动」，恢复流程不变', async () => {
    const versions = await allVersions();
    const V = h.personVersion();
    const oldest = versions.at(-1).version;
    if (!V || !versions.some((one) => one.version === V) || V <= oldest) throw new Error(`没有合适的旧版本：${V}，最早 ${oldest}`);
    await dismissToasts();
    const sentThread = await newThread('助手写过的这条', { send: true }); // 两轮：第一轮 before 是最早的版本，第二轮是 V
    shared.thread = sentThread;
    const nullBefore = await newThread('助手还没写', { send: true }); // 最近一轮的 before 是 null
    const unsent = await newThread('还没交给助手');
    const missing = await newThread('版本已经被清理的', { send: true });
    // force：模块里（以后）有自己的 before 时，这几条桩也说什么就是什么，检查不随模块的值变。
    h.net.itemsBefore = {
      [sentThread.id]: [{ round: 1, before: oldest, force: true }, { round: 2, before: V, force: true }],
      [nullBefore.id]: [{ round: 1, before: oldest, force: true }, { round: 2, before: null, force: true }],
      [missing.id]: [{ round: 1, before: 987654, force: true }],
    };
    try {
      await until('新线程的图钉出现', () => h.deepHas(`[data-comment-pin="${missing.id}"]`));
      // 没有这一项：从没交出过的、最近一轮 before 为 null 的。
      await openCard(unsent.id);
      const none1 = await cardMenu();
      await openCard(nullBefore.id);
      const none2 = await cardMenu();
      if (none1.includes('回到这条之前') || none2.includes('回到这条之前')) throw new Error(`不该有这一项：${none1.join('、')} / ${none2.join('、')}`);
      // 模块读不了版本记录（log_failed）时：不出现、也不弹错误。
      h.net.itemsFail = true;
      await openCard(sentThread.id);
      const failed = await cardMenu();
      const failedToast = await toastText();
      h.net.itemsFail = false;
      if (failed.includes('回到这条之前') || /读不了|log_failed|失败|错误/.test(failedToast)) throw new Error(`记录读不了时：菜单 ${failed.join('、')}，提示 ${failedToast}`);
      // 助手写过的：有这一项；点了预览最近一轮的版本。
      await openCard(sentThread.id);
      const items = await until('菜单里有「回到这条之前」', async () => { const list = await cardMenu(); return list.includes('回到这条之前') ? list : (await h.key('Escape', 'Escape', 27), null); }).catch(async (error) => {
        const direct = await evaluate(view(), `window.openartifacts.use('comments').then((comments) => comments.restorePoints()).then((points) => JSON.stringify(points))`);
        throw new Error(`${error.message}；页面直接读 restorePoints ${direct}；/items 请求 ${h.requests.filter((path) => path.endsWith('/items')).length} 次；菜单 ${(await cardMenu()).join('、')}；线程 ${sentThread.id}`);
      });
      const shotMenu = await shot('5-restore-before-menu');
      const lastBefore = (await h.files(`files/${fileId}/history`, { session: h.SESSION, scope: 'all' })).current;
      const listBefore = await allVersions();
      await h.clickDeep('[role="menuitem"]', '回到这条之前');
      await until('版本面板打开并预览了那个版本', async () => (await h.deepHas('.wb-history-panel')) && (await banner())?.includes(`正在预览版本 ${V}`));
      const expected = laterLine(listBefore, V);
      const shown = await until('预览里写着「之后还有」', async () => laterOnScreen());
      if (shown !== expected) throw new Error(`「之后还有」一行不对：界面「${shown}」，应为「${expected}」；V=${V}；页面里 versionsAfter(V) ${JSON.stringify(await evaluate(view(), `window.openartifacts.use('history').then((history) => history.versionsAfter(${V})).then((list) => list.map((one) => one.n + one.author.name))`))}；模块列表 ${(await allVersions()).map((one) => `${one.version}${one.actor[0]}${one.session === h.SESSION ? '' : '?'}`).join(' ')}`);
      if (!/助手/.test(shown) || !/你/.test(shown)) throw new Error(`摘要里应有助手和你：${shown}`);
      if (!(await h.deepHas('[data-comment-card]')) === false) throw new Error('预览时批注卡片还开着');
      const shotPreview = await shot('5-restore-before-preview');
      // 恢复流程不变：点「恢复此版本」是原来的确认框，取消后什么都没变。
      await h.clickDeep('.wb-history-banner button', '恢复此版本');
      const dialog = await until('确认框出现', async () => (await deepText('[role="dialog"], [role="alertdialog"]')) || null);
      if (!dialog.includes(`恢复版本 ${V}？`) || !dialog.includes('整块白板将恢复到此版本。所有人都能看到改动，当前版本保留在历史中。')) throw new Error(`确认框的文字变了：${dialog}`);
      await h.clickDeep('[role="dialog"] button, [role="alertdialog"] button', '取消');
      await until('确认框收起', async () => !(await deepText('[role="dialog"], [role="alertdialog"]')));
      if ((await h.files(`files/${fileId}/history`, { session: h.SESSION, scope: 'all' })).current !== lastBefore) throw new Error('取消之后版本变了');
      await h.clickDeep('.wb-history-banner button', '返回当前版本');
      await h.closeHistoryPanel();
      // 版本已经不在记录里：一行说明，不打开面板，不报错。
      await openCard(missing.id);
      const gone = await until('有这一项', async () => { const list = await cardMenu(); return list.includes('回到这条之前') ? list : (await h.key('Escape', 'Escape', 27), null); });
      await dismissToasts();
      await h.clickDeep('[role="menuitem"]', '回到这条之前');
      await until('说明版本找不到', async () => (await toastText()).includes('找不到这条批注之前的版本'));
      if (await h.deepHas('.wb-history-panel')) throw new Error('版本找不到却打开了面板');
      await dismissToasts();
      return `有这一项：助手写过的（两轮取最近一轮 ${V}，不是第一轮 ${oldest}）；没有：没交出过的、最近一轮 null 的、记录读不了时（也没弹错误）；点了预览版本 ${V}，横幅写「${shown}」（与模块列表算的一致）；确认框原样、取消后版本没变；版本不在记录里时一行说明；截图 ${shotMenu}、${shotPreview}`;
    } finally {
      h.net.itemsBefore = null;
      h.net.itemsFail = false;
    }

    async function deepText(selector) {
      return evaluate(view(), `${DEEP}(${JSON.stringify(selector)}).map((node) => node.innerText).join('\\n')`);
    }
  });

  await step('restore-skipped-locked', '恢复时模块跳过了锁着的元素（skippedLocked）：给一行提示；一个都没恢复时说明是因为都锁着；没有这个键时和以前一样', async () => {
    const V = h.personVersion();
    await h.closeHistoryPanel().catch(() => {});
    await closeAllCards().catch(() => {});
    await dismissToasts();
    // 直接让编辑器预览版本 V（经「回到这条之前」同一条路：给一条线程补上 before）。
    const holder = shared.thread ?? (await newThread('用来预览的', { send: true }));
    h.net.itemsBefore = { [holder.id]: [{ round: 1, before: V, force: true }] };
    const openPreview = async () => {
      await h.closeHistoryPanel().catch(() => {}); // 上一次恢复后面板还开着，盖住右边的图钉
      await until('线程的图钉', () => h.deepHas(`[data-comment-pin="${holder.id}"]`));
      await closeAllCards().catch(() => {});
      await h.mouseClick(await h.deepCenter(`[data-comment-pin="${holder.id}"]`));
      await until('卡片打开', () => h.deepHas('[data-comment-card] [data-cds-part="more"]')).catch(async (error) => {
        const seen = await evaluate(view(), `(() => { const pin = ${DEEP}('[data-comment-pin="${holder.id}"]')[0], box = pin?.getBoundingClientRect(); return { pin: box && [box.x, box.y, box.width, box.height].map(Math.round), pins: ${DEEP}('[data-comment-pin]').length, cards: ${DEEP}('[data-comment-card]').length, panel: !!document.querySelector('.wb-history-panel') || ${DEEP}('.wb-history-panel').length, preview: ${DEEP}('.wb-history-preview').length, toasts: ${DEEP}('[data-toast]').length }; })()`);
        await h.shot('restore-skipped-fail.png');
        throw new Error(`${error.message}；${JSON.stringify(seen)}`);
      });
      await h.mouseClick(await h.deepCenter('[data-comment-card] [data-cds-part="more"]'));
      if (h.IOS) await sleep(500);
      await h.clickDeep('[role="menuitem"]', '回到这条之前');
      await until('预览打开', async () => (await h.deepHas('.wb-history-banner')) && (await h.deepHas('.wb-history-pick')));
    };
    try {
      const results = [];
      // 1. 恢复了一个元素，同时跳过 2 个锁着的：提示「恢复 1 个元素」加一行「有 2 个锁着的元素没有恢复」。
      await openPreview();
      h.net.restoreStub = { version: 9001, changed: ['elements/e3'], skippedLocked: ['e5', 'e6'] };
      await h.mouseClick(await h.deepCenter('.wb-history-pick'));
      await h.clickDeep('.wb-history-banner button', /^恢复 1 个元素/);
      let text = await until('提示出现', async () => { const now = await toastText(); return now.includes('恢复') && now; });
      if (!text.includes(`已从版本 ${V} 恢复 1 个元素`) || !text.includes('有 2 个锁着的元素没有恢复。')) throw new Error(`部分恢复时的提示不对：${text}`);
      results.push(text);
      await dismissToasts();
      // 2. 整版恢复，只剩锁着的有差别：{ version: null, changed: [], skippedLocked }，说明没恢复是因为都锁着，不说「已恢复」。
      h.net.restoreStub = { version: null, changed: [], skippedLocked: ['e5'] };
      await h.clickDeep('.wb-history-banner button', '恢复此版本');
      await h.clickDeep('[role="dialog"] button, [role="alertdialog"] button', /^恢复$/);
      text = await until('提示出现', async () => { const now = await toastText(); return now.includes('没有恢复') && now; });
      if (text.includes('已恢复') || !text.includes('差别只剩 1 个锁着的元素')) throw new Error(`都锁着时的提示不对：${text}`);
      results.push(text);
      await dismissToasts();
      // 3. 没有 skippedLocked 这个键：和以前一样（已经一致就说已与版本一致）。
      await openPreview();
      h.net.restoreStub = { version: null, changed: [] };
      await h.clickDeep('.wb-history-banner button', '恢复此版本');
      await h.clickDeep('[role="dialog"] button, [role="alertdialog"] button', /^恢复$/);
      text = await until('提示出现', async () => { const now = await toastText(); return now.includes('一致') && now; });
      if (text.includes('锁着') || !text.includes(`白板已与版本 ${V} 一致`)) throw new Error(`没有这个键时提示变了：${text}`);
      results.push(text);
      await dismissToasts();
      await h.closeHistoryPanel().catch(() => {});
      return results.map((one) => `「${one}」`).join('；');
    } finally {
      h.net.restoreStub = null;
      h.net.itemsBefore = null;
    }
  });
}
