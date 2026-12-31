// 「请助手做」：同一类里两行两行一起做，和「给几个我挑」。台子和尺子同 image-asks.test.mjs，单独一份好并着跑。
import assert from 'node:assert/strict';
import test from 'node:test';
import { bareOf } from '../plugin/lib/image/frame.mjs';
import { boxesFor } from '../plugin/lib/image/serve.mjs';
import { createAsks, IMAGE_ASKS } from '../plugin/lib/oa/asks.mjs';
import { H, SPOT, STAR, W } from './support/ask-pictures.mjs';
import { apart, AREA_TOO, EXAMS, holds, judge, kitOf, make, open, overlaps, seen, STAR_CORE, stats, within } from './support/ask-exam.mjs';
import { lookOf, recipeOf } from './support/asks.mjs';

const { all, rowsFor } = createAsks(IMAGE_ASKS), byId = new Map(all.map((one) => [one.id, one]));
const BELOW = [0, STAR[1], W, H - STAR[1]]; // 标题那一条以下

/**
 * 每两行挑最容易打架的两个词：先做上面的，再做下面的，上面那道还得过。
 * 头一样只看「该变的变够了」，从最初的样子量到最后；后一样整把尺都看，从头一样做完量起。`where`：头一样只在这一块上看，后一样本来就该把别处压暗、写上字。
 * `sample`：头一样在哪张上考都行的，换成后一样要的那张。
 * `alone`：头一样和「只做后一样」比。收浓淡本来就会把原来的颜色一起收淡，和最初比量不出头一样还在不在。
 */
const PAIRS = {
  whole: [
    ['crop.tight', 'light.lift', '裁完再抬暗处', { sample: 'dark' }],
    ['crop.tight', 'color.warm', '裁完再调暖'],
    ['crop.tight', 'focus.star', '外面暗的那一层，裁过照样盖得到'],
    ['crop.level', 'title.line', '字写在摆平以后还露着的地方'],
    ['light.clear', 'color.vivid', '都会让颜色变浓'],
    ['light.lift', 'focus.star', '一个抬暗处，一个把外面压暗', { where: STAR_CORE }],
    ['light.lift', 'title.line', '亮了以后白字还看得清吗', { where: BELOW }],
    ['color.warm', 'focus.star', '主角提对比会不会把暖抵掉', { where: STAR_CORE }],
    ['color.mono', 'title.line', '字别跟着变，图别带回颜色', { where: BELOW }],
    ['focus.star', 'title.line', '字写在压暗的那一片上'],
  ],
  area: [['light.up', 'color.warm', '亮了的再调暖'], ['light.up', 'focus.quiet', '要亮又要不抢眼'], ['color.warm', 'focus.quiet', '调暖了又收浓淡', { alone: true }]],
  text: [['words.short', 'look.bold', '字少了再放大'], ['words.short', 'spot.dodge', '改短了再挪'], ['look.bold', 'spot.dodge', '放大了还得放得下']],
  picture: [['place.aside', 'blend.shadow', '挪开以后影子跟着它']],
};
test('每一类里任意两行都有一对', () => {
  for (const [kind, pairs] of Object.entries(PAIRS)) {
    const rows = rowsFor(kind).map(({ name }) => name), want = rows.flatMap((one, i) => rows.slice(i + 1).map((other) => `${one}＋${other}`));
    assert.deepEqual(pairs.map(([one, other]) => `${one.split('.')[0]}＋${other.split('.')[0]}`).sort(), want.sort(), kind);
  }
});
for (const [kind, pairs] of Object.entries(PAIRS)) for (const [first, second, why, { where, alone, sample } = {}] of pairs) {
  test(`一起做：${byId.get(first).say}，${byId.get(second).say}（${why}）`, async (t) => {
    const [one, two] = [first, second].map((id) => (kind === 'area' ? AREA_TOO[id] ?? EXAMS[id] : EXAMS[id]));
    const stage = await open(t, sample ?? one.kind, { ...one.stage, ...two.stage, ...(one.stage?.logo ? { logo: one.stage.logo } : {}) }), start = await seen(stage);
    await make(stage, one, recipeOf(byId.get(first)).json);
    const middle = await seen(stage);
    await make(stage, two, recipeOf(byId.get(second)).json);
    const end = await seen(stage);
    let from = start;
    if (alone) {
      const { layers } = end, now = Object.fromEntries((await stage.env.call('read')).layers.map(({ id, hash }) => [id, hash]));
      const added = [...middle.layers.keys()].filter((id) => !start.layers.has(id));
      await stage.write(added.map((id) => ({ op: 'delete', path: `layers/${id}`, ifMatch: now[id] })));
      from = { ...await seen(stage), layers };
    }
    assert.deepEqual(await judge(one.did, stage, from, end, where), [], '头一样还在');
    if (end.frame) assert.deepEqual(Object.entries(boxesFor(await stage.env.documents(), new Map([...end.boxes].filter(([id]) => end.layers.get(id).kind === 'text')))).filter(([, { out }]) => out), [], '字给裁掉了');
    assert.deepEqual([...await judge(two.did, stage, middle, end), ...await judge(two.kept, stage, middle, end)], [], '后一样');
  });
}

/** 一个个样子写上去看一眼，再退回来。回答 [[名字, 画面, 各层, 框]…]，头一个是原样。 */
async function tryAll(stage, id, looks, at) {
  const shown = [['原样', await seen(stage)]];
  assert.ok(Object.keys(looks).length >= 2 && Object.keys(looks).length <= 4);
  const was = (await stage.layers()).get(id);
  for (const [name, items] of Object.entries(looks)) {
    const writes = kitOf(await stage.layers()).set(id, lookOf(items, at));
    await stage.update(Object.fromEntries(writes.map(({ path, patch }) => [path.slice(7), patch])));
    shown.push([name, await seen(stage)]);
    const back = Object.fromEntries(Object.keys(writes[0].patch).map((key) => [key, was[key] ?? null]));
    await stage.update({ [id]: back });
  }
  return shown;
}
const pairsOf = (list) => list.flatMap((one, i) => list.slice(i + 1).map((other) => [one, other]));

for (const [on, box] of [['整张', STAR_CORE], ['圈的一块', [70, 280, 60, 60]]]) {
  test(`给几个我挑：颜色（${on}），两两看得出不同，都没过头`, async (t) => {
    const stage = await open(t, 'plain'), zero = structuredClone(recipeOf(byId.get('color.warm')).json);
    zero.color.adjust.warm = 0;
    if (on === '圈的一块') zero.color.area = { type: 'polygon', points: [[SPOT[0], SPOT[1]], [SPOT[0] + SPOT[2], SPOT[1]], [SPOT[0] + SPOT[2], SPOT[1] + SPOT[3]], [SPOT[0], SPOT[1] + SPOT[3]]], feather: 24 };
    await stage.set(zero);
    const shown = await tryAll(stage, 'color', recipeOf(byId.get('color.pick')).json, { w: W });
    // 整张的看主角那一块：别处是灰墙灰地，本来就没多少颜色。平均差 5：并排放着，不用找就看得出是两张。
    for (const [[one, a], [other, b]] of pairsOf(shown)) assert.ok(apart(a.shot, b.shot, { box }).mean >= 5, `${one}、${other} 只差 ${apart(a.shot, b.shot, { box }).mean}`);
    // 颜色不碰明暗：平均亮度差不过 6；死黑死白不许多出 2%。
    for (const [name, { shot }] of shown.slice(1)) {
      assert.ok(apart(shown[0][1].shot, shot, { box, by: 'light' }).mean <= 6, `${name} 动了明暗`);
      assert.ok(stats(shot, box).clip - stats(shown[0][1].shot, box).clip <= 0.02, `${name} 糊掉了`);
    }
  });
}
test('给几个我挑：裁剪，主角都整个留着、不露空，两两长宽比看得出不同', async (t) => {
  const stage = await open(t, 'plain'), looks = Object.entries(recipeOf(byId.get('crop.pick')).json), shown = [['原样', [W, H]]];
  assert.ok(looks.length >= 2 && looks.length <= 4);
  for (const [name, { box, ...rest }] of looks) {
    assert.deepEqual(rest, {}, '只动框');
    const half = { ...box, at: box.at.map((v) => Math.round(v / 2)), size: box.size.map((v) => Math.round(v / 2)) }; // 文里照 1200×900 写
    const [{ patch }] = kitOf(await stage.layers(), await stage.cropped()).frame({ box: half });
    await stage.crop(patch);
    const now = await stage.cropped();
    assert.ok(holds(now.box), `${name} 裁到主角了`);
    assert.equal(bareOf({ w: W, h: H }, now.box), 0, `${name} 露空了`);
    shown.push([name, now.box.size]);
  }
  for (const [[one, a], [other, b]] of pairsOf(shown)) { const more = (a[0] / a[1]) / (b[0] / b[1]); assert.ok(Math.max(more, 1 / more) >= 1.3, `${one}、${other} 太像`); }
});
for (const [id, only] of [['title.pick', '标题'], ['words.pick', '字句'], ['look.pick', '字的样子']]) {
  test(`给几个我挑：${only}，两两不同，都放得下、不出画`, async (t) => {
    const stage = await open(t, 'dark', { texts: id !== 'title.pick' });
    if (id === 'title.pick') {
      const { json } = recipeOf(byId.get('title.line'));
      await make(stage, EXAMS['title.line'], { title: { ...json.title, hidden: true } });
    }
    const now = id === 'look.pick' ? (await stage.layers()).get('title').text : undefined;
    const shown = (await tryAll(stage, 'title', recipeOf(byId.get(id)).json, { w: W, now })).slice(1);
    for (const [name, { layers, boxes }] of shown) {
      const box = boxes.get('title');
      assert.ok(!layers.get('title').hidden, name);
      assert.ok(within(box, id === 'title.pick' ? H * 0.02 : 0), `${name} 出画了：${box}`);
      if (id === 'title.pick') assert.ok(!overlaps(box, STAR), `${name} 压着主角：${box}`);
    }
    for (const [[one, a], [other, b]] of pairsOf(shown)) {
      const [x, y] = [a, b].map(({ layers }) => layers.get('title').text);
      if (id !== 'look.pick') assert.notEqual(x.t, y.t);
      // 大小差两成，或者颜色换了：并排放着看得出。
      if (id !== 'words.pick') assert.ok(Math.max(x.size, y.size) / Math.min(x.size, y.size) >= 1.2 || x.color !== y.color, `${one}、${other} 太像`);
      if (id === 'look.pick') assert.equal(x.t, y.t);
    }
  });
}
