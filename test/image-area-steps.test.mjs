// 圈一块的撤销、重做、恢复、采纳：圈整个是一项。随机的和笨办法比（support/steps-rounds.mjs），每一步都核存着的写法。
// AREA_SEEDS=从-到 换一段种子跑；几千颗用 scripts/steps-many.mjs --only=area。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { sha256 } from '../plugin/lib/files.mjs';
import { readHistory, stateAt } from '../plugin/lib/history.mjs';
import { problemOf } from '../plugin/lib/image/doc.mjs';
import { runtimeFor } from '../plugin/lib/runtime.mjs';
import { imageEnv } from './support/image-env.mjs';
import { pngOf } from './support/image-files.mjs';
import { random } from './support/random.mjs';
import { areaMoves, everyKind, imageMoves, imageWorld, round } from './support/steps-rounds.mjs';

const png = (w, h, seed = 1, { type = 6, count = 4 } = {}) => pngOf({ w, h, bits: 8, type, samples: (({ int }) => Array.from({ length: w * h * count }, () => int(256)))(random(seed)) }, random(seed));
const plainDesk = () => ({
  async out({ documents, to }) {
    const bytes = png(60, 40, Number.parseInt(sha256(JSON.stringify([...documents])).slice(0, 7), 16));
    await writeFile(to, bytes);
    return { hash: sha256(bytes), pixels: sha256(bytes) };
  },
  text: async () => ({ w: 40, h: 26, at: [0, 0], missing: [], size: { at: [0, 0], w: 40, h: 26 } }),
  busy: () => false, close: async () => {},
});
const MASKS = [[12, 8], [9, 15]];
async function world(t, seed, more) {
  const env = await imageEnv(t, { '图.png': png(60, 40, seed) }, { desk: plainDesk(), ...more });
  await env.open();
  const first = env.buffer;
  t.after(() => env.buffer !== first && env.buffer.close().catch(() => {}));
  const pictures = await Promise.all([png(6, 4, 1), png(3, 9, 2)].map((bytes) => env.matter.put(env.id, bytes)));
  const masks = await Promise.all(MASKS.map(async (of, i) => ({ of, px: await env.matter.put(env.id, png(...of, 3 + i, { type: 0, count: 1 })) })));
  const made = imageWorld(env, { createBuffer, runtimeFor, readHistory, stateAt, outside: (n) => writeFile(env.file, png(50, 30, seed * 1000 + n)) });
  // 助手的写和产品一样，先经适配器收拾一遍：蒙版在那里核、那里量。
  const held = async (key) => (await env.matter.hold(env.id, key))?.path ?? null;
  const agent = async (writes) => made.agent((await env.format.intake(writes, await made.documents(), { held })).writes);
  return { pictures, masks, world: { ...made, agent } };
}

const NAMES = ['undo', 'redo', 'pixels', 'invert', 'swapped', 'turned', 'photo', 'whole', 'agent', 'adopt', 'back', 'skipped', 'refused', 'partial', 'again', 'small', 'own', 'rode', 'replaced'];
const shapeOf = ({ type, points, px, of, box }) => JSON.stringify([type, points, px, of, box]);
/** 每一步以后：存着的都是收得下的写法，蒙版多大由模块填。只拨羽化、反过来的，圈着谁、那一刻一个字不动，谁写的都一样；只有整份写又没写圈着谁、原来跟着别的层走的，改成圈在原图上。小图圈着自己的，那一刻记的是写完时的框，挪了、改了大小、换了图都不改它。顺带数各样碰到几次。 */
function watched(env, met, masks) {
  const frameOf = ({ size, at }) => [size[0], 0, 0, size[1], ...at];
  const rings = async () => new Map([...await env.documents()].filter(([, { area }]) => area).map(([path, { area }]) => [path, area]));
  const fine = async (why) => {
    for (const [path, data] of await env.documents()) {
      if (!data.area) continue;
      assert.equal(problemOf(path, data), undefined, `${why}：${JSON.stringify(data.area)}`);
      if (data.area.type === 'pixels') assert.deepEqual(data.area.of, masks.find(({ px }) => px === data.area.px).of, why);
    }
  };
  /** 一个动作前后：圈怎么变的。`wrote`：是写进来的，不是撤、重做、恢复。 */
  const looked = (name, wrote, run) => async (...args) => {
    const was = await rings(), before = await env.documents();
    // 助手整份写、没写圈着谁的那几层。
    const unnamed = new Set(name === '助手' ? args[0].filter(({ op, data }) => op === 'set' && data.area && !data.area.about).map(({ path }) => path) : []);
    let answer;
    try { answer = await run(...args); } catch (error) { if (/圈/.test(error.message)) met.refused += 1; throw error; }
    await fine(name);
    const is = await rings(), after = await env.documents();
    for (const [path, area] of is) {
      if (unnamed.has(path)) assert.deepEqual(area.about.map(({ layer }) => layer), ['photo'], `${name}：整份没写圈着谁`);
      const old = was.get(path), now = after.get(path), then = before.get(path);
      if (now.kind === 'picture' && wrote) {
        const mine = area.about[0].layer === path.slice(7), same = old && JSON.stringify(old.about) === JSON.stringify(area.about);
        if (!old) met.small += 1;
        if (mine && !same) {
          met.own += 1;
          assert.deepEqual(area.about[0].was, frameOf(now), `${name}：圈着自己，那一刻该是写完时的框`);
        }
        if (mine && same && JSON.stringify(frameOf(then)) !== JSON.stringify(frameOf(now))) met.rode += 1;
        if (same && then.px !== now.px) met.replaced += 1;
      }
      if (area.type === 'pixels') met.pixels += 1;
      if (area.invert) met.invert += 1;
      if (path === 'layers/photo' && !old) met.photo += 1;
      if (!old) continue;
      if (shapeOf(old) !== shapeOf(area)) { if (old.type !== area.type) met.swapped += 1; continue; }
      // 助手只写了圈着谁的编号（没带回那一刻）：说的是改圈着它，那一刻照现在记，不归这条管。
      const named = name === '助手' && args[0].some((one) => one.path === path && (one.patch ?? one.data)?.area?.about?.some(({ was: moment }) => moment === undefined));
      if (named) continue;
      if (wrote && (old.feather !== area.feather || old.invert !== area.invert)) {
        met.turned += 1;
        if (!unnamed.has(path) || old.about.map(({ layer }) => layer).join() === 'photo') assert.deepEqual(area.about, old.about, `${name}：只拨了一样，圈着谁却变了`);
      }
    }
    if (was.has('layers/photo') && !is.has('layers/photo')) met.whole += 1;
    return { answer, was, is };
  };
  const unwrap = (run) => async (...args) => (await run(...args)).answer;
  const act = { write: looked('人', true, env.act), turn: looked('撤、重做', false, env.act) };
  return {
    ...env,
    async act(tab, action, more) {
      const { answer, was, is } = await act[['undo', 'redo'].includes(action.do) ? 'turn' : 'write'](tab, action, more);
      if (answer.undone) {
        met.skipped += answer.undone.skipped.filter(({ item }) => item === 'area').length;
        for (const [path, area] of is) if (JSON.stringify(area) !== JSON.stringify(was.get(path))) met.back += 1;
      }
      return answer;
    },
    agent: unwrap(looked('助手', true, async (writes) => { const answer = await env.agent(writes); if (writes.some(({ patch, data }) => (patch ?? data)?.area?.px)) met.agent += 1; return answer; })),
    adopt: unwrap(looked('采纳', true, async (tab, writes) => { const answer = await env.adopt(tab, writes); if (writes.some(({ patch }) => patch.area)) met.adopt += 1; return answer; })),
    restore: unwrap(looked('恢复', false, env.restore)), restart: unwrap(looked('重启', false, env.restart)),
  };
}
async function rounds(t, seed, more) {
  const { pictures, masks, world: env } = await world(t, seed, more), met = Object.fromEntries(NAMES.map((name) => [name, 0]));
  const { undo, redo, partial, again } = await round(seed, watched(env, met, masks), areaMoves(imageMoves(pictures), masks, pictures));
  return { ...met, undo, redo, partial, again };
}
const [from, to] = (process.env.AREA_SEEDS ?? '1060001-1060025').split('-').map(Number), total = {};
// 1062672：走得到「换过底图停用着的一圈，助手整份写、没写圈着谁」——那一刻不许重记。固定跑。
for (const seed of [1062672, ...Array.from({ length: to - from + 1 }, (_, i) => from + i)]) {
  test(`随机圈：种子 ${seed}`, async (t) => {
    for (const [name, count] of Object.entries(await rounds(t, seed))) total[name] = (total[name] ?? 0) + count;
  });
}
test('随机圈：每一样都碰到了', (t) => everyKind(t, total, NAMES));

test('故意写坏的：把圈拆成几项的、撤回来时照现在重记那一刻的，上面得红', async (t) => {
  const split = ({ itemsOf, ...format }) => ({ ...format, itemsOf: (path, data) => new Map([...itemsOf(path, data)].flatMap(([item, value]) => (item === 'area' && value ? Object.entries(value).map(([key, one]) => [`area.${key}`, one]) : [[item, value]]))) });
  const again = ({ putItem, ...format }) => ({ ...format, putItem: (path, data, item, value) => putItem(path, data, item, item === 'area' && value ? { ...value, about: value.about.map(({ layer }) => ({ layer, was: [1, 0, 0, 1, 0, 0] })) } : value) });
  for (const [name, adapt] of Object.entries({ split, again })) {
    let red = 0;
    for (let seed = 1060001; seed < 1060007; seed += 1) await rounds(t, seed, { adapt }).catch((error) => { assert.ok((error.cause ?? error) instanceof assert.AssertionError, `${name}：${error.stack}`); red += 1; });
    assert.ok(red > 0, name);
  }
});
