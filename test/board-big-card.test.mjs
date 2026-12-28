// 指着文件的链接卡带上 w、h 就是大卡（看得到里面的文件）：数据怎么收、多大、能不能转和缩放、撤销、放大和收小。
// 随机的几条按种子重放：CARD_SEEDS=起-止。
import assert from 'node:assert/strict';
import test from 'node:test';
import { adoptPage, core, useBoard } from './support/adopt-page.mjs';
import { editorSource } from './support/editor.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { boardKit } from '../plugin/lib/proposal/kits/board.mjs';
import { createRunner } from '../plugin/lib/proposal/sandbox.mjs';
import { nodeSpawn } from '../plugin/skills/board/scripts/node-spawn.mjs';

const load = editorSource({
  'whiteboard-editor/src/services/session': 'export const session = () => globalThis.__adoptPage.session, maybeSession = session;',
  'whiteboard-editor/src/elements/embed-control': 'export const focusBoardHome = () => {}; export const isInSelectionBar = () => false;',
});
const describer = await load('whiteboard-editor/src/elements/describe');

const small = (more = {}) => ({ type: 'link', id: 'k', x: 10, y: 20, href: 'docs/plan.md#时间', title: '发布计划', ...more });
const big = (more = {}) => small({ w: 480, h: 360, ...more });
const normalized = (raw) => core.tryNormalizeElement(raw);
const size = (element) => [element.w, element.h];
const [from, to] = (process.env.CARD_SEEDS ?? '1-40').split('-').map(Number);

test('收大卡：两个都是有限的数、指着工作目录里的文件才收；取整、夹进范围，大卡没有 turn', () => {
  assert.deepEqual(Object.keys(normalized(big())), ['type', 'id', 'x', 'y', 'w', 'h', 'href', 'title']);
  assert.deepEqual(size(normalized(big({ w: 480.4, h: 359.6 }))), [480, 360]);
  assert.deepEqual(size(normalized(big({ w: 1, h: 1 }))), [240, 160]);
  assert.deepEqual(size(normalized(big({ w: 1e9, h: 1e9 }))), [1600, 1600]);
  assert.equal(normalized(big({ turn: 30 })).turn, undefined);
  assert.equal(normalized(small({ turn: 30 })).turn, 30, '小卡照旧能转');
  for (const bad of [{ w: 480 }, { h: 360 }, { w: '480', h: 360 }, { w: NaN, h: 360 }, { w: 480, h: Infinity }, { w: null, h: null }]) {
    const element = normalized(small({ ...bad, turn: 30 }));
    assert.deepEqual([...size(element), element.turn], [undefined, undefined, 30], JSON.stringify(bad));
  }
  for (const href of ['https://example.com/a.md', 'coda://threads/abc', 'mailto:a@b.co', '#element=k2', 'open-artifacts://artifact/art_abc123abc123']) {
    const element = normalized(big({ href, turn: 30 }));
    assert.deepEqual([...size(element), element.turn], [undefined, undefined, 30], href);
  }
});

test('多大、能不能转、能不能缩放，都按元素问', () => {
  const [little, large] = [normalized(small({ turn: 15 })), normalized(big())];
  assert.deepEqual([core.isBigLink(little), core.isBigLink(large)], [false, true]);
  assert.deepEqual([core.linkSize(little), core.linkSize(large)], [{ w: 320, h: 56 }, { w: 480, h: 360 }]);
  assert.deepEqual([core.isRotatableElement(little), core.isRotatableElement(large)], [true, false]);
  assert.deepEqual([core.isResizableElement(little), core.isResizableElement(large)], [false, true]);
  assert.deepEqual([core.elementTurn(little), core.elementTurn(large)], [15, 0]);
  assert.deepEqual(core.elementLayoutBox(large), { x: 10, y: 20, w: 480, h: 360 });
  assert.deepEqual(core.elementLayoutBox(little), { x: 10, y: 20, w: 320, h: 56 });
  const note = core.tryNormalizeElement({ type: 'note', id: 'n', x: 0, y: 0 });
  assert.deepEqual([core.isRotatableElement(note), core.isResizableElement(note)], [true, true]);
  const turning = core.rotatableSelection([little, { ...large, id: 'big' }], new Set(['k', 'big']));
  assert.deepEqual([turning.items.map((one) => one.id), turning.upright], [['k'], ['link']]);
});

/** 把 `element` 的选框从 `box` 拖成 `next`（拖的是 `edge` 那一边）。 */
const resize = (element, edge, next) => {
  const content = core.parseBoardContent({ elements: [element] });
  const box = core.elementLayoutBox(content.elements[0]);
  const drag = { before: content, members: new Map([[element.id, box]]), start: box, edge, freeEnds: new Map() };
  return core.applyResizeDrag(content.elements, drag, next, {})[0];
};

test('缩放：大卡夹在范围里，不动的那一边不挪；小卡只跟着挪', () => {
  const rect = (one) => [one.x, one.y, one.w, one.h];
  assert.deepEqual(rect(resize(big(), { x: 'right', y: 'bottom' }, { x: 10, y: 20, w: 600, h: 500 })), [10, 20, 600, 500]);
  assert.deepEqual(rect(resize(big(), { x: 'right', y: 'bottom' }, { x: 10, y: 20, w: 100, h: 3000 })), [10, 20, 240, 1600]);
  // 左上角拖过头：右边（490）和下边（380）不动。
  assert.deepEqual(rect(resize(big(), { x: 'left', y: 'top' }, { x: 390, y: 300, w: 100, h: 80 })), [250, 220, 240, 160]);
  assert.deepEqual(rect(resize(big(), { x: 'left', y: 'top' }, { x: -2000, y: -2000, w: 2490, h: 2380 })), [-1110, -1220, 1600, 1600]);
  // 左边带小数：取整以后右边照样不动。
  const half = resize(big(), { x: 'left', y: null }, { x: -0.4, y: 20, w: 490.4, h: 360 });
  assert.ok(Math.abs(half.x + half.w - 490) < 1e-9, `右边在 ${half.x + half.w}`);
  const little = resize(small(), { x: 'right', y: 'bottom' }, { x: 40, y: 50, w: 640, h: 112 });
  assert.deepEqual([little.x, little.y, little.w, little.h], [40, 50, undefined, undefined]);
});

test('读屏：大卡说看得到里面的文件，小卡照旧', () => {
  const describe = (element) => [core.tryNormalizeElement(element)].map((one) => describer.describeElement(one, new Map([[one.id, one]])))[0];
  assert.equal(describe(big()), '看得到里面的文件, “发布计划”');
  assert.equal(describe(small()), '文件链接, “发布计划”');
});

test('复制粘贴大卡元素，大小留着；粘贴一段链接文字出小卡', () => {
  const content = core.parseBoardContent({ elements: [big()] });
  const pasted = core.pasteElements(content, content.elements, 24, 24);
  const copy = pasted.content.elements.find((one) => one.id !== 'k');
  assert.deepEqual([...size(copy), copy.href], [480, 360, 'docs/plan.md#时间']);
  assert.equal(core.linkCardFromPaste('#element=abc', [], { x: 0, y: 0 }, 24).w, undefined);
});

/* ---- 撤销（退一步只退之后没人动过的那几样：采纳的那一步走这里） ---- */

const board = (...elements) => core.parseBoardContent({ elements });
const change = (content, fields) => core.parseBoardContent({ elements: content.elements.map((one) => ({ ...one, ...fields })) });
const turnBack = (diff, content, direction = 'back') => core.applyBoardDiff(content, core.withoutLaterChanges(diff, content, direction), direction);
const only = (content) => content.elements[0];

test('撤销放大：之后别处改过宽或高，两个都不退；没人动过就照常退', () => {
  const [before, after] = [board(small()), board(big())];
  const diff = core.diffBoardContents(before, after);
  assert.deepEqual(size(only(turnBack(diff, after))), [undefined, undefined]);
  assert.deepEqual(size(only(turnBack(diff, change(after, { w: 600 })))), [600, 360]);
  assert.deepEqual(size(only(turnBack(diff, change(after, { h: 700 })))), [480, 700]);
});

test('重做放大：撤销以后别处自己放大过，不盖掉', () => {
  const [before, after] = [board(small()), board(big())];
  const diff = core.diffBoardContents(before, after);
  assert.deepEqual(size(only(turnBack(diff, before, 'forward'))), [480, 360]);
  assert.deepEqual(size(only(turnBack(diff, board(big({ w: 800, h: 200 })), 'forward'))), [800, 200]);
});

test('改大小那一步撤销时别处已经收成小卡：保持小卡；别处挪位置不相干', () => {
  const [before, after] = [board(big()), board(big({ w: 600 }))];
  const diff = core.diffBoardContents(before, after);
  assert.deepEqual(size(only(turnBack(diff, board(small())))), [undefined, undefined]);
  const moved = only(turnBack(diff, change(after, { x: 900 })));
  assert.deepEqual([moved.x, ...size(moved)], [900, 480, 360]);
});

test('带角度的小卡放大再撤销，角度回来；之后别处改过宽的，留大卡、不带角度', () => {
  const [before, after] = [board(small({ turn: 30 })), board(big())];
  const diff = core.diffBoardContents(before, after);
  assert.equal(only(turnBack(diff, after)).turn, 30);
  const widened = only(turnBack(diff, change(after, { w: 600 })));
  assert.deepEqual([...size(widened), widened.turn], [600, 360, undefined]);
});

/** 照编辑器那样提交一步，回答撤销、重做和现在的那张卡。普通的撤销、重做不先去掉别人改过的，靠合并那一层。 */
async function stepped(before, after) {
  const { createBoardStepCommitter } = await load('whiteboard-core/src/history/board-steps');
  const env = { live: board(before) };
  createBoardStepCommitter({ content: () => env.live, setContent: (next) => { env.live = next; } }, { seed: (step) => { env.step = step; } })('一步', env.live, board(after));
  return { undo: () => env.step.undo(), redo: () => env.step.do(), put: (element) => { env.live = board(element); }, now: () => only(env.live) };
}

test('普通撤销、重做：链接卡的宽高是一对，有一个和这一步留下的不同，就两个都留现在的', async () => {
  const looked = await stepped(small({ turn: 30 }), big());
  looked.put(big({ w: 600 }));
  looked.undo();
  assert.deepEqual([...size(looked.now()), looked.now().turn], [600, 360, undefined], '别处改过宽');
  looked.redo();
  assert.deepEqual(size(looked.now()), [600, 360], '重做也不盖');
  looked.put(big({ h: 700, x: 900 }));
  looked.undo();
  assert.deepEqual([looked.now().x, ...size(looked.now())], [900, 480, 700], '别处改过高');
  looked.put(big({ x: 900, title: '改名' }));
  looked.undo();
  assert.deepEqual([looked.now().x, looked.now().title, ...size(looked.now()), looked.now().turn], [900, '改名', undefined, undefined, 30], '没人动过宽高就照常退');
  looked.put(big({ w: 800, h: 200 }));
  looked.redo();
  assert.deepEqual(size(looked.now()), [800, 200], '撤销以后别处自己放大过');

  const wider = await stepped(big(), big({ w: 700, title: '新' }));
  wider.put(small({ title: '新' }));
  wider.undo();
  assert.deepEqual([wider.now().title, ...size(wider.now())], ['发布计划', undefined, undefined], '别处收成了小卡：保持小卡，这一步的别的字段照退');
  const shrunk = await stepped(big(), small());
  shrunk.put(big({ w: 300 }));
  shrunk.undo();
  assert.deepEqual(size(shrunk.now()), [300, 360]);
});

test('整份换成一个样子（恢复旧版本、刚做的那一步）不走这条保护，照给的来', () => {
  const [before, after] = [board(small()), board(big())];
  const diff = core.diffBoardContents(before, after);
  assert.deepEqual(size(only(core.applyBoardDiff(board(big({ w: 600 })), diff, 'forward', true))), [480, 360]);
});

/* ---- 放大、收小：真的编辑器、同步和撤销栈 ---- */

const cards = {
  'elements/k': { ...small({ turn: 30 }) },
  'elements/web': { type: 'link', x: 0, y: 200, href: 'https://example.com/', kind: 'web' },
};

async function cardPage(t, options = {}) {
  const env = await adoptPage(t, { compute: '() => []', elements: cards, ...options });
  const page = await env.open();
  const services = await load('whiteboard-editor/src/services/link-size');
  const now = (id = 'k') => useBoard.getState().byId.get(id);
  await waitFor(now, '卡在');
  return { env, page, now, ...services };
}

test('看里面放 480×360、左上角不动；收成小卡去掉 w、h；各是一步撤销', async (t) => {
  const { env, page, now, lookInside, shrinkCard } = await cardPage(t);
  lookInside('k');
  assert.deepEqual([now().x, now().y, ...size(now()), now().turn], [10, 20, 480, 360, undefined]);
  page.undo();
  assert.deepEqual([...size(now()), now().turn], [undefined, undefined, 30], '一步撤销连角度带回来');
  assert.equal(page.history().canUndo, false);
  page.redo();
  assert.deepEqual(size(now()), [480, 360]);
  shrinkCard('k');
  assert.deepEqual(size(now()), [undefined, undefined]);
  page.undo();
  assert.deepEqual(size(now()), [480, 360]);
  await page.quiet();
  assert.deepEqual(size((await env.docs())['elements/k']), [480, 360]);
});

test('不该动的不动：网页链接、已经是大卡、已经是小卡、锁着的、没有的，都不留撤销', async (t) => {
  const { page, now, lookInside, shrinkCard } = await cardPage(t, { elements: { ...cards, 'elements/held': small({ locked: true }) } });
  lookInside('web');
  shrinkCard('k');
  lookInside('held');
  lookInside('nobody');
  assert.deepEqual([...size(now('web')), ...size(now('held'))], [undefined, undefined, undefined, undefined]);
  assert.equal(page.history().canUndo, false);
  lookInside('k');
  lookInside('k');
  page.undo();
  assert.equal(page.history().canUndo, false, '第二下没有再记一步');
  await page.doc.flush();
});

test('采纳方案把卡放大，之后别处改了宽，撤销采纳不丢那一笔', async (t) => {
  const compute = '() => [{ op: "update", path: "elements/k", patch: { w: 480, h: 360 } }]';
  const { env, page, now } = await cardPage(t, { compute, elements: { 'elements/k': small() } });
  await page.turn(2);
  await page.adopt();
  await waitFor(() => now().w === 480, '采纳写进来了');
  await env.others({ op: 'update', path: 'elements/k', patch: { w: 600 } });
  await waitFor(() => now().w === 600, '这一页听到了');
  page.undo();
  assert.deepEqual(size(now()), [600, 360]);
  await page.quiet();
  assert.deepEqual(size((await env.docs())['elements/k']), [600, 360]);
});

test('看里面以后别的窗口改了宽，再撤销：那一笔不丢，存下的也是它', async (t) => {
  const { env, page, now, lookInside } = await cardPage(t);
  lookInside('k');
  await page.quiet();
  await env.others({ op: 'update', path: 'elements/k', patch: { w: 600 } });
  await waitFor(() => now().w === 600, '这一页听到了');
  page.undo();
  assert.deepEqual(size(now()), [600, 360]);
  await page.quiet();
  assert.deepEqual(size((await env.docs())['elements/k']), [600, 360]);
});

/* ---- 随机 ---- */

const ODD = [undefined, null, NaN, Infinity, -Infinity, '480', true, {}, -5, 0, 1, 159.4, 239.5, 240, 481.7, 1600, 1600.4, 99999];
const HREFS = ['docs/plan.md', '../a b.html#x', 'board.board.json', 'https://example.com/', 'coda://threads/abc', 'mailto:a@b.co', '#element=k2'];

function sample(rand) {
  const more = {};
  for (const key of ['w', 'h']) if (rand.next() < 0.8) more[key] = rand.next() < 0.5 ? rand.pick(ODD) : rand.next() * 2000 - 100;
  return small({
    ...more,
    x: rand.int(4000) - 2000,
    href: rand.pick(HREFS),
    ...(rand.next() < 0.5 ? { turn: rand.int(360) - 180 } : {}),
    ...(rand.next() < 0.3 ? { locked: true } : {}),
    ...(rand.next() < 0.3 ? { groups: ['g1'] } : {}),
  });
}

test(`随机：规整两次和一次一样；旧版写回只少 w、h（种子 ${from} 到 ${to}）`, () => {
  for (let seed = from; seed <= to; seed += 1) {
    const rand = random(seed);
    for (let round = 0; round < 50; round += 1) {
      const raw = sample(rand);
      const said = `种子 ${seed} 第 ${round} 个 ${JSON.stringify(raw)}`;
      const once = normalized(raw);
      assert.deepEqual(normalized(once), once, said);
      assert.equal(JSON.stringify(normalized(JSON.parse(JSON.stringify(once)))), JSON.stringify(once), `${said}：存盘再读`);
      assert.equal('w' in once, 'h' in once, `${said}：半对`);
      if (core.isBigLink(once)) {
        assert.ok(once.w >= 240 && once.w <= 1600 && once.h >= 160 && once.h <= 1600, said);
        assert.ok(Number.isInteger(once.w) && Number.isInteger(once.h) && once.turn === undefined, said);
      }
      // 旧版不认 w、h，读进去就丢掉：和它比，小卡一模一样，大卡只多 w、h、少 turn。
      const { w: _w, h: _h, ...unsized } = raw;
      const old = normalized(unsized);
      if (core.isBigLink(once)) {
        const { w, h, ...rest } = once;
        const { turn: _turn, ...upright } = old;
        assert.deepEqual(rest, upright, `${said}：别的字段不丢`);
      } else assert.deepEqual(once, old, `${said}：别的字段不丢`);
      // 旧版写回来的那一份，这一版读了原样。
      assert.deepEqual(normalized(old), old, said);
    }
  }
});

test(`随机：撤销、重做一步，宽高要么是这一步的，要么是别人后来的，不会混成一对（种子 ${from} 到 ${to}）`, () => {
  for (let seed = from; seed <= to; seed += 1) {
    const rand = random(seed);
    const card = () => ({
      ...(rand.next() < 0.3 ? small({ ...(rand.next() < 0.5 ? { turn: 30 } : {}) }) : big({ w: rand.pick([240, 480, 600]), h: rand.pick([160, 360, 700]) })),
      x: rand.pick([10, 20]), title: rand.pick(['甲', '乙']),
    });
    for (let round = 0; round < 50; round += 1) {
      const [before, after, held] = [board(card()), board(card()), board(card())];
      const diff = core.diffBoardContents(before, after);
      if (!diff) continue;
      for (const [direction, left, wanted] of [['back', after, before], ['forward', before, after]]) {
        const now = rand.next() < 0.3 ? left : held;
        const kept = JSON.stringify(size(only(now))) !== JSON.stringify(size(only(left)));
        const said = `种子 ${seed} 第 ${round} 个 ${direction} ${JSON.stringify([only(left), only(wanted), only(now)])}`;
        for (const turned of [core.applyBoardDiff(now, diff, direction), turnBack(diff, now, direction)]) {
          assert.deepEqual(size(only(turned)), size(only(kept ? now : wanted)), said);
          assert.deepEqual(core.parseBoardContent(turned), turned, `${said}：存得下`);
        }
      }
    }
  }
});

/* ---- 方案里的现成算法（白板 kit） ---- */

const artifact = (...elements) => ({ docs: Object.fromEntries(elements.map(({ id, ...data }) => [`elements/${id}`, data])), boxes: {} });

test('kit：大卡按自己的大小量，转不了、能缩放；小卡照旧', () => {
  const kit = boardKit(artifact(big({ x: 0, y: 0 }), small({ id: 's', x: 600, y: 0 })));
  assert.deepEqual(kit.box('k'), { x: 0, y: 0, w: 480, h: 360 });
  assert.deepEqual(kit.box('s'), { x: 600, y: 0, w: 320, h: 56 });
  assert.deepEqual(kit.resize(['s'], 2), []);
  assert.deepEqual(kit.resize(['k'], 1.5), [{ op: 'update', path: 'elements/k', patch: { w: 720, x: -120, h: 540, y: -90 } }]);
  assert.deepEqual(kit.resize(['k'], 0.01), [{ op: 'update', path: 'elements/k', patch: { w: 240, x: 120, h: 160, y: 100 } }]);
  const shaken = kit.jitter(['k', 's'], { amount: 1, seed: 3, shift: 0, turn: 90 });
  assert.deepEqual(shaken.map((write) => write.path), ['elements/s']);
});

test('kit：先改大小再排，排的时候用的就是存下来的大小（直接用、在 Worker 里跑都一样）', async () => {
  const docs = artifact(small({ id: 'a', x: 0, y: 0, href: 'a.md' }), small({ id: 'b', x: 500, y: 0, href: 'b.md' }), small({ id: 'web', x: 0, y: 300, href: 'https://example.com/', turn: 10 }));
  const compute = (size) => `(inputs, artifact, kit) => {
    const sized = kit.merge(kit.set('a', ${JSON.stringify(size)}), kit.set('web', { w: 480, h: 360 }));
    const next = kit.after(sized);
    return kit.merge(sized, next.row(['a', 'b'], { x: 0, y: 0, gap: 24 }));
  }`;
  const runner = createRunner({ spawn: nodeSpawn, kit: boardKit, timeoutMs: 5000, firstTimeoutMs: 20_000 });
  try {
    for (const [size, saved] of [[{ w: 1, h: 1 }, 240], [{ w: 480.6, h: 9999 }, 481], [{ w: 5000, h: 300 }, 1600], [{ w: 480 }, 320]]) {
      const kit = boardKit(docs);
      const next = kit.after(kit.set('a', size));
      const stored = normalized({ ...docs.docs['elements/a'], id: 'a', ...size });
      const box = core.elementLayoutBox(stored);
      assert.deepEqual([next.box('a'), next.box('a').w], [box, saved], JSON.stringify(size));
      // 网址卡写了宽高也不是大卡：照旧能转。
      assert.deepEqual([kit.after(kit.set('web', { w: 480, h: 360 })).box('web').w, kit.after(kit.set('web', { w: 480, h: 360 })).element('web').turn], [320, 10]);
      const direct = new Function(`return ${compute(size)}`)()({}, docs, kit);
      const b = direct.find(({ path }) => path === 'elements/b');
      assert.equal(b.patch.x, saved + 24, '隔开的正好是 24');
      runner.load({ proposal: { controls: [], compute: compute(size) }, artifact: docs });
      const ran = await runner.run({});
      assert.deepEqual([ran.ok, ran.writes], [true, direct], ran.message);
    }
  } finally {
    runner.close();
  }
});
