// 调色后加的几样，撤销、重做各退各的：明暗、阴影这些一根一项，一种颜色的三根合成一项。
// 固定的一条写死了谁退得掉、谁退不掉；随机的和笨办法比（support/steps-rounds.mjs），每一步都核存着的写法。TONE_SEEDS=从-到 换一段种子跑；几千颗用 scripts/steps-many.mjs --only=tone。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { sha256 } from '../plugin/lib/files.mjs';
import { readHistory, stateAt } from '../plugin/lib/history.mjs';
import { plainAdjust, problemOf } from '../plugin/lib/image/doc.mjs';
import { runtimeFor } from '../plugin/lib/runtime.mjs';
import { imageEnv } from './support/image-env.mjs';
import { pngOf } from './support/image-files.mjs';
import { random } from './support/random.mjs';
import { everyKind, imageMoves, imageWorld, round, toneMoves } from './support/steps-rounds.mjs';

const ZERO = { type: 'tone', light: 0, contrast: 0, warm: 0, saturation: 0 };
const png = (w, h, seed = 1) => pngOf({ w, h, bits: 8, type: 6, samples: (({ int }) => Array.from({ length: w * h * 4 }, () => int(256)))(random(seed)) }, random(seed));
/** 不起进程的算图：写回交一张随文档变的小图。 */
const plainDesk = () => ({
  async out({ documents, to }) {
    const bytes = png(60, 40, Number.parseInt(sha256(JSON.stringify([...documents])).slice(0, 7), 16));
    await writeFile(to, bytes);
    return { hash: sha256(bytes), pixels: sha256(bytes) };
  },
  busy: () => false, close: async () => {},
});
async function world(t, seed, more) {
  const env = await imageEnv(t, { '图.png': png(60, 40, seed) }, { desk: plainDesk(), ...more });
  await env.open();
  const first = env.buffer;
  t.after(() => env.buffer !== first && env.buffer.close().catch(() => {}));
  const pictures = await Promise.all([png(6, 4, 1), png(3, 9, 2)].map((bytes) => env.matter.put(env.id, bytes)));
  return { pictures, world: imageWorld(env, { createBuffer, runtimeFor, readHistory, stateAt, outside: (n) => writeFile(env.file, png(50, 30, seed * 1000 + n)) }) };
}
const A = { stack: 's-a', origin: 'p-a' }, B = { stack: 's-b', origin: 'p-b' };

test('面板改了绿的浓淡和阴影，后来别人动过绿的色相：绿这一项不退，阴影照退，说得出是哪一项；重做也一样', async (t) => {
  const { world: env } = await world(t, 1);
  let n = 0;
  const act = (tab, action) => env.act(tab, action, { writeId: `w${n += 1}` }), adjust = async () => (await env.documents()).get('layers/tone').adjust;
  await act(A, { do: 'add', layer: 'tone', data: { kind: 'adjust', name: '调', adjust: ZERO } });
  await env.adopt(A, [{ op: 'update', path: 'layers/tone', patch: { adjust: { shadows: 30, greens: { saturation: 20 } } } }]);
  assert.deepEqual(await adjust(), { ...ZERO, shadows: 30, greens: { hue: 0, saturation: 20, lightness: 0 } });
  await act(B, { do: 'set', layer: 'tone', set: { 'adjust.greens': { hue: 8, saturation: 20, lightness: 0 } } });
  const { undone } = await act(A, { do: 'undo' });
  assert.deepEqual([undone.done, undone.skipped.map(({ layer, item, by }) => [layer, item, by])], [true, [['tone', 'adjust.greens', 'person']]]);
  assert.deepEqual(await adjust(), { ...ZERO, greens: { hue: 8, saturation: 20, lightness: 0 } });
  // 那一位撤掉自己的：回到面板改完的绿，不是没有绿。
  await act(B, { do: 'undo' });
  assert.deepEqual(await adjust(), { ...ZERO, greens: { hue: 0, saturation: 20, lightness: 0 } });
  await act(A, { do: 'redo' });
  assert.equal((await adjust()).shadows, 30);
});

test('拨回 0 是去掉那一项，撤得回来；原来没有的，撤了还是没有', async (t) => {
  const { world: env } = await world(t, 2);
  let n = 0;
  const act = (action) => env.act(A, action, { writeId: `w${n += 1}` }), adjust = async () => (await env.documents()).get('layers/tone').adjust;
  await act({ do: 'add', layer: 'tone', data: { kind: 'adjust', name: '调', adjust: ZERO } });
  await act({ do: 'set', layer: 'tone', set: { 'adjust.vibrance': 25, 'adjust.reds': { hue: 5 } } });
  const full = { ...ZERO, vibrance: 25, reds: { hue: 5, saturation: 0, lightness: 0 } };
  assert.deepEqual(await adjust(), full);
  await act({ do: 'set', layer: 'tone', set: { 'adjust.vibrance': null, 'adjust.reds': { hue: 0, saturation: 0, lightness: 0 } } });
  assert.deepEqual(await adjust(), ZERO);
  await act({ do: 'undo' });
  assert.deepEqual(await adjust(), full);
  await act({ do: 'undo' });
  assert.deepEqual(await adjust(), ZERO);
  await act({ do: 'redo' });
  assert.deepEqual(await adjust(), full);
});

const NAMES = ['undo', 'redo', 'colour', 'gone', 'born', 'skipped', 'agent', 'adopt', 'partial', 'again'];
/** 每一步以后：存着的都是那一种写法；没退成的，说的是整一种颜色、不是里面的一根。顺带数一数各样碰到几次。 */
function watched(env, met) {
  const tones = async () => new Map([...await env.documents()].filter(([, data]) => data.adjust?.type === 'tone').map(([path, { adjust }]) => [path, adjust]));
  const fine = async (why) => { for (const [path, data] of await env.documents()) if (data.adjust?.type === 'tone') { assert.equal(problemOf(path, data), undefined, `${why}：${JSON.stringify(data.adjust)}`); assert.deepEqual(data.adjust, plainAdjust(data.adjust), why); } };
  const colours = (adjust = {}) => ['greens', 'blues'].filter((key) => adjust[key]);
  const wrap = (name, run) => async (...args) => { const answer = await run(...args); await fine(name); return answer; };
  return {
    ...env,
    act: wrap('人', async (tab, action, more) => {
      const was = await tones(), answer = await env.act(tab, action, more), is = await tones();
      if (Object.keys(action.set ?? {}).some((item) => /^adjust\.(greens|blues)$/.test(item))) met.colour += 1;
      if (!answer.undone) return answer;
      for (const { layer, item } of answer.undone.skipped) if (was.has(`layers/${layer}`) && item?.startsWith('adjust')) { assert.match(item, /^adjust\.\w+$/, item); if (/greens|blues/.test(item)) met.skipped += 1; }
      for (const [path, adjust] of is) if (was.has(path)) { const [x, y] = [colours(was.get(path)), colours(adjust)]; if (y.length < x.length) met.gone += 1; if (y.length > x.length) met.born += 1; }
      return answer;
    }),
    agent: wrap('助手', async (writes) => { const answer = await env.agent(writes); if (writes.some(({ patch }) => patch?.adjust?.greens)) met.agent += 1; return answer; }),
    adopt: wrap('采纳', async (tab, writes) => { const answer = await env.adopt(tab, writes); if (writes.some(({ patch }) => patch?.adjust?.greens)) met.adopt += 1; return answer; }),
    restore: wrap('恢复', env.restore), restart: wrap('重启', env.restart),
  };
}
async function rounds(t, seed, more) {
  const { pictures, world: env } = await world(t, seed, more), met = Object.fromEntries(NAMES.map((name) => [name, 0]));
  const { undo, redo, partial, again } = await round(seed, watched(env, met), toneMoves(imageMoves(pictures)));
  return { ...met, undo, redo, partial, again };
}
const [from, to] = (process.env.TONE_SEEDS ?? '1040001-1040025').split('-').map(Number), total = {};
for (let seed = from; seed <= to; seed += 1) {
  test(`随机调色：种子 ${seed}`, async (t) => {
    for (const [name, count] of Object.entries(await rounds(t, seed))) total[name] = (total[name] ?? 0) + count;
  });
}
test('随机调色：每一样都碰到了', (t) => everyKind(t, total, NAMES));

test('故意写坏的：调色整份当一项的、把一种颜色拆成三根的，上面得红', async (t) => {
  const whole = ({ itemsOf, ...format }) => ({ ...format, itemsOf: (path, data) => { const items = itemsOf(path, data); if (!data?.adjust) return items; return new Map([...[...items].filter(([item]) => !item.startsWith('adjust')), ['adjust', data.adjust]]); } });
  const split = ({ itemsOf, ...format }) => ({ ...format, itemsOf: (path, data) => new Map([...itemsOf(path, data)].flatMap(([item, value]) => (item === 'adjust.greens' && value ? Object.entries(value).map(([key, one]) => [`${item}.${key}`, one]) : [[item, value]]))) });
  for (const [name, adapt] of Object.entries({ whole, split })) {
    let red = 0;
    for (let seed = 1040001; seed < 1040007; seed += 1) await rounds(t, seed, { adapt }).catch((error) => { assert.ok((error.cause ?? error) instanceof assert.AssertionError, `${name}：${error.stack}`); red += 1; });
    assert.ok(red > 0, name);
  }
});
