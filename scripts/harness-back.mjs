// 指得回：人选一样东西说一句，助手读到它的地址，原样指回去，亮的得是原来那里。全走真的手势和真的工具。
// 白板的由 harness.mjs 调（HARNESS_ONLY=back），文档、网页、图片的由各自的台子调（--only=back）。
// 整张图（Mermaid）指回去在 harness-mermaid.mjs 的 back-figure；白板四处少一处在 harness-focus.mjs 的 focus-spots-tool。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { POP, toolHands } from './board-hands.mjs';
import { boardPages } from './harness-look.mjs';
import { TALK } from './html-sample.mjs';

export const BACK_CHECKS = ['back-say', 'back-typing', 'back-away', 'back-forms', 'back-old'];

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

// ---- 旧批注 ----

/** 旧版本自己的代码写下的账（test/support/make-old-remarks.mjs 造的）：每份文件的内容、comments.json、哪一条说的是哪一样。 */
const OLD_VERSIONS = ['0.2.3', '0.3.7']; // 图片只有 0.3.7 的：0.2.3 还不认图片
/**
 * 旧的那一份连账摆好：账是头一次读时载入的，要赶在页面打开之前放进它名下。
 * 回答 { name, id, thread(哪一样) }。
 */
export async function placeOld(kind, { buffer, session, workspace, state }, version = '0.3.7') {
  const stored = new URL(`../test/fixtures/old-remarks/${version}.json`, import.meta.url);
  const file = JSON.parse(await readFile(stored, 'utf8')).files.find((one) => one.name === kind);
  const name = `v${version}-${kind}`;
  await writeFile(join(workspace, name), file.base64 ? Buffer.from(file.base64, 'base64') : file.content);
  const { id } = await buffer.open({ session, path: name });
  await writeFile(join(state, 'files', id, 'comments.json'), JSON.stringify(file.book));
  return { name, id, content: file.content, count: file.book.threads.length, thread: (kind) => file.what.find(([, one]) => one === kind)[0] };
}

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

  /** 画着的图钉各占着哪儿（在影子树里）。 */
  const pins = () => ev(`(() => {
    const out = {};
    const walk = (root) => {
      for (const node of root.querySelectorAll('*')) {
        if (node.dataset?.commentPin && node.getClientRects().length) {
          const r = node.getBoundingClientRect();
          out[node.dataset.commentPin] = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        }
        if (node.shadowRoot) walk(node.shadowRoot);
      }
    };
    walk(document);
    return out;
  })()`);
  /** 两个框之间的空隙；挨着、叠着是 0。 */
  const off = (a, b) => Math.hypot(Math.max(b.left - a.right, 0, a.left - b.right), Math.max(b.top - a.bottom, 0, a.top - b.bottom));

  await step('back-old', '0.2.3、0.3.7 留下的批注：打开就看得见、钉在原处，助手拿得到地址、照抄指回去圈得对', async () => {
    const all = [];
    for (const version of OLD_VERSIONS) {
      const old = await placeOld('old.board.json', { buffer: h.buffer, session: h.SESSION, workspace: h.WORKSPACE, state: h.STATE }, version);
      await go(old.name);
      await key(')', 'Digit0', 48, 8); // 100%
      await settled();
      const shown = await until('三枚图钉', async () => { const all = await pins(); return Object.keys(all).length === old.count && all; });
      const [one, two, note] = [await element('n1'), await element('n2'), await rangeRect('#root .wb-surface [data-wb-id="n1"]', '同意', 2)];
      const point = { x: one.left + 120, y: one.top + 220 };
      // 图钉挨着它说的那一样；几个字的钉在那张便签边上、和那几个字同一行。
      const spot = { left: point.x, right: point.x, top: point.y, bottom: point.y };
      const gaps = Object.fromEntries([['element', two], ['words', one], ['point', spot]].map(([what, target]) => [what, off(shown[old.thread(what)], target)]));
      const line = Math.abs(middle(shown[old.thread('words')]).y - middle(note).y);
      must(line <= 8, '几个字的图钉不在那一行上', { line, pin: shown[old.thread('words')], note });
      for (const [what, gap] of Object.entries(gaps)) must(gap <= 24, `${what}的图钉不在原处`, { gap, pin: shown[old.thread(what)], two, note, point });
      await shot(`back-old-comments-${version}-${kind}`);
      const got = [`${version}：图钉离原处 ${Object.values(gaps).map(Math.round).join('、')} 像素`];
      for (const [what, want] of [['element', /#elements\/n2$/], ['words', /#elements\/n1\/text\[4:6\]「同意」$/], ['point', /#\[120,220\]$/]]) {
        const [place] = (await h.tool('threads', { file: old.name, thread: old.thread(what) })).thread.places;
        must(want.test(place.at), `${what}：地址不对`, place);
        const answer = await h.tool('point', { file: old.name, at: [place.at], say: '是这处吗' });
        must(answer.shown === true, `${what}：没亮`, answer);
        if (what === 'element') await ringedAt(await element('n2'), '旧批注的元素');
        else if (what === 'words') await litWords('同意', note, '旧批注的几个字');
        else {
          await until('旧批注的那一点圈在原处', async () => {
            const [ring, ...rest] = await rings();
            return Boolean(ring) && rest.length === 0 && Math.hypot(middle(ring).x - point.x, middle(ring).y - point.y) < 4;
          });
        }
        await shot(`back-old-comments-${what}-${version}-${kind}`);
        await h.tool('point', { file: old.name, at: [] });
        await until('收掉了', nothing);
        got.push(place.at.slice(old.name.length));
      }
      all.push(got.join('；'));
    }
    return all.join('｜');
  });
}

// ---- 文档 ----

const FILLER = Array.from({ length: 40 }, (_, n) => `第 ${n + 1} 行没什么事。`).join('\n\n');
/** 「图片上传还慢」有两处、表格一格、四行「待定」（第四行在画面外）。 */
const DOC = `# 周报\n\n第一段：图片上传还慢。\n\n第二段：图片上传还慢，要查。\n\n| 月份 | 收入 |\n| --- | --- |\n| 三月 | 12 万 |\n\n末尾一行。\n`;
const FOUR = `# 排期\n\n甲：时间待定。\n\n乙：地点待定。\n\n丙：人数待定。\n\n${FILLER}\n\n丁：预算待定。\n`;

/** `t` 是 harness-markdown.mjs 的那套工具。 */
export function backTextChecks(t) {
  const { ev, until, sleep, IOS, open, mode, caret, pick, shot, frame, agent, artifact, net, viewVersion, reviewing, remark, say, write, click, onDisk, hold, markIds, each, disk, POP } = t;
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
      // 单跑这一步时框还没焦点：点一下标题。
      await click('.md-preview h1');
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
      const before = await lit();
      must(before.box.top >= before.height, '点之前第四处就在画面里，带过去没考到', before);
      // 手机上「记下了」那条提示正好压在边上那一条上面：等它自己收了再点。
      await until('提示收了', () => ev(`!document.querySelector('[data-toast]')`));
      await frame().click(edge.x, edge.y);
      await until('带过去了，第四处整个在画面里', async () => {
        const seen = await lit();
        return seen.words === '预算待定' && seen.box.top >= 0 && seen.box.bottom <= seen.height;
      }).catch(async (error) => { throw new Error(`${error.message}：${JSON.stringify(await lit())}`); });
      await until('边上那一条收了', () => ev(`!document.querySelector('.ca-point-edge')`));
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
    ['back-old', '0.2.3、0.3.7 留下的批注：打开就看得见、钉在原处，助手拿得到地址、照抄指回去亮得对', async () => {
      const all = [];
      for (const version of OLD_VERSIONS) {
      const old = await t.placeOld('old.md', version);
      const name = await open(old.content, { name: old.name, editing: false, shown: null });
      const thread = old.thread('words');
      const second = `document.querySelector('.md-preview p:nth-of-type(2)')`;
      const [pin] = await until('图钉出来', async () => {
        const all = await each(`[data-mark="${thread}"]`, '(node) => { const r = node.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }');
        return all.length === 1 && all;
      });
      const row = await rangeRect(second, '图片上传还慢');
      const line = Math.abs((pin.top + pin.bottom) / 2 - (row.top + row.bottom) / 2);
      must(line <= 8, '图钉不在那几个字那一行上', { pin, row });
      await shot(`back-old-comments-${version}-${kind}`);
      const [place] = (await artifact('threads', { file: name, thread })).thread.places;
      must(/@1#text\/body\[23:29\]「图片上传还慢」$/.test(place.at), '地址不对', place);
      await shown(name, [place.at]);
      await litAt('图片上传还慢', second, '旧批注的几个字');
      await shot(`back-old-comments-pointed-${version}-${kind}`);
      await artifact('point', { file: name, at: [] });
      all.push(`${version}：图钉离那一行 ${Math.round(line)} 像素；${place.at}`);
      }
      return all.join('｜');
    }],
  ];
}

// ---- 网页 ----
// 圈画在网页里的封闭影子里，外面看不见：看交给框里的那一份（指着第几个元素、哪几个字），和截图。

const page = (body) => `<!doctype html>\n<html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>露营</title><script>${TALK}</script><style>body{margin:0;font:16px/1.6 -apple-system,sans-serif}header,section{padding:24px}table{margin:0 24px;border-collapse:collapse}td{border:1px solid #888;padding:12px 24px}#join{padding:40px 24px 120px}main p{margin:0 24px 16px}</style></head>\n<body>\n${body}\n</body></html>\n`;
const PAGE = page(`<header><h1>周末去露营</h1><p>周日下午回，满了就不再收。</p></header>\n<table><tr><td>三月</td><td>12 万</td></tr></table>\n<section id="join"><h2>报名</h2><p>名额二十个</p></section>`);
const KNOB = {
  title: '卡片样子',
  controls: [{ id: 'round', kind: 'slider', label: '圆角', min: 0, max: 40, step: 1, unit: 'px', value: 0 }],
  compute: "function (inputs, artifact, kit) { return kit.set('#join', 'border-radius', inputs.round + 'px'); }",
};
const FOUR_PAGE = page(`<main style="padding:64px 0 200px">\n<p>甲：时间待定</p>\n<p>乙：地点待定</p>\n<p>丙：人数待定</p>\n${'<p>这一行没什么事</p>\n'.repeat(40)}<p>丁：预算待定</p>\n</main>`);

/** `h` 是 harness-html.mjs 给步骤的那一套，`talking` 是 html-talking.mjs 的。 */
export function backHtmlSteps(h, talking) {
  const { run, inside, until, sleep, IOS, DESK } = h;
  const { pointAt, choose, say, saved, WORDS } = talking(h);
  const pointed = () => run(`(__rig.sent.marks?.marks ?? []).filter((one) => one.tone === 'pointed')`);
  const drawn = async () => (await pointed()).length;
  const point = (name, at) => h.artifact('point', { file: name, at, say: '是这处吗' });
  const clear = async (name) => {
    await h.artifact('point', { file: name, at: [] });
    await until('上一处收掉了', async () => (await drawn()) === 0);
  };
  /** 读那一条拿地址，原样指回去；回答交给框里要圈的那一份。 */
  const pointBack = async (name, thread) => {
    const { places } = (await h.artifact('threads', { file: name, thread })).thread;
    assert.equal(places.length, 1, JSON.stringify(places));
    await clear(name);
    const answer = await point(name, [places[0].at]);
    assert.equal(answer.shown, true, JSON.stringify(answer));
    const marks = await until('交给框里了', async () => { const all = await pointed(); return all.length === 1 && all; });
    return { at: places[0].at, mark: marks[0] };
  };
  const numberOf = (selector, n = 0) => inside(`Number(document.querySelectorAll(${JSON.stringify(selector)})[${n}].getAttribute('data-coda-n'))`);

  return [
    {
      id: 'back-say', title: '几个字、一格、一个标题、空处一点，各说一句；助手照抄地址指回去，圈的就是原处',
      async run() {
        const name = await h.open(PAGE);
        const got = [];
        let count = 0;
        const one = async (what, choosing, words) => {
          if (!(await run(`${DESK}.pointing.get().on`))) await pointAt();
          await choosing();
          await say(words);
          count += 1;
          const thread = (await saved(count)).find((it) => it.text === words);
          const back = await pointBack(name, thread.id);
          await sleep(400);
          await h.shot(`back-${what}-${IOS ? 'iphone' : 'mac'}`);
          await clear(name);
          got.push(`${what} ${back.at}`);
          return back.mark;
        };
        let few;
        const words = await one('words', async () => {
          await choose('header p', 0, WORDS);
          const row = await h.spotOf('header p');
          await h.act({ type: 'drag', x: row.left + 3, y: row.top + 12, toX: row.left + 90, toY: row.top + 12 });
          few = await until('选上了几个字', async () => (await run(`${DESK}.pointing.get().picked?.words ?? null`)));
        }, '改成傍晚');
        assert.deepEqual(words.at, { n: await numberOf('header p'), few: [0, few] });
        const cell = await one('cell', () => choose('td', 1, { fx: 0.5, fy: 0.5 }), '这个数对吗');
        assert.deepEqual(cell.at, { n: await numberOf('td', 1) });
        const title = await one('title', () => choose('h1', 0, WORDS), '标题短一点');
        assert.deepEqual(title.at, { n: await numberOf('h1') });
        const blank = await one('blank', () => choose('#join', 0, { fx: 0.7, fy: 0.85 }), '这里放一张地图');
        assert.deepEqual(blank.at, { n: await numberOf('#join'), empty: true, spot: [0.7, 0.85] });
        return got.join('；');
      },
    },
    {
      id: 'back-four', title: '四处说一句，删掉第二处：第二处不亮，只亮第四处，点边上那一条带过去',
      async run() {
        const name = await h.open(FOUR_PAGE);
        await pointAt();
        await choose('main p', 0, WORDS);
        await h.click('.ca-chrome [data-id="again"]');
        await sleep(450); // 那一条刚换上来的 0.4 秒里不认点按
        for (const [n, count] of [[1, 2], [2, 3], [43, 4]]) {
          await h.touch('main p', n, WORDS);
          await until(`已选 ${count} 处`, () => run(`[...document.querySelectorAll('.ca-chrome [data-id="picked"]')].some((one) => one.textContent.startsWith('已选 ${count} 处'))`));
        }
        await say('这四处都是待定');
        const [thread] = await saved(1);
        const read = async () => (await h.artifact('threads', { file: name, thread: thread.id })).thread.places;
        assert.equal((await read()).length, 4);
        await h.agent(name, '<p>乙：地点待定</p>\n', '');
        await until('第二处记成没了', async () => (await read())[1].gone);
        // 删了一行，整页重来以后页面会把滚动拉回原处一小会儿：滚到顶要停得住才算。
        await until('停在顶上了', async () => {
          await inside("void scrollTo({ top: 0, behavior: 'instant' })");
          await sleep(400);
          return (await inside('scrollY')) === 0;
        });
        await clear(name);
        const gone = await point(name, [`${thread.id}:2`]);
        assert.equal(gone.shown, false, JSON.stringify(gone));
        await sleep(400);
        assert.equal(await drawn(), 0);
        const fourth = await point(name, [`${thread.id}:4`]);
        assert.equal(fourth.shown, true, JSON.stringify(fourth));
        assert.equal(fourth.places.length, 1);
        const [mark] = await until('交给框里了', async () => { const all = await pointed(); return all.length === 1 && all; });
        assert.equal(mark.at.n, await numberOf('main p', 42));
        await until('边上有一条', async () => (await h.each('.ca-point-edge')).length === 1);
        assert.equal(await inside('scrollY'), 0, '指一下就把画面挪走了');
        await h.click('.ca-point-edge');
        await until('带过去了，第四处整个在画面里', () => inside("(() => { const r = [...document.querySelectorAll('main p')].at(-1).getBoundingClientRect(); return scrollY > 0 && r.top >= 0 && r.bottom <= innerHeight; })()"));
        await until('边上那一条收了', async () => (await h.each('.ca-point-edge')).length === 0);
        await sleep(400);
        await h.shot(`back-four-${IOS ? 'iphone' : 'mac'}`);
        return `第二处：${gone.message}｜亮的是 ${fourth.places[0].at}`;
      },
    },
    {
      id: 'back-away', title: '人在看旧版本、正套着效果、没开着这份文件：指了不亮，回话照实说',
      async run() {
        const name = await h.open(PAGE);
        await h.agent(name, '名额二十个', '名额三十个');
        await until('改到了', () => inside("document.body.textContent.includes('名额三十个')"));
        const dark = async (what, begins) => {
          const answer = await point(name, ['周末去露营']);
          assert.equal(answer.shown, false, `${what}：${JSON.stringify(answer)}`);
          assert.ok(answer.message.startsWith(begins), `${what}：${answer.message}`);
          await sleep(400);
          assert.equal(await drawn(), 0, `${what}：画出来了`);
          return `${what}：${answer.message}`;
        };
        await run(`void ${DESK}.old.show(1)`);
        await until('问得出是旧版本', async () => (await h.artifact('focus', {})).open.find((one) => one.file === name)?.old === true);
        const old = await dark('旧版本', '没亮：人在看旧版本');
        await h.shot(`back-old-version-${IOS ? 'iphone' : 'mac'}`);
        await run(`void ${DESK}.old.now()`);
        await until('回到现在就亮', async () => (await drawn()) === 1);
        await until('报上来的是现在这一版', async () => (await h.artifact('focus', {})).open.find((one) => one.file === name)?.old !== true);
        await clear(name);
        // 正套着效果：真用工具出一颗旋钮，人开「调整」把它拨过去。
        await h.artifact('propose', { file: name, at: '名额三十个', say: '拖一下看看', ...KNOB });
        const button = '.ca-chrome .cc-tr [data-id="tune"]';
        await until('右上有「调整」', () => run(`Boolean(document.querySelector('${button}')?.getClientRects().length)`));
        await h.click(button);
        const track = await until('滑块停稳', async () => {
          const look = () => h.each('.cds-tune-slider-track', '(node) => { const r = node.getBoundingClientRect(); return { x: r.x, y: r.y + r.height / 2, width: r.width }; }');
          const [one, two] = [await look(), (await sleep(60), await look())];
          return one.length > 0 && JSON.stringify(one) === JSON.stringify(two) && two[0];
        });
        await h.press(track.x + 1 + (track.width - 2) * 0.95, track.y);
        await until('问得出正套着效果', async () => (await h.artifact('focus', {})).open.find((one) => one.file === name)?.trying !== undefined);
        const trying = await dark('套着效果', `没亮：正套着「${KNOB.title}」的效果`);
        await h.shot(`back-trying-${IOS ? 'iphone' : 'mac'}`);
        await h.write('never.html', PAGE);
        const never = await h.artifact('point', { file: 'never.html', at: ['周末去露营'] });
        assert.equal(never.shown, false);
        assert.ok(never.message.startsWith('没有画面开着这份文件'), never.message);
        assert.equal(await drawn(), 0);
        return [old, trying, `没开过：${never.message}`].join('｜');
      },
    },
    {
      id: 'back-old', title: '0.2.3、0.3.7 留下的批注：打开就看得见、钉在原处，助手拿得到地址、照抄指回去圈得对',
      async run() {
        const all = [];
        for (const version of OLD_VERSIONS) {
        const old = await h.placeOld('old.html', version);
        const name = await h.open(old.content, { name: old.name });
        const kinds = ['element', 'words'];
        const wanted = { element: { n: await numberOf('h1') }, words: { n: await numberOf('p'), few: [0, '周日下午回'] } };
        // 网页的图钉没开过是收着的（0.3.7 也一样）：右上角有条数，点眼睛才铺出来。
        // Mac 上写着「批注 2」，手机上只有数。
        await until('右上角有批注条数', () => run(`[...document.querySelectorAll('.ca-chrome .cc-tr button')].some((one) => /^(批注\\s*)?${old.count}$/.test(one.innerText.trim()))`));
        if (await run(`${DESK}.eye.get().hidden`)) await h.click('.ca-chrome [data-id="marks"]');
        const marks = await until('两枚图钉', async () => {
          const all = await run(`(__rig.sent.marks?.marks ?? []).filter((one) => one.look === 'mark')`);
          return all.length === old.count && all;
        });
        for (const kind of kinds) assert.deepEqual(marks.find((one) => one.id.split('\n')[1] === old.thread(kind))?.at, wanted[kind], `${kind}：图钉不在原处`);
        await sleep(400);
        await h.shot(`back-old-comments-${version}-${IOS ? 'iphone' : 'mac'}`);
        const got = [];
        for (const [kind, want] of [['element', /#dom\/n\d+「周末去露营」$/], ['words', /#dom\/n\d+\[\d+:\d+\]「周日下午回」$/]]) {
          const [place] = (await h.artifact('threads', { file: name, thread: old.thread(kind) })).thread.places;
          assert.match(place.at, want);
          const answer = await point(name, [place.at]);
          assert.equal(answer.shown, true, JSON.stringify(answer));
          const [ring] = await until('交给框里了', async () => { const all = await pointed(); return all.length === 1 && all; });
          assert.deepEqual(ring.at, wanted[kind], `${kind}：圈的不是原处`);
          await sleep(400);
          await h.shot(`back-old-comments-${kind}-${version}-${IOS ? 'iphone' : 'mac'}`);
          await clear(name);
          got.push(place.at);
        }
        all.push(`${version}：${got.join('；')}`);
        }
        return all.join('｜');
      },
    },
    {
      id: 'back-forms', title: '照旧技能的写法只给原文，指一次',
      async run() {
        const name = await h.open(PAGE);
        const answer = await point(name, ['名额二十个']);
        assert.equal(answer.shown, true, JSON.stringify(answer));
        const [mark] = await until('交给框里了', async () => { const all = await pointed(); return all.length === 1 && all; });
        assert.equal(mark.at.n, await numberOf('#join p'));
        return JSON.stringify(answer.places.map(({ at }) => at));
      },
    },
  ];
}

// ---- 图片 ----

/** `h` 是 harness-image.mjs 的那套工具。「原处」照屏幕上量：层占着的框、点的那一点、圈的那一块。 */
export function backImageSteps(h) {
  const { run, each, until, sleep, IOS, DESK, onPage, u, tool, stored } = h;
  const kind = IOS ? 'iphone' : 'mac';
  const rings = () => each('.ca-point-ring', '(node) => { const r = node.getBoundingClientRect(); return r.width ? [r.left, r.top, r.right, r.bottom] : null; }').then((all) => all.filter(Boolean));
  const boxOf = async (layer) => {
    const [l, t, r, b] = await run(`${DESK}.sight.box(${DESK}.docs(), '${layer}')`);
    return [...await onPage([l, t]), ...await onPage([r, b])];
  };
  /** 圈比框往外让几像素。 */
  const around = (ring, [l, t, r, b]) => [l - 6, t - 6, r + 6, b + 6].every((one, i) => Math.abs(one - ring[i]) <= 3);
  const middle = ([l, t, r, b]) => [(l + r) / 2, (t + b) / 2];
  /** 画面上只有一个圈，而且合 `right`；`want` 写进没等到时的那一句。 */
  const ringed = (what, want, right) => until(`${what}：圈在原处`, async () => {
    const all = await rings();
    return all.length === 1 && right(all[0]);
  }).catch(async (error) => { throw new Error(`${error.message}：${JSON.stringify({ rings: await rings(), want })}`); });
  const atBox = async (what, box) => ringed(what, box, (ring) => around(ring, box));
  const atPoint = async (what, point) => ringed(what, point, (ring) => Math.hypot(middle(ring)[0] - point[0], middle(ring)[1] - point[1]) < 4);
  const point = async (name, at) => {
    const answer = await tool('point', { file: name, at: [at], say: '是这处吗' });
    assert.equal(answer.shown, true, JSON.stringify(answer));
    return answer;
  };
  const clear = async (name) => {
    await tool('point', { file: name, at: [] });
    await until('上一处收掉了', async () => (await rings()).length === 0);
  };
  /** 一层里一点的地址 → 那一层的地址。 */
  const whole = (at) => at.replace(/\[[^\]]*\]$/, '');
  const addressOf = async (name, words) => {
    const { threads } = await tool('threads', { file: name });
    const { id } = threads.find((one) => one.last.text === words);
    const { places } = (await tool('threads', { file: name, thread: id })).thread;
    assert.equal(places.length, 1, JSON.stringify(places));
    return places[0].at;
  };

  return [
    {
      id: 'back-say', title: '点着标题、照片上一点、圈一块，各说一句；助手照抄地址指回去，圈的就是原处',
      async run() {
        const { name } = await h.layered();
        await h.visit(name);
        const ink = await h.inkOf('title');
        await h.tapPaper(ink);
        await h.say('字再大一点');
        await run(`(${DESK}.hold({}), null)`);
        await h.tapPaper(u(0.5, 0.45));
        await h.say('这儿有个污点');
        await run(`(${DESK}.hold({}), null)`);
        await h.bar('area');
        await until('拿着圈', () => run(`${DESK}.hand.get().tool === 'area'`));
        const [from, to] = [await onPage(u(0.6, 0.12)), await onPage(u(0.8, 0.3))];
        await h.stroke(IOS ? h.line(from, to) : [from, to]);
        const area = await until('圈好了', () => run(`${DESK}.ring.ring()?.area`));
        // 圈出来的那一块（画布坐标的外框）。手机上拿着圈的时候画面会让地方，屏幕位置到查的时候现量。
        const corners = [[Math.min(...area.map(([x]) => x)), Math.min(...area.map(([, y]) => y))], [Math.max(...area.map(([x]) => x)), Math.max(...area.map(([, y]) => y))]];
        await h.say('这一块再暖一点', false, h.BY_RING);
        await run(`(${DESK}.hold({}), null)`);
        // 图头一回整张画出来之前，助手指哪儿页面都答「图还没画出来」：等它画完再指。
        await until('图画出来了', () => run(`${DESK}.stage.painted()`), 15_000);
        const got = [];
        for (const [what, words, want, check] of [
          ['layer', '字再大一点', /#layers\/title\[-?\d+,-?\d+\]$/, async (label) => atPoint(label, await onPage(ink))],
          ['point', '这儿有个污点', /#layers\/photo\[\d+,\d+\]$/, async (label) => atPoint(label, await onPage(u(0.5, 0.45)))],
          ['area', '这一块再暖一点', /#layers\/photo\[\d+,\d+,\d+,\d+\]$/, async (label) => atBox(label, [...await onPage(corners[0]), ...await onPage(corners[1])])],
        ]) {
          const at = await addressOf(name, words);
          assert.match(at, want);
          await point(name, at);
          await check(what);
          await sleep(400);
          await h.shot(`back-${what}-${kind}`);
          await clear(name);
          got.push(at);
        }
        // 说的是点着的那一点；要圈整层，写那一层。
        await point(name, whole(got[0]));
        await atBox('整层', await boxOf('title'));
        await clear(name);
        return got.join('；');
      },
    },
    {
      id: 'back-typing', title: '人接着打字、还没存：同样的地址再指一次，圈还在原处',
      async run() {
        const { name, id } = await h.layered();
        await h.visit(name);
        await h.tapPaper(u(0.5, 0.45));
        await h.say('这儿有个污点');
        await run(`(${DESK}.hold({}), null)`);
        const ink = await h.inkOf('title');
        await h.tapPaper(ink);
        await h.say('字再大一点');
        await run(`(${DESK}.hold({}), null)`);
        const [spot, words] = [await addressOf(name, '这儿有个污点'), await addressOf(name, '字再大一点')];
        await h.twice(...await onPage(ink));
        await until('输入框开了', () => run("document.activeElement?.classList.contains('im-edit') ?? false"));
        await h.type('！！');
        await until('打上了', () => run("(document.querySelector('.im-edit:not([data-done])')?.value ?? '').includes('！！')"));
        assert.equal((await stored(id)).title.text.t, '周末领养日', '打着的字不该已经存了');
        await point(name, spot);
        await atPoint('打着字时照片上的点', await onPage(u(0.5, 0.45)));
        await clear(name);
        await point(name, words);
        await atPoint('打着字时字上的那一点', await onPage(ink));
        await clear(name);
        await point(name, whole(words));
        await atBox('打着字时那一层字', await boxOf('title'));
        await sleep(400);
        await h.shot(`back-typing-${kind}`);
        assert.equal((await stored(id)).title.text.t, '周末领养日');
        return '没存时照片上的点、字上的点照旧；那一层字圈在打字前的框上（中心没动），没跟着没存的字变宽';
      },
    },
    {
      id: 'back-away', title: '人在看旧版本、正套着旋钮、没开着这份文件：指了不亮，回话照实说',
      async run() {
        const { name, id } = await h.layered();
        await h.visit(name);
        const title = (await stored(id)).title;
        await h.agent(id, { title: { ...title, at: [title.at[0], title.at[1] - 60] } });
        await until('助手挪的到了', () => run(`${DESK}.layer('title').at[1] === ${title.at[1] - 60}`));
        const dark = async (what, begins) => {
          const answer = await tool('point', { file: name, at: ['logo'], say: '看这里' });
          assert.equal(answer.shown, false, `${what}：${JSON.stringify(answer)}`);
          assert.ok(answer.message.startsWith(begins), `${what}：${answer.message}`);
          await sleep(400);
          assert.equal((await rings()).length, 0, `${what}：画出来了`);
          return `${what}：${answer.message}`;
        };
        const rows = '.ca-chrome [data-layer="name"] .cc-versions button';
        if (IOS) await run('(window.__codaArtifacts.chrome.motion.tapped(), null)');
        await h.click('.ca-chrome .cc-tl [data-opens="name"]');
        await until('版本列出来', async () => (await each(rows)).length >= 2);
        const listed = await each(rows, '(node) => node.dataset.id');
        await h.click(`${rows}[data-id="${listed.at(-1)}"]`);
        await until('看着旧版本', () => run(`${DESK}.viewing()`));
        await until('问得出是旧版本', async () => (await tool('focus', {})).open.find((one) => one.file === name)?.old === true);
        const old = await dark('旧版本', '没亮：人在看旧版本');
        await h.shot(`back-old-version-${kind}`);
        await h.click('button', '看现在的');
        await until('回到现在就亮', async () => (await rings()).length === 1);
        await until('报上来的是现在这一版', async () => (await tool('focus', {})).open.find((one) => one.file === name)?.old !== true);
        await clear(name);
        const { thread } = await tool('propose', {
          file: name, at: 'title', say: '大小你自己挑', title: '标题的大小',
          controls: [{ id: 'size', kind: 'slider', label: '字号', min: 20, max: 400, step: 1, value: title.text.size }],
          compute: "(inputs, artifact, kit) => kit.set('title', { 'text.size': inputs.size })",
        });
        await until('提议到了页面上', () => h.has(`[data-comment-pin="${thread}"][data-opens="tune"]`));
        await h.openTunePanel(thread);
        const grip = () => each('[data-tune-panel] .cds-tune-slider', '(node) => { const { x, y, width, height } = node.getBoundingClientRect(), thumb = node.querySelector(".cds-tune-slider-thumb").getBoundingClientRect(); return [x, y + height / 2, width, thumb.x + thumb.width / 2]; }').then(([one]) => one);
        await until('滑块出来了', grip);
        await sleep(300);
        const [x, y, width, thumb] = await grip();
        await h.stroke(IOS ? h.line([thumb, y], [x + width * 0.9, y]) : [[thumb, y], [x + width * 0.9, y]]);
        await until('问得出正套着效果', async () => (await tool('focus', {})).open.find((one) => one.file === name)?.trying !== undefined);
        const trying = await dark('套着旋钮', '没亮：正套着「标题的大小」的效果');
        await h.shot(`back-trying-${kind}`);
        await writeFile(join(h.workspace, 'never.png'), await readFile(join(h.workspace, name)));
        const never = await tool('point', { file: 'never.png', at: ['photo'], say: '看这里' });
        assert.equal(never.shown, false);
        assert.ok(never.message.startsWith('没有画面开着这份文件'), never.message);
        return [old, trying, `没开过：${never.message}`].join('｜');
      },
    },
    {
      id: 'back-forms', title: '照旧技能的写法只给层编号，指一次',
      async run() {
        const { name } = await h.layered();
        await h.visit(name);
        const answer = await point(name, 'logo');
        await atBox('只给层编号', await boxOf('logo'));
        return JSON.stringify(answer.places.map(({ at }) => at));
      },
    },
    {
      id: 'back-old', title: '0.3.7 留下的批注：打开就看得见、钉在原处，助手拿得到地址、照抄指回去圈得对',
      async run() {
        const old = await h.placeOld('old.png');
        await h.visit(old.name);
        const pin = (what) => each(`[data-comment-pin="${old.thread(what)}"]`, '(node) => { const r = node.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }').then(([one]) => one);
        const off = ([x, y], [l, t, r, b]) => Math.hypot(Math.max(l - x, 0, x - r), Math.max(t - y, 0, y - b));
        const gaps = [];
        for (const [what, at] of [['point', [75, 60]], ['area', [270, 120]]]) {
          const rect = await until(`${what}的图钉出来`, () => pin(what));
          const gap = off(await onPage(at), rect);
          assert.ok(gap <= 12, `${what}的图钉不在原处：${JSON.stringify({ gap, rect, at: await onPage(at) })}`);
          gaps.push(Math.round(gap));
        }
        await sleep(400);
        await h.shot(`back-old-comments-${kind}`);
        const got = [`图钉离原处 ${gaps.join('、')} 像素`];
        for (const [what, want, check] of [
          ['point', /#layers\/photo\[75,60\]$/, async (label) => atPoint(label, await onPage([75, 60]))],
          ['area', /#layers\/photo\[180,120,90,50\]$/, async (label) => atBox(label, [...await onPage([180, 120]), ...await onPage([270, 170])])],
        ]) {
          const [place] = (await tool('threads', { file: old.name, thread: old.thread(what) })).thread.places;
          assert.match(place.at, want);
          await point(old.name, place.at);
          await check(`旧批注的${what}`);
          await sleep(400);
          await h.shot(`back-old-comments-${what}-${kind}`);
          await clear(old.name);
          got.push(place.at);
        }
        return got.join('；');
      },
    },
  ];
}
