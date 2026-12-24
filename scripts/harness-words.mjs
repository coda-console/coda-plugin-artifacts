// 白板上对几个字、对表格的一格说一句：底色、站在元素旁边的标记、卡片上「原来说的是」、查找的命中、各个起头的入口。
// 由 harness.mjs 调用；`h` 见那边的 harness()。
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { makeAnchor, saying } from '../plugin/lib/text/anchor.mjs';
import { encodeCommentAnchor, partText } from '../plugin/lib/oa/board-core.mjs';
import { toolHands } from './board-hands.mjs';
import { boardPages } from './harness-look.mjs';

export const WORDS_CHECKS = ['words-tint', 'words-typing', 'words-rewritten', 'words-crowd', 'words-find'];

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
      label: words ?? part,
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
    await write(NOTE.replace('下周三', '尽快'));
    await until('底色跟到新字上', async () => (await tinted()).some((one) => one.text === '尽快'));
    await h.mouseClick(await h.deepCenter(`[data-comment-pin="${first}"]`));
    await until('卡片上写着原话', async () => (await line()) === '原来说的是「下周三」');
    await shot(`words-rewritten-${kind}`);
    await write('整段都换了');
    await until('卡片上说这几个字改掉了', async () => (await line()) === '原来说的是「下周三」，这几个字已经改掉了');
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
    return `缩到 ${Math.round(at40 * 100)}%，三颗都看得见`;
  });

  await step('words-find', '查找的命中用同一套底色，当前这一处另一种颜色', async () => {
    await h.key('f', 'KeyF', 70, MOD);
    await until('查找框出来了', () => ev("Boolean(document.querySelector('[data-wb-find] input'))"));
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
}
