// 三维：采纳、人改、撤、重做、再拨、再采纳打乱了来，和照四条直写的笨办法一步一步对（怎么对见 support/adopt-more-rounds.mjs）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { dialItems, putItem, setItem, sizeOf, tidy } from '../plugin/lib/three-d/edit.mjs';
import { applyWrites } from '../plugin/lib/proposal/apply.mjs';
import { threeDKit } from '../plugin/lib/proposal/kits/three-d.mjs';
import { rounds, vmSpawn } from './support/adopt-more-rounds.mjs';
import { FILE, open as opened } from './support/three-d-page.mjs';

const slider = (id, value, min, max, step) => ({ id, kind: 'slider', label: id, min, max, step, value });
const red = { id: 'red', kind: 'toggle', label: '染红', value: false }, dye = (at) => `inputs.red ? kit.paint('${at}', 0, { color: '#CC2222' }) : []`;
/** 几块面板，各管各的几项。转都绕竖着的轴：转几度直接加减，不用另写一份三维的转法来对。 */
const PANELS = [
  { controls: [slider('up', 0, 0, 2, 0.01), red], compute: ({ seat }) => `(inputs, artifact, kit) => kit.merge(inputs.up ? kit.move('${seat}', [0, inputs.up, 0]) : [], ${dye(seat)})` },
  { controls: [slider('big', 1, 0.5, 2, 0.01), red], compute: ({ seat }) => `(inputs, artifact, kit) => kit.merge(kit.scale('${seat}', inputs.big), ${dye(seat)})` },
  { controls: [slider('turn', 0, 0, 180, 1), slider('side', 0, -1, 1, 0.1)], compute: ({ seat, bowl }) => `(inputs, artifact, kit) => kit.merge(inputs.turn ? kit.turn('${seat}', 'y', inputs.turn) : [], inputs.side ? kit.move('${bowl}', [inputs.side, 0, 0]) : [])` },
  { controls: [slider('rough', 0.6, 0, 1, 0.01), slider('big', 1, 0.5, 2, 0.01)], compute: ({ seat, bowl }) => `(inputs, artifact, kit) => kit.merge(kit.paint('${seat}', 0, { rough: inputs.rough }), kit.scale('${bowl}', inputs.big))` },
];
const turned = (a, b) => Math.abs((((a[1] - b[1]) % 360) + 540) % 360 - 180) < 0.01;
/** 人手上的：改到多少。 */
const HANDS = [
  (r, { move = [0, 0, 0] }) => ({ move: move.map((v, k) => (k === r.int(3) ? Math.round((v + (r.int(9) - 4) / 10) * 100) / 100 : v)) }),
  (r, { rotate = [0, 0, 0] }) => ({ rotate: [0, (rotate[1] + 15 * (1 + r.int(6))) % 360, 0] }),
  (r) => ({ scale: r.pick([0.8, 1.1, 1.5]) }),
  (r) => ({ paint: { 0: { color: r.pick(['#2244cc', '#22cc44']) } } }),
  (r) => ({ paint: { 0: { rough: r.pick([0.1, 0.35, 0.9]) } } }),
];

async function open(t, r) {
  const { controls, compute } = r.pick(PANELS), it = await opened(t, { controls, compute, spawn: vmSpawn, rest: false });
  const code = Function(`return (${compute(it)})`)(), size = sizeOf(it.parts.docs().get('model'));
  const kind = {
    ...dialItems,
    putItem: (path, data, item, value) => putItem(data, item, value),
    run(inputs, docs) {
      const artifact = { docs, boxes: it.page.outlines() }, kit = threeDKit(artifact), { changed, problems } = applyWrites(docs, kit.settle(code(inputs, artifact, kit)));
      assert.deepEqual(problems, []);
      return { ...docs, ...Object.fromEntries([...changed].map(([path, data]) => [path, tidy(data, size)])) };
    },
    join(item, from, to, now) {
      if (item.startsWith('move')) return tidy(setItem({ box: { center: [0, 0, 0] } }, item, now + to - from), size).move?.[item.at(-1)] ?? 0;
      if (item === 'scale') return Math.round(((now * to) / from) * 1e5) / 1e5;
      return item === 'rotate' ? [0, now[1] + to[1] - from[1], 0] : to;
    },
    same: (item, a, b) => (item.startsWith('move') ? Math.abs(a - b) < 2e-4 : item === 'scale' ? Math.abs(a - b) < 2e-5 : item === 'rotate' ? turned(a, b) : JSON.stringify(a) === JSON.stringify(b)),
    dial(rand, inputs) {
      const control = rand.pick(controls);
      return [control.id, control.kind === 'toggle' ? !inputs[control.id] : Math.round((control.min + rand.next() * (control.max - control.min)) / control.step) * control.step];
    },
  };
  Object.assign(it, {
    docs: () => it.parts.docs(), seen: () => it.desk.shown(),
    async hand(rand) {
      const part = rand.pick([it.seat, it.seat, it.bowl]), edits = rand.pick(HANDS)(rand, it.parts.docs().get(part));
      const why = it.desk.attempt({ [part]: edits });
      if (why !== null) throw new Error(why);
      it.desk.settle();
      return `${part === it.seat ? '坐面' : '碗'} ${JSON.stringify(edits)}`;
    },
    undo: async () => it.desk.undo(), redo: async () => it.desk.redo(),
  });
  return { it, kind };
}

test('随机：拨的总是「从停处到拨到处」那一段，落在现在的样子上；撤了当没采纳过，重做了又算', { timeout: 120_000 }, async () => {
  const from = performance.now(), { failed, tags } = await rounds(open, Number(process.env.SEED ?? 1), Number(process.env.SEEDS ?? 200));
  if (process.env.SEEDS) console.log(Math.round(performance.now() - from), 'ms', [...tags], failed.length);
  assert.deepEqual(failed.slice(0, 3).map(({ seed, log, problems }) => ({ seed, log, problems: problems.slice(0, 4) })), []);
  for (const tag of ['采纳以后人改', '改过再拨', '改过再采纳', '撤采纳', '重做采纳', '撤了采纳人另改', '拨回停处']) assert.ok((tags.get(tag) ?? 0) > 2, `没走到：${tag}`);
});
