// 带 start 的面板，在白板上从头接到尾（真的模块、视图能力、面板、同步层和撤销栈）：随机拨控件、自己改、别人改、采纳、撤销、重做，
// 拿一个按字段记账的笨办法核对——没拨过的控件管的字段从不被改回去，清单里的勾和内容对得上。
import assert from 'node:assert/strict';
import test from 'node:test';
import { adoptPage, core } from './support/adopt-page.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

// gap 管 e2、e3 的 x；paint 管三张便签的颜色；drop 管 e4 的 y。文字谁也不管。
const COMPUTE = `(inputs, artifact) => {
  const at = (id) => artifact.docs['elements/' + id];
  const writes = [];
  const patch = (id, change) => {
    const now = at(id);
    if (now && Object.keys(change).some((key) => now[key] !== change[key])) writes.push({ op: 'update', path: 'elements/' + id, patch: change });
  };
  patch('e1', { color: inputs.paint });
  patch('e2', { x: at('e1').x + inputs.gap, color: inputs.paint });
  patch('e3', { x: at('e1').x + 2 * inputs.gap, color: inputs.paint });
  patch('e4', { y: at('e1').y + inputs.drop });
  return writes;
}`;
// 两段间距不一样、颜色不一样时各量不出来。
const START = `(artifact) => {
  const at = (id) => artifact.docs['elements/' + id];
  const [a, b, c, d] = ['e1', 'e2', 'e3', 'e4'].map(at);
  const values = { drop: d.y - a.y };
  if (b.x - a.x === c.x - b.x) values.gap = b.x - a.x;
  if (a.color === b.color && b.color === c.color) values.paint = a.color;
  return values;
}`;
const COLORS = ['yellow', 'blue', 'green', 'pink'];
const controls = [
  { id: 'gap', kind: 'slider', label: '间距', min: 0, max: 2000, step: 1, value: 111 },
  { id: 'paint', kind: 'color', label: '颜色', swatches: COLORS.map((value) => ({ value, label: value })), value: 'yellow' },
  { id: 'drop', kind: 'slider', label: '下移', min: 0, max: 2000, step: 1, value: 222 },
];
const note = (x, y, text) => ({ type: 'note', x, y, w: 160, h: 120, text, color: 'yellow' });
const ELEMENTS = { 'elements/e1': note(0, 0, '甲 🎈'), 'elements/e2': note(200, 0, '乙'), 'elements/e3': note(400, 0, '丙'), 'elements/e4': note(0, 300, '丁') };
/** 每个控件管着哪几处。 */
const OWNS = { gap: [['e2', 'x'], ['e3', 'x']], paint: [['e1', 'color'], ['e2', 'color'], ['e3', 'color']], drop: [['e4', 'y']] };
const SPOTS = [...Object.values(OWNS).flat(), ...['e1', 'e2', 'e3', 'e4'].map((id) => [id, 'text'])];
const read = (docs, [id, field]) => docs[`elements/${id}`][field];
const picked = (docs) => Object.fromEntries(SPOTS.map((spot) => [spot.join('.'), read(docs, spot)]));

async function walk(t, seed, seen) {
  const rand = random(seed);
  const setup = await adoptPage(t, { compute: COMPUTE, start: START, elements: ELEMENTS, controls });
  const page = await setup.open();
  let docs = structuredClone(ELEMENTS); // 模型里的现在
  const chosen = {};
  let hidden = false;
  const adoptions = []; // { before, after }
  const stack = [];
  const redo = [];
  const log = [];

  const expected = () => {
    const next = structuredClone(docs);
    const set = (id, field, value) => (next[`elements/${id}`][field] = value);
    const x = docs['elements/e1'].x;
    if ('gap' in chosen) for (const [id, times] of [['e2', 1], ['e3', 2]]) set(id, 'x', x + times * chosen.gap);
    if ('paint' in chosen) for (const id of ['e1', 'e2', 'e3']) set(id, 'color', chosen.paint);
    if ('drop' in chosen) set('e4', 'y', docs['elements/e1'].y + chosen.drop);
    return next;
  };
  /** 画着的效果套到现在上，应当正好是该有的样子。 */
  const drawn = () => {
    const next = structuredClone(docs);
    for (const [path, data] of Object.entries(page.effect() ?? {})) next[path] = data;
    return picked(next);
  };
  const settle = async (what) => {
    const wanted = () => picked(hidden ? docs : expected());
    await waitFor(() => page.idle() && core.canonicalValuesEqual(drawn(), wanted()), what, 6000).catch(() => assert.deepEqual(drawn(), wanted(), what));
    // 清单里的勾：采纳改过的字段都回到头一次采纳前，才算没采纳过。
    const first = new Map();
    for (const { before, after } of adoptions) {
      for (const spot of SPOTS) if (read(before, spot) !== read(after, spot) && !first.has(spot.join('.'))) first.set(spot.join('.'), [spot, read(before, spot)]);
    }
    const back = first.size > 0 && [...first.values()].every(([spot, was]) => read(docs, spot) === was);
    if (back) seen.add('撤回');
    const ticked = adoptions.length > 0 && !back;
    await waitFor(() => page.adopted() === ticked, `${what}：勾`).catch(() => assert.equal(page.adopted(), ticked, `${what}：勾`));
  };
  const arrived = async (what) => {
    await page.doc.flush();
    const stored = async () => picked(await setup.docs());
    await waitFor(async () => core.canonicalValuesEqual(await stored(), picked(docs)) && core.canonicalValuesEqual(picked(page.docs()), picked(docs)), what).catch(async () => assert.deepEqual(await stored(), picked(docs), what));
  };

  await settle('打开');
  for (let step = 0; step < 14; step += 1) {
    const kind = rand.pick(['turn', 'turn', 'turn', 'mine', 'theirs', 'theirs', 'adopt', 'adopt', 'adopt', 'undo', 'undo', 'redo', 'redo', 'reset']);
    const what = `种子 ${seed} 第 ${step} 步 ${kind}（${log.join('，')}）`;
    if (kind === 'turn') {
      const id = rand.pick(Object.keys(OWNS));
      const value = id === 'paint' ? rand.pick(COLORS) : rand.int(40) * 10;
      log.push(`拨${id}=${value}`);
      chosen[id] = value;
      hidden = false;
      page.move({ [id]: value });
    } else if (kind === 'mine' || kind === 'theirs') {
      const spot = rand.pick(SPOTS);
      const [id, field] = spot;
      const value = field === 'color' ? rand.pick(COLORS) : field === 'text' ? `手改${rand.int(100)}` : rand.int(40) * 10;
      if (read(docs, spot) === value) continue;
      log.push(`${kind === 'mine' ? '自己改' : '别人改'}${id}.${field}=${value}`);
      if (Object.keys(chosen).some((one) => !OWNS[one].some(([a, b]) => a === id && b === field))) seen.add('拨过以后手改别处');
      docs[`elements/${id}`][field] = value;
      // 在页面上改会记进撤销栈：之后撤销退的是它，采纳的那一步就不在最上面了。
      if (kind === 'mine') {
        page.edit((elements) => elements.map((one) => (one.id === id ? { ...one, [field]: value } : one)));
        stack.push(null);
        redo.length = 0;
      } else await setup.others({ op: 'update', path: `elements/${id}`, patch: { [field]: value } });
      await arrived(what);
    } else if (kind === 'adopt') {
      if (hidden || core.canonicalValuesEqual(picked(expected()), picked(docs))) continue;
      await settle(`${what}：之前`);
      await waitFor(() => page.state().ready, `${what}：可以采纳`);
      const wanted = expected();
      log.push('采纳');
      await page.adopt();
      assert.equal(page.state().problem, null, what);
      if (Object.keys(chosen).length < 3) seen.add('部分采纳');
      adoptions.push({ before: docs, after: wanted });
      stack.push({ before: docs, after: wanted });
      redo.length = 0;
      docs = structuredClone(wanted);
      for (const id of Object.keys(chosen)) delete chosen[id];
      await arrived(what);
    } else if (kind === 'undo' || kind === 'redo') {
      const [from, to] = kind === 'undo' ? [stack, redo] : [redo, stack];
      const last = from.at(-1);
      // 只走采纳那一步在最上面、它改的地方没人再动过的：别的情形撤销怎么退，另有用例。
      if (!last || !core.canonicalValuesEqual(picked(docs), picked(kind === 'undo' ? last.after : last.before))) continue;
      log.push(kind === 'undo' ? '撤销' : '重做');
      to.push(from.pop());
      docs = structuredClone(kind === 'undo' ? last.before : last.after);
      seen.add(kind);
      page[kind]();
      await arrived(what);
    } else {
      log.push('还原');
      for (const id of Object.keys(chosen)) delete chosen[id];
      hidden = false;
      page.reset();
    }
    await settle(what);
  }
}

test('随机：白板上带 start 的面板——没拨过的控件管的字段从不被改回去，勾和内容对得上', async (t) => {
  const seen = new Set();
  for (const seed of Array.from({ length: 16 }, (_, i) => i + 1)) await t.test(`种子 ${seed}`, (t) => walk(t, seed, seen));
  for (const kind of ['拨过以后手改别处', '部分采纳', 'undo', 'redo', '撤回']) assert.ok(seen.has(kind), `没走到：${kind}`);
});
