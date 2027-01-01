// 「请助手做」每个词一道考题：照技能 image 的 references/asks.md 里那一段的例子填上这张图的数，经真的工具写进去，量画面：该变的变够了，不该变的没变。
// 词表（editor-kit/src/ask/image.ts）、做法（asks.md）、考题（support/ask-exam.mjs）三处对得上，少一处就红。
import assert from 'node:assert/strict';
import test from 'node:test';
import { bareOf } from '../plugin/lib/image/frame.mjs';
import { createAsks, IMAGE_ASKS } from '../plugin/lib/oa/asks.mjs';
import { AREA_TOO, EXAMS, holds, judge, kitOf, make, open, seen } from './support/ask-exam.mjs';
import { closest, recipeOf, sections, tight } from './support/asks.mjs';
import { random } from './support/random.mjs';

// 这两样要先认出主体、还要另一张图，考题在 image-skill.test.mjs：照抄文里那段，量主体一个数不变、外面空了、换了，旋钮拖到头不露底。
const ELSEWHERE = ['focus.cut', 'focus.swap'];
const { all } = createAsks(IMAGE_ASKS), words = all.filter(({ back, id }) => back !== 'pick' && !ELSEWHERE.includes(id)), byId = new Map(all.map((one) => [one.id, one]));

test('词表、做法、考题对得上：每个词有一段做法、一道考题，反过来也是；要留旋钮的写了旋钮', () => {
  assert.deepEqual(Object.keys(EXAMS).sort(), words.map(({ id }) => id).sort());
  assert.ok(ELSEWHERE.every((id) => byId.has(id)));
  const told = all.map((one) => {
    const { section, json, knobs } = recipeOf(one);
    assert.ok(json, `${one.id} 没有做法`);
    assert.equal(Boolean(knobs), one.back === 'dial', `${one.id} 的旋钮`);
    return `${section}·${one.title}`;
  });
  assert.deepEqual([...sections].flatMap(([section, parts]) => [...parts.keys()].map((title) => `${section}·${title}`)).sort(), told.sort());
});

async function exam(t, id, rules, change) {
  const { json } = recipeOf(byId.get(id)), stage = await open(t, rules.kind, rules.stage), from = await seen(stage);
  await make(stage, rules, json, change);
  const to = await seen(stage);
  return { stage, wrong: [...await judge(rules.did, stage, from, to), ...await judge(rules.kept, stage, from, to)] };
}
for (const [set, more] of [[EXAMS, ''], [AREA_TOO, '（圈的一块）']]) for (const [id, rules] of Object.entries(set)) {
  test(`${byId.get(id).rowTitle}·${byId.get(id).title}${more}`, async (t) => {
    assert.deepEqual((await exam(t, id, rules)).wrong, []);
  });
}

// 每一行故意写坏一处，考题要红：不然是尺子没在量。
const spoil = (id, change) => (made) => { change(made[id]); return made; };
const BAD = [
  ['crop.level', '往反了摆', spoil('frame', (one) => { one.box.tilt = -one.box.tilt; })],
  ['crop.level', '自己写角度，没收', spoil('frame', (one) => { one.box = { at: [0, 0], size: [600, 450], tilt: one.box.tilt }; })],
  ['crop.tight', '切到主角了', spoil('frame', (one) => { one.box.at[0] += 90; })],
  ['crop.tight', '几乎没裁', spoil('frame', (one) => { one.box = { at: [10, 8], size: [580, 435], tilt: 0 }; })],
  ['crop.tight', '顺手加了边', spoil('frame', (one) => { one.pad = [9, 9, 9, 9]; })],
  ['light.lift', '用 light 去救', spoil('lift', (one) => { one.adjust = { type: 'tone', light: 25, contrast: 0, warm: 0, saturation: 0 }; })],
  ['light.lift', '拉到头还加了明暗，发灰', spoil('lift', (one) => { Object.assign(one.adjust, { shadows: 100, light: 60, contrast: -40 }); })],
  ['color.vivid', '只动了一点', spoil('color', (one) => { one.adjust.vibrance = 5; })],
  ['light.lift', '顺手调暖了', spoil('lift', (one) => { one.adjust.warm = 30; })],
  ['light.hold', '整张都压了', spoil('hold', (one) => { one.adjust.rgb = [[0, 0], [255, 190]]; })],
  ['light.up', '圈漏了', spoil('brighter', (one) => { delete one.area; })],
  ['color.warm', '顺手加了亮度', spoil('color', (one) => { one.adjust.light = 15; })],
  ['color.warm', '只动了一点', spoil('color', (one) => { one.adjust.warm = 6; })],
  ['color.sky', '只写了蓝，天在青和蓝中间，几乎没动', spoil('sky', (one) => { delete one.adjust.cyans; one.adjust.blues.saturation = 10; })],
  ['color.sky', '整张调冷', spoil('sky', (one) => { one.adjust = { type: 'tone', light: 0, contrast: 0, warm: -30, saturation: 0 }; })],
  ['focus.star', '羽化忘了写', spoil('around', (one) => { one.area.feather = 0; })],
  ['focus.star', '净墙上一圈亮光', (made) => { for (const id of ['around', 'star']) made[id].area.feather = 60; made.around.area.points = [...made.around.area.points.slice(0, 5), ...made.star.area.points, made.star.area.points[0]]; made.around.opacity = 0.78; made.star.adjust = { ...made.star.adjust, light: 8, contrast: 14 }; return made; }],
  ['focus.star', '里外弄反了', (made) => { [made.around.area, made.star.area] = [made.star.area, made.around.area]; return made; }],
  ['focus.backdrop', '忘了反过来', spoil('backdrop', (one) => { delete one.area.invert; })],
  ['title.line', '压在主角上', spoil('title', (one) => { one.at[1] = 260; })],
  ['words.short', '没改短', spoil('title', (one) => { one.text.t = '这个周末欢迎大家来领养小动物'; })],
  ['look.bold', '顺手换了颜色', spoil('title', (one) => { one.text.color = '#ffcc00'; })],
  ['spot.dodge', '没躲开', spoil('title', (one) => { one.at = [300, 200]; })],
  ['place.corner', '压扁了', spoil('logo', (one) => { one.size = [120, 40]; })],
  ['blend.shadow', '放在小图上面', spoil('shadow', (one) => { delete one.place; })],
  ['blend.match', '没描轮廓，用了方框', spoil('match', (one) => { one.area.points = [[440, 60], [560, 60], [560, 140], [440, 140]]; })],
];
for (const [id, why, change] of BAD) {
  test(`写坏了考得出来：${id}，${why}`, async (t) => {
    assert.notDeepEqual((await exam(t, id, EXAMS[id], change)).wrong, []);
  });
}
test('每一行都有一道写坏的', () => assert.deepEqual([...new Set(BAD.map(([id]) => id.split('.')[0]))].sort(), IMAGE_ASKS.map(({ name }) => name).sort()));

test('量不准的：不写，画面原样；人裁过的：裁紧一点落在他的框里，翻的、加的边都还在', async (t) => {
  const kept = { box: { at: [100, 60], size: [420, 360], tilt: 0 }, pose: { turn: 0, mirror: true }, pad: [6, 6, 6, 6] };
  const stage = await open(t, 'plain'), { json } = recipeOf(byId.get('crop.level')), tight = EXAMS['crop.tight'];
  assert.equal(await stage.level(), null);
  assert.deepEqual(await make(stage, EXAMS['crop.level'], json), {});
  assert.equal(await stage.cropped(), null);
  await stage.crop(kept);
  const from = await seen(stage);
  await make(stage, tight, recipeOf(byId.get('crop.tight')).json);
  const to = await seen(stage);
  assert.deepEqual([...await judge(tight.did, stage, from, to), ...await judge(tight.kept, stage, from, to)], []);
  assert.deepEqual({ ...to.frame, box: null }, { ...kept, box: null });
});

for (const one of words.filter(({ row }) => row === 'crop')) {
  test(`旋钮：${one.rowTitle}·${one.title}，停在现在的样子不改图，两头都拨得动、写得进，主角还在、不露空`, async (t) => {
    const rules = EXAMS[one.id], { json, knobs: { inputs, compute } } = recipeOf(one), stage = await open(t, rules.kind);
    await make(stage, rules, json);
    assert.equal(inputs.length, 1, '裁剪只留一颗');
    const [{ id, min, max, value }] = inputs, now = await stage.cropped(), kit = kitOf(await stage.layers(), now);
    assert.equal(value, id === 'tilt' ? json.frame.box.tilt : 0);
    assert.deepEqual(compute(kit, { [id]: id === 'tilt' ? now.box.tilt : 0 }), []);
    for (const end of [min, max]) {
      const [{ patch }] = compute(kit, { [id]: end });
      await stage.crop({ box: { ...patch.box } });
      const { box } = await stage.cropped();
      assert.ok(holds(box), `拨到 ${end} 裁到主角了：${JSON.stringify(box)}`);
      assert.equal(bareOf({ w: 600, h: 450 }, box), 0);
      await stage.crop({ box: now.box });
    }
  });
}

test('松紧：紧的那头照那句话算，主角多瘦多高、贴不贴照片的边，拖到头都不碰它；文里的 -12 就是例子那张算出来的', () => {
  const { json, knobs: { inputs: [{ min }], compute } } = recipeOf(byId.get('crop.tight')), whole = { at: [0, 0], size: [600, 450], tilt: 0 };
  assert.equal(-closest([330, 150, 540, 620], json.frame.box), min);
  let short = 0;
  for (let seed = 1016801; seed < 1017101; seed += 1) {
    const r = random(seed), w = 30 + r.int(350), h = 30 + r.int(350), star = [r.int(601 - w), r.int(451 - h), w, h];
    const box = tight(star, whole), end = closest(star, box);
    if (end < 12) short += 1;
    const [made] = compute(kitOf(new Map(), { box }), { loose: -end }), { at, size } = made?.patch.box ?? box;
    assert.ok([0, 1].every((i) => at[i] <= star[i] && at[i] + size[i] >= star[i] + star[i + 2]), `${seed} ${JSON.stringify({ star, box, end, at, size })}`);
  }
  assert.ok(short > 60, `到不了 12 的才 ${short} 颗`);
});

for (const one of words.filter(({ back, row }) => back === 'dial' && row !== 'crop')) {
  test(`旋钮：${one.rowTitle}·${one.title}，停在现在的样子不改图，两头都拨得动、写得进`, async (t) => {
    const rules = EXAMS[one.id], { json, knobs } = recipeOf(one), { inputs, compute } = knobs;
    assert.ok(inputs.length >= 2 && inputs.length <= 4, `${inputs.length} 颗`);
    const stage = await open(t, rules.kind, { ...rules.stage, texts: one.row === 'look' });
    // 旋钮写的「现在」对的是文里那段例子：羽化、字号不照这张图换。
    const wants = new Map(Object.entries(json)), layers = await stage.layers();
    for (const [id, data] of wants) if (!data.kind) wants.set(id, { ...layers.get(id), ...data, text: { ...layers.get(id).text, ...data.text } });
    if (inputs.some(({ id }) => ['light', 'contrast'].includes(id)) && one.row === 'light' && !wants.has('light-more')) wants.set('light-more', { kind: 'adjust', name: '明暗', adjust: { type: 'tone', light: 0, contrast: 0, warm: 0, saturation: 0 } });
    const area = { type: 'polygon', points: [[40, 250], [160, 250], [160, 370]] };
    for (const data of wants.values()) if (data.area) data.area = { ...area, feather: data.area.feather };
    const news = [...wants].filter(([id]) => !layers.has(id));
    if (news.length > 0) await stage.set(Object.fromEntries(news));
    if (news.length < wants.size) await stage.update(Object.fromEntries([...wants].filter(([id]) => layers.has(id)).map(([id, { text, opacity }]) => [id, { text, ...(opacity === undefined ? {} : { opacity }) }])));
    const now = Object.fromEntries(inputs.map(({ id, value }) => [id, value])), kit = kitOf(await stage.layers());
    assert.deepEqual(compute(kit, now), [], '停在现在的样子，一层都不改');
    for (const { id, min, max, value } of inputs) {
      assert.ok(min < value || max > value);
      for (const end of [min, max].filter((end) => end !== value)) {
        const writes = compute(kit, { ...now, [id]: end });
        assert.ok(writes.length > 0, `${id} 拨到 ${end} 没有动静`);
      }
    }
    // 一起拨到头，真的写进去。
    for (const end of ['min', 'max']) await stage.update(Object.fromEntries(compute(kitOf(await stage.layers()), Object.fromEntries(inputs.map((knob) => [knob.id, knob[end]]))).map(({ path, patch }) => [path.slice(7), patch])));
  });
}
