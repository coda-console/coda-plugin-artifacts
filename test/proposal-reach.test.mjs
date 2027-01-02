// 面板改动里哪些算拨过的控件的、采纳改过的地方回没回去（plugin/lib/proposal/reach.mjs）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { asSeen, leavesOut, onlyReached, reverted } from '../plugin/lib/proposal/reach.mjs';
import { connectProposals } from '../plugin/view/host/capabilities/proposals.mjs';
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

test('有没有落下的：看写上以后的样子，不看键的先后、列没列和现在一样的', () => {
  const now = { a: { x: 1, y: 30 }, gone: { x: 1 } };
  const own = { a: { y: 16, x: 2 }, gone: null, same: undefined };
  assert.equal(leavesOut(now, own, { a: { x: 2, y: 16 }, gone: null }), false);
  assert.equal(leavesOut(now, own, { a: { x: 2, y: 30 }, gone: null }), true, '少改一个字段');
  assert.equal(leavesOut(now, own, { a: { x: 2, y: 16 } }), true, '该删的没删');
  assert.equal(leavesOut(now, { a: { x: 1, y: 30 } }, {}), false, '本来就没改');
});

test('文字按差异分段看：同一份里拨过的控件管的那几处换掉，手改过的别处留着', () => {
  const body = (title, gap, note) => `# ${title}\n\n行距：${gap}px，其余照旧。\n\n备注：${note} 🎈\n`;
  const now = { 'text/body': { text: body('手改过的标题', 16, '手写的备注') } };
  const own = { 'text/body': { text: body('原标题', 24, '原备注') } };
  const probe = { 'text/body': { text: body('原标题', 16, '原备注') } };
  assert.equal(onlyReached(now, own, [probe])['text/body'].text, body('手改过的标题', 24, '手写的备注'));
});

// 一种现编的格式：`spot` 是一串数，左右、高低各算一项，没写是 [0, 0]；别的键各一项，`name` 不算一项；`plan` 那一份它不切。
const items = {
  itemsOf: (path, { name: _, spot = [0, 0], ...rest }) => (path === 'plan' ? null : new Map([...Object.entries(rest), ...spot.map((value, axis) => [`spot.${axis}`, value])])),
  putItem(path, data, item, value) {
    const axis = /^spot\.(\d)$/.exec(item)?.[1];
    if (axis !== undefined) return { ...data, spot: (data.spot ?? [0, 0]).map((one, n) => (n === Number(axis) ? value : one)) };
    const { [item]: _, ...rest } = data;
    return value === undefined ? rest : { ...rest, [item]: value };
  },
};

test('格式切成项的照项归：人左右拖过 0.5，面板只拨高低，归完左右还在', () => {
  const now = { a: { name: '椅', spot: [0.5, 0], dye: '红' } };
  // 面板是照没拖过的时候写的：左右总写 0，颜色总写灰。
  const own = { a: { name: '椅', spot: [0, 2], dye: '灰' } };
  const probe = { a: { name: '椅', spot: [0, 1], dye: '灰' } };
  assert.deepEqual(onlyReached(now, own, [probe], { items }), { a: { name: '椅', spot: [0.5, 2], dye: '红' } });
  assert.deepEqual(onlyReached(now, own, [own], { items }), {}, '一项都不归它');
  assert.deepEqual(onlyReached({ a: { spot: [0.5, 0], dye: '红' } }, { a: { spot: [0, 2] } }, [{ a: { spot: [0, 2], dye: '红' } }], { items }), { a: { spot: [0.5, 0] } }, '去掉的那一项');
});

test('格式切成项的：每一项都归拨过的控件就是算出来的那一份；它不切的、有一头没有的当整个；不算一项的照现在的', () => {
  const now = { a: { spot: [0.5, 0] }, plan: { spot: [0.5, 0] }, old: { spot: [0.5, 0] } };
  const own = { a: { spot: [1, 2] }, plan: { spot: [0, 2] }, made: { spot: [0, 2] }, old: null };
  const probe = { a: { spot: [3, 4] }, plan: { spot: [0, 1] }, made: { spot: [0, 1] }, old: { spot: [0.5, 0] } };
  const kept = onlyReached(now, own, [probe], { items });
  assert.deepEqual(kept, { a: { spot: [1, 2] }, plan: { spot: [0, 2] }, made: { spot: [0, 2] }, old: null });
  assert.equal(leavesOut(now, own, kept), false);
  assert.deepEqual(onlyReached({ a: { name: '椅', spot: [0, 0] } }, { a: { name: '凳', spot: [0, 2] } }, [{ a: { name: '桌', spot: [0, 1] } }], { items }), { a: { name: '椅', spot: [0, 2] } });
});

test('格式切成项的：点了「采纳」到写进去之间，别人动了同一份的别的项，要写的那一项没变就照写', () => {
  const seen = { docs: { a: { spot: [0.5, 0], dye: '红' } }, changes: { a: { spot: [0.5, 2], dye: '红' } } };
  const moved = { docs: { a: { spot: [3, 0], dye: '绿' } }, changes: { a: { spot: [3, 2], dye: '绿' } } };
  assert.equal(asSeen(seen, moved, { items }), true);
  assert.equal(asSeen(seen, moved), false, '不说怎么切，一串数就是一处');
  assert.equal(asSeen(seen, { docs: { a: { spot: [0.5, 1], dye: '红' } }, changes: { a: { spot: [0.5, 2], dye: '红' } } }, { items }), false, '别人动的就是要写的那一项');
  assert.equal(asSeen(seen, { docs: moved.docs, changes: { a: { spot: [3, 2.5], dye: '绿' } } }, { items }), false, '要写成的变了');
  assert.equal(asSeen(seen, { docs: moved.docs, changes: { a: { spot: [3, 2], dye: '蓝' } } }, { items }), false, '多写了一项');
});

test('格式怎么切，页面上的面板能力照着问', async (t) => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response('{"rev":1,"proposals":[]}');
  const at = (format) => {
    const { capability, close } = connectProposals({ id: 'f', session: 's', format: { words: {}, ...format } });
    t.after(close);
    return capability;
  };
  t.after(() => { globalThis.fetch = original; });
  const [now, own, probe] = [[0.5, 0], [0, 2], [0, 1]].map((spot) => ({ a: { spot } }));
  const moved = { docs: { a: { spot: [3, 0] } }, changes: { a: { spot: [3, 2] } } };
  const answers = async (capability) => [(await capability.only(now, own, [probe])).changes.a.spot, await capability.asSeen({ docs: now, changes: { a: { spot: [0.5, 2] } } }, moved, true)];
  assert.deepEqual(await answers(at({ items })), [[0.5, 2], true]);
  assert.deepEqual(await answers(at({})), [[0, 2], false], '没说怎么切的照旧');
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

const body = (text) => ({ 'text/body': { text } });
const board = (order) => ({ 'board/meta': { order } });

test('挨着的两行一起变：拨过的控件删掉它那一行，没拨过的控件那一行保持手改', () => {
  assert.deepEqual(onlyReached(body('删我\n手改\n'), body('默认\n'), [body('删我\n默认\n')]), body('手改\n'));
});

test('元素先后：只拨管一组的控件，另一组手调过的先后不动', () => {
  assert.deepEqual(
    onlyReached(board(['a', 'b', 'd', 'c']), board(['b', 'a', 'c', 'd']), [board(['a', 'b', 'c', 'd'])]),
    board(['b', 'a', 'd', 'c']),
  );
  // 一个挪到最前：越过的那几个之间照现在的先后。
  assert.deepEqual(onlyReached(board(['a', 'b', 'c', 'd']), board(['d', 'a', 'c', 'b']), [board(['a', 'c', 'b', 'd'])]), board(['d', 'a', 'b', 'c']));
});

// 笨办法：每一行最多归一个控件，一行一行算。三种行：不归谁的；归某个控件、照取值换写法的；归某个控件、取值是偶数才有的（在的话原样留着）。
const WORDS = [...'甲乙丙丁戊己庚辛壬癸子丑寅卯'];
function page(rand) {
  const controls = ['a', 'b', 'c'];
  const eol = rand.pick(['\n', '\r\n']);
  const end = rand.next() < 0.7 ? eol : '';
  const join = (list) => (list.length > 0 ? list.join(eol) + end : '');
  const rows = Array.from({ length: rand.pick([0, 1, 2, 3, 4, 6, 9]) }, (_, i) => {
    const word = WORDS[i].repeat(3);
    const kind = rand.pick(['fixed', 'rewrite', 'rewrite', 'toggle']);
    const owner = kind === 'fixed' ? null : rand.pick(controls);
    const written = (value) => `${word}：取值 ${value}`;
    const hand = rand.next() < 0.5 ? `手改${i}😀` : `${word}：取值 ${7 + rand.int(3)}，手改过`;
    let now;
    if (kind === 'fixed') now = rand.pick(['', `${word} 不归谁`, `${word}${'很长'.repeat(60)}`, `${word} 🎈`]);
    else if (kind === 'rewrite') now = rand.next() < 0.5 ? hand : written(1);
    else now = rand.next() < 0.5 ? (rand.next() < 0.5 ? hand : `${word}：加上的那一行`) : null;
    return { kind, owner, word, written, now, unrelated: now === `手改${i}😀`, byHand: now === hand };
  });
  const after = (row, inputs) => {
    if (row.kind === 'fixed') return row.now;
    if (row.kind === 'rewrite') return row.written(inputs[row.owner]);
    return inputs[row.owner] % 2 === 0 ? (row.now ?? `${row.word}：加上的那一行`) : null;
  };
  const compute = (inputs) => join(rows.map((row) => after(row, inputs)).filter((line) => line !== null));
  return { controls, rows, after, compute, join, eol, now: join(rows.map((row) => row.now).filter((line) => line !== null)) };
}

test('随机：一行最多归一个控件，相邻的几行一起换写法、删、加、手改过，一行一行对', () => {
  const tally = { exact: 0, unsure: 0, rewritten: 0, kept: 0, toggled: 0, surely: 0 };
  for (let seed = 1; seed <= 3000; seed += 1) {
    const rand = random(seed);
    const { controls, rows, after, compute, join, now } = page(rand);
    const touched = controls.filter(() => rand.next() < 0.5);
    const inputs = Object.fromEntries(controls.map((id) => [id, 1 + rand.int(4)]));
    // 每个拨过的控件换两个值各算一遍（奇偶都有，增删才看得出来）。
    const probes = touched.flatMap((id) => [1, 2].map((by) => body(compute({ ...inputs, [id]: inputs[id] + by }))));
    const got = onlyReached(body(now), body(compute(inputs)), probes)['text/body']?.text ?? now;
    // 没拨过的控件要删的行人那边还在、要加的行人那边没有：它旁边整行换掉的手改认不出是哪一个位置的，允许留着不换（拿不准的保持现状）。
    const unsure = rows.some((row) => row.kind === 'toggle' && !touched.includes(row.owner) && (row.now === null) !== (after(row, inputs) === null));
    // 整行换掉的手改认不认得出是哪一个位置：夹在两头一字不差的行之间只有它一行，或者这一段里全是拨过的控件换写法的行。
    const anchored = (row) => row.now !== null && after(row, inputs) === row.now;
    const clear = (at) => {
      let [from, to] = [at, at];
      while (from > 0 && !anchored(rows[from - 1])) from -= 1;
      while (to < rows.length - 1 && !anchored(rows[to + 1])) to += 1;
      const run = rows.slice(from, to + 1);
      return run.length === 1 || run.every((row) => row.kind === 'rewrite' && touched.includes(row.owner));
    };
    // 上面那种局面里，多出的那一行还可能和手改像，连像的也认不准。
    const open = (row, at) => touched.includes(row.owner) && row.kind === 'rewrite' && (unsure ? row.byHand : row.unrelated && !clear(at));
    // 有认不出的行时，新加的那一行和它谁在前也看不出来：只核对新行有且只有一次。
    const loose = unsure || rows.some(open);
    const added = new Set(loose ? rows.filter((row) => row.kind === 'toggle' && touched.includes(row.owner) && row.now === null).map((row) => after(row, inputs)).filter(Boolean) : []);
    // 一行一行该是什么样：拨过的控件管的照算出来的，别的照现在的。
    const choices = rows.flatMap((row, at) => {
      if (added.has(after(row, inputs))) return [];
      if (!touched.includes(row.owner)) return [[row.now]];
      if (row.unrelated && !open(row, at)) tally.surely += 1;
      return [open(row, at) ? [after(row, inputs), row.now] : [after(row, inputs)]];
    });
    const lines = (text) => text.split(/\r?\n/).filter((line) => line !== '');
    const fits = (got, at) => (at === choices.length ? got.length === 0 : choices[at].some((line) => (line === null || line === '' ? fits(got, at + 1) : got[0] === line && fits(got.slice(1), at + 1))));
    const say = `种子 ${seed}：${JSON.stringify({ now, own: compute(inputs), got, touched, inputs })}`;
    // 空行认哪一个都一样，只看有字的行和先后。
    for (const line of added) assert.equal(lines(got).filter((one) => one === line).length, 1, `${say}：${line}`);
    assert.ok(fits(lines(got).filter((line) => !added.has(line)), 0), say);
    if (unsure) {
      tally.unsure += 1;
      continue;
    }
    if (rows.every((row) => row.now !== '') && choices.every((one) => one.length === 1)) assert.equal(got, join(choices.map(([line]) => line).filter((line) => line !== null)), `${say}：换行也一样`);
    tally.exact += 1;
    for (const row of rows) {
      if (!touched.includes(row.owner)) tally.kept += 1;
      else if (row.kind === 'rewrite') tally.rewritten += 1;
      else tally.toggled += 1;
    }
  }
  assert.ok(tally.exact > 1800 && tally.rewritten > 1000 && tally.toggled > 500 && tally.kept > 3000 && tally.surely > 200, JSON.stringify(tally));
});

test('空文件、只有换行、没有末尾换行的文字', () => {
  const cases = [
    ['', '甲\n', ['乙\n'], '甲\n'],
    ['\n\n', '\n\n甲\n', ['\n\n'], '\n\n甲\n'],
    ['\n\n', '\n\n', ['\n\n'], undefined],
    ['头\n手改', '头\n取值 2', ['头\n取值 3'], '头\n取值 2'],
    ['头\r\n手改\r\n', '头\r\n取值 2\r\n尾\r\n', ['头\r\n取值 3\r\n'], '头\r\n取值 2\r\n尾\r\n'],
  ];
  for (const [now, own, probes, expected] of cases) assert.equal(onlyReached(body(now), body(own), probes.map(body))['text/body']?.text, expected, JSON.stringify(now));
});

// 笨办法：元素分组，一组归一个控件或不归谁，控件只在自己那组原来占的位置之间换先后。
test('随机：一组元素最多归一个控件，拨过的那组照算出来的换，别的组先后照现在的', () => {
  let exact = 0;
  let loose = 0;
  for (let seed = 1; seed <= 3000; seed += 1) {
    const rand = random(seed);
    const shuffle = (list) => list.map((one) => [rand.next(), one]).sort((x, y) => x[0] - y[0]).map(([, one]) => one);
    const ids = Array.from({ length: 2 + rand.int(8) }, (_, i) => `e${i}`);
    const groupOf = new Map(ids.map((id) => [id, rand.pick(['a', 'b', 'none'])]));
    const now = shuffle(ids);
    const orders = new Map(); // 控件和取值 → 那组的先后
    const orderOf = (group, value) => {
      const key = `${group} ${value}`;
      if (!orders.has(key)) orders.set(key, shuffle(ids.filter((id) => groupOf.get(id) === group)));
      return orders.get(key);
    };
    const fill = (list, group, order) => {
      let at = 0;
      return list.map((id) => (groupOf.get(id) === group ? order[at++] : id));
    };
    const compute = (inputs) => ['a', 'b'].reduce((list, group) => fill(list, group, orderOf(group, inputs[group])), now);
    const touched = ['a', 'b'].filter(() => rand.next() < 0.5);
    const inputs = { a: rand.int(3), b: rand.int(3) };
    const own = compute(inputs);
    const probes = touched.map((group) => compute({ ...inputs, [group]: inputs[group] + 1 }));
    const got = onlyReached(board(now), board(own), probes.map(board))['board/meta']?.order ?? now;
    assert.deepEqual([...got].sort(), [...now].sort(), `种子 ${seed}：一个不多一个不少`);
    const before = (list, x, y) => list.indexOf(x) < list.indexOf(y);
    for (const x of ids) {
      for (const y of ids) {
        if (x >= y) continue;
        const mine = [x, y].map(groupOf.get, groupOf);
        const untouched = mine.every((group) => !touched.includes(group));
        if (untouched) assert.equal(before(got, x, y), before(now, x, y), `种子 ${seed}：没拨过的 ${x} ${y}`);
      }
    }
    // 没拨过的组没被人调过（现在就是它算出来的样子）时，整张单子一行一行对得上。
    const settled = ['a', 'b'].every((group) => touched.includes(group) || own.every((id, at) => groupOf.get(id) !== group || now[at] === id));
    // 拨过的那组两个两个的换（换个值就是整组反过来），结果才认得全。
    const pairs = touched.every((group) => ids.filter((id) => groupOf.get(id) === group).length <= 2);
    if (settled && pairs && probes.every((probe, k) => String(probe) !== String(own) || ids.filter((id) => groupOf.get(id) === touched[k]).length < 2)) {
      assert.deepEqual(got, touched.reduce((list, group) => fill(list, group, orderOf(group, inputs[group])), now), `种子 ${seed}`);
      exact += 1;
    } else loose += 1;
  }
  assert.ok(exact > 500, JSON.stringify({ exact, loose }));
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

test('两次采纳之间人改了别处：撤掉两次仍算撤掉了（文字里别的行、别的元素的先后）', () => {
  const spans = [
    { before: body('A=1\nB=1\n备注=早\n'), after: body('A=2\nB=1\n备注=早\n') },
    { before: body('A=2\nB=1\n备注=晚\n'), after: body('A=2\nB=2\n备注=晚\n') },
  ];
  assert.equal(reverted(spans, body('A=1\nB=1\n备注=晚\n')), true);
  assert.equal(reverted(spans, body('A=2\nB=1\n备注=晚\n')), false);
  const orders = [
    { before: board(['a', 'b', 'c', 'd']), after: board(['b', 'a', 'c', 'd']) },
    { before: board(['b', 'a', 'd', 'c']), after: board(['b', 'd', 'a', 'c']) },
  ];
  assert.equal(reverted(orders, board(['a', 'b', 'd', 'c'])), true);
  assert.equal(reverted(orders, board(['b', 'a', 'd', 'c'])), false);
});

// 笨办法：采纳只改它管的那些行（一对一对的元素），人只改别的；撤的时候改过的各处按概率放回头一次之前的。
test('随机：连着采纳几次、中间手改别处，文字和先后都全撤掉才算回去了', () => {
  const tallies = { yes: 0, no: 0 };
  for (let seed = 1; seed <= 600; seed += 1) {
    const rand = random(seed);
    const eol = rand.pick(['\n', '\r\n']);
    const end = rand.next() < 0.7 ? eol : '';
    const count = 2 + rand.int(5);
    const own = Array.from({ length: count }, () => rand.next() < 0.6); // 哪几行归采纳改，其余归人
    const value = Array(count).fill(0);
    const pairs = 1 + rand.int(4);
    const flippable = Array.from({ length: pairs }, () => rand.next() < 0.6);
    const turned = Array(pairs).fill(false);
    const make = () => ({
      'text/body': { text: value.map((n, i) => `${[...'甲乙丙丁戊己'][i].repeat(3)}：第 ${n} 版 🎈`).join(eol) + end },
      'board/meta': { order: turned.flatMap((flip, i) => (flip ? [`q${i}`, `p${i}`] : [`p${i}`, `q${i}`])) },
    });
    const hand = () => {
      for (let i = 0; i < count; i += 1) if (!own[i] && rand.next() < 0.5) value[i] += 10;
      for (let i = 0; i < pairs; i += 1) if (!flippable[i] && rand.next() < 0.5) turned[i] = !turned[i];
    };
    const adoptions = [];
    const first = new Map(); // 「种类 第几个」→ 头一次采纳改它之前的样子
    const last = new Map();
    for (let round = 0; round <= rand.int(3); round += 1) {
      const before = make();
      for (let i = 0; i < count; i += 1) {
        if (!own[i] || rand.next() < 0.5) continue;
        if (!first.has(`line ${i}`)) first.set(`line ${i}`, value[i]);
        value[i] += 1;
        last.set(`line ${i}`, value[i]);
      }
      for (let i = 0; i < pairs; i += 1) {
        if (!flippable[i] || rand.next() < 0.5) continue;
        if (!first.has(`pair ${i}`)) first.set(`pair ${i}`, turned[i]);
        turned[i] = !turned[i];
        last.set(`pair ${i}`, turned[i]);
      }
      adoptions.push({ before, after: make() });
      hand();
    }
    let all = [...first].some(([spot, was]) => last.get(spot) !== was);
    for (const [spot, was] of first) {
      const [kind, i] = spot.split(' ');
      const list = kind === 'line' ? value : turned;
      if (rand.next() < 0.85) list[i] = was;
      else all &&= list[i] === was;
    }
    assert.equal(reverted(adoptions, make()), all, `种子 ${seed}：${JSON.stringify({ adoptions, now: make() })}`);
    tallies[all ? 'yes' : 'no'] += 1;
  }
  assert.ok(tallies.yes > 100 && tallies.no > 100, JSON.stringify(tallies));
});

