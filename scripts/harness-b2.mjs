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
      await tidy().catch(() => {});
      throw error;
    }
  });
  const DEEP = h.DEEP;
  /** 点掉所有提示条（它们会盖住工具栏，也让截图乱），等它们真的不见了：退场有动画，机器忙的时候比固定等的时间长。3 秒还在就往下走，由后面的检查说。 */
  const dismissToasts = () => until('提示条都收了', () => evaluate(view(), `(() => { const left = ${DEEP}('[data-toast]'); for (const toast of left) { if (toast.dataset.harnessDismissed) continue; toast.dataset.harnessDismissed = '1'; toast.querySelectorAll('button').forEach((button) => button.click()); } return left.length === 0; })()`), 3000).catch(() => {});
  /** 一项没通过之后把界面放回平常的样子：列表收起、标记显示。不放回去的话，后面每一项都要白等到时限，整个测试台超时。 */
  let clear = null; // 这一项自己留下的东西怎么收
  const tidy = async () => {
    await clear?.();
    clear = null;
    await closeAllCards().catch(() => {});
    if (await panelOpen()) await commentMenu('显示全部批注');
    if (await evaluate(view(), "(() => { try { return localStorage.getItem('open-artifacts-whiteboard-hide-comment-marks') === '1'; } catch { return false; } })()")) await commentMenu('隐藏批注标记');
  };
  /** 截图前先收掉提示条。 */
  const shot = async (name) => {
    await dismissToasts();
    await sleep(250);
    return shotOf(h, name);
  };
  const menuOpen = () => evaluate(view(), "!document.querySelector('#ca-shell .ca-file-menu').hidden");
  const historyOpen = () => h.deepHas('.wb-history-panel');

  // 前面的版本面板可能还开着；手机上它盖着旧工具栏。
  await h.closeHistoryPanel().catch(() => {});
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
    // 等到展开为止，真没展开才再点：只固定等一小会儿的话，机器忙时第二下正好把刚展开的又关上。
    for (let left = 4; ; left -= 1) {
      await h.mouseClick(await h.center('button[aria-label="批注选项"]'));
      if (await until('小菜单展开', expanded, left ? 1500 : 10_000).catch((error) => { if (!left) throw error; return false; })) break;
    }
    await sleep(h.IOS ? 600 : 150);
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
  /** 同 newThread，但锚在元素 `elem` 上（把 e8 线程的锚点里的元素编号换成它）：几十条图钉叠在一处，窄屏上会挤成「更多批注」的页签。 */
  const newThreadOn = async (elem, text) => {
    const base = await anchorOfE8();
    const swap = (value) => JSON.parse(JSON.stringify(value).replaceAll('e8', elem));
    return h.comments.create(h.fileId(), { anchor: base.anchor.replaceAll('e8', elem), label: base.label.replaceAll('e8', elem), location: swap(base.location), text: `${text} ${++made}`, session: h.SESSION });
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
    if (!rows.includes('总览里的第一条') || !rows.includes('总览里的第二条')) throw new Error(`列表里没有这两条批注：${rows}`);
    // 标题在外框那一块的页签上。
    if (!(await evaluate(view(), "document.querySelector('.ca-chrome [data-block=\"comments\"]')?.textContent.includes('全部批注')"))) throw new Error('那一块的页签上没写「全部批注」');
    const shotFile = await shot('2-comments-overview');
    // 开着时和版本面板互斥：打开版本面板，列表收起；再打开列表，版本面板收起。
    await h.openHistoryPanel();
    await until('打开版本面板时列表收起', async () => !(await panelOpen()));
    // 手机上版本面板盖着旧工具栏，从右上那颗「批注」开。
    if (h.IOS) await h.mouseClick(await h.center('.ca-chrome .cc-tr [data-id="comments"]'));
    else await commentMenu('显示全部批注');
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
    await evaluate(view(), `(() => { const select = document.querySelector('#ca-shell .ca-target select'); select.value = ${JSON.stringify(h.OTHER)}; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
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

  await step('send-all-many', '一次交出很多条：工具栏上方的请求列表只多一行（「N 条批注 · 已发送」），不随条数变高，也不盖住画布', async () => {
    await closeAllCards().catch(() => {});
    const rows = () => evaluate(view(), `(() => { const box = document.querySelector('[data-wb-region="ask-status"]'); const rect = box?.getBoundingClientRect(); return { rows: box ? box.querySelectorAll('li').length : 0, height: rect ? Math.round(rect.height) : 0, top: rect ? Math.round(rect.top) : null, texts: box ? [...box.querySelectorAll('li')].map((li) => li.innerText.replace(/\\s+/g, ' ')) : [], vh: innerHeight }; })()`);
    const seen = [];
    const batch = [];
    let longShot = null;
    // 这 30 条图钉叠在一处，窄屏上会挤出视口，后面的检查点不到别的图钉：收掉它们，没通过时也收。
    clear = () => Promise.all(batch.map((one) => h.comments.setResolved(h.fileId(), one.id, true)));
    for (const count of [10, 20]) {
      const before = await rows();
      for (let n = 0; n < count; n++) batch.push(await newThreadOn(['e1', 'e3', 'e4', 'e5', 'e8'][n % 5], `批量 ${count}`));
      await until(`${count} 条新线程都进了视图`, async () => (await deepCount('[data-comment-pin]')) >= count);
      await commentMenu('显示全部批注');
      await until('列表打开', panelOpen).catch(async (error) => {
        const seen = await evaluate(view(), `({ cards: ${DEEP}('[data-comment-card]').length, panel: ${DEEP}('[data-comments-panel]').length, comment: document.querySelector('button[aria-label="批注"]').getAttribute('aria-pressed'), pins: ${DEEP}('[data-comment-pin]').length })`);
        throw new Error(`${error.message}；${JSON.stringify(seen)}`);
      });
      await until(`按钮写着（${count}）`, async () => (await evaluate(view(), `${DEEP}('[data-comments-send-all]')[0]?.innerText ?? ''`)).includes(`（${count}）`));
      const tells = h.told.length;
      await h.mouseClick(await h.deepCenter('[data-comments-send-all]'));
      await until('交出了', () => h.told.length === tells + 1);
      await until('提示「已发给助手」出现', async () => (await toastText()).includes('已发给助手'));
      await sleep(700);
      const after = await rows();
      // 长列表打开时工具栏整排仍然点得到：列表在工具栏上方结束，不盖住它；用原来的菜单项收起列表，过程中不开任何批注卡片。
      await dismissToasts(); // 窄屏上提示条盖在工具栏上，和列表无关
      await sleep(300);
      const geometry = await evaluate(view(), `(() => { const panel = ${DEEP}('[data-comments-panel]')[0].getBoundingClientRect(), bar = document.querySelector('.wb-fbar').getBoundingClientRect(), caret = document.querySelector('button[aria-label="批注选项"]').getBoundingClientRect(); const hit = document.elementFromPoint(caret.x + caret.width / 2, caret.y + caret.height / 2); return { panelBottom: Math.round(panel.bottom), barTop: Math.round(bar.top), caretFree: hit === document.querySelector('button[aria-label="批注选项"]') || document.querySelector('button[aria-label="批注选项"]').contains(hit), hit: hit?.outerHTML.slice(0, 120) }; })()`);
      if (geometry.panelBottom > geometry.barTop || !geometry.caretFree) throw new Error(`${count} 条时列表盖住了工具栏：${JSON.stringify(geometry)}`);
      if (count === 20) longShot = await shot('2-comments-long-list');
      await commentMenu('显示全部批注');
      await until('列表关闭', async () => !(await panelOpen()));
      const stray = await evaluate(view(), `({ cards: ${DEEP}('[data-comment-card]').length, comment: document.querySelector('button[aria-label="批注"]').getAttribute('aria-pressed') })`);
      if (stray.cards !== 0 || stray.comment === 'true') throw new Error(`收起列表时开出了批注卡片：${JSON.stringify(stray)}`);
      seen.push({ count, before: { rows: before.rows, height: before.height }, after, added: after.rows - before.rows });
    }
    const last = seen.at(-1).after;
    const shotFile = await shot('2-send-all-many');
    await clear();
    clear = null;
    const summary = seen.map((one) => `一次交出 ${one.count} 条：列表 ${one.before.rows} 行 → ${one.after.rows} 行（多 ${one.added} 行），高 ${one.before.height}px → ${one.after.height}px，占视口 ${Math.round((one.after.height / one.after.vh) * 100)}%`).join('；');
    if (seen.some((one) => one.added > 1) || last.rows > 4 || last.height > 112) throw new Error(`请求列表随条数变高：${summary}；行：${last.texts.join(' / ')}`);
    if (!seen.every((one) => one.after.texts.some((text) => new RegExp(`${one.count} 条批注`).test(text)))) throw new Error(`没有「N 条批注」一行：${summary}；行：${last.texts.join(' / ')}`);
    return `${summary}；最后一次的行：${last.texts.join(' / ')}；长列表打开时列表在工具栏上方结束，用原来的菜单项收起、没开出卡片；截图 ${shotFile}、${longShot}`;
  });

  await step('hide-markers', '隐藏批注标记：勾上后画布上的标记全不显示、批注本身不变；开始批注时自动回来；偏好只存在浏览器里', async () => {
    await closeAllCards().catch(() => {});
    await evaluate(view(), `(() => { const select = document.querySelector('#ca-shell .ca-target select'); select.value = ${JSON.stringify(h.SESSION)}; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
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
    // 手机上列表占着下半屏，图钉可能在画面外：这里看偏好，收了列表再数图钉。
    await until('开始写批注时不再隐藏', async () => (await stored()) === '0');
    await h.key('Escape', 'Escape', 27);
    await commentMenu('显示全部批注').catch(() => {});
    await closeAllCards().catch(() => {});
    if (await panelOpen()) await commentMenu('显示全部批注');
    await until('列表关了', async () => !(await panelOpen()));
    await until('开始写批注后标记回来', async () => (await pins()) > 0);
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

  // ---- 外壳栏标成 data-wb-chrome 之后：栏上的控件靠键盘能用，画布上的键盘操作照常 ----
  await step('shell-keys', '外壳栏上的「发给」下拉、「⋯」菜单、文件名用键盘能操作，栏上按空格、方向键不触发白板的快捷键（删除键上游本来就不看焦点在哪，不在此列）；焦点回到画布后空格抓手、方向键移动、删除键照常', async () => {
    await closeAllCards().catch(() => {});
    // 屏幕上最大的、整个露在视口里的普通元素；便签放在它左上角里面一点（图钉在别处）。
    const base = await evaluate(view(), `(() => {
      const fits = [...document.querySelectorAll('#root [data-wb-id]')].filter((node) => !['container', 'arrow', 'stroke'].includes(node.getAttribute('data-wb-type'))).map((node) => ({ id: node.getAttribute('data-wb-id'), box: node.getBoundingClientRect() }))
        .filter(({ box }) => box.left > 0 && box.top > 80 && box.right < innerWidth && box.bottom < innerHeight - 80);
      fits.sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height);
      return fits[0]?.id ?? null;
    })()`);
    if (!base) throw new Error('找不到可见的元素');
    const doc = await h.moduleDoc(`elements/${base}`);
    await h.personWrite([{ op: 'set', path: 'elements/b2key', data: { type: 'note', x: doc.x + 12, y: doc.y + 12, w: 160, h: 160, text: '按键测试' }, ifMatch: null }]);
    await until('测试用的便签画出来了', () => h.deepHas('#root [data-wb-id="b2key"]'));
    const note = () => h.moduleDoc('elements/b2key');
    const handPressed = () => evaluate(view(), `document.querySelector('.wb-fbar button[aria-label="抓手"]').getAttribute('aria-pressed') === 'true'`);
    // 键盘事件发给视图自己的会话（和鼠标一样）：发给宿主页的话，落到哪个控件上取决于浏览器记着的焦点，点过画布之后会落到旧的控件上。
    const send = (event) => h.cdp.send('Input.dispatchKeyEvent', event, h.viewInput());
    const press = async (key, code, keyCode, modifiers = 0) => {
      await send({ type: 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers });
      await send({ type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers });
    };
    const SHIFT = 8; // 按住 Shift 方向键挪 10 个单位（不按挪 1 个，缩小的画面上看不出来）
    const select = async () => {
      await press('Escape', 'Escape', 27);
      await h.mouseClick(await h.center('#root [data-wb-id="b2key"]'));
      await until('便签选中了', async () => (await evaluate(view(), `document.querySelector('#root [data-wb-id="b2key"]').closest('[data-wb-id]') !== null && ${DEEP}('.wb-sel-frame').length > 0`)));
      await evaluate(view(), "document.querySelector('.wb-surface').focus()"); // 测试台发的鼠标事件不挪焦点，补上真鼠标点画布会有的这一步
    };
    const start = await note();
    const tools = [];
    // 1. 栏上：选中便签后，焦点放到栏上的各个控件上，按空格、方向键，白板都不该动。
    await select();
    for (const selector of ['#ca-shell .ca-title-btn', '#ca-shell .ca-more', '#ca-shell .ca-target select']) {
      await evaluate(view(), `document.querySelector(${JSON.stringify(selector)}).focus()`);
      await press('ArrowRight', 'ArrowRight', 39, SHIFT);
      await sleep(250);
      const now = await note();
      if (!now || now.x !== start.x || now.y !== start.y) throw new Error(`焦点在 ${selector} 上按方向键，白板动了：${JSON.stringify(now)}`);
      tools.push(await handPressed());
    }
    await evaluate(view(), "document.querySelector('#ca-shell .ca-title-btn').focus()");
    await send({ type: 'rawKeyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    await sleep(200);
    const handOnShell = await handPressed();
    await send({ type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    if (handOnShell || tools.some(Boolean)) throw new Error('焦点在外壳栏上，空格却当成了抓手');
    // 2. 栏上的控件靠键盘能用：「⋯」Enter 打开、再按 Enter 收起；「发给」下拉按方向键换选项再换回来。
    await evaluate(view(), "document.querySelector('#ca-shell .ca-more').focus()");
    await press('Enter', 'Enter', 13);
    await send({ type: 'char', text: '\r' });
    await sleep(200);
    const opened = await evaluate(view(), "!document.querySelector('#ca-shell .ca-menu').hidden");
    await evaluate(view(), "document.querySelector('#ca-shell .ca-menu').hidden = true");
    // Tab 能从文件名依次走到「发给」下拉、「⋯」。
    await evaluate(view(), "document.querySelector('#ca-shell .ca-title-btn').focus()");
    const order = [];
    for (let n = 0; n < 5 && !order.includes('ca-more'); n++) {
      await press('Tab', 'Tab', 9);
      await sleep(120);
      order.push(await evaluate(view(), "document.activeElement?.classList?.[0] ?? document.activeElement?.tagName"));
    }
    if (!opened) throw new Error('「⋯」按 Enter 没有打开菜单');
    if (!order.includes('SELECT') || !order.includes('ca-more')) throw new Error(`Tab 没有依次走到「发给」下拉和「⋯」：${order.join(' → ')}`);
    // 3. 点回画布：空格抓手、方向键移动、删除键删除。
    await select();
    const left = () => evaluate(view(), `document.querySelector('#root [data-wb-id="b2key"]').getBoundingClientRect().left`);
    // 真鼠标点画布，焦点会跟着过去；测试台发的鼠标事件不挪焦点，这里补上这一步。
    await evaluate(view(), "document.querySelector('.wb-surface').focus()");
    const before = await left();
    await press('ArrowRight', 'ArrowRight', 39, SHIFT);
    await until('方向键把便签挪了', async () => Math.abs((await left()) - before) > 0.5).catch(async (error) => {
      throw new Error(`${error.message}；焦点 ${await evaluate(view(), 'document.activeElement?.tagName + "." + document.activeElement?.className')}；选中框 ${await deepCount('.wb-sel-frame')}；便签 x=${(await note())?.x}（起点 ${start.x}）`);
    });
    await press('ArrowLeft', 'ArrowLeft', 37, SHIFT);
    await send({ type: 'rawKeyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    await until('空格按住时是抓手', handPressed);
    await send({ type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    await until('空格放开后不是抓手', async () => !(await handPressed()));
    await select();
    await press('Delete', 'Delete', 46);
    await until('删除键删掉了便签', async () => (await note()) === null);
    return `焦点在外壳栏的文件名、「⋯」、「发给」上按方向键，选中的便签没动，空格没变抓手；「⋯」Enter 能打开，Tab 依次走到 ${order.join(' → ')}；点回画布后方向键挪便签、空格抓手、删除键删便签都照常`;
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
  // 下面带「真实」的检查都不经 before、skippedLocked 的桩：助手一侧真的经模块的工具入口写白板，模块真给出 before、真回 skippedLocked。
  // 只有真实模块造不出来的场景留桩，检查名里带「桩」：版本已经不在记录里、版本记录读不了（log_failed）。
  const fileId = h.fileId();
  const FILE = 'sample.board.json';
  const deepText = (selector) => evaluate(view(), `${DEEP}(${JSON.stringify(selector)}).map((node) => node.innerText).join('\\n')`);
  /** 模块列出的全部版本（全部范围，新的在前）。 */
  const allVersions = async () => (await h.files(`files/${fileId}/history`, { session: h.SESSION, scope: 'all' })).versions;
  const currentVersion = async () => (await h.files(`files/${fileId}/history`, { session: h.SESSION, scope: 'all' })).current;
  const itemRows = async () => (await h.files(`files/${fileId}/items`)).items;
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
  /** 助手一侧真写一次：先读 hash，经工具入口带条目编号和 ifMatch 写（`item` 不给就是不归属任何条目）。 */
  const assistantWrite = async (item, elem, patch) => {
    const { elements } = await h.tool('read', { file: FILE });
    const answer = await h.tool('write', { file: FILE, ...(item ? { item } : {}), writes: [{ op: 'update', path: `elements/${elem}`, patch, ifMatch: elements.find((one) => one.id === elem).hash }] });
    if (!answer.written) throw new Error(`助手的写入没写进去：${JSON.stringify(answer)}`);
  };
  const personWrite = (elem, patch) => h.personWrite([{ op: 'update', path: `elements/${elem}`, patch }]);
  const openCard = async (id) => {
    await closeAllCards().catch(() => {});
    await h.closeHistoryPanel().catch(() => {}); // 面板开着会盖住右边的图钉
    await until(`线程 ${id} 的图钉`, () => h.deepHas(`[data-comment-pin="${id}"]`));
    // 手机上右下的 ＋ 可能正盖着这颗图钉。人手指按上画布它就收起来，这里照样来。
    const hold = (on) => evaluate(view(), `window.__codaArtifacts?.chrome?.motion.hold(${on})`);
    if (h.IOS) { await hold(true); await sleep(250); }
    const card = () => h.deepHas('[data-comment-card] [data-cds-part="more"]');
    await h.mouseClick(await h.deepCenter(`[data-comment-pin="${id}"]`));
    // 刚写过的线程图钉可能正重新排：三秒没开就照新位置再点一次。
    if (!(await until('卡片打开', card, 3000).catch(() => false))) await h.mouseClick(await h.deepCenter(`[data-comment-pin="${id}"]`));
    await until(`线程 ${id} 的卡片打开`, card).catch(async (error) => {
      // 点下去的地方实际是什么：多半是被别的东西盖住了。
      const at = await h.deepCenter(`[data-comment-pin="${id}"]`);
      const hit = await evaluate(view(), `(() => { let hit = document.elementFromPoint(${at.x}, ${at.y}); while (hit?.shadowRoot?.elementFromPoint(${at.x}, ${at.y})) { const inner = hit.shadowRoot.elementFromPoint(${at.x}, ${at.y}); if (inner === hit) break; hit = inner; } return hit?.outerHTML.slice(0, 160) ?? null; })()`);
      throw new Error(`${error.message}；图钉在 (${Math.round(at.x)}, ${Math.round(at.y)})，那里是 ${hit}`);
    });
    if (h.IOS) await hold(false);
  };
  const cardMenu = async () => {
    await h.mouseClick(await h.deepCenter('[data-comment-card] [data-cds-part="more"]'));
    if (h.IOS) await sleep(500);
    await sleep(300);
    return evaluate(view(), `${DEEP}('[role="menuitem"]').filter((node) => node.getClientRects().length).map((node) => node.textContent.trim())`);
  };
  /** 等卡片菜单里出现「回到这条之前」（每次重新点开菜单看一眼）。 */
  const waitItem = (waiting = '菜单里有「回到这条之前」') => until(waiting, async () => { const list = await cardMenu(); return list.includes('回到这条之前') ? list : (await h.key('Escape', 'Escape', 27), null); });
  const banner = () => deepText('.wb-history-banner');
  const laterOnScreen = () => evaluate(view(), `${DEEP}('[data-wb-later-changes]')[0]?.innerText ?? null`);
  /** 开卡片、点「回到这条之前」，等预览打开；`name` 给了就在菜单开着时截一张图。 */
  const goBefore = async (id, name) => {
    await openCard(id);
    await waitItem();
    const file = name ? await shot(name) : null;
    await h.clickDeep('[role="menuitem"]', '回到这条之前');
    await until('版本面板和预览打开', async () => (await h.deepHas('.wb-history-panel')) && (await h.deepHas('.wb-history-banner')));
    return file;
  };
  const restoreWhole = async () => {
    await dismissToasts();
    // 刚有人改过、列表还没重读时，控制器会不写：等列表列到最新再点。
    const head = await currentVersion();
    await until('列表列到最新', () => evaluate(view(), `codaBoard.versions.store.getState().versions[0]?.n >= ${head}`));
    await h.clickDeep('.wb-history-banner button', '恢复此版本');
    await h.clickDeep('[role="dialog"] button, [role="alertdialog"] button', /^恢复$/);
  };
  const lastRestore = async () => {
    await until('模块回了一次恢复', () => h.net.restoreLog.length > 0);
    return h.net.restoreLog.at(-1);
  };
  const retire = (...threads) => Promise.all(threads.map((one) => h.comments.setResolved(fileId, one.id, true)));

  await step('restore-before', '回到这条之前（真实的模块）：助手真写过才有这一项，多轮用最近一轮，点了预览的正是模块给的 before，「之后还有」的次数等于实际发生的改动；恢复流程不变', async () => {
    await dismissToasts();
    const thread = await newThread('助手真写过的这条', { send: true });
    const unsent = await newThread('还没交给助手');
    const round1 = `${thread.id}#1`;
    const fresh = (await itemRows()).find((one) => one.item === round1);
    if (!fresh || fresh.before !== null) throw new Error(`助手还没写时模块给的 before 应是 null：${JSON.stringify(fresh)}`);
    await openCard(unsent.id);
    const noneUnsent = await cardMenu();
    await openCard(thread.id);
    const noneUnwritten = await cardMenu();
    if (noneUnsent.includes('回到这条之前') || noneUnwritten.includes('回到这条之前')) throw new Error(`助手没写过不该有这一项：${noneUnsent.join('、')} / ${noneUnwritten.join('、')}`);
    // 助手真写两次（中间人改了一次）。
    const v0 = await currentVersion();
    await assistantWrite(round1, 'e4', { text: '助手第一次改的' });
    await personWrite('e5', { text: '人在中间改的' });
    await assistantWrite(round1, 'e4', { text: '助手第二次改的' });
    const real = (await itemRows()).find((one) => one.item === round1);
    if (real.before !== v0 || real.before === null) throw new Error(`模块给的 before 应是第一次写入之前的版本 ${v0}：${JSON.stringify(real)}`);
    const menuShot = await goBefore(thread.id, '5-restore-before-menu');
    const text = await banner();
    if (!text.includes(`正在预览版本 ${v0}`)) throw new Error(`预览的不是 before ${v0}：${text}`);
    const shown = await until('预览里写着「之后还有」', async () => laterOnScreen());
    const expected = '之后还有：助手 2 次改动、你 1 次改动';
    if (shown !== expected || laterLine(await allVersions(), v0) !== expected) throw new Error(`「之后还有」不对：界面「${shown}」，实际发生的改动是助手 2 次、你 1 次，模块列表算出「${laterLine(await allVersions(), v0)}」`);
    if (await h.deepHas('[data-comment-card]')) throw new Error('预览时批注卡片还开着');
    const previewShot = await shot('5-restore-before-preview');
    // 恢复流程不变：确认框原样，取消后版本没变。
    const head = await currentVersion();
    await h.clickDeep('.wb-history-banner button', '恢复此版本');
    const dialog = await until('确认框出现', async () => (await deepText('[role="dialog"], [role="alertdialog"]')) || null);
    if (!dialog.includes(`恢复版本 ${v0}？`) || !dialog.includes('整块白板将恢复到此版本。所有人都能看到改动，当前版本保留在历史中。')) throw new Error(`确认框的文字变了：${dialog}`);
    await h.clickDeep('[role="dialog"] button, [role="alertdialog"] button', '取消');
    await until('确认框收起', async () => !(await deepText('[role="dialog"], [role="alertdialog"]')));
    if ((await currentVersion()) !== head) throw new Error('取消之后版本变了');
    await h.clickDeep('.wb-history-banner button', '返回当前版本');
    await h.closeHistoryPanel();
    // 多轮：助手报完成、人追问、再交出——新一轮助手还没写（before 为 null），不显示；写了之后用新一轮的 before。
    await h.tool('reply', { file: FILE, thread: round1, text: '做完了', result: 'done' });
    await h.comments.reply(fileId, thread.id, '再改一下');
    await h.comments.send(fileId, thread.id, { session: h.SESSION });
    const round2 = `${thread.id}#2`;
    const second = (await itemRows()).find((one) => one.item === round2);
    if (!second || second.before !== null) throw new Error(`第二轮助手还没写时 before 应是 null：${JSON.stringify(second)}`);
    await openCard(thread.id);
    const noneRound2 = await cardMenu();
    if (noneRound2.includes('回到这条之前')) throw new Error('最近一轮 before 为 null，却退回第一轮的版本显示了这一项');
    const v1 = await currentVersion();
    await assistantWrite(round2, 'e4', { text: '助手第三次改的' });
    const again = (await itemRows()).find((one) => one.item === round2);
    if (again.before !== v1 || v1 <= v0) throw new Error(`第二轮的 before 应是 ${v1}（比第一轮的 ${v0} 新）：${JSON.stringify(again)}`);
    await goBefore(thread.id);
    if (!(await banner()).includes(`正在预览版本 ${v1}`)) throw new Error(`多轮应预览最近一轮的 ${v1}：${await banner()}`);
    const laterTwo = await until('之后还有', async () => laterOnScreen());
    if (laterTwo !== '之后还有：助手 1 次改动') throw new Error(`第二轮之后只有助手 1 次改动：${laterTwo}`);
    await h.clickDeep('.wb-history-banner button', '返回当前版本');
    await h.closeHistoryPanel();
    await retire(thread, unsent);
    return `助手没写时 before 为 null、没有这一项；助手真写（助手 2 次夹人 1 次）后模块给 before=${v0}，菜单有这一项，预览版本 ${v0}，横幅「${shown}」；确认框原样、取消后版本没变；多轮：新一轮没写时没有这一项，写了之后预览最近一轮的 ${v1}，横幅「${laterTwo}」；截图 ${menuShot}、${previewShot}`;
  });

  await step('restore-before-repeat', '回到这条之前（真实的模块）连做 10 次：卡片开着时助手才写，这一项靠视图收到的白板变化出现，不靠定时器', async () => {
    const waits = [];
    for (let n = 0; n < 10; n++) {
      const thread = await newThread(`重复 ${n}`, { send: true });
      await openCard(thread.id);
      await h.key('Escape', 'Escape', 27).catch(() => {});
      await openCard(thread.id);
      await assistantWrite(`${thread.id}#1`, 'e4', { text: `重复写 ${n}` });
      const wrote = Date.now();
      await waitItem(`第 ${n + 1} 次：菜单里有「回到这条之前」`);
      waits.push(Date.now() - wrote);
      await h.key('Escape', 'Escape', 27);
      await retire(thread);
    }
    waits.sort((a, b) => a - b);
    if (waits.at(-1) > 5000) throw new Error(`有一次等了 ${waits.at(-1)} 毫秒：${waits.join('、')}`);
    return `10/10 次出现；助手写完到菜单里有这一项（含点开菜单的时间）：最短 ${waits[0]}、中位 ${waits[5]}、最长 ${waits.at(-1)} 毫秒`;
  });

  await step('restore-skipped-locked', '恢复时有锁着的元素（真实的模块）：真锁一个、真恢复，模块真回 skippedLocked，界面提示的个数一致、没锁的恢复了、锁着的没动；之后只剩锁差异时说「没有恢复」', async () => {
    const [locked, free] = ['e4', 'e5'];
    const original = { [locked]: (await h.moduleDoc(`elements/${locked}`)).text, [free]: (await h.moduleDoc(`elements/${free}`)).text };
    const thread = await newThread('要退回的这一条', { send: true });
    const item = `${thread.id}#1`;
    await assistantWrite(item, locked, { text: '锁着的这个被助手改了' });
    await assistantWrite(item, free, { text: '没锁的这个被助手改了' });
    await assistantWrite(item, locked, { locked: true }); // 纯粹的加锁
    h.net.restoreLog.length = 0;
    try {
      await goBefore(thread.id);
      await restoreWhole();
      const partial = await until('提示出现', async () => { const now = await toastText(); return now.includes('锁着') && now; });
      const first = await lastRestore();
      const skipped = first.body.skippedLocked;
      if (first.status !== 200 || !Number.isInteger(first.body.version) || JSON.stringify(skipped) !== JSON.stringify([locked])) throw new Error(`模块的回答不是「恢复了、跳过了锁着的」：${JSON.stringify(first)}`);
      if (!partial.includes(`有 ${skipped.length} 样锁着，没有恢复`) || !partial.includes('已回到这一版')) throw new Error(`提示和模块回的个数对不上：${partial}`);
      const partialShot = await shotOf(h, '5-restore-skipped-locked'); // 提示条在画面里，不先收掉
      const nowFree = await h.moduleDoc(`elements/${free}`);
      const nowLocked = await h.moduleDoc(`elements/${locked}`);
      if (nowFree.text !== original[free]) throw new Error(`没锁的没恢复：${nowFree.text}`);
      if (nowLocked.text !== '锁着的这个被助手改了' || nowLocked.locked !== true) throw new Error(`锁着的动了：${JSON.stringify(nowLocked)}`);
      await dismissToasts();
      // 现在和那个版本只剩锁着的元素有差别：模块回 version:null 加 skippedLocked，界面说没有恢复，不说已恢复。
      await goBefore(thread.id);
      await restoreWhole();
      const none = await until('提示出现', async () => { const now = await toastText(); return now.includes('没有恢复') && now; });
      const second = await lastRestore();
      if (second.body.version !== null || second.body.changed.length !== 0 || JSON.stringify(second.body.skippedLocked) !== JSON.stringify([locked])) throw new Error(`只剩锁差异时模块该回 version:null 加 skippedLocked：${JSON.stringify(second)}`);
      if (none.includes('已回到') || !none.includes('差别只剩 1 样锁着的')) throw new Error(`只剩锁差异时的提示不对：${none}`);
      const onlyShot = await shotOf(h, '5-restore-only-locked');
      await h.closeHistoryPanel().catch(() => {});
      // 没有锁着的：回答里没有 skippedLocked 这个键，提示和以前一样；再恢复一次已经一致。
      await assistantWrite(undefined, locked, { locked: false });
      await assistantWrite(undefined, locked, { text: original[locked] });
      const plain = await newThread('没有锁的那条', { send: true });
      await assistantWrite(`${plain.id}#1`, free, { text: '又被助手改了' });
      await dismissToasts();
      await goBefore(plain.id);
      await restoreWhole();
      const done = await until('提示出现', async () => { const now = await toastText(); return now.includes('已回到') && now; });
      const third = await lastRestore();
      if ('skippedLocked' in third.body || !Number.isInteger(third.body.version) || done.includes('锁着')) throw new Error(`没有锁时回答和提示应和以前一样：${JSON.stringify(third)} ${done}`);
      await dismissToasts();
      await goBefore(plain.id);
      await restoreWhole();
      const same = await until('提示出现', async () => { const now = await toastText(); return now.includes('一样') && now; });
      const fourth = await lastRestore();
      if ('skippedLocked' in fourth.body || fourth.body.version !== null || !same.includes('白板已经和这一版一样')) throw new Error(`已经一致时：${JSON.stringify(fourth)} ${same}`);
      await dismissToasts();
      await h.closeHistoryPanel().catch(() => {});
      await retire(thread, plain);
      return `真锁 ${locked}、助手还改了 ${free}：恢复回了 {version:${first.body.version}, skippedLocked:${JSON.stringify(skipped)}}，提示「${partial.replace(/\s+/g, ' ')}」，${free} 恢复了、${locked} 没动；再恢复只剩锁差异：{version:null, skippedLocked:${JSON.stringify(second.body.skippedLocked)}}，提示「${none.replace(/\s+/g, ' ')}」；没有锁时没有 skippedLocked 这个键、提示照旧，再恢复一次提示「已经和这一版一样」；截图 ${partialShot}、${onlyShot}`;
    } finally {
      h.net.restoreLog.length = 0;
    }
  });

  await step('restore-before-reset', '断线重连后（只靠快照补回写入）：已经开着的卡片也出现「回到这条之前」，不用再编辑或重开卡片', async () => {
    const thread = await newThread('断线期间助手写的', { send: true });
    await openCard(thread.id);
    const before = (await h.evaluate(view(), '({ ...__codaArtifacts.sync })'));
    // 断开事件流、挡住重连，助手写；放开后纪元对不上，模块发 reset，视图只能靠请求重取的快照补上这次写入。
    h.net.blocked = true;
    h.net.drop();
    await sleep(300);
    await assistantWrite(`${thread.id}#1`, 'e4', { text: '断线期间助手写的' });
    h.net.otherEpoch = 'once';
    h.net.blocked = false;
    await until('视图收到 reset、取了快照', async () => { const now = await h.evaluate(view(), '({ ...__codaArtifacts.sync })'); return now.resets > before.resets && now.snapshots > before.snapshots; }, 20_000);
    const list = await waitItem('开着的卡片里出现「回到这条之前」');
    await h.key('Escape', 'Escape', 27);
    await retire(thread);
    return `重连走 reset（reset ${before.resets} 之后更多），卡片没重开，菜单里有：${list.join('、')}`;
  });

  const askRows = () => evaluate(view(), `[...document.querySelectorAll('[data-wb-region="ask-status"] li')].map((li) => li.innerText.replace(/\\s+/g, ' '))`);
  /** 把线程一次交出，等请求列表里有「N 条批注」那一行。 */
  const bulkSend = async (threads) => {
    await commentMenu('显示全部批注');
    await until('列表打开', panelOpen);
    await until(`按钮写着（${threads.length}）`, async () => (await evaluate(view(), `${DEEP}('[data-comments-send-all]')[0]?.innerText ?? ''`)).includes(`（${threads.length}）`));
    await h.mouseClick(await h.deepCenter('[data-comments-send-all]'));
    await until(`有「${threads.length} 条批注」一行`, async () => (await askRows()).some((row) => row.startsWith(`${threads.length} 条批注`)));
    await h.mouseClick(await h.center('.ca-chrome [data-id="close-block"]')); // 列表停在外框的一块里
  };
  const tellDone = (thread, result) => h.tool('reply', { file: FILE, thread: `${thread.id}#1`, text: `结果 ${result}`, result });

  await step('send-all-row-outcome', '一次交出多条合成的那一行：成员都结束（处理完、没处理成、被删、撤回）后收尾淡出，写明几条没处理成', async () => {
    await closeAllCards().catch(() => {});
    await retire(...(await h.comments.list(fileId)).threads.filter((one) => one.status === 'open'));
    const rowOf = async (text) => (await askRows()).find((row) => row.startsWith(text));
    // a. 3 条：一条处理完、一条报没做成、一条被删。
    const three = [];
    for (const elem of ['e1', 'e3', 'e4']) three.push(await newThreadOn(elem, '收尾 a'));
    await until('图钉', () => h.deepHas(`[data-comment-pin="${three[2].id}"]`));
    await bulkSend(three);
    await tellDone(three[0], 'done');
    await tellDone(three[1], 'failed');
    const stillWaiting = await rowOf('3 条批注');
    if (!stillWaiting?.includes('已发送')) throw new Error(`还有一条没结束，这一行不该收尾：${stillWaiting}`);
    await h.comments.remove(fileId, three[2].id);
    const ended = await until('这一行写明几条没处理成', async () => { const row = await rowOf('3 条批注'); return row?.includes('已处理，其中 1 条没处理成') && row; }, 8000);
    const shotFile = await shot('2-send-all-row-outcome');
    await until('这一行淡出了', async () => !(await rowOf('3 条批注')), 8000);
    // b. 2 条：一条成功一条失败，不能整行写「已完成」。
    const two = [await newThreadOn('e1', '收尾 b'), await newThreadOn('e3', '收尾 b')];
    await until('图钉', () => h.deepHas(`[data-comment-pin="${two[1].id}"]`));
    await bulkSend(two);
    await tellDone(two[0], 'done');
    await tellDone(two[1], 'failed');
    const partial = await until('这一行写明 1 条没处理成', async () => { const row = await rowOf('2 条批注'); return row?.includes('已处理，其中 1 条没处理成') && row; }, 8000);
    if (partial.includes('已完成')) throw new Error(`部分失败却写「已完成」：${partial}`);
    await until('淡出', async () => !(await rowOf('2 条批注')), 8000);
    // c. 都处理完：就是「已处理」。
    const ok = [await newThreadOn('e1', '收尾 c'), await newThreadOn('e3', '收尾 c')];
    await until('图钉', () => h.deepHas(`[data-comment-pin="${ok[1].id}"]`));
    await bulkSend(ok);
    await tellDone(ok[0], 'done');
    await tellDone(ok[1], 'done');
    const clean = await until('这一行写「已处理」', async () => { const row = await rowOf('2 条批注'); return row?.includes('已处理') && !row.includes('没处理成') && row; }, 8000);
    await until('淡出', async () => !(await rowOf('2 条批注')), 8000);
    await retire(...three.slice(0, 2), ...two, ...ok);
    return `3 条（处理完、没做成、被删）→「${ended}」，之后淡出；2 条一成一败→「${partial}」；2 条都处理完→「${clean}」；截图 ${shotFile}`;
  });

  /** 列表开着、按钮写着（n），返回点击发送的函数（点完收起列表）。 */
  const openAndArm = async (n) => {
    await commentMenu('显示全部批注');
    await until('列表打开', panelOpen);
    await until(`按钮写着（${n}）`, async () => (await evaluate(view(), `${DEEP}('[data-comments-send-all]')[0]?.innerText ?? ''`)).includes(`（${n}）`));
  };
  const clickSend = async () => {
    await h.mouseClick(await h.deepCenter('[data-comments-send-all]'));
    await h.mouseClick(await h.center('.ca-chrome [data-id="close-block"]')); // 列表停在外框的一块里
  };

  await step('send-all-row-actual-none', '点的时候是 1 条，投递期间这条被删、模块实际一条没交出：请求列表里不留这一行', async () => {
    await closeAllCards().catch(() => {});
    await retire(...(await h.comments.list(fileId)).threads.filter((one) => one.status === 'open'));
    const only = await newThreadOn('e1', '实际交出零条');
    await until('图钉', () => h.deepHas(`[data-comment-pin="${only.id}"]`));
    await openAndArm(1);
    let release;
    h.setTell(new Promise((resolve) => { release = () => resolve({ told: true }); }));
    const tells = h.told.length;
    await clickSend();
    await until('知会发出、回执扣着', () => h.told.length === tells + 1);
    const during = (await askRows()).filter((row) => row.includes('实际交出零条'));
    await h.comments.remove(fileId, only.id); // 投递期间删掉这唯一一条
    h.setTell({ told: true });
    release();
    await sleep(1500);
    const rows = await askRows();
    if (rows.some((row) => row.includes('实际交出零条') || row.startsWith('1 条批注'))) throw new Error(`模块实际没交出，列表里却留着一行：${rows.join(' / ')}`);
    return `发送中有 ${during.length} 行（「${during[0] ?? ''}」），回执回来后模块没交出，这一行撤掉了；列表现在：${rows.join(' / ') || '空'}`;
  });

  await step('send-all-row-actual-more', '点的时候是 1 条，预检放行前又来一条：模块实际交了 2 条，这一行跟着两条，两条都结束才收尾', async () => {
    await closeAllCards().catch(() => {});
    await retire(...(await h.comments.list(fileId)).threads.filter((one) => one.status === 'open'));
    const first = await newThreadOn('e1', '实际交出多一条');
    await until('图钉', () => h.deepHas(`[data-comment-pin="${first.id}"]`));
    await openAndArm(1);
    const rowOf = async (text) => (await askRows()).find((row) => row.startsWith(text));
    h.net.holdQueue = true;
    await clickSend();
    await until('预检的读取扣住了', () => h.net.heldQueue.length > 0);
    const second = await newThreadOn('e3', '实际交出多一条');
    await sleep(400);
    const tells = h.told.length;
    h.net.releaseQueue();
    await until('这一行写成「2 条批注」', async () => rowOf('2 条批注'), 8000).catch(async (error) => { throw new Error(`${error.message}：列表 ${(await askRows()).join(' / ')}`); });
    if (h.told.length !== tells + 1 || !/共 2 条/.test(h.told.at(-1).text)) throw new Error(`应一次交出 2 条：${h.told.at(-1)?.text.split('\n').slice(0, 3).join(' / ')}`);
    await tellDone(first, 'done');
    await sleep(1200);
    const waiting = await rowOf('2 条批注');
    if (!waiting?.includes('已发送')) throw new Error(`只有一条报完，这一行不该收尾：${waiting ?? '没有这一行'}`);
    await tellDone(second, 'done');
    const ended = await until('两条都报完，这一行写「已处理」', async () => { const row = await rowOf('2 条批注'); return row?.includes('已处理') && row; }, 8000);
    await until('淡出', async () => !(await rowOf('2 条批注')), 8000);
    await retire(first, second);
    return `预检放行前又来一条：列表上是「${waiting}」，一次交出 2 条；报完一条还是「已发送」，两条都报完「${ended}」后淡出`;
  });

  await step('send-all-row-late-round', '助手按上一轮的编号迟到地再报一次：这一次交出的那一行不提前收尾，也不算进没处理成的；实际只交出一条时一样', async () => {
    await closeAllCards().catch(() => {});
    await retire(...(await h.comments.list(fileId)).threads.filter((one) => one.status === 'open'));
    const rowOf = async (text) => (await askRows()).find((row) => row.startsWith(text));
    const reportRound = (thread, round, result) => h.tool('reply', { file: FILE, thread: `${thread.id}#${round}`, text: `第 ${round} 轮 ${result}`, result });
    /** 交出过一轮、助手报完了、人又追问的一条：再交出就是第 2 轮。 */
    const followedUp = async (elem, text) => {
      const thread = await newThreadOn(elem, text);
      await h.comments.send(fileId, thread.id, { session: h.SESSION });
      await reportRound(thread, 1, 'done');
      await h.comments.reply(fileId, thread.id, '再改一下');
      return thread;
    };
    // a. 追问的一条（第 2 轮）和一条新的一起交出；助手先迟到地又报一次第 1 轮，再报完新的那条。
    const pair = [await followedUp('e1', '迟到 a'), await newThreadOn('e3', '迟到 a')];
    await until('图钉', () => h.deepHas(`[data-comment-pin="${pair[1].id}"]`));
    await bulkSend(pair);
    await reportRound(pair[0], 1, 'failed');
    await reportRound(pair[1], 1, 'done');
    await sleep(1200);
    const status = (await h.comments.thread(fileId, pair[0].id)).agent?.status;
    if (status !== 'replied') throw new Error(`前提不成立：迟到的回报应让线程写成已回复，实际 ${status}`);
    const waiting = await rowOf('2 条批注');
    if (!waiting?.includes('已发送')) throw new Error(`追问的那一轮还没报，这一行不该收尾：${waiting ?? '没有这一行'}`);
    await reportRound(pair[0], 2, 'done');
    const ended = await until('这一轮报完，这一行写「已处理」', async () => { const row = await rowOf('2 条批注'); return row?.includes('已处理') && row; }, 8000);
    if (ended.includes('没处理成')) throw new Error(`上一轮的「没做成」算进了这一次：${ended}`);
    await until('淡出', async () => !(await rowOf('2 条批注')), 8000);
    // b. 只有追问的这一条：普通的一行，也只认这一轮。
    const only = await followedUp('e1', '迟到 b');
    await until('图钉', () => h.deepHas(`[data-comment-pin="${only.id}"]`));
    await openAndArm(1);
    await clickSend();
    await until('有这一行', async () => (await rowOf('迟到 b'))?.includes('已发送'));
    await reportRound(only, 1, 'done');
    await sleep(1200);
    const single = await rowOf('迟到 b');
    if (!single?.includes('已发送')) throw new Error(`只交出一条时，上一轮迟到的回报也不该让这一行收尾：${single ?? '没有这一行'}`);
    await reportRound(only, 2, 'done');
    const singleEnded = await until('这一轮报完，这一行收尾', async () => { const row = await rowOf('迟到 b'); return row?.includes('已完成') && row; }, 8000);
    await retire(...pair, only);
    return `两条：迟到的回报之后还是「${waiting}」，这一轮报完「${ended}」；一条：「${single}」→「${singleEnded}」`;
  });

  await step('restore-later-follows', '预览开着时又有新改动：横幅里的「之后还有」跟着更新，恢复前看到的是最新的', async () => {
    const thread = await newThread('预览时又有改动', { send: true });
    const item = `${thread.id}#1`;
    const v0 = await currentVersion();
    await assistantWrite(item, 'e4', { text: '第一次' });
    await goBefore(thread.id);
    const first = await until('「之后还有」', async () => laterOnScreen());
    if (first !== '之后还有：助手 1 次改动') throw new Error(`起点不对：${first}`);
    await assistantWrite(item, 'e4', { text: '第二次' });
    await personWrite('e5', { text: '人又改了' });
    await assistantWrite(item, 'e4', { text: '第三次' });
    const expected = laterLine(await allVersions(), v0);
    if (expected !== '之后还有：助手 3 次改动、你 1 次改动') throw new Error(`实际发生的改动算出「${expected}」`);
    const now = await until('横幅跟着更新', async () => (await laterOnScreen()) === expected && expected, 5000).catch(async (error) => { throw new Error(`${error.message}：横幅还是「${await laterOnScreen()}」，应为「${expected}」`); });
    await h.clickDeep('.wb-history-banner button', '返回当前版本');
    await h.closeHistoryPanel();
    await retire(thread);
    return `预览版本 ${v0} 时横幅「${first}」，别处又写 3 次后更新为「${now}」`;
  });

  // 以下两项用桩：真实模块造不出来（版本被清理、版本记录读不了）。
  await step('restore-missing-version-stub', '（桩）回到这条之前：模块给的 before 指向一个已不在记录里的版本——一行说明，不打开面板，不报错', async () => {
    const thread = await newThread('版本被清理的', { send: true });
    await assistantWrite(`${thread.id}#1`, 'e4', { text: '桩：写过' });
    h.net.itemsBefore = { [thread.id]: [{ round: 1, before: 987654, force: true }] };
    try {
      await openCard(thread.id);
      await waitItem();
      await dismissToasts();
      await h.clickDeep('[role="menuitem"]', '回到这条之前');
      await until('说明版本找不到', async () => (await toastText()).includes('找不到这条批注之前的版本'));
      if (await h.deepHas('.wb-history-panel')) throw new Error('版本找不到却打开了面板');
      await dismissToasts();
      await retire(thread);
      return '一行说明「找不到这条批注之前的版本」，没有打开面板';
    } finally {
      h.net.itemsBefore = null;
    }
  });

  await step('restore-version-unreadable-stub', '（桩）回到这条之前：这一版暂时读不了（连不上模块）——说暂时读不到，不说它没了，不打开面板；能读之后再点就打开', async () => {
    const thread = await newThread('暂时读不了的', { send: true });
    await assistantWrite(`${thread.id}#1`, 'e4', { text: '桩：暂时读不了' });
    h.net.versionFail = true;
    try {
      await openCard(thread.id);
      await waitItem();
      await dismissToasts();
      await h.clickDeep('[role="menuitem"]', '回到这条之前');
      await until('说明暂时读不到', async () => (await toastText()).includes('暂时读不到这条批注之前的版本'));
      if ((await toastText()).includes('不在历史记录里')) throw new Error(`读不了却说版本没了：${await toastText()}`);
      if (await h.deepHas('.wb-history-panel')) throw new Error('读不了却打开了面板');
      await dismissToasts();
    } finally {
      h.net.versionFail = false;
    }
    await goBefore(thread.id);
    await until('预览打开', async () => (await banner()).length > 0);
    await h.clickDeep('.wb-history-banner button', '返回当前版本');
    await h.closeHistoryPanel();
    await retire(thread);
    return '读不了时一行「暂时读不到这条批注之前的版本，请稍后再试一次」，没有打开面板；能读之后再点，预览打开';
  });

  await step('restore-items-failed-stub', '（桩）回到这条之前：模块读不了版本记录（/items 回 log_failed）——这一项不出现，也不弹错误', async () => {
    const thread = await newThread('记录读不了的', { send: true });
    await assistantWrite(`${thread.id}#1`, 'e4', { text: '桩：读不了' });
    h.net.itemsFail = true;
    try {
      await dismissToasts();
      await openCard(thread.id);
      const list = await cardMenu();
      const toasts = await toastText();
      if (list.includes('回到这条之前') || /读不了|log_failed|失败|错误/.test(toasts)) throw new Error(`记录读不了时：菜单 ${list.join('、')}，提示 ${toasts}`);
      await retire(thread);
      return `菜单里没有这一项（${list.join('、')}），没有提示`;
    } finally {
      h.net.itemsFail = false;
    }
  });
}
