// 图片面板的现成算法（plugin/lib/proposal/kits/image.mjs）。收不收、框在哪、圈的跟没跟上，都拿 lib/image/doc.mjs 来核，不用它自己的。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { aim, blankOf, boxOf, isPath, matrixOf, problemOf, sawOf } from '../plugin/lib/image/doc.mjs';
import { bareOf, flatOf, offsetOnPlane, planeOf } from '../plugin/lib/image/frame.mjs';
import { applyWrites } from '../plugin/lib/proposal/apply.mjs';
import { imageKit } from '../plugin/lib/proposal/kits/image.mjs';
import { createRunner } from '../plugin/lib/proposal/sandbox.mjs';
import { checkProposal } from '../plugin/lib/proposal/schema.mjs';
import { nodeSpawn } from '../plugin/skills/board/scripts/node-spawn.mjs';
import { randomFrame, visibleBox } from './support/frame-rounds.mjs';
import { reddens, world } from './support/image-world.mjs';
import { random } from './support/random.mjs';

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
  const { changed, problems } = applyWrites(base, writes, { isPath, blankOf });
  assert.deepEqual(problems, []);
  const next = new Map(mapOf(base));
  for (const [path, data] of changed) {
    if (data !== null) assert.equal(problemOf(path, data), undefined, `${path} ${JSON.stringify(data)}`);
    if (data === null) next.delete(path);
    else next.set(path, data);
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
  const turned = applied(kit.adjust('spot', { invert: true }));
  assert.deepEqual(turned.get('layers/spot').area, { ...DOCS['layers/spot'].area, invert: true });
  assert.deepEqual(kit.adjust('spot', { invert: false }), [], '本来就没反过来');
  for (const key of ['feather', 'invert']) assert.throws(() => kit.adjust('all', { [key]: 1 }), new RegExp(`没有 ${key}`));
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

// ---- 裁过以后 ----
/** 照源码另做一份，带着它要的几个函数，和 Worker 里一样。 */
const rebuilt = (source) => new Function(...Object.keys(imageKit.uses), `return ${source}`)(...Object.values(imageKit.uses));
/** 眼前占的框：[x, y, w, h]，在平面上。 */
const onPlane = (docs, [x, y, w, h]) => {
  const by = offsetOnPlane(planeOf(docs.get('canvas'), docs.get('frame')), [x, y, w, h]);
  return by && [x + by[0], y + by[1], w, h];
};
const FLAT = { left: ['x', 'w', 0], hcenter: ['x', 'w', 0.5], right: ['x', 'w', 1], top: ['y', 'h', 0], vcenter: ['y', 'h', 0.5], bottom: ['y', 'h', 1] };
/** 有裁剪以前的对齐、隔开，照抄在这儿：没裁过的图上要一个数都不差。 */
function flatKit(artifact) {
  const k = imageKit(artifact), listOf = (list) => [...new Set([list].flat())].filter((id) => k.get(id, 'kind') !== 'adjust');
  const along = (axis, id, d) => (axis === 'x' ? k.moveBy(id, d, 0) : k.moveBy(id, 0, d)), { w, h } = mapOf(artifact.docs).get('canvas');
  return {
    ...k,
    align(list, edge, { to, margin = 0, together = false } = {}) {
      const all = listOf(list);
      if (all.length === 0) return [];
      const [axis, side, share] = FLAT[edge], whole = k.bounds(all), target = to === undefined ? whole : to === 'canvas' ? { x: 0, y: 0, w, h } : k.box(to);
      const line = target[axis] + target[side] * share + margin * (1 - share * 2);
      return all.flatMap((id) => { const one = together ? whole : k.box(id); return along(axis, id, line - one[axis] - one[side] * share); });
    },
    spread(list, { axis = 'y', gap } = {}) {
      const side = axis === 'x' ? 'w' : 'h', all = listOf(list).map((id) => ({ id, ...k.box(id) })).sort((a, b) => a[axis] - b[axis]);
      if (all.length < 2) return [];
      const last = all.at(-1), room = last[axis] + last[side] - all[0][axis] - all.reduce((sum, one) => sum + one[side], 0), space = gap ?? room / (all.length - 1);
      let next = all[0][axis];
      return all.flatMap((one) => { const d = next - one[axis]; next += one[side] + space; return along(axis, one.id, d); });
    },
    after: (writes) => { const next = k.after(writes), docs = Object.fromEntries(mapOf(applied(writes, artifact.docs))); return { ...next, ...(({ align, spread }) => ({ align, spread }))(flatKit({ docs, boxes: Object.fromEntries(next.ids('text').map((id) => [id, next.box(id)])) })) }; },
  };
}

test('没裁过的图：对齐、隔开和有裁剪以前一个数都不差，说明书里的面板也是', () => {
  let count = 0;
  for (let seed = 1009501; seed <= 1009600; seed += 1) {
    const { r, documents, add } = world(seed);
    for (let i = 0; i < 6; i += 1) add();
    for (let k = 0; k < 20; k += 1) {
      // 框有零头的（没量过的字照字数估）、边距有零头的，半个点怎么取整最容易差。
      const boxes = r.int(2) ? {} : Object.fromEntries(imageKit({ docs: documents }).ids('text').map((id) => [id, { x: r.int(600) / 2 - 50, y: r.int(400) / 2 - 50, w: 1 + r.int(300) / 2, h: 1 + r.int(80) / 2 }]));
      const [now, was] = [imageKit, flatKit].map((make) => make({ docs: documents, boxes })), some = now.ids('text', 'picture').filter(() => r.int(3)), to = r.pick([undefined, 'canvas', 'photo', ...now.ids('text', 'picture')]);
      const edge = r.pick(Object.keys(FLAT)), options = { to, margin: r.int(60) / 2, together: r.int(2) === 1 }, apart = { axis: r.pick(['x', 'y']), ...(r.int(2) ? { gap: r.int(50) / 2 } : {}) };
      assert.deepEqual([now.align(some, edge, options), now.spread(some, apart)], [was.align(some, edge, options), was.spread(some, apart)], `种子 ${seed}·${k}`);
      count += now.align(some, edge, options).length;
    }
  }
  assert.ok(count > 1000, String(count));
  const book = readFileSync(new URL('../plugin/skills/image/references/tweak-panel.md', import.meta.url), 'utf8'), [, , compute] = [...book.matchAll(/^```js\n([^]*?)^```$/gm)].map(([, code]) => new Function(`return ${code.trim().replace(/;$/, '')}`)());
  const boxes = { title: { x: 260.5, y: 120, w: 479, h: 91 } }, artifact = { docs: DOCS, boxes };
  for (const place of ['now', 'top', 'vcenter', 'bottom']) for (const size of [40, 75, 100, 140]) {
    const inputs = { place, size, color: '#ffffff' };
    assert.deepEqual(imageKit(artifact).settle(compute(inputs, artifact, imageKit(artifact))), imageKit(artifact).settle(compute(inputs, artifact, flatKit(artifact))), JSON.stringify(inputs));
  }
});

/** 在裁过的图上对齐：真在眼前那条线上，再做一遍不动；换不回来的说放不到。`goal` 是照着整张成品，还是照着露着的照片。 */
function lined(kitOf, from, to, goal = 'canvas') {
  let [done, far, bare] = [0, 0, 0];
  for (let seed = from; seed <= to; seed += 1) {
    const { r, documents, add } = world(seed), canvas = documents.get('canvas');
    for (let i = 0; i < 5; i += 1) add();
    for (let k = 0; k < 8; k += 1) {
      const frame = k === 0 ? { pad: [r.int(90), r.int(90), r.int(90), r.int(90)] } : randomFrame(random(seed * 10 + k), canvas, { calm: true });
      if (problemOf('frame', frame) !== undefined) continue;
      const docs = new Map([...documents, ['frame', frame]]), plane = planeOf(canvas, frame), slack = Math.max(1.5, frame.box?.quad ? Math.max(2, plane.w / 200, plane.h / 200) + 1 : 0), boxes = boxesOf(docs);
      const on = kitOf({ docs, boxes }), things = on.ids('text', 'picture'), edge = r.pick(Object.keys(SHARE)), margin = r.int(20), say = `种子 ${seed}·${k} ${edge} ${JSON.stringify(frame)}`;
      const { box: ends, slack: rough } = goal === 'photo' ? visibleBox(canvas, frame) : { box: [0, 0, plane.w, plane.h], slack: 0 };
      for (const id of things) {
        let writes;
        try {
          writes = on.align(id, edge, { to: goal, margin });
        } catch (error) {
          assert.match(error.message, /放不到那儿：离照片太远/, say);
          assert.ok(frame.box?.quad, `${say}：没拉正的不会放不到`);
          far += 1;
          continue;
        }
        const next = applied(writes, docs), [axis, share] = SHARE[edge], other = 1 - axis, was = onPlane(docs, boxOf(docs, id, sizeOf)), now = onPlane(next, boxOf(next, id, sizeOf));
        const want = ends[axis] + (ends[axis + 2] - ends[axis]) * share + margin * (1 - 2 * share);
        assert.ok(Math.abs(now[axis] + now[axis + 2] * share - want) <= slack + rough, `${say}：${id} 没靠到 ${want}，在 ${now}`);
        if (goal === 'photo' && Math.abs(want - (plane.shot[axis] + plane.shot[axis + 2] * share + margin * (1 - 2 * share))) > slack + 2 * rough) bare += 1; // 照框的四边对，就差了这么多
        assert.ok(Math.abs(now[other] - was[other]) <= slack, `${say}：${id} 另一个方向跑了，${was} → ${now}`);
        // 拉正过的，原图上一点在眼前可能是好几点，隔一两遍才停得准；别的再做一遍就不动。
        let [still, left] = [next, frame.box?.quad ? 4 : 1], more;
        while ((more = kitOf({ docs: still, boxes: boxesOf(still) }).align(id, edge, { to: goal, margin })).length > 0 && (left -= 1) > 0) still = applied(more, still);
        assert.deepEqual(more, [], `${say}：再做一遍还在改`);
        done += 1;
      }
    }
  }
  return { done, far, bare };
}
test('裁过、转过、摆平、拉正、只加了边：靠到眼前的边上，随机', () => {
  const { done, far } = lined(imageKit, 1009601, 1009700);
  assert.ok(done > 1500 && far > 0, `${done} ${far}`);
});
test('照着原图对齐：靠的是露着的照片，框伸到照片外面的、歪着露出来的空处不算，随机', () => {
  const { done, bare } = lined(imageKit, 1035001, 1035100, 'photo');
  assert.ok(done > 1500 && bare > 100, `${done} ${bare}`);
});

test('裁过的几样照死的数：加的边算成品，原图是照片那一块；翻过的左边在另一头；隔开照眼前的上下', () => {
  const boxes = { title: { x: 260, y: 120, w: 480, h: 90 } };
  const on = (frame) => imageKit({ docs: { ...DOCS, frame }, boxes });
  const wide = on({ pad: [0, 0, 0, 60] });
  assert.deepEqual(at(applied(wide.align('logo', 'left', { to: 'canvas', margin: 10 })), 'logo'), [-50, 600]);
  assert.deepEqual(at(applied(wide.align('logo', 'left', { to: 'photo', margin: 10 })), 'logo'), [10, 600]);
  assert.deepEqual(at(applied(on({ pose: { turn: 0, mirror: true } }).align('logo', 'left', { to: 'canvas' })), 'logo'), [850, 600]);
  // 右转 90 度：眼前的上边是照片的左边；标志 150×100 还是正的。
  assert.deepEqual(at(applied(on({ pose: { turn: 1 } }).align('logo', 'top', { to: 'canvas' })), 'logo'), [-25, 600]);
  const box = { at: [100, 100], size: [400, 600], tilt: 0 };
  assert.deepEqual(at(applied(on({ box }).align('logo', 'right', { to: 'canvas', margin: 20 })), 'logo'), [330, 600]);
  // 框左边伸到照片外面 40 点：原图照露着的算，左边是照片的边，正中是露着的那一截的正中；成品连空处一起算。
  const out = on({ box: { at: [-40, 0], size: [400, 600], tilt: 0 } });
  assert.deepEqual(['left', 'hcenter', 'right'].map((edge) => at(applied(out.align('logo', edge, { to: 'photo' })), 'logo')[0]), [0, 105, 210]);
  assert.deepEqual(['left', 'hcenter', 'right'].map((edge) => at(applied(out.align('logo', edge, { to: 'canvas' })), 'logo')[0]), [-40, 85, 210]);
  assert.throws(() => on({ box: { at: [-400, 0], size: [100, 100], tilt: 0 } }).align('logo', 'left', { to: 'photo' }), /一点照片都没有/);
  const turned = on({ pose: { turn: 1 } }), apart = applied(turned.spread(['title', 'logo'], { gap: 24 })), [a, b] = ['logo', 'title'].map((id) => onPlane(new Map([...apart, ['frame', { pose: { turn: 1 } }]]), id === 'logo' ? [...at(apart, 'logo'), 150, 100] : [at(apart, 'title')[0] - 240, 120, 480, 90]));
  assert.equal(b[1] - a[1] - a[3], 24);
  // 数还是原图的：挪、量不看裁剪。
  assert.deepEqual([turned.moveBy('logo', 10, 0), turned.box('logo'), turned.bounds(['title'])], [kit.moveBy('logo', 10, 0), kit.box('logo'), boxes.title]);
});

test('裁剪：读、写；一项整个换，拼起来不留旧的；先裁再对齐', () => {
  const quad = [[50, 40], [900, 60], [940, 700], [60, 720]], box = { at: [100, 100], size: [600, 400], tilt: 0 };
  assert.deepEqual(kit.frame(), {});
  assert.deepEqual(applied(kit.frame({ box, size: null })).get('frame'), { box });
  assert.deepEqual([kit.frame({}), kit.frame({ box: null, fill: null })], [[], []]);
  const straight = { box: { ...box, quad }, pose: { turn: 1, mirror: true }, size: { w: 800 }, fill: '#ffffff' }, on = imageKit({ docs: { ...DOCS, frame: straight } }), base = { ...DOCS, frame: straight };
  assert.deepEqual(on.frame(), straight);
  assert.deepEqual(on.frame(structuredClone(straight)), []);
  assert.deepEqual(applied(on.frame({ box, pose: { turn: 1 }, size: { h: 300 } }), base).get('frame'), { box, pose: { turn: 1 }, size: { h: 300 }, fill: '#ffffff' });
  assert.equal(applied(on.frame({ box: null, pose: null, size: null, fill: null }), base).get('frame'), undefined);
  // 前一次写了 quad、mirror、w，后一次没提：不留。直接接在一起、用 merge 拼，都一样；图上没裁过也一样。
  for (const one of [kit, imageKit({ docs: { ...DOCS, frame: { round: 5 } } })]) {
    const [first, second] = [one.frame({ box: { ...box, quad }, pose: { turn: 2, mirror: true }, size: { w: 500 } }), one.frame({ box: { ...box, tilt: 2 }, pose: { turn: 2 }, size: { h: 90 } })], base = { ...DOCS, ...(one === kit ? {} : { frame: { round: 5 } }) };
    const want = { ...(one === kit ? {} : { round: 5 }), box: { ...box, tilt: 2 }, pose: { turn: 2 }, size: { h: 90 } };
    for (const writes of [[...first, ...second], one.merge(first, second), one.settle([...first, ...second])]) assert.deepEqual(applied(writes, base).get('frame'), want);
  }
  // 只写四个角的补成拉正以后整张，和助手直接写的同一种；另带了一两样的，采纳时不收。
  const { w, h } = flatOf(DOCS.canvas, quad), full = { at: [0, 0], size: [w, h], tilt: 0, quad };
  assert.deepEqual(applied(kit.frame({ box: { quad } })).get('frame'), { box: full });
  assert.deepEqual([applied(on.frame({ box: { quad } }), base).get('frame').box, imageKit({ docs: { ...DOCS, frame: { box: full } } }).frame({ box: { quad } })], [full, []]);
  assert.match(problemOf('frame', { box: { quad, ...on.frame({ box: { quad, tilt: 2 } })[0].patch.box } }), /只有两种写法/);
  assert.throws(() => kit.frame({ crop: 1 }), /裁剪没有 crop 这一项/);
  assert.throws(() => kit.frame({ box: undefined }), /裁剪的 box 没有给数/);
  const cropped = kit.frame({ box }), next = applied(kit.merge(cropped, kit.after(cropped).align('logo', 'right', { to: 'canvas', margin: 20 })));
  assert.deepEqual([at(next, 'logo'), next.get('frame')], [[530, 600], { box }]);
  assert.deepEqual(kit.after(cropped).after(kit.after(cropped).frame({ box: null })).frame(), {});
});

test('裁剪：收到不露空、摆到几度：给回来的框直接写；歪的从原来的框算；放不下的说清楚，不会把框去掉', () => {
  const box = { at: [100, 100], size: [600, 400], tilt: 0 }, on = (frame) => imageKit({ docs: { ...DOCS, frame } }), canvas = DOCS.canvas;
  const whole = kit.tilted(3);
  assert.deepEqual([whole.tilt, bareOf(canvas, whole), whole.size[0] < canvas.w], [3, 0, true]);
  assert.deepEqual(applied(kit.frame({ box: whole })).get('frame'), { box: whole });
  assert.deepEqual(kit.frame({ box: kit.tilted(0) }).length, 1); // 整张也是一个框，没裁过的别拿它当「没动」
  assert.deepEqual([on({ box }).tilted(0), on({ box }).frame({ box: on({ box }).tilted(0) })], [box, []]);
  assert.deepEqual([on({ box }).tilted(2.04).tilt, on({ box }).tilted(80).tilt, Object.is(on({ box }).tilted(-0.01).tilt, 0)], [2, 45, true]);
  assert.deepEqual(kit.inside(box), box);
  const out = { ...box, at: [-60, 100] };
  assert.deepEqual([bareOf(canvas, out) > 0, bareOf(canvas, kit.inside(out))], [true, 0]);
  assert.deepEqual(on({ box: out }).tilted(5), { ...out, tilt: 5 }); // 人自己伸到外面的，只换角度
  assert.deepEqual(on({ box, pad: [0, 0, 9, 0] }).tilted(5), { ...box, tilt: 5 }); // 四边加过边的也是
  assert.throws(() => kit.inside({ ...box, at: [-900, 100] }), /收到不露空，框里放不下照片/);
  assert.throws(() => on({ box: { at: [0, 0], size: [canvas.w, 20], tilt: 0 } }).tilted(30), /转到 30 度，框里放不下照片/);
  assert.throws(() => kit.tilted('歪'), /角度/);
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
    ['patched(from, write.patch);', 'patched(was ?? blank, write.patch);'],
  ]) {
    assert.equal(source.split(from).length, 2, from);
    const broken = rebuilt(source.replace(from, () => to));
    await reddens(async () => shuffle(broken, 300), from);
  }
});

// ---- 同一份上的几条压成一条 ----
/** 以前的归并，一条条猜「前一条是什么、后一条是什么」。留着对照：没有「删了再写」的，交出来的东西要和它一样。 */
function pairwise(docs, writes) {
  const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value), read = (path) => mapOf(docs).get(path);
  const patched = (data, patch, keep = false) => {
    if (!isObject(patch)) return patch;
    const next = isObject(data) ? { ...data } : {};
    for (const [key, value] of Object.entries(patch)) {
      if (value === null && !keep) delete next[key];
      else next[key] = keep && !isObject(next[key]) ? value : patched(next[key], value, keep);
    }
    return next;
  };
  const differing = (data, patch) => Object.fromEntries(Object.entries(patch).flatMap(([key, value]) => {
    const old = data?.[key];
    if (isObject(value) && isObject(old)) {
      const inner = differing(old, value);
      return Object.keys(inner).length > 0 ? [[key, inner]] : [];
    }
    return isDeepStrictEqual(old ?? null, value) ? [] : [[key, value]];
  }));
  const byPath = new Map();
  for (const write of writes) {
    const old = byPath.get(write.path);
    if (!old || write.op !== 'update') byPath.set(write.path, write);
    else if (old.op === 'set') byPath.set(write.path, { ...old, data: patched(old.data, write.patch) });
    else if (old.op === 'update') byPath.set(write.path, { ...old, patch: patched(old.patch, write.patch, true) });
  }
  return [...byPath.values()].flatMap((write) => {
    const data = read(write.path);
    if (write.op !== 'update' || !data) return [write];
    const patch = differing(data, write.patch);
    return Object.keys(patch).length > 0 ? [{ ...write, patch }] : [];
  });
}
const CROPPED = { box: { at: [10, 10], size: [500, 400], tilt: 0 }, round: 20, fill: '#102030' };
const PILE = ['frame', 'layers/title', 'layers/logo', 'layers/spot', 'layers/nope'];
/** 随便几条，同一份上接连几条的多。`layers/nope` 本来没有。 */
function pile(r) {
  const base = { ...DOCS, ...(r.int(3) ? { frame: r.pick([CROPPED, { round: 20 }, { box: { at: [0, 0], size: [700, 700], tilt: 0, quad: [[5, 5], [900, 9], [950, 700], [9, 750]] } }, { pose: { turn: 1, mirror: true }, pad: [1, 2, 3, 4] }]) } : {}) };
  const some = (items) => Object.fromEntries(items.filter(() => r.int(3) === 0).map(([key, ...values]) => [key, r.pick(values)]));
  const frame = () => some([['box', null, { at: [0, 0], size: [300, 300], tilt: 0, quad: null }, { at: [10, 10], size: [500, 400], tilt: 0 }, { tilt: 3 }, { quad: null }], ['round', null, 0, 20, 50], ['fill', null, '#102030', 'blur'],
    ['pose', null, { turn: 1, mirror: null }, { turn: 2 }, { mirror: true }], ['pad', null, [0, 0, 0, 0], [1, 2, 3, 4]], ['size', null, { w: 800, h: null }, { w: null, h: 90 }]]);
  const layer = (path) => some([['name', '标题', '别的'], ...(path === 'layers/spot' ? [['adjust', { warm: 5 }, { warm: 9 }]] : [['at', [500, 200], [40, 600], [1, 2]], ['hidden', null, true], ['opacity', null, 0.5]]),
    ...(path === 'layers/title' ? [['glow', null, { blur: 12 }, { blur: 3 }], ['text', { color: '#336699' }, { size: 50 }]] : [])]);
  const paths = [r.pick(PILE), r.pick(PILE)], whole = (path) => structuredClone(base[path] ?? (path === 'frame' ? {} : title));
  const items = Object.keys(base.frame ?? {});
  if (items.length > 0 && r.int(12) === 0) { // 一项项清空，中间夹着别的；有的先把整份写了一遍
    const spare = { op: 'update', path: 'layers/title', patch: layer('layers/title') }, again = { op: 'set', path: 'frame', data: structuredClone(base.frame) };
    return { base, writes: [...(r.int(4) ? [] : [again]), ...items.flatMap((key) => [{ op: 'update', path: 'frame', patch: { ...(r.int(2) ? frame() : {}), [key]: null } }, ...(r.int(3) ? [] : [spare])])] };
  }
  const writes = Array.from({ length: 1 + r.int(5) }, () => {
    const path = r.pick(paths), body = path === 'frame' ? frame() : layer(path), kind = r.int(8);
    if (kind === 0) return { op: 'delete', path };
    if (kind === 1) return { op: 'set', path, data: r.int(3) === 0 ? whole(path) : Object.fromEntries(Object.entries({ ...whole(path), ...body }).filter(([, value]) => value !== null)) };
    return { op: 'update', path, patch: body };
  });
  return { base, writes };
}
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
/** 「删了再写」：整份删了又写，或者一项写了 null、后面又往这一项里写几样。 */
const rewritten = (writes) => writes.some((one, i) => writes.slice(i + 1).some((later) => later.path === one.path && later.op !== 'delete'
  && (one.op === 'delete' || (one.op === 'update' && later.op === 'update' && Object.entries(one.patch).some(([key, value]) => value === null && isRecord(later.patch[key]))))));
const docsAfter = (base, writes) => applyWrites(base, writes, { isPath, blankOf });
const resultOf = (base, writes) => {
  const next = new Map(mapOf(base));
  for (const [path, data] of docsAfter(base, writes).changed) data === null ? next.delete(path) : next.set(path, data);
  return next;
};

/** 压成的和一条条套的结果一样，一份最多一条；套不上的还说得出；`after` 看到的就是套完的样子。 */
function squeezes(kitOf, from, count) {
  const seen = { 删了再写: 0, 裁剪删了再写: 0, 交空的: 0, 套不上: 0, 删掉: 0, 逐项清空: 0, 整份: 0, 照起点比: 0 };
  for (let seed = from; seed < from + count; seed++) {
    const { base, writes } = pile(random(seed)), say = () => `种子 ${seed} ${JSON.stringify({ frame: base.frame, writes })}`, on = kitOf({ docs: base, boxes: {} });
    const got = on.merge(structuredClone(writes)), want = resultOf(base, writes);
    assert.deepEqual(resultOf(base, got), want, say());
    assert.deepEqual(on.settle(structuredClone(writes)), writes.length > 1 ? got : writes, say());
    assert.equal(new Set(got.map(({ path }) => path)).size, got.length, say());
    for (const path of new Set(writes.map((one) => one.path))) {
      const mine = writes.filter((one) => one.path === path), gave = got.find((one) => one.path === path), was = mapOf(base).get(path);
      const failed = docsAfter(base, mine).problems.length, none = was === undefined && !want.has(path);
      if (none && failed === mine.length) { assert.deepEqual([gave?.path, docsAfter(base, [gave]).problems.length], [path, 1], `套不上的要留着让人看见：${say()}`); seen.套不上++; }
      else if (isDeepStrictEqual(was, want.get(path))) { assert.equal(gave, undefined, `${path} 没变就什么都不交：${say()}`); seen.交空的++; }
      else if (!want.has(path)) { // 说了删、或整份写成空的才交删除；一项项清的照旧逐项清
        const whole = mine.some((one) => one.op !== 'update');
        assert.equal(gave.op, whole ? 'delete' : 'update', say());
        seen[whole ? '删掉' : '逐项清空']++;
      }
      else {
        assert.equal(gave.op, mine.some((one) => one.op === 'set') ? 'set' : 'update', `${path}：${say()}`);
        if (gave.op === 'set') seen.整份++;
        else if (rewritten(mine)) seen.照起点比++;
      }
    }
    const next = on.after(structuredClone(writes));
    assert.deepEqual(next.frame(), want.get('frame') ?? {}, say());
    assert.deepEqual(next.ids().sort(), [...want.keys()].filter((path) => path.startsWith('layers/')).map((path) => path.slice(7)).sort(), say());
    for (const id of next.ids()) assert.deepEqual(next.get(id, 'at'), want.get(`layers/${id}`).at, say());
    if (rewritten(writes)) seen.删了再写++;
    if (writes.some((one, i) => one.path === 'frame' && one.op === 'delete' && writes.slice(i + 1).some((later) => later.path === 'frame' && later.op === 'update'))) seen.裁剪删了再写++;
  }
  return seen;
}

test('面板先删裁剪再写一项：后一条还在；图层删了再改的照旧不算', () => {
  const on = imageKit({ docs: { ...DOCS, frame: { round: 20 } } }), base = { ...DOCS, frame: { round: 20 } };
  const writes = [{ op: 'delete', path: 'frame' }, { op: 'update', path: 'frame', patch: { fill: '#abcdef' } }];
  for (const got of [on.merge(writes), on.settle(writes)]) assert.deepEqual(docsAfter(base, got).changed.get('frame'), { fill: '#abcdef' });
  assert.deepEqual(on.after(writes).frame(), { fill: '#abcdef' });
  assert.deepEqual(on.after(writes[1]).frame(), { round: 20, fill: '#abcdef' }, '一条不包成数组的照样认');
  const gone = [{ op: 'delete', path: 'layers/logo' }, { op: 'update', path: 'layers/logo', patch: { at: [1, 2] } }];
  assert.deepEqual(on.merge(gone), [gone[0]]);
  assert.equal(on.after(gone).ids('picture').length, 0);
});

test('面板把裁剪一项项清空：交的是逐项清；采纳以前别处刚加的那一项还在', () => {
  const frame = { box: { at: [0, 0], size: [300, 300], tilt: 0 }, fill: '#abcdef' }, on = imageKit({ docs: { ...DOCS, frame } });
  const got = on.merge(on.frame({ box: null }), on.frame({ fill: null }));
  assert.deepEqual(got, [{ op: 'update', path: 'frame', patch: { box: null, fill: null } }]);
  assert.equal(docsAfter({ ...DOCS, frame }, got).changed.get('frame'), null, '没人动过就是没裁');
  assert.deepEqual(docsAfter({ ...DOCS, frame: { ...frame, round: 20 } }, got).changed.get('frame'), { round: 20 });
});

test('随机的几条压成一条：和一条条套的结果一样', () => {
  const seen = squeezes(imageKit, 1_020_001, 4000);
  assert.ok(Object.values(seen).every((count) => count >= 20), JSON.stringify(seen));
});

function likeBefore(kitOf) {
  const sorted = (writes) => [...writes].sort((a, b) => (a.path < b.path ? -1 : 1));
  const seen = { 一样: 0, 不交了: 0, 改交删除: 0, 只改: 0 };
  for (let seed = 1_030_001; seed < 1_038_001; seed++) {
    const { base, writes } = pile(random(seed)), say = () => `种子 ${seed} ${JSON.stringify({ frame: base.frame, writes })}`;
    if (rewritten(writes)) continue;
    const was = sorted(pairwise(base, structuredClone(writes))), now = sorted(kitOf({ docs: base, boxes: {} }).merge(structuredClone(writes)));
    for (const path of new Set(writes.map((one) => one.path))) {
      const before = was.find((one) => one.path === path), after = now.find((one) => one.path === path);
      // 一份上全是 update（kit 自己交的就是这一种）：逐条一样，只有本来没裁、清的又都是空的那种不交了。
      if (writes.every((one) => one.path !== path || one.op === 'update') && (mapOf(base).has(path) || resultOf(base, writes).has(path))) { assert.deepEqual(after, before, say()); seen.只改++; }
      if (isDeepStrictEqual(before, after)) { seen.一样++; continue; }
      const data = mapOf(base).get(path), left = resultOf(base, writes.filter((one) => one.path === path)).get(path);
      if (after === undefined) { assert.deepEqual([left, resultOf(base, [before]).get(path)], [data, data], say()); seen.不交了++; }
      else {
        assert.deepEqual([path, after, data !== undefined, left, resultOf(base, [before]).get(path)], ['frame', { op: 'delete', path }, true, undefined, undefined], say());
        seen.改交删除++;
      }
    }
  }
  assert.ok(seen.一样 > 6000 && seen.不交了 > 40 && seen.改交删除 > 5 && seen.只改 > 1000, JSON.stringify(seen));
}
test('没有「删了再写」的，交出来的和以前一样；只有两样换了交法：改了等于没改的不交，裁剪整份写成空的交删除', () => likeBefore(imageKit));

test('归并的故意写坏几份，上面两条得红', async () => {
  const source = imageKit.toString(), changed = (from, to) => (assert.equal(source.split(from).length, 2, from), rebuilt(source.replace(from, () => to)));
  // 拼补丁只留最后一条：套出来还对（套不出就照起点比），交法和以前不一样。
  await reddens(async () => likeBefore(changed('patched(patch, write.patch, true)', 'write.patch')), '拼补丁');
  for (const [from, to] of [
    ["if (write.op !== 'set' && from === null) continue;", "if (write.op !== 'set' && now === null) continue;"],
    ['if (!same(patched(from, out), now)) out = between(from, now);', ''],
    ['if (was !== null && same(was, now)) return [];', ''],
    ['if (blank !== null && now !== null && same(now, blank)) now = null;', ''],
    ["if (!applied) return [last('delete') ?? { ...writes[0], patch }];", 'if (!applied) return [];'],
    ['if (set) return [{ ...set, data: now }];', 'if (set) return [set];'],
    ["(last('delete') ?? (set && { op: 'delete', path }))", "(last('delete') ?? { op: 'delete', path })"],
    ["if (now === null) delete next[path];\n      else next[path] = now;", 'if (now !== null) next[path] = now;'],
  ]) await reddens(async () => squeezes(changed(from, to), 1_020_001, 4000), from);
});

test('源码送进隔离的 Worker 照样能跑：冻结的快照、几组直接拼成一个数组', async (t) => {
  const runner = createRunner({ spawn: nodeSpawn, kit: imageKit, timeoutMs: 5000, firstTimeoutMs: 20_000 });
  t.after(() => runner.close());
  const proposal = checkProposal({
    title: '标题', controls: [{ id: 'n', kind: 'slider', label: '数', min: 0, max: 100, value: 0 }],
    compute: `(inputs, artifact, kit) => {
      const moved = kit.moveBy(['title', 'sub'], inputs.n, 0), crop = kit.frame({ box: { at: [0, 0], size: [500, 800], tilt: 0 }, pose: { turn: 0, mirror: true } });
      if (inputs.n === 7) return [...crop, ...kit.after(crop).align('logo', 'left', { to: 'canvas', margin: 10 })];
      if (inputs.n === 8) return kit.frame({ box: kit.inside(kit.tilted(8)) });
      return [...moved, ...kit.after(moved).align('logo', 'left', { to: 'sub' }), ...kit.recolor('title', kit.shift(kit.get('title', 'text.color'), { h: inputs.n })), ...kit.adjust('spot', { warm: 5 + inputs.n }), ...kit.fade('title', 1 - inputs.n / 200)];
    }`,
  });
  runner.load({ proposal, artifact: { docs: new Map(Object.entries(DOCS)), boxes: {} } });
  const run = async (n) => { const answer = await runner.run({ n }); assert.equal(answer.ok, true, answer.message); return answer.writes; };
  const writes = await run(50), next = applied(writes);
  assert.deepEqual(writes.map((one) => one.path).sort(), ['layers/logo', 'layers/spot', 'layers/sub', 'layers/title'], '同一层合成一条');
  assert.deepEqual([at(next, 'title'), at(next, 'logo'), next.get('layers/spot').adjust.warm, next.get('layers/title').opacity], [[550, 200], [150, 600], 55, 0.75]);
  const cropped = applied(await run(7)); // 几何跟着源码一起送进去了
  assert.deepEqual([at(cropped, 'logo'), cropped.get('frame')], [[340, 600], { box: { at: [0, 0], size: [500, 800], tilt: 0 }, pose: { turn: 0, mirror: true } }]);
  assert.deepEqual(applied(await run(8)).get('frame'), { box: kit.tilted(8) });
});

test('裁过以后对齐的随机能红：故意写坏的几份', async () => {
  const source = imageKit.toString();
  for (const [from, to] of [
    ["{ x: 0, y: 0, w: planeNow().w, h: planeNow().h }", 'canvas()'],
    ['return { ...one, x: one.x + by[0], y: one.y + by[1] };', 'return one;'],
    ['if (planeNow().key === null) return', 'return'],
  ]) {
    assert.equal(source.split(from).length, 2, from);
    await reddens(async () => lined(rebuilt(source.replace(from, () => to)), 1009601, 1009620), from);
  }
});
