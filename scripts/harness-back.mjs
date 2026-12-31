// 指得回：人选一样东西说一句，助手读到它的地址，原样指回去，亮的得是原来那里。全走真的手势和真的工具。
// 白板的由 harness.mjs 调（HARNESS_ONLY=back），文档、网页、图片的由各自的台子调（--only=back）。
// 整张图（Mermaid）指回去在 harness-mermaid.mjs 的 back-figure；白板四处少一处在 harness-focus.mjs 的 focus-spots-tool。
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

// ---- 文档 ----

const FILLER = Array.from({ length: 40 }, (_, n) => `第 ${n + 1} 行没什么事。`).join('\n\n');
/** 「图片上传还慢」有两处、表格一格、四行「待定」（第四行在画面外）。 */
const DOC = `# 周报\n\n第一段：图片上传还慢。\n\n第二段：图片上传还慢，要查。\n\n| 月份 | 收入 |\n| --- | --- |\n| 三月 | 12 万 |\n\n末尾一行。\n`;
const FOUR = `# 排期\n\n甲：时间待定。\n\n乙：地点待定。\n\n丙：人数待定。\n\n${FILLER}\n\n丁：预算待定。\n`;

/** `t` 是 harness-markdown.mjs 的那套工具。 */
export function backTextChecks(t) {
  const { ev, until, sleep, IOS, open, mode, caret, pick, shot, frame, agent, artifact, net, viewVersion, reviewing, remark, say, write, click, onDisk, hold, fold, markIds, disk, POP } = t;
  const kind = IOS ? 'iphone' : 'mac';
  /** 编辑里的行、预览里的格子。 */
  const line = (words) => `[...document.querySelectorAll('.md-source .cm-line')].find((one) => one.textContent.includes(${JSON.stringify(words)}))`;
  const CELL = '.md-preview tbody tr td:nth-child(2)';
  /** `root`（页面里的一段表达式）里 `words` 占着哪儿。 */
  const rangeRect = (root, words) => ev(`(() => {
    const walker = document.createTreeWalker(${root}, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    let all = '';
    const starts = nodes.map((node) => { const at = all.length; all += node.data; return at; });
    const from = all.indexOf(${JSON.stringify(words)});
    if (from < 0) return null;
    const range = document.createRange();
    const [n, m] = [starts.findLastIndex((at) => at <= from), starts.findLastIndex((at) => at < from + ${words.length})];
    range.setStart(nodes[n], from - starts[n]);
    range.setEnd(nodes[m], from + ${words.length} - starts[m]);
    const r = range.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  })()`);
  /** 亮着的字：几个字、各段合起来占哪儿。 */
  const lit = () => ev(`(() => {
    const source = !document.querySelector('.md-source').hidden;
    const ranges = source
      ? [...document.querySelectorAll('.md-source > .cm-editor .md-pointed')].map((node) => { const r = document.createRange(); r.selectNodeContents(node); return r; })
      : [...(CSS.highlights.get('md-pointed') ?? [])];
    const rects = ranges.flatMap((one) => [...one.getClientRects()]).filter((r) => r.width > 0);
    return { words: ranges.map(String).join(''), box: rects.length ? { left: Math.min(...rects.map((r) => r.left)), top: Math.min(...rects.map((r) => r.top)), right: Math.max(...rects.map((r) => r.right)), bottom: Math.max(...rects.map((r) => r.bottom)) } : null, height: innerHeight };
  })()`);
  const nothing = async () => (await lit()).words === '';
  const near = (a, b) => Boolean(a && b) && ['left', 'top', 'right', 'bottom'].every((side) => Math.abs(a[side] - b[side]) <= 4);
  const litAt = (words, root, what) => until(`${what}：亮在原处`, async () => {
    const [seen, want] = [await lit(), await rangeRect(root, words)];
    return seen.words === words && near(seen.box, want);
  }).catch(async (error) => { throw new Error(`${error.message}：${JSON.stringify({ lit: await lit(), want: await rangeRect(root, words) })}`); });
  const shown = async (file, at) => {
    const answer = await artifact('point', { file, at, say: '是这处吗' });
    must(answer.shown === true, '没亮', answer);
    return answer;
  };
  /** 读那一条拿地址，原样指回去。 */
  const pointBack = async (file, thread) => {
    const { places } = (await artifact('threads', { file, thread })).thread;
    must(places.length === 1 && !places[0].gone, '这一条该只说着一处', places);
    await artifact('point', { file, at: [] });
    await until('上一处收掉了', nothing);
    await shown(file, [places[0].at]);
    return places[0].at;
  };

  return [
    ['back-say', '几个字（两处一样的取第二处）、表格一格里的字，各说一句；助手照抄地址指回去，亮的就是原处', async () => {
      const name = await open(DOC, { shown: null });
      const got = [];
      const words = await remark('图片上传还慢', '查一下', '.md-source .cm-line:nth-child(5)');
      let at = await pointBack(name, words);
      await litAt('图片上传还慢', line('第二段'), '几个字');
      await shot(`back-words-${kind}`);
      got.push(at.slice(name.length));
      await artifact('point', { file: name, at: [] });
      await mode('预览');
      await until('上一条的标记画出来', async () => (await markIds()).includes(words));
      const cell = await remark('12 万', '这个数对吗', CELL);
      at = await pointBack(name, cell);
      await litAt('12 万', `document.querySelector('${CELL}')`, '一格');
      await shot(`back-cell-${kind}`);
      got.push(at.slice(name.length));
      return got.join('；');
    }],
    ['back-typing', '人接着打字、还没存：同一个地址再指一次，位置跟着', async () => {
      const name = await open(DOC, { shown: null });
      const thread = await remark('图片上传还慢', '查一下', '.md-source .cm-line:nth-child(5)');
      hold('/write', { before: true });
      try {
        await caret('周报');
        await frame().type('（改）\n\n插一行。');
        await sleep(1200);
        must((await onDisk(name)) === DOC, '压着的字不该进文件', await onDisk(name));
        await pointBack(name, thread);
        await litAt('图片上传还慢', line('第二段'), '还没存');
        await shot(`back-typing-${kind}`);
      } finally {
        net.held?.release();
      }
      await until('打的字存下了', async () => (await onDisk(name)).includes('插一行'));
      return '没存时照旧亮在第二段那一处';
    }],
    ['back-four', '四处说一句，删掉第二处：第二处不亮，只亮第四处，点边上那一条带过去', async () => {
      const name = await open(FOUR, { editing: false, shown: null });
      const had = new Set(await markIds());
      const row = (n) => `.md-preview p:nth-of-type(${n})`;
      await pick('时间待定', row(1));
      await click(`${POP} [data-id="again"]`);
      let picked = 1;
      for (const [words, n] of [['地点待定', 2], ['人数待定', 3], ['预算待定', 44]]) {
        await pick(words, row(n));
        // 鼠标拖完就加上了；手指选着的要点「加上」。
        if (IOS) await click('.ca-chrome [data-id="add-words"]');
        picked += 1;
        await until(`已选 ${picked} 处`, () => ev(`[...document.querySelectorAll('.ca-chrome [data-id="picked"]')].some((one) => one.textContent.startsWith('已选 ${picked} 处'))`));
      }
      await click('.ca-chrome [data-id="pick-say"]');
      await write('这四处都是待定');
      await click('[data-cds-part=keep]');
      const thread = await until('多了一条', async () => (await markIds()).find((one) => one !== 'draft' && one !== 'parked' && !had.has(one)));
      await fold();
      const read = async () => (await artifact('threads', { file: name, thread })).thread.places;
      must((await read()).length === 4, '该说着四处', await read());
      await agent(name, '乙：地点待定。\n\n', '');
      await mode('编辑');
      await mode('预览');
      await ev(`document.querySelector('.md-preview').scrollTo(0, 0)`);
      await until('第二处记成没了', async () => (await read())[1].gone);
      await artifact('point', { file: name, at: [] });
      const gone = await artifact('point', { file: name, at: [`${thread}:2`], say: '第二处' });
      must(gone.shown === false, '删掉的那一处不该亮', gone);
      await sleep(400);
      must(await nothing(), '删掉的那一处画出来了', await lit());
      const fourth = await shown(name, [`${thread}:4`]);
      must(fourth.places.length === 1, '只该回第四处', fourth.places);
      const edge = await until('第四处写在边上', () => ev(`(() => { const r = document.querySelector('.ca-point-edge')?.getBoundingClientRect(); return r?.width ? { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 } : null; })()`));
      await frame().click(edge.x, edge.y);
      await until('带过去了，第四处整个在画面里', async () => {
        const seen = await lit();
        return seen.words === '预算待定' && seen.box.top >= 0 && seen.box.bottom <= seen.height;
      }).catch(async (error) => { throw new Error(`${error.message}：${JSON.stringify(await lit())}`); });
      await shot(`back-four-${kind}`);
      return `第二处：${gone.message}｜亮的是 ${fourth.places[0].at}`;
    }],
    ['back-away', '人在看旧版本、没开着这份文件：指了不亮，回话照实说', async () => {
      const name = await open(DOC, { shown: null });
      await agent(name, '末尾一行。', '末尾一行，改过了。');
      await viewVersion(-1);
      await until('答着在看旧版本', async () => (await artifact('focus', {})).open.find((one) => one.file === name)?.old === true);
      const old = await artifact('point', { file: name, at: ['第一段'], say: '看这段' });
      must(old.shown === false && old.message.startsWith('没亮：人在看旧版本'), '看旧版本时回话不对', old);
      await sleep(400);
      must(await nothing(), '旧版本上画出来了');
      await shot(`back-old-version-${kind}`);
      await reviewing('leave');
      await until('回到现在就亮', async () => (await lit()).words === '第一段');
      await artifact('point', { file: name, at: [] });
      // 一次没开过的，和开过、这会儿换走了的，回话不一样。
      const never = `never-${name}`;
      await writeFile(disk(never), DOC);
      const closed = await artifact('point', { file: never, at: ['第一段'], say: '看这段' });
      must(closed.shown === false && closed.message.startsWith('没有画面开着这份文件'), '没开过时回话不对', closed);
      await open(DOC, { name: `front-${name}`, shown: null });
      const away = await artifact('point', { file: name, at: ['第一段'], say: '看这段' });
      must(away.shown === false && away.message.startsWith('人开过它，这会儿没在眼前'), '换走以后回话不对', away);
      await sleep(400);
      must(await nothing(), '眼前这一份上画出来了');
      return `旧版本：${old.message}｜没开过：${closed.message}｜换走了：${away.message}`;
    }],
    ['back-forms', '照旧技能的写法只给原文，指一次', async () => {
      const name = await open(DOC, { shown: null });
      const answer = await shown(name, ['末尾一行']);
      await litAt('末尾一行', line('末尾一行'), '只给原文');
      return JSON.stringify(answer.places.map(({ at }) => at));
    }],
  ];
}
