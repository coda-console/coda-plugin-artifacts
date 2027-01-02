// 图片：采纳、人改、撤、重做、再拨、再采纳打乱了来，和照四条直写的笨办法一步一步对（怎么对见 support/adopt-more-rounds.mjs）。
import assert from 'node:assert/strict';
import test from 'node:test';
import * as items from '../plugin/lib/image/items.mjs';
import { applyWrites } from '../plugin/lib/proposal/apply.mjs';
import { imageKit } from '../plugin/lib/proposal/kits/image.mjs';
import { rounds, vmSpawn } from './support/adopt-more-rounds.mjs';
import { open as opened } from './support/image-panel-page.mjs';

const LAYERS = {
  title: { kind: 'text', name: '标题', at: [200, 100], text: { t: '海边的早晨', size: 60, weight: 700, color: '#ffffff', align: 'left', line: 1.2 } },
  small: { kind: 'text', name: '小字', at: [60, 300], text: { t: '七点', size: 24, weight: 400, color: '#ffffff', align: 'left', line: 1.2 } },
  tone: { kind: 'adjust', name: '调色', adjust: { type: 'tone', light: 0, contrast: 0, warm: 0, saturation: 0 } },
};
const slider = (id, value, min, max) => ({ id, kind: 'slider', label: id, min, max, step: 1, value });
const gold = { id: 'gold', kind: 'toggle', label: '金色', value: false }, dye = "inputs.gold ? kit.set('title', { 'text.color': '#ffcc00' }) : []";
/** 放大字号连带写位置（正中不动）；往下挪；提亮和对比：各管各的几项。 */
const TIMES = "(() => { const at = kit.get('title', 'at'), size = kit.get('title', 'text.size'), to = Math.round((size * inputs.times) / 100); return to === size ? [] : kit.set('title', { 'text.size': to, at: [at[0] + Math.round((size - to) * 2.5), at[1]] }); })()";
const DOWN = "inputs.down ? kit.set('small', { at: [kit.get('small', 'at')[0], kit.get('small', 'at')[1] + inputs.down] }) : []";
const LIGHT = "inputs.light ? kit.set('tone', { 'adjust.light': inputs.light }) : []";
const PANELS = [
  { controls: [slider('times', 100, 50, 200), gold], compute: `(inputs, artifact, kit) => kit.merge(${TIMES}, ${dye})` },
  { controls: [slider('down', 0, 0, 90), slider('light', 0, -100, 100)], compute: `(inputs, artifact, kit) => kit.merge(${DOWN}, ${LIGHT})` },
  { controls: [slider('times', 100, 50, 200), slider('light', 0, -100, 100), gold], compute: `(inputs, artifact, kit) => kit.merge(${TIMES}, ${LIGHT}, ${dye})` },
];
const HANDS = [
  (r, docs) => (({ id, at }) => ({ do: 'move', layer: id, to: [at[0] + 1 + r.int(40), at[1] - r.int(40)] }))(r.pick(['title', 'title', 'small'].map((id) => ({ id, at: docs.get(`layers/${id}`).at })))),
  (r) => ({ do: 'set', layer: 'title', set: { 'text.size': r.pick([40, 72, 110]) } }),
  (r) => ({ do: 'set', layer: r.pick(['title', 'small']), set: { 'text.color': r.pick(['#ff0000', '#00aa88']) } }),
  (r) => ({ do: 'set', layer: 'tone', set: { [r.pick(['adjust.light', 'adjust.warm'])]: r.pick([-30, 15, 45]) } }),
];

let others = 0;
async function open(t, r) {
  const { controls, compute } = r.pick(PANELS), it = await opened(t, { layers: LAYERS, controls, compute, spawn: vmSpawn });
  const code = Function(`return (${compute})`)();
  const kind = {
    itemsOf: items.itemsOf, putItem: items.putItem,
    run(inputs, docs) {
      const artifact = { docs, boxes: {} }, kit = imageKit(artifact), { changed, problems } = applyWrites(docs, kit.settle(code(inputs, artifact, kit)));
      assert.deepEqual(problems, []);
      return { ...docs, ...Object.fromEntries(changed) };
    },
    join: (item, from, to, now) => (item === 'at' ? now.map((v, k) => v + to[k] - from[k]) : to),
    same: (item, a, b) => JSON.stringify(a) === JSON.stringify(b),
    dial(rand, inputs) {
      const control = rand.pick(controls);
      return [control.id, control.kind === 'toggle' ? !inputs[control.id] : control.min + rand.int(control.max - control.min + 1)];
    },
  };
  /** 挑一样改；给了 `aim` 就挑到改那一项的为止。 */
  const some = (rand, aim) => {
    for (;;) {
      const action = rand.pick(HANDS)(rand, it.layers.docs());
      if (!aim || (aim.path === `layers/${action.layer}` && (action.do === 'move' ? aim.item === 'at' : Object.hasOwn(action.set, aim.item)))) return action;
    }
  };
  return {
    kind,
    it: Object.assign(it, {
      docs: () => it.layers.docs(),
      async hand(rand, aim) {
        const action = some(rand, aim);
        if (!(await it.layers.act(action))) throw new Error(`没做成：${JSON.stringify(action)}`);
        return JSON.stringify(action);
      },
      /** 别的会话改一下：不在这一页的撤销栈上，撤的时候要绕开它。 */
      async other(rand, aim) {
        const docs = it.layers.docs(), action = some(rand, aim);
        const { error } = await (await it.e.ask('POST', `/files/${it.id}/act`, { session: 's1', writeId: `o-${others += 1}`, stack: 'other', src: docs.get('canvas').src, ...action })).json();
        if (error) throw new Error(error.message);
        return JSON.stringify(action);
      },
      undo: () => it.layers.act({ do: 'undo' }), redo: () => it.layers.act({ do: 'redo' }),
    }),
  };
}

test('随机：拨的总是「从停处到拨到处」那一段，落在现在的样子上；撤了当没采纳过，重做了又算', async () => {
  const from = performance.now(), { failed, tags } = await rounds(open, Number(process.env.SEED ?? 1), Number(process.env.SEEDS ?? 100));
  if (process.env.SEEDS) console.log(Math.round(performance.now() - from), 'ms', [...tags], failed.length);
  assert.deepEqual(failed.slice(0, 3).map(({ seed, log, problems }) => ({ seed, log, problems: problems.slice(0, 4) })), []);
  for (const tag of ['采纳以后人改', '改过再拨', '改过再采纳', '撤采纳', '重做采纳', '撤了采纳人另改', '拨回停处', '采纳以后重新载入', '只恢复几样', '撤的时候跳过几项', '重做的时候跳过几项', '说不准照内容认']) assert.ok((tags.get(tag) ?? 0) > 1, `没走到：${tag}`);
});
