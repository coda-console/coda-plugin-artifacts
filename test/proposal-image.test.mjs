// 图片面板的现成算法（plugin/lib/proposal/kits/image.mjs）。收不收、框在哪、圈的跟没跟上，都拿 lib/image/doc.mjs 来核，不用它自己的。
import assert from 'node:assert/strict';
import test from 'node:test';
import { aim, boxOf, isPath, matrixOf, problemOf, sawOf } from '../plugin/lib/image/doc.mjs';
import { applyWrites } from '../plugin/lib/proposal/apply.mjs';
import { imageKit } from '../plugin/lib/proposal/kits/image.mjs';
import { createRunner } from '../plugin/lib/proposal/sandbox.mjs';
import { checkProposal } from '../plugin/lib/proposal/schema.mjs';
import { nodeSpawn } from '../plugin/skills/board/scripts/node-spawn.mjs';
import { reddens, world } from './support/image-world.mjs';

const SRC = 'a'.repeat(64);
const common = (name, ord) => ({ name, by: 'agent', place: { in: null, ord } });
const title = { kind: 'text', ...common('标题', '3'), at: [500, 200], text: { t: '夏天的海边', size: 100, weight: 700, color: '#336699', align: 'center', line: 1.2 }, glow: { color: '#000000', blur: 12, opacity: 0.5, dx: 0, dy: 4 } };
const DOCS = {
  canvas: { v: 1, w: 1000, h: 800, src: SRC, kind: 'jpeg', space: 'srgb' },
  'layers/photo': { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: SRC },
  'layers/logo': { kind: 'picture', ...common('标志', '2'), px: 'b'.repeat(64), of: [300, 200], at: [40, 600], size: [150, 100] },
  'layers/title': title,
  'layers/sub': { kind: 'text', ...common('副标题', '4'), at: [100, 400], text: { t: '第一行\n第二行', size: 40, weight: 400, color: '#ffffff', align: 'left', line: 1.5 } },
  'layers/all': { kind: 'adjust', ...common('整张调色', '5'), adjust: { type: 'levels', black: 10, white: 240, outBlack: 0, outWhite: 255 } },
  'layers/spot': {
    kind: 'adjust', ...common('圈的一块', '6'), adjust: { type: 'white balance', warm: 5 },
    area: { type: 'polygon', points: [[400, 100], [600, 100], [600, 220]], feather: 20, about: [{ layer: 'title', was: matrixOf(title), saw: sawOf(title) }] },
  },
};
const kit = imageKit({ docs: DOCS });
const mapOf = (docs) => (docs instanceof Map ? docs : new Map(Object.entries(docs)));
/** 套上改动，核对每一层图片都收得下；回答套完的文档。 */
function applied(writes, base = DOCS) {
  const { changed, problems } = applyWrites(base, writes, { isPath });
  assert.deepEqual(problems, []);
  const next = new Map(mapOf(base));
  for (const [path, data] of changed) {
    assert.equal(problemOf(path, data), undefined, `${path} ${JSON.stringify(data)}`);
    next.set(path, data);
  }
  return next;
}
const at = (docs, id) => docs.get(`layers/${id}`).at;

test('取一项、改几项：一样的不写，没有这一层时照页面认的那句说', () => {
  assert.equal(kit.get('title', 'text.size'), 100);
  assert.deepEqual(kit.set('title', { 'text.size': 100, 'text.weight': 900, opacity: null }), [{ op: 'update', path: 'layers/title', patch: { text: { weight: 900 } } }]);
  assert.deepEqual(kit.set('title', { 'text.size': 100 }), []);
  for (const call of [() => kit.get('nope', 'at'), () => kit.moveBy(['nope'], 1, 1), () => kit.adjust('nope', {}), () => kit.box('nope')]) assert.throws(call, /^Error: 没有图层 nope$/);
});

test('有哪几层：从下到上，照种类挑，圈着谁的', () => {
  assert.deepEqual(kit.ids(), ['photo', 'logo', 'title', 'sub', 'all', 'spot']);
  assert.deepEqual(kit.ids('text', 'picture'), ['logo', 'title', 'sub']);
  assert.deepEqual([kit.spots(), kit.spots('title'), kit.spots('logo')], [['spot'], ['spot'], []]);
});

test('颜色换算：认得的几个数，来回一样，写坏的说清楚', () => {
  assert.deepEqual(kit.hsl('#ff0000'), { h: 0, s: 1, l: 0.5 });
  assert.deepEqual([kit.hex({ h: 120, s: 1, l: 0.25 }), kit.hex({ h: -120, s: 1, l: 0.5 }), kit.hex({ h: 0, s: 0, l: 2 })], ['#008000', '#0000ff', '#ffffff']);
  assert.deepEqual([kit.mix('#000000', '#ffffff', 0.5), kit.mix('#102030', '#ffffff', 0)], ['#808080', '#102030']);
  assert.equal(kit.shift('#ff0000', { h: 60 }), '#ffff00');
  assert.equal(kit.contrast('#000000', '#ffffff'), 21);
  for (let n = 0; n < 0x1000000; n += 4099) {
    const color = `#${n.toString(16).padStart(6, '0')}`;
    assert.equal(kit.hex(kit.hsl(color)), color);
  }
  assert.throws(() => kit.hsl('red'), /颜色要写成 #rrggbb，现在是 "red"/);
});

test('换字色、不透明度、藏起来：停在现在的样子上就不算改', () => {
  const next = applied(kit.merge(kit.recolor(['title', 'sub'], (color) => kit.shift(color, { l: -0.1 }), { glow: true }), kit.fade(['title', 'logo'], 0.456), kit.show('logo', false)));
  assert.equal(next.get('layers/title').text.color, '#264d73');
  assert.deepEqual([next.get('layers/title').opacity, next.get('layers/logo').hidden], [0.46, true]);
  assert.deepEqual([...kit.fade(['title', 'logo'], 1), ...kit.show(['title', 'logo'], true), ...kit.recolor('title', '#336699')], []);
  const back = applied(imageKit({ docs: next }).show('logo', true), next);
  assert.equal('hidden' in back.get('layers/logo'), false);
  assert.throws(() => kit.recolor('logo', '#ffffff'), /「标志」不是字/);
});

test('调色：只收这一种有的几项，夹进范围，没写过的当 0；圈了一块的带羽化', () => {
  assert.deepEqual(kit.adjust('spot', { warm: 5, tint: 0, feather: 20 }), []);
  const next = applied(kit.adjust('spot', { warm: 300, tint: -12.5, feather: 60.4 })).get('layers/spot');
  assert.deepEqual([next.adjust, next.area], [{ type: 'white balance', warm: 100, tint: -12.5 }, { ...DOCS['layers/spot'].area, feather: 60 }]);
  assert.throws(() => kit.adjust('spot', { light: 1 }), /「圈的一块」（white balance）没有 light 这一项/);
  assert.throws(() => kit.adjust('all', { feather: 1 }), /没有 feather/);
  assert.throws(() => kit.adjust('title', { light: 1 }), /不是调色层/);
});

test('色阶拨过了头，黑场还是比白场小；曲线照样收，倒着的不收', () => {
  const levels = (values) => { const { black, white } = applied(kit.adjust('all', values)).get('layers/all').adjust; return [black, white]; };
  assert.deepEqual([levels({ black: 250 }), levels({ white: 3 }), levels({ black: 200, white: 100 }), levels({ black: 255, white: 0 })], [[239, 240], [10, 11], [200, 201], [254, 255]]);
  const curved = { ...DOCS, 'layers/all': { ...DOCS['layers/all'], adjust: { type: 'curves' } } }, on = imageKit({ docs: curved });
  assert.deepEqual(applied(on.adjust('all', { rgb: [[0, 0], [128.4, 160], [255, 300]] }), curved).get('layers/all').adjust.rgb, [[0, 0], [128, 160], [255, 255]]);
  assert.throws(() => on.adjust('all', { rgb: [[9, 0], [9, 255]] }), /一个比一个大/);
});

test('一起挪：距离不变，圈着的跟着走；原图挪不了，调色跳过', () => {
  const next = applied(kit.moveBy(kit.ids().slice(1), 30.4, -20));
  assert.deepEqual([at(next, 'logo'), at(next, 'title'), at(next, 'sub')], [[70, 580], [530, 180], [130, 380]]);
  assert.deepEqual(aim(next, next.get('layers/spot')), { ok: true, map: [1, 0, 0, 1, 30, -20] });
  assert.deepEqual(kit.moveBy(['logo', 'title'], 0.3, -0.3), []);
  assert.throws(() => kit.moveBy('photo', 1, 0), /原图挪不了/);
  assert.throws(() => kit.moveBy('logo', undefined, NaN), /dy 要是一个数/);
});

test('字没量过就估：在对齐点的哪一边、在基线上面，都对；量过的照量的', () => {
  const boxOfText = (align, t = '四个大字') => imageKit({ docs: { 'layers/a': { ...title, at: [0, 0], text: { ...title.text, t, align } } } }).box('a');
  assert.deepEqual(['left', 'center', 'right'].map((align) => boxOfText(align).x), [0, -200, -400]);
  assert.ok(boxOfText('left').y < -80 && boxOfText('left').y + boxOfText('left').h > 0);
  assert.equal(boxOfText('left', '一\n二').h - boxOfText('left', '一').h, 120);
  assert.deepEqual(imageKit({ docs: DOCS, boxes: { title: { x: 1, y: 2, w: 3, h: 4 } } }).box('title'), { x: 1, y: 2, w: 3, h: 4 });
});

test('对齐到画布、到另一层，当成一整块；隔开', () => {
  const boxes = { title: { x: 260, y: 120, w: 480, h: 90 }, sub: { x: 102, y: 368, w: 120, h: 95 } };
  const on = imageKit({ docs: DOCS, boxes });
  assert.deepEqual(at(applied(on.align('logo', 'right', { to: 'canvas', margin: 40 })), 'logo'), [810, 600]);
  assert.deepEqual(at(applied(on.align('sub', 'left', { to: 'title' })), 'sub'), [258, 400]);
  const block = applied(on.align(['title', 'sub'], 'bottom', { to: 'canvas', margin: 37, together: true }));
  assert.deepEqual([at(block, 'title'), at(block, 'sub')], [[500, 500], [100, 700]]);
  const apart = applied(on.spread(['sub', 'title'], { gap: 24 }));
  assert.deepEqual([at(apart, 'title'), at(apart, 'sub')], [[500, 200], [100, 266]]);
  const even = applied(on.spread(['logo', 'sub', 'title'])); // 120～210、368～463、600～700：空出 295，各 147.5
  assert.deepEqual([at(even, 'title')[1], at(even, 'sub')[1], at(even, 'logo')[1]], [200, 390, 600]);
  assert.throws(() => on.align('logo', 'middle'), /不认识的对齐：middle/);
});

test('改完的样子上接着算：量过的字挪了跟着挪，字变了改用估的', () => {
  const on = imageKit({ docs: DOCS, boxes: { title: { x: 260, y: 120, w: 480, h: 90 } } });
  assert.deepEqual(on.after([...on.moveBy('title', 10, 5), ...on.recolor('title', '#000000')]).box('title'), { x: 270, y: 125, w: 480, h: 90 });
  assert.equal(on.after(on.set('title', { 'text.size': 50 })).box('title').w, 250);
  assert.deepEqual(on.after([{ op: 'delete', path: 'layers/title' }]).ids('text'), ['sub']);
});

// ---- 随机 ----
// 随便挑几样连着做：交出的图片都收得下、再做一遍就没有要改的、对齐了的真在那条线上、拼起来和一组一组套一样。
const sizeOf = ({ text: { t, size } }) => ({ w: t.length * size, h: Math.round(size * 1.1), at: [-((t.length * size) >> 1), -size] });
const boxesOf = (docs) => Object.fromEntries([...docs].filter(([, data]) => data.kind === 'text').map(([path]) => {
  const [x, y, w, h] = boxOf(docs, path.slice(7), sizeOf);
  return [path.slice(7), { x, y, w, h }];
}));
const SHARE = { left: [0, 0], hcenter: [0, 0.5], right: [0, 1], top: [1, 0], vcenter: [1, 0.5], bottom: [1, 1] };
function shuffle(kitOf, seeds) {
  for (let seed = 1; seed <= seeds; seed += 1) {
    const { r, documents, add } = world(seed);
    for (let i = 0; i < 6; i += 1) add();
    let docs = new Map([...documents].map(([path, data]) => [path, structuredClone(data)]));
    for (let turn = 0; turn < 5; turn += 1) {
      const on = kitOf({ docs, boxes: boxesOf(docs) }), some = (list) => list.filter(() => r.int(3) > 0), say = `种子 ${seed} 第 ${turn} 下`;
      const things = some(on.ids('text', 'picture')), edge = r.pick(Object.keys(SHARE)), margin = r.int(30), [dx, dy] = [r.int(400) / 4 - 50, r.int(400) / 4 - 50], color = r.pick(['#0a0b0c', '#fe10aa']), tuned = r.pick([null, ...on.ids('adjust')]);
      const values = tuned && Object.fromEntries(Object.entries(docs.get(`layers/${tuned}`).adjust).filter(([key, value]) => key !== 'type' && typeof value === 'number' && r.int(2)).map(([key]) => [key, r.int(600) - 200]));
      const again = [
        (k) => k.align(things, edge, { to: 'canvas', margin }),
        (k) => k.recolor(k.ids('text'), color, { glow: true }),
        (k) => k.fade(things, dx / 50),
        ...(tuned ? [(k) => k.adjust(tuned, { ...values, ...(docs.get(`layers/${tuned}`).area ? { feather: margin } : {}) })] : []),
      ];
      const groups = [on.moveBy(things, dx, dy), ...again.filter(() => r.int(2)).map((run) => run(on))];
      for (const run of again) {
        const next = applied(run(on), docs);
        assert.deepEqual(run(kitOf({ docs: next, boxes: boxesOf(next) })), [], `${say}：再做一遍还在改`);
      }
      const moved = applied(groups[0], docs);
      for (const id of things) assert.deepEqual(at(moved, id), at(docs, id).map((v, i) => Math.round(v + [dx, dy][i]) + 0), `${say}：挪了多少`);
      for (const [path, data] of docs) if (data.area && aim(docs, data).ok && data.area.about.every(({ layer }) => things.includes(layer))) assert.equal(aim(moved, moved.get(path)).ok, true, `${say}：圈的没跟上`);
      const lined = applied(again[0](on), docs), [axis, share] = SHARE[edge], { w, h } = docs.get('canvas');
      for (const id of things) {
        const box = boxOf(lined, id, sizeOf), want = [w, h][axis] * share + margin * (1 - 2 * share);
        assert.ok(Math.abs(box[axis] + box[axis + 2] * share - want) <= 0.5, `${say}：${id} 没对齐`);
      }
      const joined = applied(on.merge(...groups), docs);
      assert.deepEqual(joined, applied(groups.flat(), docs), `${say}：拼起来不一样`);
      assert.deepEqual(applied(on.settle(groups.flat()), docs), joined, say);
      docs = joined;
    }
  }
}
test('随机：几样连着做', () => shuffle(imageKit, 300));

test('随机的能红：故意写坏的几份', async () => {
  const source = imageKit.toString();
  for (const [from, to] of [
    ['Math.round(v + [dx, dy][i])', 'v + [dx, dy][i]'],
    ['* (1 - share * 2)', ''],
    ["return kind !== 'adjust';", "return kind === 'text';"],
    ['clamp(number(value, `${key} `), ...knobs[key]) + 0', 'number(value, `${key} `)'],
    ['if (black >= white)', 'if (black > white + 9)'],
    ['const next = cents(', 'const next = ('],
    ['patched(old.patch, write.patch, true)', 'write.patch'],
  ]) {
    assert.equal(source.split(from).length, 2, from);
    const broken = new Function(`return ${source.replace(from, () => to)}`)();
    await reddens(async () => shuffle(broken, 300), from);
  }
});

test('源码送进隔离的 Worker 照样能跑：冻结的快照、几组直接拼成一个数组', async (t) => {
  const runner = createRunner({ spawn: nodeSpawn, kit: imageKit, timeoutMs: 5000, firstTimeoutMs: 20_000 });
  t.after(() => runner.close());
  const proposal = checkProposal({
    title: '标题', controls: [{ id: 'n', kind: 'slider', label: '数', min: 0, max: 100, value: 0 }],
    compute: `(inputs, artifact, kit) => {
      const moved = kit.moveBy(['title', 'sub'], inputs.n, 0);
      return [...moved, ...kit.after(moved).align('logo', 'left', { to: 'sub' }), ...kit.recolor('title', kit.shift(kit.get('title', 'text.color'), { h: inputs.n })), ...kit.adjust('spot', { warm: 5 + inputs.n }), ...kit.fade('title', 1 - inputs.n / 200)];
    }`,
  });
  runner.load({ proposal, artifact: { docs: new Map(Object.entries(DOCS)), boxes: {} } });
  const run = async (n) => { const answer = await runner.run({ n }); assert.equal(answer.ok, true, answer.message); return answer.writes; };
  const writes = await run(50), next = applied(writes);
  assert.deepEqual(writes.map((one) => one.path).sort(), ['layers/logo', 'layers/spot', 'layers/sub', 'layers/title'], '同一层合成一条');
  assert.deepEqual([at(next, 'title'), at(next, 'logo'), next.get('layers/spot').adjust.warm, next.get('layers/title').opacity], [[550, 200], [150, 600], 55, 0.75]);
});
