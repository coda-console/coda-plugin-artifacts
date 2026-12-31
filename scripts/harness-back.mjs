// 指得回：人选一样东西说一句，助手读到它的地址，原样指回去，亮的得是原来那里。全走真的手势和真的工具。
// 白板的由 harness.mjs 调（HARNESS_ONLY=back），文档、网页、图片的由各自的台子调（--only=back）。
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { POP, toolHands } from './board-hands.mjs';
import { boardPages } from './harness-look.mjs';

export const BACK_CHECKS = ['back-say', 'back-typing', 'back-away', 'back-forms'];

const must = (ok, what, seen) => {
  if (!ok) throw new Error(`${what}${seen === undefined ? '' : `：${JSON.stringify(seen)}`}`);
};

// ---- 白板 ----

const BOARD = 'back.board.json';
const ITEMS = [
  { type: 'note', id: 'n1', x: 0, y: 0, w: 220, h: 180, color: 'yellow', text: '同意就写同意，\n不同意写再议', tilt: 0 },
  { type: 'note', id: 'n2', x: 0, y: 260, w: 220, h: 100, color: 'blue', text: '下周复查', tilt: 0 },
  {
    type: 'table', id: 'b1', x: 280, y: 0, w: 220, h: 120, color: 'blue', head: true,
    cols: { c1: { at: 1 }, c2: { at: 2 } },
    rows: { r1: { at: 1, c1: '月份', c2: '收入' }, r2: { at: 2, c1: '三月', c2: '12 万' } },
  },
];

export async function backBoardChecks(h) {
  const { until, sleep, cdp, IOS, key } = h;
  const { shot, settled, go } = boardPages(h);
  const ui = toolHands(h);
  const { ev } = ui;
  const kind = IOS ? 'iphone' : 'mac';
  let fileId = null;

  const rectOf = (selector) => ev(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r && r.width ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null; })()`);
  const element = (id) => rectOf(`#root .wb-surface [data-wb-id="${id}"]`);
  const cellSelector = '#root .wb-surface [data-wb-id="b1"] [data-wb-row="r2"][data-wb-col="c2"]';
  const middle = (r) => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 });
  const rings = () => ev(`[...document.querySelectorAll('.ca-point-ring')].filter((n) => n.getClientRects().length > 0).map((n) => { const r = n.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })`);
  /** 助手指着的字：加了底色的（打字框里的另算），一段一个框。 */
  const tinted = () => ev(`(() => {
    const box = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    const spans = [...document.querySelectorAll('#root .wb-said[data-kind~="pointed"]')];
    const typed = [...(CSS.highlights.get('wb-pointed') ?? [])];
    return { words: [...spans.map((n) => n.textContent), ...typed.map(String)].join(''), rows: [...spans.flatMap((n) => [...n.getClientRects()]), ...typed.flatMap((one) => [...one.getClientRects()])].map(box) };
  })()`);
  const nothing = async () => (await rings()).length === 0 && (await tinted()).words === '';
  /** `words` 在某个根底下第 `nth` 次出现的那一段占着哪儿（页面坐标）。 */
  const rangeRect = (root, words, nth = 1) => ev(`(() => {
    const walker = document.createTreeWalker(document.querySelector(${JSON.stringify(root)}), NodeFilter.SHOW_TEXT);
    let seen = 0;
    for (let node; (node = walker.nextNode());) {
      for (let at = node.data.indexOf(${JSON.stringify(words)}); at >= 0; at = node.data.indexOf(${JSON.stringify(words)}, at + 1)) {
        if (++seen < ${nth}) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + ${words.length});
        const r = range.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      }
    }
    return null;
  })()`);
  const near = (a, b, within) => Boolean(a && b) && ['left', 'top', 'right', 'bottom'].every((side) => Math.abs(a[side] - b[side]) <= within);
  const grown = (r, by) => ({ left: r.left - by, top: r.top - by, right: r.right + by, bottom: r.bottom + by });
  /** 加了底色的字正是这一段：字对、框对。 */
  const litWords = (words, want, what) => until(`${what}：字上加了底色`, async () => {
    const seen = await tinted();
    return seen.words === words && seen.rows.length === 1 && near(seen.rows[0], want, 3) && (await rings()).length === 0;
  }).catch(async (error) => { throw new Error(`${error.message}：${JSON.stringify({ seen: await tinted(), want })}`); });
  const ringedAt = (want, what) => until(`${what}：圈在原处`, async () => {
    const seen = await rings();
    return seen.length === 1 && near(seen[0], grown(want, 6), 2);
  }).catch(async (error) => { throw new Error(`${error.message}：${JSON.stringify({ rings: await rings(), want })}`); });

  const fresh = async () => {
    if (fileId === null) {
      await writeFile(join(h.WORKSPACE, BOARD), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '指得回', items: ITEMS }, null, 2));
      await go(BOARD);
      fileId = (await h.buffer.open({ session: h.SESSION, path: BOARD })).id;
      await key(')', 'Digit0', 48, 8); // 100%
      await settled();
    }
    for (let i = 0; i < 4; i += 1) await ui.escape();
    await h.tool('point', { file: BOARD, at: [] });
    for (const thread of (await h.comments.list(fileId)).threads) await h.comments.remove(fileId, thread.id);
    await h.buffer.write(fileId, ITEMS.map(({ id, type, ...data }) => ({ op: 'set', path: `elements/${id}`, data: { type, ...data } })), { actor: 'agent', session: h.SESSION });
    await until('干净了', nothing);
    const [x, y] = IOS ? [40, 150] : [220, 150];
    for (let i = 0; i < 6; i += 1) {
      const now = await element('n1');
      const [dx, dy] = [now.left - x, now.top - y];
      if (Math.abs(dx) < 2 && Math.abs(dy) < 2) break;
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 200, y: 330, deltaX: dx, deltaY: dy }, h.viewInput());
      await sleep(250);
    }
    await settled();
  };
  const step = (id, label, run) => h.step(id, label, async () => {
    try {
      await fresh();
      return await run();
    } catch (error) {
      await shot(`没过-${id}-${kind}`);
      throw error;
    } finally {
      h.net.holdWrite = false;
      h.net.releaseWrites();
      for (let i = 0; i < 3; i += 1) await ui.escape().catch(() => {});
    }
  });

  // ---- 人这一边 ----
  const composing = () => h.deepHas('[data-cds="CommentComposer"] textarea');
  const typeIn = async (selector) => {
    await h.mouseClick(await h.center(selector), 2);
    if (!(await ev("Boolean(document.querySelector('#root .wb-edit'))"))) await key('Enter', 'Enter', 13);
    await until('进了打字', () => ev("Boolean(document.querySelector('#root .wb-edit'))"));
  };
  const finger = (type, at) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] }, h.viewInput());
  const mouse = (type, at, more = {}) => cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...more }, h.viewInput());
  /** 右键（手机上长按）出菜单，点「在这里说一句」。 */
  const sayAt = async (at) => {
    if (IOS) {
      await finger('touchStart', at);
      await sleep(700);
      await finger('touchEnd');
    } else {
      await mouse('mousePressed', at, { button: 'right', buttons: 2 });
      await mouse('mouseReleased', at, { button: 'right' });
    }
    await until('菜单开了', () => ui.has(ui.layer('menu')));
    await ui.menu('say');
  };
  /** 在开着的留话框里写一句发出去，回答新的那一条的编号。 */
  const send = async (words) => {
    await until('留话框开了', composing);
    const before = new Set((await h.comments.list(fileId)).threads.map((one) => one.id));
    await cdp.send('Input.insertText', { text: words }, h.viewInput());
    await key('Enter', 'Enter', 13);
    const made = await until(`「${words}」发出去了`, async () => (await h.comments.list(fileId)).threads.find((one) => !before.has(one.id)));
    await until('气泡收掉', async () => { await ui.escape(); return !(await h.deepHas('[data-comment-card]')) && !(await ev("Boolean(document.querySelector('#root .wb-edit'))")); });
    await settled();
    return made.id;
  };

  // ---- 助手这一边 ----
  /** 读那一条拿地址，原样指回去。回答那个地址。 */
  const pointBack = async (thread) => {
    const { places } = (await h.tool('threads', { file: BOARD, thread })).thread;
    must(places.length === 1 && !places[0].gone, '这一条该只说着一处', places);
    await h.tool('point', { file: BOARD, at: [] });
    await until('上一处收掉了', nothing);
    const answer = await h.tool('point', { file: BOARD, at: [places[0].at], say: '是这处吗' });
    must(answer.shown === true && answer.places.length === 1, '原样抄回去没亮', { at: places[0].at, answer });
    return places[0].at;
  };

  await step('back-say', `几个字、一格、一张便签、空地一点${IOS ? '' : '、圈一块'}，各说一句；助手照抄地址指回去，亮的就是原处`, async () => {
    const got = [];
    const check = async (name, what, thread, want) => {
      const at = await pointBack(thread);
      await want();
      await shot(`back-${name}-${kind}`);
      got.push(`${what} ${at.slice(BOARD.length)}`);
    };
    // 第二个「同意」：指回去不能亮到头一个上。
    await typeIn('#root .wb-surface [data-wb-id="n1"]');
    await ev(`(() => { const node = document.createTreeWalker(document.querySelector('#root .wb-edit'), NodeFilter.SHOW_TEXT).nextNode(); const at = node.data.indexOf('同意', node.data.indexOf('同意') + 1); getSelection().setBaseAndExtent(node, at, node, at + 2); })()`);
    await until('选中条上有「说一句」', async () => (await ui.popIds())?.split(' ').includes('say'));
    await ev(`document.querySelector('${POP} [data-id="say"]').click()`);
    const words = await send('这个词换掉');
    const second = await rangeRect('#root .wb-surface [data-wb-id="n1"]', '同意', 2);
    await check('words', '几个字', words, () => litWords('同意', second, '几个字'));

    await sayAt(middle(await rectOf(cellSelector)));
    const cell = await send('这个数对吗');
    const cellBox = await rectOf(cellSelector);
    await check('cell', '一格', cell, () => ringedAt(cellBox, '一格'));

    await h.mouseClick(middle(await element('n2')));
    await ui.pop('say');
    const note = await send('这张往后挪');
    const noteBox = await element('n2');
    await check('note', '一张便签', note, () => ringedAt(noteBox, '一张便签'));

    // 空地上的一点：两张便签右边、表格下面。
    const spot = { x: middle(await element('b1')).x, y: (await element('n2')).top + 30 };
    await sayAt(spot);
    const point = await send('这里加一张');
    await check('point', '空地一点', point, () => until('空地一点：圈在那一点上', async () => {
      const [ring] = await rings();
      return ring && Math.abs((ring.left + ring.right) / 2 - spot.x) < 2 && Math.abs((ring.top + ring.bottom) / 2 - spot.y) < 2 && Math.abs(ring.right - ring.left - 56) < 2;
    }).catch(async (error) => { throw new Error(`${error.message}：${JSON.stringify({ rings: await rings(), spot })}`); }));

    if (!IOS) {
      // 按着 ⌘ 在空地上拖一块。手机上没有这个手势。
      const table = await element('b1');
      const [from, to] = [{ x: table.left + 10, y: table.bottom + 40 }, { x: table.right - 10, y: table.bottom + 160 }];
      const meta = process.platform === 'darwin' ? 4 : 2;
      await mouse('mousePressed', from, { modifiers: meta });
      for (let i = 1; i <= 4; i += 1) await mouse('mouseMoved', { x: from.x + ((to.x - from.x) * i) / 4, y: from.y + ((to.y - from.y) * i) / 4 }, { modifiers: meta });
      await mouse('mouseReleased', to, { modifiers: meta });
      const area = await send('这一块空着');
      await check('area', '圈一块', area, () => ringedAt({ left: from.x, top: from.y, right: to.x, bottom: to.y }, '圈一块'));
    }
    return got.join('；');
  });

  await step('back-typing', '人接着打字、还没存：同一个地址再指一次，几个字、格子里的字都落在原来那几个字上', async () => {
    const stored = async (path) => (await h.buffer.snapshot(fileId)).documents.find((doc) => doc.path === path).data;
    const home = () => ev(`(() => { const node = document.createTreeWalker(document.querySelector('#root .wb-edit'), NodeFilter.SHOW_TEXT).nextNode(); getSelection().collapse(node, 0); })()`);
    const pickIn = async (selector, words, nth) => {
      await typeIn(selector);
      await ev(`(() => { const node = document.createTreeWalker(document.querySelector('#root .wb-edit'), NodeFilter.SHOW_TEXT).nextNode(); let at = -1; for (let i = 0; i < ${nth}; i += 1) at = node.data.indexOf(${JSON.stringify(words)}, at + 1); getSelection().setBaseAndExtent(node, at, node, at + ${words.length}); })()`);
      await until('选中条上有「说一句」', async () => (await ui.popIds())?.split(' ').includes('say'));
      await ev(`document.querySelector('${POP} [data-id="say"]').click()`);
    };
    const got = [];
    for (const one of [
      { what: '几个字', selector: '#root .wb-surface [data-wb-id="n1"]', path: 'elements/n1', read: (data) => data.text, words: '同意', nth: 2, typed: '另外：' },
      { what: '格子里的字', selector: cellSelector, path: 'elements/b1', read: (data) => data.rows.r2.c2, words: '万', nth: 1, typed: '约' },
    ]) {
      await pickIn(one.selector, one.words, one.nth);
      const thread = await send(`${one.what}：看一下`);
      const was = one.read(await stored(one.path));
      await typeIn(one.selector);
      h.net.holdWrite = true;
      try {
        await home();
        await cdp.send('Input.insertText', { text: one.typed }, h.viewInput());
        await until('这一笔压住了', () => h.net.heldWrites.length > 0);
        must(one.read(await stored(one.path)) === was, '压着的字不该进模块', one.read(await stored(one.path)));
        await pointBack(thread);
        const want = await rangeRect('#root .wb-edit', one.words, one.nth);
        await litWords(one.words, want, `${one.what}（还没存）`);
        await shot(`back-typing-${one.path.split('/')[1]}-${kind}`);
        got.push(one.what);
      } finally {
        h.net.holdWrite = false;
        h.net.releaseWrites();
      }
      await ui.escape();
      await until('打的字存下了', async () => one.read(await stored(one.path)).startsWith(one.typed));
      for (let i = 0; i < 3; i += 1) await ui.escape();
      await settled();
    }
    return got.join('、');
  });

  await step('back-away', '人在看旧版本、没开着这份文件：指了不亮，回话照实说', async () => {
    await h.buffer.write(fileId, [{ op: 'update', path: 'elements/n2', patch: { text: '下周三复查' } }], { actor: 'agent', session: h.SESSION });
    await ui.look((await ui.versions()).at(-1).n);
    await until('在看旧版本', async () => (await h.tool('focus', {})).open.find((one) => one.file === BOARD)?.old === true);
    const old = await h.tool('point', { file: BOARD, at: ['n1'], say: '看这张' });
    must(old.shown === false && old.message.startsWith('没亮：人在看旧版本'), '看旧版本时回话不对', old);
    await sleep(400);
    must(await nothing(), '旧版本上画出来了');
    await shot(`back-old-version-${kind}`);
    await ui.back();
    await until('回到现在就亮', async () => (await rings()).length === 1);
    await h.tool('point', { file: BOARD, at: [] });

    await writeFile(join(h.WORKSPACE, 'back-other.board.json'), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '没开着', items: [ITEMS[0]] }, null, 2));
    const closed = await h.tool('point', { file: 'back-other.board.json', at: ['n1'], say: '看这张' });
    must(closed.shown === false && closed.message.startsWith('没有画面开着这份文件'), '没开着时回话不对', closed);
    await sleep(400);
    must(await nothing(), '眼前这一份上画出来了');
    return `旧版本：${old.message}｜没开着：${closed.message}`;
  });

  await step('back-forms', '照旧技能的写法只给元素编号，指一次', async () => {
    const answer = await h.tool('point', { file: BOARD, at: ['n2'], say: '就是这张' });
    must(answer.shown === true, '没亮', answer);
    await ringedAt(await element('n2'), '只给编号');
    return JSON.stringify(answer.places.map(({ at }) => at));
  });
}
