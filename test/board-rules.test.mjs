// 元素的位置、大小、角度存下来是什么样只有一份规则（whiteboard-core 的 element-frame.ts、schema.ts、table.ts）。
// 现成算法用的那一份是另打的小文件 plugin/lib/oa/board-rules.mjs：这里拿它和白板核心、和保存走的规整逐项比。
// 随机的几条按种子重放：RULE_SEEDS=起-止。
import assert from 'node:assert/strict';
import test from 'node:test';
import { core } from './support/adopt-page.mjs';
import { random } from './support/random.mjs';
import * as built from '../plugin/lib/oa/board-core.mjs';
import { boardRules } from '../plugin/lib/oa/board-rules.mjs';
import { boardKit } from '../plugin/lib/proposal/kits/board.mjs';

const [from, to] = (process.env.RULE_SEEDS ?? '1-400').split('-').map(Number);
const rules = boardRules();

const NUMBERS = [undefined, null, NaN, Infinity, '12', -1e9, -8, 0, 0.4, 1, 7.6, 39.5, 48, 160, 239.5, 480.4, 720, 1600.6, 8000.4, 1e9];
const WORDS = ['', '时间', 'a long line of words that wraps', '一行\n又一行', '- 列表\n- 又一条', '**粗** [链接](https://example.com)'];
const TYPES = {
  note: () => ({ color: 'yellow' }),
  shape: () => ({ kind: 'rect', color: 'blue' }),
  container: () => ({ color: 'white' }),
  text: () => ({ color: 'ink' }),
  image: () => ({ src: 'data:image/png;base64,iVBORw0KGgo=' }),
  sticker: () => ({ glyph: '🙂' }),
  html: () => ({ html: '<p>1</p>' }),
  timer: () => ({ ms: 60000 }),
  arrow: ({ pick, int }) => ({ from: pick(['a', [int(400), int(400)]]), to: pick(['b', [int(400), int(400)]]), label: pick(WORDS), head: 'end', color: 'ink' }),
  link: ({ pick }) => ({ title: '标题', href: pick(['docs/plan.md', '计划 书.md#时间', 'a%20b.md?x=1', 'https://example.com/a.md', 'coda://threads/abc', 'mailto:a@b.co', '#element=k2', 'open-artifacts://artifact/art_abc123abc123', '/etc/hosts']) }),
  stroke: ({ pick, int }) => ({ color: 'ink', points: Array.from({ length: 8 }, () => int(400) - 100), widths: pick([undefined, 'cccc', 'c0zc', 'zz']) }),
  table: ({ pick }) => ({
    cols: Object.fromEntries(['a', 'b', 'c'].slice(0, 1 + pick([0, 1, 2])).map((id, at) => [id, { at, ...pick([{}, { w: pick(NUMBERS) }]) }])),
    rows: Object.fromEntries(['r1', 'r2', 'r3'].map((id, at) => [id, { at, a: pick(WORDS), b: pick(WORDS) }])),
  }),
};
/** 随便写的一个元素：大小、角度、字号什么都可能给，也可能给得没道理。 */
function rough(source) {
  const { pick, int } = source;
  const type = pick(Object.keys(TYPES));
  const raw = { type, x: int(2000) - 1000 + int(4) / 4, y: int(2000) - 1000, text: pick(WORDS), ...TYPES[type](source) };
  if (int(8) === 0) raw.x = pick([-1e9, 1e9, 1e6 + 1]);
  for (const key of ['w', 'h', 'turn', 'tilt', 'size', 'wrap', 'width']) if (int(3) > 0) raw[key] = key === 'size' && int(2) ? pick(['small', 'body', 'huge', 'nope']) : pick(NUMBERS);
  return raw;
}
const FRAME = ['x', 'y', 'w', 'h', 'turn', 'tilt', 'wrap', 'width'];
const frameOf = (data) => Object.fromEntries([
  ...FRAME.map((key) => [key, data[key]]),
  ['size', data.size],
  ['cols', data.cols && Object.fromEntries(Object.entries(data.cols).map(([id, column]) => [id, column.w]))],
]);
const each = (check) => {
  for (let seed = from; seed <= to; seed += 1) {
    const source = random(seed);
    for (let turn = 0; turn < 12; turn += 1) check(rough(source), `种子 ${seed}，第 ${turn + 1} 个`, source);
  }
};

test('小的那份和白板核心、和大的那份是同一套：名字都在，答得一样', () => {
  for (const [name, value] of Object.entries(rules)) {
    for (const other of [core, built]) {
      assert.ok(name in other, name);
      if (typeof value !== 'function') assert.deepEqual(value, other[name], name);
    }
  }
  each((raw, where) => {
    const stored = core.tryNormalizeElement({ ...raw, id: 'e' });
    if (!stored) return;
    for (const name of ['frameSize', 'keptSize', 'keptFrame', 'isRotatableElement', 'isResizableElement', 'shownTurn']) assert.deepEqual(rules[name](stored), core[name](stored), `${where}：${name}`);
    assert.deepEqual(rules.keptFrame(stored), stored, `${where}：存过的再收一遍不变`);
  });
});

test('先收一遍的位置、大小、角度、字号，和保存之后的一样', () => {
  const seen = new Set();
  each((raw, where) => {
    const stored = core.tryNormalizeElement({ ...raw, id: 'e' });
    if (!stored) return;
    seen.add(raw.type);
    assert.deepEqual(frameOf(rules.keptFrame(raw)), frameOf(stored), `${where}：${JSON.stringify(raw)}`);
  });
  assert.deepEqual([...seen].sort(), [...core.ELEMENT_TYPES].sort(), '每种元素都比到了');
});

test('现成算法：套上改动之后多大，和白板画出来的一样（要量字的便签、文字除外）', () => {
  each((raw, where, source) => {
    const { type } = raw;
    const before = core.tryNormalizeElement({ ...rough(source), type, ...TYPES[type](source), id: 'e' });
    const stored = core.tryNormalizeElement({ ...raw, id: 'e' });
    if (!stored || !before) return;
    const kit = boardKit({ docs: { 'elements/e': before } });
    const next = kit.after([{ op: 'set', path: 'elements/e', data: raw }]);
    if (!['note', 'text', 'arrow'].includes(type)) assert.deepEqual(next.box('e'), core.elementLayoutBox(stored), `${where}：${JSON.stringify(raw)}`);
    // 缩放、转动交出的值存下来不再变。
    for (const write of [...next.resize(['e'], source.pick([0.001, 0.5, 1.3, 900])), ...next.jitter(['e'], { amount: 1, seed: 1, turn: 300 })]) {
      const { type: _type, ...patch } = write.patch;
      const kept = core.tryNormalizeElement({ ...stored, ...Object.fromEntries(Object.entries(patch).map(([key, value]) => [key, value ?? undefined])) });
      for (const [key, value] of Object.entries(patch)) assert.deepEqual(kept[key], value ?? undefined, `${where}：交出的 ${key}，${JSON.stringify(write)}`);
    }
  });
});
