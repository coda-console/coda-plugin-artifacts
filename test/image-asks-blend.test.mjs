// 「请助手做」：同一段做法里还分几种情形的，各考一道。「光色跟上底图」有没有同类、小图是亮是暗、本来就对得上；「加点影子」立着的东西；先提亮再更通透，亮不许被吃掉。
// 台子和尺子同 image-asks.test.mjs，做法也从技能的 asks.md 里取。
import assert from 'node:assert/strict';
import test from 'node:test';
import { apart, deepOf, EXAMS, logoShape, make, nearer, onLogo, open, seen, stats } from './support/ask-exam.mjs';
import { recipeOf } from './support/asks.mjs';

const MATCH = recipeOf({ rowTitle: '融进去', title: '光色跟上底图' }), SHADOW = recipeOf({ rowTitle: '融进去', title: '加点影子' });
const AT = [440, 60];

test('光色跟上底图：小图比同类暗、淡，就往亮里、浓里调', async (t) => {
  const stage = await open(t, 'plain', { logo: AT, mark: 'dull', kin: 'vivid' }), a = (await seen(stage)).shot;
  await make(stage, EXAMS['blend.match'], MATCH.json);
  const { shot: b, boxes } = await seen(stage);
  assert.deepEqual(nearer(a, b, onLogo(boxes)), []);
});

test('光色跟上底图：两样本来就在同类的范围里，不加这一层，画面一点不变', async (t) => {
  const stage = await open(t, 'plain', { logo: AT, mark: 'dull', kin: 'dull' }), a = (await seen(stage)).shot;
  assert.deepEqual(await make(stage, EXAMS['blend.match'], MATCH.json), {});
  const { shot: b, layers } = await seen(stage);
  assert.equal(layers.has('match'), false);
  assert.equal(apart(a, b).most, 0);
});

/** 没有同类：两头垫一层，冷暖跟着底图里该是白的那块。 */
async function alone(t, change = (one) => one) {
  // 一格深、一格鲜的：最暗的比照片里最暗的还暗。
  const stage = await open(t, 'plain', { logo: AT, mark: 'ink' }), from = await seen(stage), on = onLogo(from.boxes);
  const [own, { light: paper }, { mean: white }] = [await stage.numbers(on), await stage.numbers([0, 150, 600, 300]), await stage.numbers([450, 350, 120, 60])];
  assert.ok(paper[0] - own.light[0] >= 10, `最暗的 ${own.light[0]}，底图 ${paper[0]}`);
  const exam = { at: async () => ({ ...await logoShape(stage), own, paper, white }) };
  await make(stage, exam, MATCH.more[0]);
  await make(stage, exam, MATCH.json, change);
  const middle = await seen(stage), [x, y] = [stats(from.shot, on), stats(middle.shot, on)];
  // 「浓淡比原来低了就补回去」
  if (deepOf(y) < deepOf(x)) await stage.update({ match: { adjust: { saturation: Math.min(60, Math.round((deepOf(x) / deepOf(y) - 1) * 100)) + (await stage.layers()).get('match').adjust.saturation } } });
  const z = stats((await seen(stage)).shot, on);
  return { paper, own, middle: y, before: x, after: z };
}
test('光色跟上底图：没有同类的，最暗那头跟上照片，颜色浓淡不往下掉', async (t) => {
  const { paper, before, after } = await alone(t);
  assert.ok(Math.abs(after.low - paper[0]) <= Math.abs(before.low - paper[0]) * 0.5, `最暗的 ${before.low} → ${after.low}，照片 ${paper[0]}`);
  assert.ok(deepOf(after) >= deepOf(before) * 0.95, `浓淡 ${deepOf(before)} → ${deepOf(after)}`);
});

test('写坏了考得出来：没有同类，还往底图的平均色靠，调灰了', async (t) => {
  const { before, middle } = await alone(t, (made) => { made.match.adjust.saturation = -40; return made; });
  assert.ok(deepOf(middle) < deepOf(before) * 0.95, `浓淡 ${deepOf(before)} → ${deepOf(middle)}`);
});

test('加点影子：立着的，脚下一个扁椭圆，紧挨着下沿最深，剩五成到七成；小图自己不变，远处不变', async (t) => {
  const stage = await open(t, 'plain', { logo: AT }), from = await seen(stage), [x, y, w, h] = from.boxes.get('logo');
  await make(stage, { at: async () => { const { logo } = await logoShape(stage); return { logo: { ...logo, stands: true, box: [x, y, w, h] }, ord: '15' }; } }, SHADOW.more[0]);
  const { shot } = await seen(stage), share = (box) => stats(shot, box).mean / stats(from.shot, box).mean, under = share([x + w / 2, y + h, 12, 6]);
  assert.ok(under >= 0.5 && under <= 0.7, `最深处还剩 ${under}`);
  assert.ok(share([x + w / 2, y + h + 16, 12, 4]) > under + 0.1, '往下要淡开');
  assert.equal(apart(from.shot, shot, { box: [x + 34, y + 2, w - 38, h - 6] }).most, 0);
  assert.equal(apart(from.shot, shot, { skip: [x - 30, y, w + 70, h + 45] }).most, 0);
});

/** 圈的一块：大半是不亮不暗的，里面有一小块很亮的。照片里多半是这样，中间那个数离最亮的远。 */
const BLOCK = [410, 210, 170, 220];
/** 先提亮、再更通透，回答圈的里面提亮前后、通透以后的样子。 */
async function both(t, change) {
  const stage = await open(t, 'plain'), [x, y, w, h] = BLOCK, [up, clear] = [recipeOf({ rowTitle: '明暗', title: '提亮' }), recipeOf({ rowTitle: '明暗', title: '更通透' })], area = { points: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], short: w }, a = (await seen(stage)).shot;
  await make(stage, { area }, up.json);
  const b = (await seen(stage)).shot;
  await make(stage, { area, at: async () => ({ light: (await stage.numbers(BLOCK)).light }) }, clear.json, change);
  const c = (await seen(stage)).shot;
  return [a, b, c].map((shot) => stats(shot, [x + 34, y + 34, w - 68, h - 68]));
}
test('圈的一块先提亮、再更通透：深浅拉开了，刚提的亮一点没退', async (t) => {
  const [a, b, c] = await both(t);
  assert.ok(b.mean - a.mean >= 10, `提亮 ${a.mean} → ${b.mean}`);
  assert.ok(c.mean >= b.mean - 2, `通透以后 ${b.mean} → ${c.mean}`);
  assert.ok(c.spread >= b.spread * 1.1, `深浅 ${c.spread / b.spread} 倍`);
});
test('写坏了考得出来：通透只照两头拉，中间不钉住，提的亮被吃掉', async (t) => {
  // 原来的四个点：压在两头中间偏低的亮度上，往下掉。
  const [, b, c] = await both(t, (made) => { const { rgb } = made.clear.adjust, [low, high] = [rgb[0][0], rgb.at(-1)[0]]; made.clear.adjust.rgb = [[low, 0], [Math.round(low + (high - low) / 4), 56], [Math.round(low + ((high - low) * 3) / 4), 200], [high, 255]]; return made; });
  assert.ok(c.mean < b.mean - 2, `${b.mean} → ${c.mean}`);
});
