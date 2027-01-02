// 白板上对几个字、对表格的一格说一句：底色、站在元素旁边的标记、卡片上「原来说的是」、查找的命中、各个起头的入口。
// 由 harness.mjs 调用；`h` 见那边的 harness()。
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { makeAnchor, saying } from '../plugin/lib/text/anchor.mjs';
import { encodeCommentAnchor, partText } from '../plugin/lib/oa/board-core.mjs';
import { POP, toolHands } from './board-hands.mjs';
import { boardPages } from './harness-look.mjs';
import { clear, foot, strip } from './words-page.mjs';

export const WORDS_CHECKS = ['words-tint', 'words-typing', 'words-rewritten', 'words-crowd', 'words-find', 'words-say', 'words-meanwhile', 'words-offline', 'words-edit', 'words-edit-link', 'words-link', 'words-cell', 'words-drag', ...(process.argv.includes('--ios') ? ['words-press'] : [])];

const BOARD = 'words.board.json';
const NOTE = '发版计划\n我们**下周三**发版，清单还差两项\n见 [清单](https://example.com/list)';
const ITEMS = [
  { type: 'note', id: 'n1', x: 0, y: 0, w: 260, h: 180, color: 'yellow', text: NOTE, tilt: 0 },
  {
    type: 'table', id: 'b1', x: 360, y: 0, w: 320, h: 150, color: 'blue', head: true,
    cols: { c1: { at: 1 }, c2: { at: 2 } },
    rows: { r1: { at: 1, c1: '月份', c2: '收入' }, r2: { at: 2, c1: '三月', c2: '12 万' }, r3: { at: 3, c1: '四月', c2: '15 万' } },
  },
];

/** 直接经模块建批注时照编辑器起的标题写，卡片头和真界面一样。 */
const CELL_NAMES = { 'rows/r2/c2': '三月 · 收入', 'rows/r3/c1': '第 3 行 · 月份' };

const must = (ok, what, seen) => {
  if (!ok) throw new Error(`${what}${seen === undefined ? '' : `：${JSON.stringify(seen)}`}`);
};

export async function wordsChecks(h) {
  const { until, sleep, cdp, IOS } = h;
  const { shot, size, ownSize, settled, go } = boardPages(h);
  const ui = toolHands(h);
  const { ev } = ui;
  const own = IOS ? [390, 760] : [1200, 760];
  const kind = IOS ? '手机' : '电脑';
  const MOD = process.platform === 'darwin' ? 4 : 2;

  let fileId = null;
  /** 每一步从头来过：同一块板写回开头的样子，批注删光。 */
  const fresh = async () => {
    await size(own);
    if (fileId === null) {
      await writeFile(join(h.WORKSPACE, BOARD), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '几个字', items: ITEMS }, null, 2));
      await go(BOARD);
      fileId = (await h.buffer.open({ session: h.SESSION, path: BOARD })).id;
    }
    for (let i = 0; i < 4; i += 1) await ui.escape();
    // 上一步没过时标记可能还收着。
    if (await ev(`Boolean(document.querySelector('.ca-chrome [data-id="marks"][aria-pressed="true"]'))`)) await click('.ca-chrome [data-id="marks"]');
    for (const thread of (await h.comments.list(fileId)).threads) await h.comments.remove(fileId, thread.id);
    await h.buffer.write(fileId, ITEMS.map(({ id, type, ...data }) => ({ op: 'set', path: `elements/${id}`, data: { type, ...data } })), { actor: 'agent', session: h.SESSION });
    await until('没有批注了', async () => !(await h.deepHas('[data-comment-pin]')));
    await h.key('0', 'Digit0', 48, MOD);
    await settled();
  };
  /** 经模块在几个字（`words`）或一格上留一条，像别处说的那样。 */
  const note = async (id, part, words, text = '看看') => {
    const element = ITEMS.find((one) => one.id === id);
    const whole = partText(element, part);
    const at = words === null ? -1 : whole.indexOf(words);
    const made = await h.comments.create(fileId, {
      anchor: encodeCommentAnchor({ kind: 'item', id, fx: 1, fy: 0 }),
      label: `${CELL_NAMES[part] ? `表格的「${CELL_NAMES[part]}」` : '便签「发版计划…」'}${words === null ? '' : `里的「${words}」`}`,
      location: { ids: [id], part, ...(words === null ? {} : { text: saying(makeAnchor(whole, at, at + words.length), words) }) },
      text,
    });
    await until('标记出来了', () => pin(made.id));
    return made.id;
  };
  const step = (id, label, run) => h.step(id, label, async () => {
    try {
      await fresh();
      return await run();
    } catch (error) {
      await shot(`没过-${id}-${kind}`);
      throw error;
    } finally {
      for (let i = 0; i < 3; i += 1) await ui.escape().catch(() => {});
      await ownSize();
    }
  });
  /** 画出来的底色：每一段是哪个元素、哪一格、什么字、哪一种。 */
  const tinted = () => ev(`[...document.querySelectorAll('#root .wb-surface .wb-said')].map((node) => ({
    id: node.closest('[data-wb-id]').getAttribute('data-wb-id'), text: node.textContent, kind: node.dataset.kind,
    top: node.getBoundingClientRect().top, bottom: node.getBoundingClientRect().bottom,
  }))`);
  // 批注的标记和卡片画在影子根里。
  const box = (selector) => ev(`(() => { const node = ${h.DEEP}(${JSON.stringify(selector)})[0]; if (!node?.checkVisibility({ visibilityProperty: true })) return null; const r = node.getBoundingClientRect(); return r.width ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null; })()`);
  const pin = (thread) => box(`[data-comment-pin="${thread}"]`);
  const element = (id) => box(`#root .wb-surface [data-wb-id="${id}"]`);
  const frames = () => ev('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))');
  /** 标记在元素边框外，和那一行齐。 */
  const beside = async (thread, id, row, what) => {
    await frames();
    const [mark, it] = [await pin(thread), await element(id)];
    must(mark && it, `${what}：标记或元素没画出来`, { mark, it });
    const middle = (mark.top + mark.bottom) / 2;
    must(mark.left >= it.right - 0.5 || mark.right <= it.left + 0.5, `${what}：标记压在元素上`, { mark, it });
    must(middle >= row.top - 4 && middle <= row.bottom + 4, `${what}：标记没和那一行齐`, { mark, row });
  };

  await step('words-tint', '几个字亮底色、一格整格亮；标记在元素右边框外和那一行齐；开着的那条加深；收起标记就都不画', async () => {
    const first = await note('n1', 'text', '下周三');
    const second = await note('n1', 'text', '清单还差');
    const third = await note('b1', 'rows/r2/c2', '12');
    const fourth = await note('b1', 'rows/r3/c1', null);
    await frames();
    const seen = await tinted();
    must(JSON.stringify(seen.map((one) => [one.id, one.text, one.kind])) === JSON.stringify([['n1', '下周三', 'said'], ['n1', '清单还差', 'said'], ['b1', '12', 'said']]), '底色不对', seen);
    const whole = await ev(`[...document.querySelectorAll('#root td[data-wb-said]')].map((node) => [node.dataset.wbRow, node.dataset.wbCol, node.dataset.wbSaid])`);
    must(JSON.stringify(whole) === JSON.stringify([['r3', 'c1', 'said']]), '整格的底色不对', whole);
    await beside(first, 'n1', seen[0], '便签第一处');
    await beside(second, 'n1', seen[1], '便签第二处');
    await beside(third, 'b1', seen[2], '格子里的字');
    await beside(fourth, 'b1', await box('#root td[data-wb-row="r3"][data-wb-col="c1"]'), '整格');
    await shot(`words-tint-${kind}`);
    await h.mouseClick(await h.deepCenter(`[data-comment-pin="${first}"]`));
    await until('开着的那条加深', async () => (await tinted()).some((one) => one.text === '下周三' && one.kind === 'open'));
    for (let i = 0; i < 2; i += 1) await ui.escape();
    await click('.ca-chrome [data-id="marks"]');
    await until('收起标记后底色和标记都没了', async () => (await tinted()).length === 0 && (await ev("document.querySelectorAll('#root td[data-wb-said]').length")) === 0 && !(await pin(first)));
    await click('.ca-chrome [data-id="marks"]');
    await until('放出来又都在', async () => (await tinted()).length === 3 && Boolean(await pin(first)));
    return `3 处字、1 个整格；截图 words-tint-${kind}`;
  });

  async function click(selector) {
    await h.mouseClick(await until(`${selector} 点得到`, () => box(selector).then((r) => r && { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 })));
  }

  await step('words-typing', '进入打字，引着的字在编辑面上照样亮，在前面打字范围跟着走', async () => {
    const first = await note('n1', 'text', '下周三');
    await h.mouseClick(await h.center('#root .wb-surface [data-wb-id="n1"]'), 2);
    if (!(await ev("Boolean(document.querySelector('#root .wb-edit'))"))) await h.key('Enter', 'Enter', 13);
    const lit = () => ev("[...(CSS.highlights.get('wb-said') ?? [])].map(String)");
    await until('编辑面上亮着', async () => JSON.stringify(await lit()) === JSON.stringify(['下周三']));
    await ev(`(() => { const root = document.querySelector('#root .wb-edit'), walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); getSelection().collapse(walker.nextNode(), 0); })()`);
    await cdp.send('Input.insertText', { text: '新' }, h.viewInput());
    await until('打字后还是那三个字', async () => JSON.stringify(await lit()) === JSON.stringify(['下周三']));
    await frames();
    const row = await ev("(() => { const r = [...CSS.highlights.get('wb-said')][0].getClientRects()[0]; return { top: r.top, bottom: r.bottom }; })()");
    await beside(first, 'n1', row, '打字中');
    await shot(`words-typing-${kind}`);
    return '编辑面上的底色和标记跟着走';
  });

  await step('words-rewritten', '那几个字被改写后照样指着，卡片上写原来说的是什么；删掉了另说一句，标记退到整样上', async () => {
    const first = await note('n1', 'text', '下周三');
    const write = (text) => h.buffer.write(fileId, [{ op: 'update', path: 'elements/n1', patch: { text } }], { actor: 'agent', session: h.SESSION });
    const line = () => ev(`${h.DEEP}('[data-comment-said]')[0]?.textContent ?? null`);
    const head = () => ev(`${h.DEEP}('[data-comment-card] .cds-talk-where')[0]?.textContent ?? null`);
    const tip = () => ev(`${h.DEEP}('[data-comment-pin="${first}"]')[0]?.getAttribute('title') ?? null`);
    await write(NOTE.replace('下周三', '尽快'));
    await until('底色跟到新字上', async () => (await tinted()).some((one) => one.text === '尽快'));
    await h.mouseClick(await h.deepCenter(`[data-comment-pin="${first}"]`));
    await until('卡片上写着原话', async () => (await line()) === '原来说的是「下周三」');
    await until('标题和标记上写现在的字', async () => (await head()) === '便签「发版计划…」里的「尽快」' && (await tip()) === '便签「发版计划…」里的「尽快」');
    const cut = await ev(`(() => { const where = ${h.DEEP}('.cds-talk-where')[0]; return Math.max(where.scrollWidth - where.clientWidth, where.scrollHeight - where.clientHeight); })()`);
    must(cut <= 0, '卡片标题里引的那几个字被截掉了', cut);
    await shot(`words-rewritten-${kind}`);
    // 删掉那一行。整条换成别的话算改写，会跟过去；卡片在账到之前也可能先写「改掉了」，所以先等账上记稳。
    await write(NOTE.replace('我们**下周三**发版，清单还差两项\n', ''));
    await until('账上记成改掉了', async () => (await h.comments.list(fileId)).threads[0].location.text.lost === true);
    // 字没了：标题回到存下的那句，当初那几个字只在标题里出现。
    await until('卡片上说这几个字改掉了', async () => (await line()) === '这几个字已经改掉了' && (await head()) === '便签「发版计划…」里的「下周三」').catch(async (error) => {
      throw new Error(`${error.message}：卡片上 ${JSON.stringify(await line())}，账上 ${JSON.stringify((await h.comments.list(fileId)).threads.map((one) => one.location.text))}`);
    });
    must((await tinted()).length === 0, '字没了还亮着', await tinted());
    await shot(`words-gone-${kind}`);
    return '改写、删掉两种话都对';
  });

  await step('words-crowd', '缩到 40%：同一样东西上挨得近的标记叠成一摞，一颗也不少', async () => {
    const marks = [await note('n1', 'text', '发版计划'), await note('n1', 'text', '下周三'), await note('n1', 'text', '见')];
    // 按着 ⌘ 滚轮缩：按键只有 50%、25% 两档。
    const zoom = async () => Number(/scale\(([\d.]+)\)/.exec(await settled())?.[1]);
    const middle = await h.center('#root .wb-surface [data-wb-id="n1"]');
    for (let i = 0; i < 12 && (await zoom()) > 0.41; i += 1) {
      const factor = Math.max(0.8, 0.4 / (await zoom()));
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...middle, deltaX: 0, deltaY: -Math.log(factor) * 100, modifiers: MOD }, h.viewInput());
      await sleep(200);
    }
    const at40 = await zoom();
    must(at40 > 0.37 && at40 < 0.43, '没缩到 40% 左右', at40);
    await settled();
    await frames();
    const at = await Promise.all(marks.map(pin));
    must(at.every(Boolean), '标记少了', at);
    must(at.every((one, i) => at.every((other, j) => i === j || Math.abs(one.left - other.left) >= 24 || Math.abs(one.top - other.top) >= 24)), '两颗叠得看不见', at);
    await shot(`words-crowd-${kind}`);
    // 「全部批注」的每一行也看得见说的是哪几个字。
    await h.hands.comments();
    await until('列表里三条', async () => (await ev(`${h.DEEP}('[data-comments-panel] .cds-talk-row-where').length`)) === 3);
    await frames();
    const clipped = await ev(`${h.DEEP}('[data-comments-panel] .cds-talk-row-where').filter((where) => where.scrollWidth > where.clientWidth || where.scrollHeight > where.clientHeight).map((where) => where.textContent)`);
    must(clipped.length === 0, '列表行里引的字被截掉了', clipped);
    const rows = () => ev(`${h.DEEP}('[data-comments-panel] .cds-talk-row-where').map((where) => where.textContent).sort()`);
    const stored = (await h.comments.list(fileId)).threads.map((one) => one.label).sort();
    must(JSON.stringify(await rows()) === JSON.stringify(stored), '字没动时列表写的应和存下的一样', [await rows(), stored]);
    await shot(`words-list-${kind}`);
    await h.buffer.write(fileId, [{ op: 'update', path: 'elements/n1', patch: { text: NOTE.replace('下周三', '尽快') } }], { actor: 'agent', session: h.SESSION });
    await until('开着的列表跟着写现在的字', async () => (await rows()).includes('便签「发版计划…」里的「尽快」'));
    await h.hands.comments();
    return `缩到 ${Math.round(at40 * 100)}%，三颗都看得见；列表行写全了说的是哪`;
  });

  /** 双击进打字（手机上双击没进就回车）。 */
  const typeIn = async (selector) => {
    await h.mouseClick(await h.center(selector), 2);
    if (!(await ev("Boolean(document.querySelector('#root .wb-edit'))"))) await h.key('Enter', 'Enter', 13);
    await until('进了打字', () => ev("Boolean(document.querySelector('#root .wb-edit'))"));
  };
  /** 在编辑面上选中这几个字。 */
  const pick = (words) => ev(`(() => {
    const walker = document.createTreeWalker(document.querySelector('#root .wb-edit'), NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const at = node.data.indexOf(${JSON.stringify(words)});
      if (at >= 0) { getSelection().setBaseAndExtent(node, at, node, at + ${words.length}); return true; }
    }
    return false;
  })()`);
  const sayButton = `${POP} [data-id="say"]`;
  /**
   * 按选中条上的「说一句」，同一下里看焦点在哪。用脚本按（`click()`）是为了在任何副作用跑之前就读：
   * iPhone 只认按下那一刻里给的焦点。
   */
  const pressSay = () => ev(`(() => {
    document.querySelector('${sayButton}').click();
    let at = document.activeElement;
    while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
    return { tag: at?.tagName ?? null, composer: Boolean(at?.closest('[data-cds="CommentComposer"]')) };
  })()`);
  const composer = `${h.DEEP}('[data-cds="CommentComposer"]')[0]`;
  /** 留话框上写着什么：卡片头上引着哪几个字，和框里的字。没开着是空的。 */
  const composing = () => ev(`(() => { const box = ${composer}; return box ? [box.closest('.ask')?.querySelector('.ask-head')?.innerText ?? '', box.innerText].join('\\n') : null; })()`);
  /** 在开着的留话框里写一句、回车发出去，回答新的那条。 */
  const send = async (words) => {
    const before = new Set((await h.comments.list(fileId)).threads.map((one) => one.id));
    await cdp.send('Input.insertText', { text: words }, h.viewInput());
    await h.key('Enter', 'Enter', 13);
    return until(`「${words}」发出去了`, async () => (await h.comments.list(fileId)).threads.find((one) => !before.has(one.id)));
  };
  /** 交出去的那条由小条说着，标记这时不画：点小条开气泡。 */
  const openSent = async (id) => {
    await until('留话框收了', async () => !(await composing()));
    await h.mouseClick(await h.deepCenter(`.ask-strip[data-thread="${id}"] .ask-say`));
    await until('气泡开了', () => h.deepHas('[data-comment-card] [data-comment-status]'));
  };
  /** 发完留话框自己收，那句话在小条上，气泡不自己开。 */
  const closeSent = async (words) => {
    await until('留话框收了', async () => !(await composing()));
    await until('小条说着那句话', () => ev(`${h.DEEP}('.ask-strip .ask-say').some((node) => node.textContent.includes(${JSON.stringify(words)}))`));
    must(!(await h.deepHas('[data-comment-card]')), '发完又自己开了气泡');
    for (let i = 0; i < 2; i += 1) await ui.escape();
  };
  const threadNow = async (id) => (await h.comments.list(fileId)).threads.find((one) => one.id === id);
  const cell = (row, col) => `#root td[data-wb-row="${row}"][data-wb-col="${col}"]`;
  const finger = (type, at) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] }, h.viewInput());
  const mouse = (type, at, more = {}) => cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...more }, h.viewInput());
  /** 右键；手机上长按。 */
  const menuAt = async (at) => {
    if (IOS) {
      await finger('touchStart', at);
      await sleep(700);
      await finger('touchEnd');
    } else {
      await mouse('mousePressed', at, { button: 'right', buttons: 2 });
      await mouse('mouseReleased', at, { button: 'right' });
    }
    await until('菜单开了', () => ui.has(ui.layer('menu')));
  };

  await step('words-say', '打字时选几个字，选中条上「说一句」：按下那一刻焦点就在留话框里，引着这几个字，发给助手', async () => {
    await typeIn('#root .wb-surface [data-wb-id="n1"]');
    await until('选中条上有「说一句」', async () => (await ui.popIds())?.split(' ').includes('say'));
    must(await pick('下周三'), '没选上');
    await frames();
    await shot(`words-say-选字-${kind}`);
    const focus = await pressSay();
    must(focus.composer && focus.tag === 'TEXTAREA', '按下那一刻焦点不在留话框里', focus);
    const context = await composing();
    must(context.includes('里的「下周三」'), '留话框上引的不对', context);
    const cut = await ev(`(() => { const line = ${composer}.closest('.ask').querySelector('.cds-places-what[data-quote] > span:last-child'); return line.scrollWidth - line.clientWidth; })()`);
    must(cut <= 0, '引的那几个字在标题里被截掉了', cut);
    await until('引着的字亮着', async () => (await tinted()).some((one) => one.text === '下周三' && one.kind === 'open'));
    await shot(`words-say-${kind}`);
    const told = h.told.length;
    const made = await send('改到周四');
    const { location } = made;
    must(location.part === 'text' && location.text?.quote === '下周三' && location.text.said === '下周三' && !('seen' in location), '记下的位置不对', location);
    await until('发给助手了', () => h.told.length > told);
    const letter = await h.learnt(h.told.at(-1).text, h.told.at(-1).session, fileId);
    must(letter.includes('「下周三」') && letter.includes('改到周四'), '助手收到的信里没有这几个字', letter);
    return made.label;
  });

  await step('words-meanwhile', '写着的时候那几个字被别处改了、删了：记下的还是当初那几个字，跟到新字上或记成改掉了', async () => {
    const open = async () => {
      await typeIn('#root .wb-surface [data-wb-id="n1"]');
      must(await pick('下周三'), '没选上');
      const focus = await pressSay();
      must(focus.composer, '焦点不在留话框里', focus);
    };
    const write = async (text) => {
      await h.buffer.write(fileId, [{ op: 'update', path: 'elements/n1', patch: { text } }], { actor: 'agent', session: h.SESSION });
      await until('视图上换了字', () => ev(`document.querySelector('#root [data-wb-id="n1"]').innerText.includes('下周三') === false`));
    };
    await open();
    await write(NOTE.replace('下周三', '尽快'));
    const moved = await send('定个日子');
    must(moved.location.text.quote === '尽快' && moved.location.text.said === '下周三' && !moved.location.text.lost, '没跟到新字上', moved.location);
    await openSent(moved.id);
    await until('卡片上写着原话', async () => (await ev(`${h.DEEP}('[data-comment-said]')[0]?.textContent ?? null`)) === '原来说的是「下周三」');
    for (let i = 0; i < 3; i += 1) await ui.escape();
    await h.comments.remove(fileId, moved.id);
    await h.buffer.write(fileId, [{ op: 'update', path: 'elements/n1', patch: { text: NOTE } }], { actor: 'agent', session: h.SESSION });
    await until('字回来了', () => ev(`document.querySelector('#root [data-wb-id="n1"]').innerText.includes('下周三')`));
    await open();
    await write(NOTE.replace('我们**下周三**发版，清单还差两项\n', ''));
    const lost = await send('还发吗');
    must(lost.location.text.lost === true && lost.location.text.said === '下周三', '没记成改掉了', lost.location);
    return '改写跟过去，删掉记成改掉了';
  });

  await step('words-offline', '字还没交上时说一句：10 秒上下说没存上、话还在；连上以后那几个字已经被改过，再发跟到新字上', async () => {
    const noteText = async () => (await h.buffer.snapshot(fileId)).documents.find((doc) => doc.path === 'elements/n1').data.text;
    const toasted = () => ev(`${h.DEEP}('*').some((node) => node.childElementCount === 0 && node.textContent.includes('字还没存上'))`);
    const written = () => ev(`${composer}?.querySelector('textarea')?.value ?? null`);
    await typeIn('#root .wb-surface [data-wb-id="n1"]');
    h.net.holdWrite = true;
    let started;
    try {
      await ev(`(() => { const root = document.querySelector('#root .wb-edit'), walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); getSelection().collapse(walker.nextNode(), 0); })()`);
      await cdp.send('Input.insertText', { text: '新' }, h.viewInput());
      await until('这一笔压住了', () => h.net.heldWrites.length > 0);
      must(await pick('下周三'), '没选上');
      const focus = await pressSay();
      must(focus.composer, '焦点不在留话框里', focus);
      await cdp.send('Input.insertText', { text: '改到周四' }, h.viewInput());
      started = Date.now();
      await h.key('Enter', 'Enter', 13);
      await until('说没存上', toasted, 20_000);
      const waited = Date.now() - started;
      must(waited >= 8_000, '没等够就放弃了', waited);
      must((await h.comments.list(fileId)).threads.length === 0, '没存上也建了批注', (await h.comments.list(fileId)).threads);
      must((await written()) === '改到周四', '写的话没留着', await written());
      must(!(await noteText()).startsWith('新'), '压着的字不该进模块', await noteText());
      await shot(`words-offline-${kind}`);
    } finally {
      h.net.holdWrite = false;
      h.net.releaseWrites();
    }
    await until('连上后字交上了', async () => (await noteText()).startsWith('新'), 30_000);
    await h.buffer.write(fileId, [{ op: 'update', path: 'elements/n1', patch: { text: (await noteText()).replace('下周三', '尽快') } }], { actor: 'agent', session: h.SESSION });
    await until('视图上换了字', () => ev(`document.querySelector('#root [data-wb-id="n1"]').innerText.includes('尽快')`));
    await h.mouseClick(await h.deepCenter('[data-cds="CommentComposer"] textarea'));
    await h.key('Enter', 'Enter', 13);
    const made = await until('这一句发出去了', async () => (await h.comments.list(fileId)).threads[0]);
    const { text } = made.location;
    must(text.quote === '尽快' && text.said === '下周三' && !text.lost && !('seen' in made.location), '补发时没照现在的字认', made.location);
    await closeSent('改到周四');
    return `等了 ${Math.round((Date.now() - started) / 1000)} 秒内放弃；补发后指着「${text.quote}」，原话「${text.said}」`;
  });

  await step('words-once', '写下了、回答丢了：话留在框里，再发一次还是那一条，信只有一封', async () => {
    const written = () => ev(`${composer}?.querySelector('textarea')?.value ?? null`);
    const threads = async () => (await h.comments.list(fileId)).threads;
    await menuAt(await h.center(cell('r2', 'c2')));
    await ui.menu('say');
    await until('留话框开了', composing);
    const told = h.told.length;
    h.net.loseComment = true;
    try {
      const made = await send('这个数对吗');
      await until('回答丢了', () => !h.net.loseComment);
      await until('说没存上', () => ev(`${h.DEEP}('.ask [data-wrong]').some((node) => node.textContent.includes('测试台丢掉了这一次回答'))`));
      must((await written()) === '这个数对吗', '话没留着', await written());
      must(h.told.length === told, '没写成就交给助手了', h.told.at(-1));
      await shot(`words-once-${kind}`);
      await h.mouseClick(await h.deepCenter('[data-cds="CommentComposer"] textarea'));
      await h.key('Enter', 'Enter', 13);
      await until('交给助手了', () => h.told.length > told);
      await closeSent('这个数对吗');
      await sleep(300);
      const now = await threads();
      must(now.length === 1 && now[0].id === made.id && h.told.length === told + 1, '多出来了', { threads: now.length, letters: h.told.length - told });
    } finally {
      h.net.loseComment = false;
    }
    return '一条批注、一封信';
  });

  await step('words-edit', '自己写的话发给助手之前能改，「编辑」的点按区不和「发给助手」叠着；断线时改的话留在框里，连上再存；发出去就没有「编辑」', async () => {
    const id = await note('n1', 'text', '下周三', '能不能早点');
    const message = async () => (await h.comments.list(fileId)).threads[0].messages[0].text;
    const said = (words) => ev(`${h.DEEP}('*').some((node) => node.childElementCount === 0 && node.textContent.includes(${JSON.stringify(words)}))`);
    const field = () => ev(`${h.DEEP}('[data-cds-part="edit-field"] textarea')[0]?.value ?? null`);
    /** 框底下那一排的一颗：在哪、忙不忙、中心露在外面没有、屏幕上有几条提示、哪条盖着它。 */
    const button = (label) => ev(`(() => { const one = ${h.DEEP}('[data-cds-part="edit-field"] button').find((node) => node.textContent.trim() === ${JSON.stringify(label)}); if (!one) return null;
      const r = one.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; let hit = document.elementFromPoint(x, y);
      for (let inner; (inner = hit?.shadowRoot?.elementFromPoint(x, y)) && inner !== hit;) hit = inner;
      const toasts = ${h.DEEP}('[data-toast]'), under = toasts.filter((toast) => { const t = toast.getBoundingClientRect(); return t.left < r.right && r.left < t.right && t.top < r.bottom && r.top < t.bottom; }).map((toast) => toast.textContent);
      return { x, y, busy: one.getAttribute('aria-busy') === 'true', free: r.width > 0 && one.contains(hit), toasts: toasts.length, under }; })()`);
    /** 点一颗：连着两次量都在原处、不忙、没被盖住才点。 */
    const press = async (label) => {
      let last = null;
      const at = await until(`「${label}」点得到`, async () => {
        const now = await button(label);
        const still = now && last && now.x === last.x && now.y === last.y;
        last = now;
        return still && now.free && !now.busy && now;
      });
      await h.mouseClick(at);
    };
    // 等一次保存有结果看按钮忙不忙，不看提示：别处、上一次没存上的提示可能还留在屏幕上，标题一样，分不出说的是哪一次。
    const saved = (what) => until(what, async () => !(await button('保存'))?.busy);
    const retype = async (words) => {
      await click('[data-comment-edit]');
      await until('改的框开了', async () => (await field()) !== null);
      await h.mouseClick(await h.deepCenter('[data-cds-part="edit-field"] textarea'));
      await ev(`(() => { const one = ${h.DEEP}('[data-cds-part="edit-field"] textarea')[0]; one.setSelectionRange(0, one.value.length); })()`);
      await cdp.send('Input.insertText', { text: words }, h.viewInput());
    };
    await h.mouseClick(await h.deepCenter(`[data-comment-pin="${id}"]`));
    await until('气泡里有「编辑」', () => box('[data-comment-edit]'));
    await frames();
    // 手机上 44 的点按区挂在粗指针上，这个测试台的手机尺寸不带触摸：量的这一下打开，量完关掉。
    const touch = async (enabled) => { for (const target of new Set([h.page, h.viewInput()])) await cdp.send('Emulation.setTouchEmulationEnabled', { enabled, ...(enabled ? { maxTouchPoints: 5 } : {}) }, target); await frames(); };
    if (IOS) {
      await touch(true);
      await until('算作粗指针', () => ev("matchMedia('(pointer: coarse)').matches"), 4000);
    }
    // 「发给助手」就在下一行，两个的点按区不能叠：想改却发出去就改不回来了。
    const reach = await ev(`(() => { const edit = ${h.DEEP}('[data-comment-edit]')[0], send = ${h.DEEP}('[data-comment-send]')[0]; const r = edit.getBoundingClientRect(), s = send.getBoundingClientRect(); const x = r.left + r.width / 2;
      return { width: r.width, height: r.height, overlap: Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top) > 0 && Math.min(r.right, s.right) - Math.max(r.left, s.left) > 0, mine: [r.top + 2, r.top + r.height / 2, r.bottom - 2].map((y) => edit.getRootNode().elementFromPoint(x, y) === edit) }; })()`);
    await shot(`words-edit-${kind}`);
    if (IOS) await touch(false);
    const least = IOS ? 44 : 24;
    must(reach.width >= least && reach.height >= least, '「编辑」点按区不够', reach);
    must(!reach.overlap && reach.mine.every(Boolean), '「编辑」和「发给助手」的点按区叠着', reach);

    await retype('能不能提前两天');
    const LOST = '测试台丢掉了这一次改';
    const kept = async (when) => {
      must((await field()) === '能不能提前两天' && (await message()) === '能不能早点', `${when}，话要留在框里`, [await field(), await message()]);
      const { under } = await until('提示条在屏幕上', async () => { const now = await button('保存'); return now?.toasts > 0 && now; });
      must(under.length === 0, `${when}，提示盖住了「保存」`, under);
    };
    h.net.refuseEdit = true;
    const answer = Promise.withResolvers();
    try {
      await press('保存');
      await until('说没存上', () => said(LOST));
      await kept('头一次没存上');
      await shot(`words-edit-offline-${kind}`);
      // 上一条提示还在，再存一次，回执扣着：还在存的时候多点一下不算数，这一次有了结果才能再点。
      h.net.refuseEdit = answer.promise;
      await press('保存');
      await until('又在存了', async () => (await button('保存'))?.busy);
      await h.mouseClick(await button('保存'));
      must((await button('保存')).busy, '回执还没到就不忙了');
    } finally {
      h.net.refuseEdit = false;
      setTimeout(answer.resolve, 500);
    }
    await saved('这一次也有了结果');
    await kept('又没存上');
    await press('保存');
    await until('改上了', async () => (await message()) === '能不能提前两天' && (await field()) === null);

    // 改到一半，这一句从别处发出去了：保存被拒，说清楚，字还在。
    await retype('能不能提前三天');
    await h.comments.send(fileId, id, { session: h.SESSION });
    await press('保存');
    await until('说已经发给助手了', () => said('已经发给助手了'));
    must((await field()) === '能不能提前三天' && (await message()) === '能不能提前两天', '被拒时话要留着', [await field(), await message()]);
    await shot(`words-edit-sent-${kind}`);
    await press('取消');
    await until('发出去的那句没有「编辑」', async () => (await field()) === null && !(await h.deepHas('[data-comment-edit]')));
    return `点按区 ${Math.round(reach.width)}×${Math.round(reach.height)}`;
  });

  await step('words-edit-link', '批注最后一行开头是链接：点它打开链接，不是下面那颗「编辑」；点「编辑」两个字照旧是编辑', async () => {
    const id = await note('n1', 'text', '下周三', '先看这个\n[这篇说明](https://example.com/list)');
    const field = () => ev(`Boolean(${h.DEEP}('[data-cds-part="edit-field"] textarea')[0])`);
    await h.mouseClick(await h.deepCenter(`[data-comment-pin="${id}"]`));
    await until('气泡里有「编辑」和链接', async () => (await box('[data-comment-edit]')) && box('.cds-talk-text a[data-link]'));
    const touch = async (enabled) => { for (const target of new Set([h.page, h.viewInput()])) await cdp.send('Emulation.setTouchEmulationEnabled', { enabled, ...(enabled ? { maxTouchPoints: 5 } : {}) }, target); await frames(); };
    if (IOS) {
      await touch(true);
      await until('算作粗指针', () => ev("matchMedia('(pointer: coarse)').matches"), 4000);
    }
    try {
      // 卡片从底下升上来、让完位置再量：连着两次量到同一处才算停了。
      let last = '';
      const [link, edit] = await until('卡片停稳了', async () => {
        await sleep(200);
        const now = [await box('.cds-talk-text a[data-link]'), await box('[data-comment-edit]')];
        const still = last === JSON.stringify(now);
        last = JSON.stringify(now);
        return still && now[0] && now[1] && now;
      });
      // 点在两块叠着的地方：「编辑」往上借的那一截正压在链接上。
      const [left, right, top, bottom] = [Math.max(link.left, edit.left), Math.min(link.right, edit.right), Math.max(link.top, edit.top), Math.min(link.bottom, edit.bottom)];
      must(right - left >= 2 && bottom - top >= 1, '「编辑」借的地方没伸到链接上，这一步量不到东西', { link, edit });
      const before = h.bridgeOpens.length;
      await h.mouseClick({ x: (left + right) / 2, y: (top + bottom) / 2 });
      await until('链接交给了宿主', async () => h.bridgeOpens.length > before || (must(!(await field()), '点链接成了编辑'), false), 4000);
      must(h.bridgeOpens.at(-1) === 'https://example.com/list', '打开的不是这个地址', h.bridgeOpens.slice(before));
      must(!(await field()), '点链接成了编辑');
      await h.mouseClick(await h.deepCenter('[data-comment-edit]'));
      await until('点「编辑」开了改的框', field, 4000);
      return `叠着 ${Math.round(right - left)}×${Math.round(bottom - top)}，点那里打开链接`;
    } finally {
      if (IOS) await touch(false);
    }
  });

  await step('words-link', '引着的字里有链接：照样亮底色，链接照样点得开', async () => {
    await note('n1', 'text', '见 清单');
    await frames();
    const lit = await tinted();
    must(lit.map((one) => one.text).join('') === '见 清单', '链接里的字没亮', lit);
    const before = h.bridgeOpens.length;
    await sleep(800);
    await h.mouseClick(await h.center('#root .wb-surface [data-wb-id="n1"] a'));
    await until('链接交给了宿主', () => h.bridgeOpens.length > before, 4000);
    must(h.bridgeOpens.at(-1) === 'https://example.com/list', '打开的不是这个地址', h.bridgeOpens.slice(before));
    return '亮着，点开了';
  });

  await step('words-cell', `表格的一格：${IOS ? '长按' : '右键'}「在这里说一句」、${IOS ? '' : '批注模式点一下、'}格里打字选几个字`, async () => {
    await menuAt(await h.center(cell('r2', 'c2')));
    await ui.menu('say');
    await until('留话框开了', composing);
    must((await composing()).includes('的「三月 · 收入」'), '留话框上写的不对', await composing());
    await shot(`words-cell-${kind}`);
    const first = await send('这个数对吗');
    must(first.location.part === 'rows/r2/c2' && !first.location.text, '整格的位置不对', first.location);
    await until('格子整格亮着', () => ev(`Boolean(document.querySelector('#root td[data-wb-row="r2"][data-wb-col="c2"][data-wb-said]'))`));
    await closeSent('这个数对吗');

    // 批注模式只有一条进法：打开「单键快捷键」以后按 C，手机上没有。
    let second = null;
    if (!IOS) {
      // 右下角有「已发给助手」的提示叠着，从左下找空处。
      const blank = await ev("(({ left, bottom }) => ({ x: left + 60, y: bottom - 130 }))(document.getElementById('root').getBoundingClientRect())");
      const letters = async () => {
        await menuAt(blank);
        await click(`${ui.layer('menu')} [data-id="letterKeys"]`);
        await ui.noLayer();
      };
      await letters();
      try {
        await h.key('c', 'KeyC', 67);
        await sleep(200);
        await h.mouseClick(await h.center(cell('r3', 'c1')));
        await until('点格子开了留话框', composing);
        must((await composing()).includes('的「第 3 行 · 月份」'), '点的格子不对', await composing());
        second = await send('四月呢');
        must(second.location.part === 'rows/r3/c1' && !second.location.text, '批注模式点格子记得不对', second.location);
        await closeSent('四月呢');
        // 再按才出批注模式。
        for (let i = 0; i < 3; i += 1) await ui.escape();
      } finally {
        await letters();
      }
    }
    await typeIn(cell('r3', 'c2'));
    await until('选中条上有「说一句」', async () => (await ui.popIds())?.split(' ').includes('say'));
    must(await pick('15'), '格里没选上');
    await shot(`words-cell-选字-${kind}`);
    const room = await ev(`(() => { const pop = document.querySelector('${POP}'), r = pop.getBoundingClientRect(), say = pop.querySelector('[data-id="say"]').getBoundingClientRect(); return { over: pop.scrollWidth - pop.clientWidth, left: say.left - r.left, right: r.right - say.right }; })()`);
    must(room.left >= 0 && room.right >= 0, '「说一句」没整颗露在那一条里', room);
    const focus = await pressSay();
    must(focus.composer, '焦点不在留话框里', focus);
    const third = await send('多了还是少了');
    must(third.location.part === 'rows/r3/c2' && third.location.text?.quote === '15', '格里几个字记得不对', third.location);
    return [first, second, third].filter(Boolean).map((one) => one.label).join('；');
  });

  if (IOS) await step('words-press', '手机上打字时选着几个字：条在屏幕底下；按下去以后系统先放掉选区再松手，说一句、粗体、链接照样是那几个字', async () => {
    const NOTED = '#root .wb-surface [data-wb-id="n1"]';
    const text = async () => (await h.buffer.snapshot(fileId)).documents.find((doc) => doc.path === 'elements/n1').data.text;
    const bad = [];
    for (const id of ['say', 'bold', 'link']) {
      await typeIn(NOTED);
      const before = await ev(foot);
      must(await pick('清单还差'), '没选上');
      await frames(4);
      const on = await until(`${id} 在`, () => ev(strip(id)));
      if (!on.low) bad.push(`${id}：贴着字，在 ${on.box[1]}`);
      if (id === 'say') await shot('words-board');
      // 两头再改几次：一直在、不挪。
      for (const some of ['清单', '两项', '清单还差']) {
        await pick(some);
        await frames(4);
        const now = await ev(strip(id));
        if (String(now?.box) !== String(on.box)) bad.push(`${id}：选「${some}」时从 ${on.box} 到 ${now?.box}`);
      }
      const at = await ev(strip(id));
      const stood = await ev(foot);
      await finger('touchStart', { x: at.x, y: at.y });
      await ev(clear(true));
      await frames(5);
      const held = await ev(foot);
      if (at.low && held !== stood) bad.push(`${id}：按着的时候底下换了，${stood} 到 ${held}`);
      await finger('touchEnd');
      if (id === 'say') {
        const words = await until('留话框开了', composing).catch(() => '没有开');
        if (!words.includes('里的「清单还差」')) bad.push(`say：说的是 ${words}`);
      } else if (id === 'bold') {
        await ev(clear(true));
        await until('放下了底边原样回来', async () => (await ev(foot)) === before);
      } else {
        await until('地址那一格拿着焦点', () => ev(`document.activeElement?.closest('.ca-chrome [data-layer="link"]') != null && document.activeElement.tagName === 'INPUT'`));
        await sleep(700); // 隔一会儿自己看一眼的那一下也过了
        if (!(await ui.has(ui.layer('link')))) bad.push('link：填着地址，那一层收了');
        await cdp.send('Input.insertText', { text: 'example.com/ok' }, h.viewInput());
        await ui.click(`${ui.layer('link')} .wb-tools-button[data-main]`);
        await until('层收了', async () => !(await ui.has('.ca-chrome [data-layer]')));
      }
      for (let i = 0; i < 3; i += 1) await ui.escape();
      if (id === 'bold') await until('加粗的是那几个字', async () => (await text()).includes('**清单还差**'), 3000).catch(async () => bad.push(`bold：${await text()}`));
      if (id === 'link') await until('连上的是那几个字', async () => /\[(\*\*)?清单还差(\*\*)?\]\(https:\/\/example\.com\/ok\)/.test(await text()), 3000).catch(async () => bad.push(`link：${await text()}`));
    }
    // 窄一点的手机：整颗整颗都露得出来，不用滑。
    await size([375, 667]);
    await typeIn(NOTED);
    must(await pick('清单还差'), '没选上');
    await frames(4);
    const out = await ev(`(() => { const bar = document.querySelector('${POP}'), box = bar.getBoundingClientRect(); return [box.left < 0 || box.right > innerWidth, ...[...bar.querySelectorAll('[data-id]')].filter((one) => { const r = one.getBoundingClientRect(); return r.width > 0 && (r.left < box.left || r.right > box.right); }).map((one) => one.dataset.id)].join(); })()`);
    if (out !== 'false') bad.push(`375 宽：露在外面的 ${out}`);
    await shot('words-board-375');
    must(bad.length === 0, bad.join('；'));
    return '三颗都对';
  });

  await step('words-drag', '标记拖到一格上就改说那一格，再拖到便签上就改说整张便签', async () => {
    const id = await note('n1', 'text', '下周三');
    const dragTo = async (selector) => {
      const from = await h.deepCenter(`[data-comment-pin="${id}"]`);
      const to = await h.center(selector);
      await h.mouseDrag(from, to.x - from.x, to.y - from.y);
    };
    await dragTo(cell('r3', 'c2'));
    const onCell = await until('记到那一格上', async () => {
      const { location } = await threadNow(id);
      return location.part === 'rows/r3/c2' && location;
    }).catch(async (error) => {
      const at = await h.deepCenter(`[data-comment-pin="${id}"]`);
      throw new Error(`${error.message}：${JSON.stringify((await threadNow(id)).location)}；标记在 ${JSON.stringify(at)}，那一点上 ${await ev(`document.elementsFromPoint(${at.x}, ${at.y}).map((node) => node.tagName + (node.dataset.wbId ?? '') + (node.dataset.wbRow ?? '') + '.' + node.className).join(' ')`)}`);
    });
    must(!onCell.text, '还带着原来的字', onCell);
    await dragTo('#root .wb-surface [data-wb-id="n1"]');
    const onNote = await until('记到便签上', async () => {
      const { location } = await threadNow(id);
      return location.ids?.[0] === 'n1' && location;
    });
    must(!onNote.part && !onNote.text, '挪到便签上还带着原来的部位', onNote);
    return '格子、便签各一次';
  });

  await step('words-find', '查找的命中用同一套底色，当前这一处另一种颜色', async () => {
    await h.key('f', 'KeyF', 70, MOD);
    await until('查找框出来了、拿到焦点', () => ev("Boolean(document.activeElement?.closest('[data-wb-find]'))"));
    await cdp.send('Input.insertText', { text: '清单' }, h.viewInput());
    await until('两处命中亮着', async () => {
      const found = (await tinted()).filter((one) => one.text === '清单');
      return found.length === 2 && found.filter((one) => one.kind === 'found-now').length === 1;
    });
    await shot(`words-find-${kind}`);
    await ui.escape();
    await until('关掉就没了', async () => (await tinted()).length === 0);
    return '2 处命中';
  });
  // 后面的步骤接着用示例白板。
  await go('sample.board.json');
}
