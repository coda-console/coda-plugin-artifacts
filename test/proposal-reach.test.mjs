// 面板改动里哪些算拨过的控件的、采纳改过的地方回没回去（plugin/lib/proposal/reach.mjs）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { onlyReached, reverted } from '../plugin/lib/proposal/reach.mjs';
import { random } from './support/random.mjs';

const clone = structuredClone;

test('对象按键一层层看：只留跟着换值变的键，别的保持现状；新建、删除跟着换值变的才算', () => {
  const now = { a: { x: 1, y: 30, cells: { one: '手改', two: '旧' } }, gone: { x: 1 } };
  const own = { a: { x: 2, y: 16, cells: { one: '原', two: '新' } }, gone: null, made: { n: 1 }, always: { n: 9 } };
  // 换个值再算：x、two 跟着变，y、one 不变；made 只有拨过的值下才建，always 怎么拨都建。
  const probe = { a: { x: 3, y: 16, cells: { one: '原', two: '别的' } }, gone: { x: 1 }, always: { n: 9 } };
  assert.deepEqual(onlyReached(now, own, [probe]), { a: { x: 2, y: 30, cells: { one: '手改', two: '新' } }, gone: null, made: { n: 1 } });
  assert.deepEqual(onlyReached(now, own, []), {});
  assert.deepEqual(onlyReached(now, own, [own]), {});
});

test('文字按差异分段看：同一份里拨过的控件管的那几处换掉，手改过的别处留着', () => {
  const body = (title, gap, note) => `# ${title}\n\n行距：${gap}px，其余照旧。\n\n备注：${note} 🎈\n`;
  const now = { 'text/body': { text: body('手改过的标题', 16, '手写的备注') } };
  const own = { 'text/body': { text: body('原标题', 24, '原备注') } };
  const probe = { 'text/body': { text: body('原标题', 16, '原备注') } };
  assert.equal(onlyReached(now, own, [probe])['text/body'].text, body('手改过的标题', 24, '手写的备注'));
});

// 笨办法：每一处记着归哪几个控件管；算出来的值随每个管它的控件单射地变。拨过的控件管得着的取算出来的，别的取现在的。
function world(rand) {
  const controls = ['a', 'b', 'c'].slice(0, 2 + rand.int(2));
  const owners = () => controls.filter(() => rand.next() < 0.35);
  const fields = Array.from({ length: 3 + rand.int(8) }, (_, i) => ({ path: `elements/e${rand.int(4)}`, key: `f${i}`, owners: owners(), written: rand.next() < 0.5 }));
  const words = ['', '手改', 'mixed 😀 words', '很长'.repeat(40), '两\n行'];
  const paragraphs = Array.from({ length: rand.int(5) }, (_, i) => ({ i, owners: owners() }));
  const eol = rand.pick(['\n', '\r\n']);
  const textOf = (parts) => parts.join(`${eol}${eol}`) + (parts.length > 0 ? eol : '');
  const computed = (field, inputs) => field.owners.reduce((sum, id, at) => sum + inputs[id] * 1000 ** at, field.owners.length * 0.5);
  const para = (one, inputs) => `第 ${one.i} 段：${one.owners.map((id) => `${id}=${inputs[id]}`).join(' ') || '固定'}。`;
  const effect = (now, inputs) => {
    const changes = {};
    for (const field of fields) {
      if (field.owners.length === 0 && !field.written) continue; // 有的字段怎么拨都照写一个固定的值
      changes[field.path] ??= clone(now[field.path]);
      changes[field.path][field.key] = computed(field, inputs);
    }
    if (paragraphs.length > 0) changes['text/body'] = { text: textOf(paragraphs.map((one) => para(one, inputs))) };
    return changes;
  };
  const now = {};
  for (const field of fields) (now[field.path] ??= { type: 'x' })[field.key] = rand.int(5);
  const hand = paragraphs.map((one) => (rand.next() < 0.4 ? `手改过的第 ${one.i} 段，${rand.pick(words).replace('\n', ' ')}` : para(one, { a: 1, b: 1, c: 1 })));
  if (paragraphs.length > 0) now['text/body'] = { text: textOf(hand) };
  return { controls, fields, paragraphs, now, hand, textOf, computed, para, effect };
}

test('随机：拨过的控件管不着的地方保持现状，管得着的照算出来的', () => {
  for (let seed = 1; seed <= 600; seed += 1) {
    const rand = random(seed);
    const { controls, fields, paragraphs, now, hand, textOf, computed, para, effect } = world(rand);
    const touched = controls.filter(() => rand.next() < 0.5);
    const inputs = Object.fromEntries(controls.map((id) => [id, 1 + rand.int(5)]));
    const probes = touched.map((id) => effect(now, { ...inputs, [id]: inputs[id] + 7 }));
    const got = onlyReached(now, effect(now, inputs), probes);
    const is = { ...now, ...got };
    const mine = (one) => one.owners.some((id) => touched.includes(id));
    for (const field of fields) assert.equal(is[field.path][field.key], mine(field) ? computed(field, inputs) : now[field.path][field.key], `种子 ${seed}：${field.key}`);
    if (paragraphs.length > 0) assert.equal(is['text/body'].text, textOf(paragraphs.map((one, i) => (mine(one) ? para(one, inputs) : hand[i]))), `种子 ${seed}：文字`);
  }
});

test('采纳改过的地方回去没有：撤销掉了、手改回去了才算；改了一部分、来回抵消、没改过都不算', () => {
  const before = { 'elements/a': { x: 1, y: 1 }, 'text/body': { text: '# 头\n\n原来的一句。\n\n别的。\n' }, 'board/meta': { order: ['a', 'b', 'c'] } };
  const after = { 'elements/a': { x: 2, y: 2 }, 'elements/n': { x: 0 }, 'text/body': { text: '# 头\n\n改过的一句。\n\n别的。\n' }, 'board/meta': { order: ['b', 'a', 'c', 'n'] } };
  const one = [{ before, after }];
  assert.equal(reverted(one, after), false);
  assert.equal(reverted(one, before), true);
  // 别处另有改动、别人又添了东西：照样算回去了。
  assert.equal(reverted(one, { ...before, 'elements/z': { x: 9 }, 'elements/a': { x: 1, y: 1, color: 'blue' }, 'text/body': { text: '# 别的头\n\n原来的一句。\n\n别的。\n' }, 'board/meta': { order: ['z', 'a', 'b', 'c'] } }), true);
  // 只撤掉一部分。
  assert.equal(reverted(one, { ...before, 'elements/a': { x: 1, y: 2 } }), false);
  assert.equal(reverted(one, { ...before, 'elements/n': { x: 0 } }), false);
  assert.equal(reverted(one, { ...before, 'text/body': after['text/body'] }), false);
  assert.equal(reverted(one, { ...before, 'board/meta': { order: ['b', 'a', 'c'] } }), false);
  // 先改过去、又采纳回原值：内容和从前一样也算采纳过。
  assert.equal(reverted([{ before: { a: { x: 1 } }, after: { a: { x: 2 } } }, { before: { a: { x: 2 } }, after: { a: { x: 1 } } }], { a: { x: 1 } }), false);
  // 一处黄改蓝、又改回黄，另一处只改过一次：撤掉后一次，那一处停在蓝上，不算全撤了。
  const round = [{ before: { a: { color: 'yellow', x: 0 } }, after: { a: { color: 'blue', x: 0 } } }, { before: { a: { color: 'blue', x: 0 } }, after: { a: { color: 'yellow', x: 9 } } }];
  assert.equal(reverted(round, { a: { color: 'blue', x: 0 } }), false);
  assert.equal(reverted(round, { a: { color: 'yellow', x: 0 } }), true);
  assert.equal(reverted([], before), false);
  assert.equal(reverted([{ before, after: before }], before), false);
});

test('随机：连着采纳几次、中间手改，全撤掉才算回去了', () => {
  const tallies = { yes: 0, no: 0 };
  for (let seed = 1; seed <= 600; seed += 1) {
    const rand = random(seed);
    const paths = ['a', 'b', 'c'];
    let docs = Object.fromEntries(paths.map((path) => [path, { x: 0, y: 0, z: 0 }]));
    const adoptions = [];
    const first = new Map(); // 「路径 键」→ 头一次采纳改它之前的值
    const last = new Map();
    const change = (count) => {
      const made = clone(docs);
      const touched = [];
      for (let i = 0; i < count; i += 1) {
        const path = rand.pick(paths);
        if (made[path] === undefined) continue;
        const key = rand.pick(['x', 'y', 'z']);
        made[path][key] = rand.int(4);
        touched.push([path, key]);
      }
      return { made, touched };
    };
    for (let round = 0; round <= rand.int(3); round += 1) {
      const { made, touched } = change(1 + rand.int(3));
      for (const [path, key] of touched) {
        if (made[path][key] === docs[path][key]) continue;
        if (!first.has(`${path} ${key}`)) first.set(`${path} ${key}`, docs[path][key]);
        last.set(`${path} ${key}`, made[path][key]);
      }
      adoptions.push({ before: docs, after: made });
      // 下一次采纳是在手改过的这份上做的。
      docs = made;
      docs = change(rand.int(2)).made;
    }
    // 撤：改过的各处按概率放回头一次之前的；另外随手改改。
    const now = clone(docs);
    // 每一处都改过去又改回来的不算。
    let all = [...first].some(([spot, was]) => last.get(spot) !== was);
    for (const [spot, was] of first) {
      const [path, key] = spot.split(' ');
      if (rand.next() < 0.8) now[path][key] = was;
      else all &&= now[path][key] === was;
    }
    assert.equal(reverted(adoptions, now), all, `种子 ${seed}`);
    tallies[all ? 'yes' : 'no'] += 1;
  }
  assert.ok(tallies.yes > 50 && tallies.no > 50, JSON.stringify(tallies));
});
