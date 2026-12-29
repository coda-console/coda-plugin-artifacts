// 底边、选中条、右键接到外框以后：真的状态、动作和撤销，假外框收着交出去的条，测试从条上点。
// 查：点一下是撤销一步；别处删了、锁了、改了，条马上跟着变；办的事照点的那一刻算；一样的不重交；右键和「⋯」办完就收。
import assert from 'node:assert/strict';
import test from 'node:test';
import { random } from './support/random.mjs';
import { frame, hint, hintMany, hintPan, hintQuietly, listenForMenu, mayEdit, openContextMenu, openContextMenuAt, pageStyle, redo, selectPress, setBoardSnapshot, surfaceRef, toolsPage, undo, useBoard, useCamera, useComments, useSelection, useTool } from './support/tools-page.mjs';

const card = (x, y, more = {}) => ({ type: 'shape', kind: 'rounded', x, y, w: 200, h: 120, color: 'blue', text: '甲', ...more });
const START = {
  a: card(0, 0), b: card(240, 0, { text: '乙' }), n: { type: 'note', x: 0, y: 300, w: 180, h: 160, color: 'yellow', text: '便签', tilt: 0 },
  t: { type: 'text', x: 300, y: 300, text: '一段字', color: 'ink' }, l: { type: 'arrow', from: [0, 600], to: [200, 600], color: 'ink', head: 'end', dash: false },
  s: { type: 'sticker', x: 500, y: 3000, w: 60, h: 60, art: 'heart' },
};
const plain = (elements) => JSON.stringify(Object.entries(elements).sort(([one], [other]) => (one < other ? -1 : 1)));

test('条上点一下是撤销一步：颜色、字号、粗体、锁、副本、删除、箭头的线', async (t) => {
  const w = await toolsPage(t, START);
  const presses = {
    填充: ['a', () => w.pop('fill', 'color').pick('green')],
    字号: ['a', () => w.pop('size', 'text').pick(w.pop('size', 'text').options.find(({ value }) => value !== w.pop('size', 'text').value).value)],
    文字颜色: ['t', () => w.pop('text-color', 'color').pick('blue')],
    粗体: ['a', () => w.pop('bold').run()],
    锁: ['a', () => w.pop('lock').run()],
    副本: ['a', () => w.pop('duplicate').run()],
    删除: ['a', () => w.pop('delete').run()],
    箭头变虚线: ['l', () => w.pop('arrow-line', 'line').pick(w.pop('arrow-line', 'line').options.find(({ value }) => value !== w.pop('arrow-line', 'line').value).value)],
  };
  for (const [name, one] of Object.entries(presses)) {
    const [id, press] = one;
    w.select(id);
    await w.settle();
    const before = plain(w.here());
    press();
    const after = plain(w.here());
    assert.notEqual(after, before, `${name}：没有改`);
    undo();
    assert.equal(plain(w.here()), before, `${name}：撤销一步没回到原样`);
    redo();
    assert.equal(plain(w.here()), after, `${name}：重做一步没回来`);
    undo();
  }
});

test('别处删了、锁了、改了颜色，条马上跟着变；还有几样选着就换成剩下的', async (t) => {
  const w = await toolsPage(t, START);
  w.select('a');
  await w.settle();
  assert.equal(w.pop('fill', 'color').value, 'blue');
  await w.agent({ op: 'update', id: 'a', patch: { color: 'green' } });
  await w.arrived();
  await w.settle();
  assert.equal(w.pop('fill', 'color').value, 'green');
  await w.agent({ op: 'update', id: 'a', patch: { locked: true } });
  await w.arrived();
  await w.settle();
  assert.ok(w.popIds().includes('lock') && !w.popIds().includes('delete'), w.popIds().join(' '));
  await w.agent({ op: 'update', id: 'a', patch: { locked: false } });
  w.select('a', 'b');
  await w.arrived();
  await w.settle();
  await w.agent({ op: 'delete', id: 'a' });
  await w.arrived();
  await w.settle();
  w.pop('delete').run();
  assert.deepEqual([w.here().a, w.here().b], [undefined, undefined]);
  await w.settle();
  assert.equal(w.popIds(), null, '删光了条就没有了');
});

test('白板整份换掉、撤销栈没动，条也跟着变', async (t) => {
  const w = await toolsPage(t, START);
  w.select('a');
  await w.settle();
  const { board } = useBoard.getState();
  setBoardSnapshot({ ...board, content: { ...board.content, elements: board.content.elements.filter((one) => one.id !== 'a') } });
  await w.settle();
  assert.equal(w.popIds(), null);
});

test('办的事照点的那一刻算：条交出去以后、重画之前换了选中的，也落在新选中的上', async (t) => {
  const w = await toolsPage(t, START);
  w.select('a');
  await w.settle();
  const layer = w.pop('color');
  w.select('b');
  layer.rows().flat().find((one) => one.id === 'fill').pick('pink');
  assert.deepEqual([w.here().a.color, w.here().b.color], ['blue', 'pink']);
});

test('一样的不重交；层开着时照交，好重画里面的', async (t) => {
  const w = await toolsPage(t, START);
  w.select('a');
  await w.settle();
  const { selection } = w.chrome.handed;
  await w.agent({ op: 'update', id: 'n', patch: { text: '不相干' } });
  await w.arrived();
  await w.settle();
  assert.equal(w.chrome.handed.selection, selection, '没选中的变了，条不重交');
  w.chrome.layer = { id: 'color' };
  await w.agent({ op: 'update', id: 'n', patch: { text: '又改了' } });
  await w.arrived();
  await w.settle();
  assert.ok(w.chrome.handed.selection > selection);
});

test('条贴着选中的：平移、缩放、变大小、让位都叫外框重摆；一帧里合成两次', async (t) => {
  const w = await toolsPage(t, START);
  w.select('a');
  await w.settle();
  frame();
  const moves = () => w.chrome.moves;
  const camera = () => useCamera.getState();
  let last = moves();
  for (let i = 1; i <= 10; i += 1) camera().setCamera({ ...camera().camera, x: camera().camera.x + 1 });
  assert.equal(moves(), last + 1);
  frame();
  assert.equal(moves(), last + 2);
  frame();
  assert.equal(moves(), last + 2, '停下来就不再叫');
  last = moves();
  camera().setCamera({ ...camera().camera, zoom: camera().camera.zoom * 0.5 });
  assert.ok(moves() > last);
  frame();
  last = moves();
  camera().setViewport(900, 700);
  assert.ok(moves() > last);
});

test('外框盖住多少：看全部让开它', async (t) => {
  const w = await toolsPage(t, START);
  const seen = () => useCamera.getState().insets;
  assert.deepEqual(seen(), { top: 56, right: 16, bottom: 88, left: 16 });
  w.chrome.relayout({ dock: 'right', covered: { top: 60, right: 280, bottom: 0, left: 0 } });
  assert.deepEqual(seen(), { top: 68, right: 296, bottom: 24, left: 16 });
});

/** 画面上的一个节点：在 `id` 那一样上，或者哪样都不在。 */
const nodeOn = (id) => {
  globalThis.Element ??= class Element extends EventTarget {};
  return Object.assign(new globalThis.Element(), { closest: (selector) => (selector === '[data-wb-id]' && id ? { dataset: { wbId: id } } : null) });
};
const event = (type, more) => Object.assign(new Event(type, { cancelable: true }), more);

test('右键点在选中的箭头上，菜单还是它的：选中以后盖在上面的那条线不算空白处', async (t) => {
  const w = await toolsPage(t, START);
  surfaceRef.current = { getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  t.after(() => { surfaceRef.current = null; });
  const { camera } = useCamera.getState();
  const at = (x, y) => ({ x: (x - camera.x) * camera.zoom, y: (y - camera.y) * camera.zoom });
  const ids = () => w.chrome.now.menu().flat().map((one) => one.id);
  w.select('l');
  openContextMenuAt(at(100, 601), nodeOn(null));
  assert.ok(ids().includes('cut'), ids().join(' '));
  assert.deepEqual(useSelection.getState().ids, ['l']);
  openContextMenuAt(at(100, 660), nodeOn(null));
  assert.ok(ids().includes('select-all') && !ids().includes('cut'), '离得远了是空白处');
  assert.deepEqual(useSelection.getState().ids, []);
});

test('长按打开菜单：浏览器补来的那一下点击不算，下一次按下以后的照常', async (t) => {
  const w = await toolsPage(t, START, { platform: 'ios' });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const root = nodeOn('b');
  t.after(listenForMenu(root));
  const click = () => { const one = event('click'); window.dispatchEvent(one); return one.defaultPrevented; };
  const finger = { pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: 5, clientY: 5 };
  const hold = (ms) => {
    w.chrome.now.menu = null;
    root.dispatchEvent(event('pointerdown', finger));
    t.mock.timers.tick(ms);
    root.dispatchEvent(event('pointerup', finger));
    return w.chrome.now.menu !== null;
  };
  assert.equal(hold(200), false, '没按够');
  assert.equal(click(), false, '点一下照常');
  assert.equal(hold(500), true);
  assert.deepEqual(useSelection.getState().ids, ['b']);
  assert.equal(click(), true, '补来的那一下要吞掉');
  assert.equal(click(), false, '只吞一下');
  hold(500);
  window.dispatchEvent(event('pointerdown', finger));
  assert.equal(click(), false, '又按下了一次，是人点的');
  hold(500);
  t.mock.timers.tick(401);
  assert.equal(click(), false, '过了一会儿的也是人点的');
  t.mock.timers.reset();
});

test('iPhone 长按选着的几样里的一样：几样都还选着；没选着的只选它', async (t) => {
  const w = await toolsPage(t, START, { platform: 'ios' });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { camera } = useCamera.getState();
  const hold = (x, y, id) => {
    const screen = { x: (x - camera.x) * camera.zoom, y: (y - camera.y) * camera.zoom };
    const press = selectPress({ event: event('pointerdown', { pointerType: 'touch', pointerId: 1, isPrimary: true, button: 0, clientX: screen.x, clientY: screen.y }), screen, board: { x, y }, target: id, node: null });
    t.mock.timers.tick(500);
    press.cancel?.();
    return [...useSelection.getState().ids].sort().join();
  };
  w.select('a', 'b');
  assert.equal(hold(100, 60, 'a'), 'a,b');
  assert.equal(hold(90, 380, 'n'), 'n');
  t.mock.timers.reset();
});

test('右键和「⋯」：办一件事就收；开关和几个里挑一个的留着', async (t) => {
  const w = await toolsPage(t, START);
  openContextMenu({ at: { x: 5, y: 5 }, kind: 'board', board: { x: 700, y: 700 }, cell: null });
  let rows = w.chrome.now.menu().flat();
  let { closes } = w.chrome;
  const flip = rows.find((one) => one.kind === 'switch');
  flip.toggle(!flip.on);
  assert.equal(w.chrome.closes, closes, '开关不收');
  assert.equal(w.chrome.now.menu().flat().find((one) => one.id === flip.id).on, !flip.on, '开关跟着变');
  rows.find((one) => one.id === 'select-all').run();
  assert.equal(w.chrome.closes, closes + 1);
  assert.equal(useSelection.getState().ids.length, Object.keys(START).length);
  w.select('b');
  await w.settle();
  closes = w.chrome.closes;
  w.pop('more').rows().flat().find((one) => one.kind === 'act' && !one.disabled && !one.goto).run();
  assert.equal(w.chrome.closes, closes + 1);
  w.pop('duplicate').run();
  assert.equal(w.chrome.closes, closes + 1, '条上直接的一颗不用收');
});

test('画笔：粗细和橡皮写进当前的笔，拿着橡皮时换颜色就回到笔；再拿一次画笔不会放下橡皮', async (t) => {
  const w = await toolsPage(t, START);
  assert.equal(w.bar('pen').on, false);
  useTool.getState().pick({ tool: 'pen' });
  await w.settle();
  assert.equal(w.bar('pen').on, true, '拿起来了，底边那颗跟着亮');
  const inLayer = (id) => w.bar('pen').rows().flat().find((one) => one.id === id);
  const pen = () => (({ tool, penWidth, erasing, ink }) => [tool, penWidth, erasing, ink])(useTool.getState());
  inLayer('width').pick('8');
  assert.deepEqual(pen(), ['pen', 8, false, 'ink']);
  inLayer('eraser').run();
  assert.deepEqual(pen(), ['pen', 8, true, 'ink']);
  await w.settle();
  assert.equal(inLayer('eraser').on, true);
  inLayer('width').pick('2');
  assert.deepEqual(pen(), ['pen', 2, false, 'ink'], '挑了粗细就是要画了');
  inLayer('eraser').run();
  inLayer('ink').pick('green');
  assert.deepEqual(pen(), ['pen', 2, false, 'green']);
});

test('iPhone 的 ＋：点一下就放好，选中它；放一次撤销一步', async (t) => {
  const w = await toolsPage(t, START, { platform: 'ios' });
  const put = {
    便签: () => w.bar('note').run(), 文字: () => w.bar('text').run(), 表格: () => w.bar('table').run(),
    方框: () => w.bar('shapes', 'shape').pick('ellipse'), 箭头: () => w.bar('shapes-more', 'shape').pick('arrow'), 分区: () => w.bar('shapes-more', 'shape').pick('frame'),
  };
  for (const [id, press] of Object.entries(put)) {
    const before = plain(w.here());
    const known = Object.keys(w.here());
    press();
    const made = Object.keys(w.here()).filter((one) => !known.includes(one));
    assert.equal(made.length, 1, id);
    assert.ok(useSelection.getState().ids.includes(made[0]) || useSelection.getState().editing?.id === made[0], id);
    useSelection.getState().stopEditing?.();
    undo();
    assert.equal(plain(w.here()), before, id);
  }
});

test('底中一闪：能点的那句还在时，缩放的百分比不顶掉它', async (t) => {
  const w = await toolsPage(t, START);
  const { hints } = w.chrome;
  hintQuietly('100%');
  hint('回到刚才的地方', () => {});
  hintQuietly('80%');
  assert.deepEqual(hints.map(({ text }) => text), ['100%', '回到刚才的地方']);
  hint('别的');
  hintQuietly('60%');
  assert.deepEqual(hints.map(({ text }) => text).slice(2), ['别的', '60%']);
});

test('只能看：底边剩「多选」、缩放和看全部，选中了也没有条，左上问得到；从只能看变成能改，跟着说', async (t) => {
  const w = await toolsPage(t, START, { canEdit: false });
  assert.deepEqual(w.chrome.now.bottom.groups.flat().map(({ id }) => id), ['many', 'zoom-out', 'fit', 'zoom-in']);
  w.select('a');
  await w.settle();
  assert.equal(w.popIds(), null);
  assert.equal(mayEdit.get(), false);
  const heard = [];
  const stop = mayEdit.subscribe((now) => heard.push(now));
  w.allow(true);
  assert.deepEqual([heard, mayEdit.get()], [[true], true]);
  stop();
  await w.settle();
  assert.ok(w.popIds().includes('delete') && w.bar('note'));
});

test('拖空白处是框选：头两次说一句怎么挪画面，以后不说；iPhone 选中一样也只说两次', async (t) => {
  const kept = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) } });
  t.after(() => delete globalThis.localStorage);
  const w = await toolsPage(t, START);
  for (let i = 0; i < 4; i += 1) hintPan();
  assert.deepEqual(w.chrome.hints.map(({ text }) => text), Array(2).fill('挪画面：两指滑，或按住右键拖'));
  for (let i = 0; i < 4; i += 1) hintMany();
  assert.deepEqual(w.chrome.hints.slice(2).map(({ text }) => text), Array(2).fill('想一起选几样，点「＋」里的「多选」'));
});

test('随机：随手选、改、删、撤销，助手同时在改在删在锁，交出去的条始终和现算的一样，点了只动选中的', async (t) => {
  const count = {};
  for (let seed = 1; seed <= 20; seed += 1) await t.test(`种子 ${seed}`, async (t) => {
    const r = random(seed);
    const w = await toolsPage(t, START);
    const face = (tools) => JSON.stringify(tools ?? null, (key, one) => (typeof one === 'function' ? (key === 'rows' ? one() : undefined) : one));
    for (let step = 0; step < 25; step += 1) {
      const say = `种子 ${seed} 第 ${step} 步`;
      const ids = Object.keys(w.here());
      const roll = r.next();
      let did = '';
      if (roll < 0.35) {
        did = '选';
        w.select(...ids.filter(() => r.int(3) === 0));
      } else if (roll < 0.6) {
        const items = (w.chrome.now.selection?.tools ?? []).flat().filter((one) => one.kind === 'act' && !one.disabled && ['bold', 'lock', 'duplicate', 'delete'].includes(one.id));
        const color = (w.chrome.now.selection?.tools ?? []).flat().find((one) => one.id === 'color')?.rows().flat().find((one) => one.kind === 'swatches');
        const chosen = new Set(useSelection.getState().ids);
        const before = w.here();
        if (color && r.int(2)) {
          did = '换颜色';
          color.pick(r.pick(color.options.flat(3).filter((one) => typeof one.value === 'string')).value);
        } else if (items.length > 0) {
          const item = r.pick(items);
          did = item.id;
          item.run();
        }
        for (const [id, one] of Object.entries(before)) if (!chosen.has(id)) assert.deepEqual(w.here()[id], one, `${say}（${did}）动了没选中的 ${id}`);
      } else if (roll < 0.7) {
        did = '撤销';
        undo();
      } else {
        const id = r.pick(ids.length > 0 ? ids : ['a']);
        const on = await w.file();
        const write = !(id in on) ? { op: 'set', id: 'a', data: START.a } : r.pick([{ op: 'delete', id }, { op: 'update', id, patch: { locked: !on[id].locked } }, { op: 'update', id, patch: { x: r.int(9) * 50 } }]);
        did = `助手${write.op}`;
        await w.agent(on[id]?.locked && write.patch?.locked === undefined ? { op: 'update', id, patch: { locked: false } } : write).catch(() => {});
        await w.arrived();
      }
      count[did] = (count[did] ?? 0) + 1;
      await w.settle();
      const fresh = w.fresh();
      assert.equal(face(w.chrome.now.selection?.tools), face(fresh.selection?.tools), `${say}（${did}）选中条`);
      assert.equal(face(w.chrome.now.bottom.groups), face(fresh.bottom.groups), `${say}（${did}）底边`);
      const alive = useSelection.getState().ids.filter((id) => id in w.here());
      assert.equal(w.chrome.now.selection === null, alive.length === 0, `${say}（${did}）选中 ${alive.length} 样，条${w.chrome.now.selection ? '在' : '不在'}`);
    }
  });
  for (const one of ['选', '换颜色', 'delete', 'lock', 'duplicate', '撤销', '助手delete', '助手update']) assert.ok(count[one] >= 3, `${one} 只有 ${count[one] ?? 0} 次`);
});

test('iPhone 上四角藏着：点分区里面的空白只叫回四角，不选中；再点才选中。边框也算空白；点标题、点里面的东西照旧选中，四角不出来', async (t) => {
  const w = await toolsPage(t, {
    ...START, f: { type: 'container', x: -400, y: -400, w: 300, h: 260, color: 'blue', text: '风险' },
    in: { type: 'note', x: -360, y: -320, w: 100, h: 90, color: 'yellow', text: '里面', tilt: 0 },
  }, { platform: 'ios' });
  const { camera } = useCamera.getState();
  const tap = (x, y) => {
    const screen = { x: (x - camera.x) * camera.zoom, y: (y - camera.y) * camera.zoom };
    const sample = (type) => ({ event: event(type, { pointerType: 'touch', pointerId: 1, isPrimary: true, button: 0, clientX: screen.x, clientY: screen.y }), screen, board: { x, y }, target: null, node: null });
    selectPress(sample('pointerdown')).up(sample('pointerup'));
    return [...useSelection.getState().ids].join();
  };
  const BLANK = [-180, -220];
  w.chrome.away = true;
  w.select('a');
  assert.equal(tap(...BLANK), '', '这一下不选中，原来选着的也放下');
  assert.equal(w.chrome.tapped, 1);
  w.chrome.away = false;
  assert.equal(tap(...BLANK), 'f', '出来以后再点才选中');
  w.chrome.away = true;
  useSelection.getState().clear();
  assert.equal(tap(-340, -300), 'in', '里面的便签照旧选中');
  useSelection.getState().clear();
  assert.equal(tap(-370, -412), 'f', '标题是字，不算空处');
  assert.equal(w.chrome.tapped, 1, '点到东西不叫四角');
  useSelection.getState().clear();
  assert.equal(tap(-250, -142), '', '手指容差里的边框，人看着是空白');
  assert.equal(w.chrome.tapped, 2);
  useSelection.getState().clear();
  assert.equal(tap(900, 900), '');
  assert.equal(w.chrome.tapped, 3, '白板上的空处照旧');
});
