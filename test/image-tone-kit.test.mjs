// 面板的 kit 拨新的几样（plugin/lib/proposal/kits/image.mjs）：阴影、高光、鲜艳度、一种颜色。交出来的就是存着的那种写法：收不收、一样不一样都拿 doc.mjs 核。
import assert from 'node:assert/strict';
import test from 'node:test';
import { isPath, plainAdjust, problemOf } from '../plugin/lib/image/doc.mjs';
import { applyWrites } from '../plugin/lib/proposal/apply.mjs';
import { imageKit } from '../plugin/lib/proposal/kits/image.mjs';
import { createRunner } from '../plugin/lib/proposal/sandbox.mjs';
import { checkProposal } from '../plugin/lib/proposal/schema.mjs';
import { nodeSpawn } from '../plugin/skills/board/scripts/node-spawn.mjs';
import { randomTone, reddens } from './support/image-world.mjs';
import { random } from './support/random.mjs';

const ZERO = { type: 'tone', light: 0, contrast: 0, warm: 0, saturation: 0 };
const COLOURS = ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas'];
const docsOf = (adjust) => ({ canvas: { v: 1, w: 100, h: 80, src: 'a'.repeat(64), kind: 'png', space: 'srgb' }, 'layers/tone': { kind: 'adjust', name: '调', by: 'agent', place: { in: null, ord: '2' }, adjust } });
const build = (source) => new Function(...Object.keys(imageKit.uses), `return ${source}`)(...Object.values(imageKit.uses));
/** 拨完存成什么样：和面板一样，交回时过一遍 settle（sandbox.mjs）；交出来的就是正写法，不靠后面再收。 */
function after(kitOf, adjust, run) {
  const docs = docsOf(adjust), kit = kitOf({ docs }), { changed, problems } = applyWrites(docs, kit.settle(run(kit)), { isPath });
  assert.deepEqual(problems, []);
  const next = changed.get('layers/tone') ?? docs['layers/tone'];
  assert.equal(problemOf('layers/tone', next), undefined, JSON.stringify(next.adjust));
  return next.adjust;
}

test('拨新的几样：夹进范围，拨回 0 就是去掉；一种颜色少写的照现在的，三个都是 0 整个去掉', () => {
  const run = (adjust, values) => { const { type, light, contrast, warm, saturation, ...rest } = after(imageKit, { ...ZERO, ...adjust }, (kit) => kit.adjust('tone', values)); return rest; };
  assert.deepEqual(run({}, { shadows: 30, greens: { saturation: 20 } }), { shadows: 30, greens: { hue: 0, saturation: 20, lightness: 0 } });
  assert.deepEqual(run({}, { shadows: 300, highlights: -300, vibrance: 101, blues: { hue: 999, saturation: -101, lightness: 7.5 } }), { shadows: 100, highlights: -100, vibrance: 100, blues: { hue: 180, saturation: -100, lightness: 7.5 } });
  const full = { shadows: 30, greens: { hue: 12, saturation: 20, lightness: -5 } };
  assert.deepEqual(run(full, { shadows: 0, greens: { saturation: 0 } }), { greens: { hue: 12, saturation: 0, lightness: -5 } });
  assert.deepEqual(run(full, { greens: { hue: 0, saturation: 0, lightness: 0 } }), { shadows: 30 });
  assert.deepEqual(run(full, { greens: null }), { shadows: 30 });
  // 本来就是这样的，一样都不交。
  const kit = imageKit({ docs: docsOf({ ...ZERO, ...full }) });
  for (const values of [{ shadows: 30 }, { highlights: 0, vibrance: -0 }, { greens: { lightness: -5, hue: 12 } }, { reds: { hue: 0 } }, { reds: null }, { greens: {} }]) assert.deepEqual(kit.adjust('tone', values), [], JSON.stringify(values));
  assert.deepEqual([...kit.set('tone', { 'adjust.vibrance': 0, 'adjust.reds': { hue: 0 } })], []);
  assert.deepEqual(after(imageKit, { ...ZERO, ...full }, (one) => one.set('tone', { 'adjust.greens': { hue: 1 }, 'adjust.shadows': 0 })), { ...ZERO, greens: { hue: 1, saturation: 20, lightness: -5 } });
});

test('几颗旋钮各管同一种颜色的一个数：一颗拨回 0，别的刚拨的留着，谁先谁后都一样；都回到 0 才整个去掉', () => {
  const only = (key, n) => (kit) => kit.adjust('tone', { blues: { [key]: n } }), blues = (hue, saturation = 0, lightness = 0) => ({ ...ZERO, blues: { hue, saturation, lightness } });
  const both = (from, a, b) => [(kit) => [...a(kit), ...b(kit)], (kit) => [...b(kit), ...a(kit)], (kit) => kit.merge(a(kit), b(kit))].map((run) => after(imageKit, from, run));
  assert.deepEqual(both(blues(10), only('saturation', 20), only('hue', 0)), Array(3).fill(blues(0, 20)));
  assert.deepEqual(both(blues(10, 5), only('saturation', 0), only('hue', 0)), Array(3).fill(ZERO));
  assert.deepEqual(both(blues(10), only('hue', 0), (kit) => kit.set('tone', { 'adjust.blues': { lightness: 7 } })), Array(3).fill(blues(0, 0, 7)));
  assert.deepEqual(after(imageKit, blues(10), only('hue', 0)), ZERO);
});

test('写错的说得清：颜色要是一个对象，三个数各叫什么；别的几种调色没有这些；三段的不收', () => {
  const kit = imageKit({ docs: docsOf(ZERO) }), other = imageKit({ docs: docsOf({ type: 'hue/saturation', hue: 0, saturation: 0, lightness: 0 }) });
  assert.throws(() => kit.adjust('tone', { greens: 20 }), /greens 要写成 \{ hue, saturation, lightness \}/);
  assert.throws(() => kit.adjust('tone', { greens: { sat: 20 } }), /greens 没有 sat 这一项/);
  assert.throws(() => kit.adjust('tone', { greens: { hue: '1' } }), /greens 的 hue 要是一个数/);
  assert.throws(() => kit.adjust('tone', { green: { hue: 1 } }), /没有 green 这一项/);
  assert.throws(() => other.adjust('tone', { greens: { hue: 1 } }), /没有 greens 这一项/);
  assert.throws(() => kit.set('tone', { 'adjust.greens.hue': 3 }), /整个写 adjust\.greens/);
});

/** 随便拨几下：交出来的直接是正写法，再拨一遍没有要改的；一颗颗分开拨、拼起来的，和一次拨完一样。 */
function turns(kitOf, seeds) {
  let gone = 0, alone = 0;
  for (let seed = 1_040_001; seed < 1_040_001 + seeds; seed++) {
    const r = random(seed), made = r.int(4) ? randomTone(r) : { ...ZERO }, to = randomTone(r), values = {};
    // 一种颜色常常只有一个数不是 0：把它拨回 0，单看它就是整项没了。
    for (const key of COLOURS) if (r.int(3) === 0) made[key] = { hue: 0, saturation: 0, lightness: 0, [r.pick(['hue', 'saturation', 'lightness'])]: 1 + r.int(90) };
    const from = made;
    for (const key of ['shadows', 'highlights', 'vibrance']) if (r.int(2)) values[key] = r.int(3) ? (to[key] ?? 0) * 2 : 0;
    for (const key of COLOURS) {
      if (r.int(3) === 0) values[key] = r.int(4) ? Object.fromEntries(['hue', 'saturation', 'lightness'].filter(() => r.int(3)).map((one) => [one, r.int(3) ? r.int(500) - 250 : 0])) : { hue: 0, saturation: 0, lightness: 0 };
    }
    const why = `种子 ${seed} ${JSON.stringify([from, values])}`, next = after(kitOf, from, (kit) => kit.adjust('tone', values));
    const clamp = (key, v) => Math.min(key === 'hue' ? 180 : 100, Math.max(key === 'hue' ? -180 : -100, v)), want = { ...from };
    for (const [key, value] of Object.entries(values)) want[key] = typeof value === 'number' ? clamp(key, value) : { ...from[key], ...Object.fromEntries(Object.entries(value).map(([one, v]) => [one, clamp(one, v)])) };
    assert.deepEqual(next, plainAdjust(want), why);
    assert.deepEqual(kitOf({ docs: docsOf(next) }).adjust('tone', values), [], `${why}：再拨一遍还在改`);
    assert.deepEqual(after(kitOf, from, (kit) => kit.merge(...Object.entries(values).map(([key, value]) => kit.adjust('tone', { [key]: value })))), next, `${why}：分开拨`);
    const single = Object.entries(values).flatMap(([key, value]) => (typeof value === 'number' ? [[key, value]] : Object.entries(value).map(([one, v]) => [key, { [one]: v }])));
    for (const list of [single, [...single].reverse()]) assert.deepEqual(after(kitOf, from, (kit) => list.flatMap(([key, value]) => kit.adjust('tone', { [key]: value }))), next, `${why}：一个数一个数拨`);
    for (const [key, value] of Object.entries(values)) if (from[key]?.hue !== undefined && next[key] && Object.entries(value).some(([one, v]) => v === 0 && from[key][one] !== 0 && Object.values(from[key]).filter(Boolean).length === 1)) alone++;
    if (Object.keys(from).some((key) => !Object.hasOwn(next, key))) gone++;
  }
  assert.ok(gone > seeds / 20 && alone > seeds / 20, `去掉过 ${gone} 次；单看是没了、拼起来还在的 ${alone} 次`);
}
test('随机：交出来的就是存着的写法，再拨一遍不改，分开拨的拼起来一样', () => turns(imageKit, 600));
/** 不经 adjust、自己写的改动，交回时一样收。 */
function raws(kitOf) {
  const settle = (adjust, ...patches) => { const kit = kitOf({ docs: docsOf({ ...ZERO, ...adjust }) }); return kit.settle(patches.map((patch) => ({ op: 'update', path: 'layers/tone', patch }))).map((one) => one.patch); };
  assert.deepEqual(settle({}, { adjust: { greens: { saturation: 20 } } }), [{ adjust: { greens: { hue: 0, saturation: 20, lightness: 0 } } }]);
  assert.deepEqual(settle({ shadows: 5 }, { name: '甲', adjust: { shadows: 0, reds: { hue: 0 } } }), [{ name: '甲', adjust: { shadows: null, reds: null } }]);
  assert.deepEqual(settle({}, { adjust: { shadows: 0, reds: {} } }), []);
  assert.deepEqual(settle({}, { adjust: { greens: { sat: 0 } } }), [{ adjust: { greens: { sat: 0 } } }], '写错的原样留着，让下游说');
  assert.deepEqual(kitOf({ docs: docsOf(ZERO) }).set('tone', { 'adjust.vibrance': 0, 'adjust.reds': { hue: 0 } }), []);
  const kit = kitOf({ docs: docsOf(ZERO) }), whole = { ...docsOf(ZERO)['layers/tone'], adjust: { ...ZERO, vibrance: 0, blues: { hue: 4 } } };
  assert.deepEqual(kit.settle([{ op: 'set', path: 'layers/tone', data: whole }])[0].data.adjust, { ...ZERO, blues: { hue: 4, saturation: 0, lightness: 0 } });
  for (const odd of [null, 3, [], [null], [{ op: 'delete', path: 'layers/tone' }], [{ op: 'update', path: 'layers/nope', patch: { adjust: { shadows: 0 } } }], [{ op: 'update', path: 'layers/tone' }]]) assert.deepEqual(kit.settle(odd), odd);
}
test('不经 adjust、自己写的改动，交回时也收成一种写法；改了等于没改的不交', () => raws(imageKit));
test('写坏的几份，上面两条得有一条红', async () => {
  const source = imageKit.toString();
  for (const [from, to] of [["if (adjust[key] === 0) fixed[key] = null;", ''], ['value === 0 ? null : value', 'value'], ['isObject(given) ? given : next', 'isObject(next) ? given : next'], ['...NONE, ...now, ...value', '...NONE, ...value'], ['if (Object.values(whole).every((v) => v === 0)) fixed[key] = null;', 'if (false) return write;'], ['else if (Object.keys(adjust[key]).length < 3) fixed[key] = whole;', ''], ['for (const key of COLOURS)', 'for (const key of [])'], ['if (same(was, patched(now, { adjust: fixed }))) return [];', '']]) {
    assert.equal(source.split(from).length, 2, from);
    const bad = build(source.replace(from, () => to));
    await reddens(async () => { raws(bad); turns(bad, 300); }, from);
  }
});

test('送进隔离的 Worker 照样能拨', async (t) => {
  const runner = createRunner({ spawn: nodeSpawn, kit: imageKit, timeoutMs: 5000, firstTimeoutMs: 20_000 });
  t.after(() => runner.close());
  const proposal = checkProposal({ title: '调色', controls: [{ id: 'n', kind: 'slider', label: '数', min: 0, max: 100, value: 0 }], compute: "(inputs, artifact, kit) => kit.adjust('tone', { shadows: inputs.n, greens: { saturation: inputs.n } })" });
  runner.load({ proposal, artifact: { docs: new Map(Object.entries(docsOf(ZERO))), boxes: {} } });
  const run = async (n) => { const answer = await runner.run({ n }); assert.equal(answer.ok, true, answer.message); return answer.writes; };
  assert.deepEqual(await run(40), [{ op: 'update', path: 'layers/tone', patch: { adjust: { shadows: 40, greens: { hue: 0, saturation: 40, lightness: 0 } } } }]);
  assert.deepEqual(await run(0), []);
});
