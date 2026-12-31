// 调颜色新的几样存成什么：补零、去零只有 doc.mjs 的 plainAdjust 一处，都在合并以后做。助手经真的写入、人经真的 /act 各走一遍。
import assert from 'node:assert/strict';
import test from 'node:test';
import { known, plainAdjust, problemOf } from '../plugin/lib/image/doc.mjs';
import { problemOfWritten } from '../plugin/lib/image/fill.mjs';
import { imageEnv } from './support/image-env.mjs';
import { pngOf } from './support/image-files.mjs';
import { another, randomTone, reddens } from './support/image-world.mjs';
import { random } from './support/random.mjs';

const ZERO = { type: 'tone', light: 0, contrast: 0, warm: 0, saturation: 0 }, NONE = { hue: 0, saturation: 0, lightness: 0 };
const layer = (adjust) => ({ kind: 'adjust', name: '调', by: 'agent', place: { in: null, ord: '5' }, adjust });
const png = () => { const r = random(1); return pngOf({ w: 60, h: 40, bits: 8, type: 6, samples: Array.from({ length: 60 * 40 * 4 }, () => r.int(256)) }, r); };

test('补零、去零：新的几样是 0 就不写，一种颜色要写就写齐；旧的四样照旧，本来就对的原样还回来', () => {
  const plain = (more) => { const { type, light, contrast, warm, saturation, ...rest } = plainAdjust({ ...ZERO, ...more }); return rest; };
  assert.deepEqual(plain({ greens: { saturation: 20 } }), { greens: { hue: 0, saturation: 20, lightness: 0 } });
  assert.deepEqual(plain({ shadows: 0, highlights: -0, vibrance: 0, reds: NONE, blues: {}, cyans: { hue: 0 } }), {});
  assert.deepEqual(plain({ shadows: 30, highlights: -20, vibrance: 0 }), { shadows: 30, highlights: -20 });
  assert.ok(!Object.is(plain({ greens: { hue: -0, saturation: 5 } }).greens.hue, -0));
  const right = { ...ZERO, shadows: 30, greens: { hue: 1, saturation: 0, lightness: 0 } }, curves = { type: 'curves', rgb: [[0, 0], [255, 0]] };
  assert.equal(plainAdjust(right), right);
  assert.equal(plainAdjust(ZERO), ZERO);
  assert.equal(plainAdjust(curves), curves);
  const was = { ...ZERO, shadows: 0, greens: { saturation: 5 } }, copy = structuredClone(was);
  plainAdjust(was);
  assert.deepEqual(was, copy, '交进来的那份不动');
});

/** 键名写错的、不是数的，不许趁着去零悄悄没了：原样留着，由查的那一处说。 */
const WRONG = [
  [{ greens: { hue: 0, saturations: 0 } }, /不认识的一项：saturations/], [{ greens: { hue: 0, saturation: 0, lightness: 0, light: 0 } }, /不认识的一项：light/], [{ green: NONE }, /不认识的一项：green/], [{ shadow: 0 }, /不认识的一项：shadow/],
  [{ greens: 0 }, /greens 应为一个对象/], [{ greens: [] }, /greens 应为一个对象/], [{ greens: { saturation: '0' } }, /saturation 应为/], [{ greens: { hue: null } }, /hue 应为/], [{ shadows: '0' }, /shadows/], [{ shadows: false }, /shadows/], [{ vibrance: null }, /vibrance/],
  [{ greens: { hue: 181 } }, /hue 应为 -180～180/], [{ greens: { saturation: 101 } }, /saturation 应为 -100～100/], [{ shadows: -101 }, /shadows 应为 -100～100/], [{ light: null }, /light/],
];
function refuses(check) {
  for (const [more, pattern] of WRONG) assert.match(check('layers/t', layer({ ...ZERO, ...more }), null) ?? '收下了', pattern, JSON.stringify(more));
}
test('写错的照样说得出错在哪；存着的只有一种写法；颜色键只收在 tone 里', async () => {
  refuses(problemOfWritten);
  const doc = await another('doc.mjs', [['if (!Object.keys(value).every((one) => COLOUR.includes(one))) continue;', '']]), bad = await another('fill.mjs', [], { './doc.mjs': doc.url });
  await reddens(async () => refuses(bad.problemOfWritten), '先去零、后核对');
  // 存着的：写成 0 的、没写齐的都不是这一版的写法。
  for (const more of [{ shadows: 0 }, { greens: NONE }, { greens: { saturation: 20 } }]) {
    assert.equal(known('layers/t', layer({ ...ZERO, ...more })), false, JSON.stringify(more));
    assert.equal(problemOfWritten('layers/t', layer({ ...ZERO, ...more }), null), undefined, JSON.stringify(more));
  }
  assert.match(problemOf('layers/t', layer({ type: 'hue/saturation', greens: { hue: 5, saturation: 0, lightness: 0 } })), /不认识的一项：greens/);
  const { warm, ...three } = ZERO;
  assert.match(problemOfWritten('layers/t', layer({ ...three, shadows: 20 }), null), /缺 warm/, '旧的四样不替人补');
  for (let seed = 1_040_001; seed < 1_040_301; seed++) {
    const adjust = randomTone(random(seed));
    assert.equal(problemOf('layers/t', layer(adjust)), undefined, `种子 ${seed} ${JSON.stringify(adjust)}`);
    assert.equal(plainAdjust(adjust), adjust, `种子 ${seed}`);
  }
});

test('助手经真的写入：少写的补全，改一个数别的不动，null 是回 0 或整个去掉；人经 /act 也一样，撤得掉', async (t) => {
  const desk = { async out({ to }) { const { writeFile } = await import('node:fs/promises'); await writeFile(to, png()); return { hash: '0', pixels: '0' }; }, busy: () => false, close: async () => {} };
  const env = await imageEnv(t, { '图.png': png() }, { desk });
  await env.open();
  const now = async () => (await env.documents()).get('layers/t').adjust, src = (await env.documents()).get('canvas').src;
  const write = (one) => env.buffer.write(env.id, [one], { actor: 'agent', session: 's1', waitForLanding: false }), update = (adjust) => write({ op: 'update', path: 'layers/t', patch: { adjust } });
  await write({ op: 'set', path: 'layers/t', data: { kind: 'adjust', name: '调', adjust: { ...ZERO, shadows: 0, greens: { saturation: 20 } } } });
  assert.deepEqual(await now(), { ...ZERO, greens: { hue: 0, saturation: 20, lightness: 0 } });
  await update({ shadows: 30, greens: { hue: 12, lightness: -5 } });
  assert.deepEqual(await now(), { ...ZERO, shadows: 30, greens: { hue: 12, saturation: 20, lightness: -5 } });
  await update({ greens: { saturation: 0 } });
  assert.deepEqual(await now(), { ...ZERO, shadows: 30, greens: { hue: 12, saturation: 0, lightness: -5 } }, '色相、明暗不动');
  await update({ greens: { hue: null } });
  assert.deepEqual(await now(), { ...ZERO, shadows: 30, greens: { hue: 0, saturation: 0, lightness: -5 } }, '分量写 null 是那一个回 0');
  await update({ greens: { lightness: null }, shadows: 0 });
  assert.deepEqual(await now(), ZERO, '最后一个也回 0，整个就不写了');
  await update({ blues: { hue: 9 }, vibrance: 15 });
  await update({ blues: null });
  assert.deepEqual(await now(), { ...ZERO, vibrance: 15 }, '颜色写 null 是整个去掉');
  await assert.rejects(update({ light: null }), /缺 light/);
  await assert.rejects(update({ greens: { sat: 5 } }), /不认识的一项：sat/);
  await assert.rejects(update({ greens: { sat: 0 } }), /不认识的一项：sat/);
  // 人的动作：页面拨回 0 交 null，也收 0；补全的、去掉的都是同一处。
  let serial = 0;
  const act = async (action) => { const answer = await env.ask('POST', `/files/${env.id}/act`, { session: 's1', origin: 'p-1', stack: 's-1', src, writeId: `w-${serial += 1}`, ...action }); assert.equal(answer.status, 200, JSON.stringify(await answer.clone().json())); return answer.json(); };
  const set = (values) => act({ do: 'set', layer: 't', set: values });
  const seen = [await now()];
  for (const [values, want] of [
    [{ 'adjust.greens': { saturation: 40 } }, { vibrance: 15, greens: { hue: 0, saturation: 40, lightness: 0 } }], [{ 'adjust.vibrance': 0, 'adjust.shadows': 25 }, { shadows: 25, greens: { hue: 0, saturation: 40, lightness: 0 } }],
    [{ 'adjust.greens': NONE }, { shadows: 25 }], [{ 'adjust.shadows': null }, {}],
  ]) {
    await set(values);
    assert.deepEqual(await now(), { ...ZERO, ...want }, JSON.stringify(values));
    seen.push(await now());
  }
  // 一种颜色是一整项：只收两段的。写成三段的不管给数还是给 null 都拒，一个字不动。
  const plain = await now();
  await set({ 'adjust.greens': { hue: 8, saturation: 40 } });
  const kept = await now();
  for (const value of [20, 0, null]) await assert.rejects(act({ do: 'set', layer: 't', set: { 'adjust.greens.hue': value } }), /不收这一项：adjust\.greens\.hue/);
  assert.deepEqual(await now(), kept);
  await act({ do: 'undo' });
  assert.deepEqual(await now(), plain);
  await act({ do: 'add', layer: 'u', data: { kind: 'adjust', name: '另一层', adjust: { ...ZERO, highlights: 0, reds: { hue: 3 } } } });
  assert.deepEqual((await env.documents()).get('layers/u').adjust, { ...ZERO, reds: { hue: 3, saturation: 0, lightness: 0 } });
  await act({ do: 'undo' });
  for (const want of seen.slice(0, -1).toReversed()) {
    assert.deepEqual((await act({ do: 'undo' })).undone.skipped, []);
    assert.deepEqual(await now(), want);
  }
});
