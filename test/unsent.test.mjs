// 没交上的改动存在客户端的那一格里（plugin/view/host/unsent.mjs）：分条、原样带着别的条目、装不下时先保最近的、页面要走时先发再存。
// 白板一处处怎么比、怎么补（capabilities/unsent-board.mjs）的纯函数也在这里。接着真的缓冲层跑的在 view-db-write、markdown-sync。
import assert from 'node:assert/strict';
import test from 'node:test';
import { applied, compare, digest, marksOf, plan, settled } from '../plugin/view/host/capabilities/unsent-board.mjs';
import { showUnsent } from '../plugin/view/host/unsent-bar.mjs';
import { draftStorage } from '../plugin/view/host/shims.mjs';
import { SPACE, askLanded, fit, fitWords, watchLeaving } from '../plugin/view/host/unsent.mjs';
import { createJsonMergePatch } from '../vendor/open-artifacts/packages/live-store/src/json.ts';
import { slot } from './support/kept.mjs';
import { random } from './support/random.mjs';
import { editorSource } from './support/editor.mjs';
import { virtualClock } from './support/sync-world.mjs';

const step = (key, words, after = 0) => ({ key, after, write: { op: 'update', path: key, patch: { text: words } }, was: [] });
const body = (steps, last = 0) => ({ prefix: 'p-', last, steps });

const { localDrafts } = await editorSource()('editor-kit/src/collab/comments');

test('按会话和文件编号分条；存的时候原样带着载入时看到的别的条目；确认了只清自己的', () => {
  const client = slot();
  const one = client.page();
  one.unsent.opened('f', 's1');
  let mine = body([step('t', '甲')]);
  const draft = one.unsent.keep('f', 'text', () => mine);
  draft.changed();
  const two = client.page(); // 另一个会话，后载入的
  two.unsent.opened('f', 's2');
  assert.deepEqual(two.unsent.leftovers('f', 'text'), [], '别的会话的不拿来补交');
  two.unsent.keep('f', 'text', () => body([step('t', '乙')])).changed();
  assert.deepEqual(client.entries().map((entry) => [entry.session, entry.steps[0].write.patch.text]), [['s1', '甲'], ['s2', '乙']]);
  const three = client.page();
  three.unsent.opened('g', 's1');
  assert.deepEqual(three.unsent.leftovers('g', 'text'), [], '别的文件的也不拿');
  three.unsent.opened('f', 's1');
  assert.deepEqual(three.unsent.leftovers('f', 'board'), []);
  const [left] = three.unsent.leftovers('f', 'text');
  assert.equal(left.steps[0].write.patch.text, '甲');
  three.unsent.settle(left);
  assert.deepEqual(client.entries().map((entry) => entry.session), ['s2']);
  // 第一页还开着，它不知道别人存过什么：它清掉自己的，把格子整份盖过去。
  mine = null;
  draft.release();
  assert.equal(client.kept, null);
});

test('平时一改就存、最多隔 50 毫秒一次；没有改动就不碰那一格；页面要走时先让编辑器发、再马上存', async () => {
  const client = slot();
  const clock = virtualClock();
  let saves = 0;
  const { unsent, coda } = client.page({ clock });
  const real = coda.setState;
  coda.setState = (value) => { saves += 1; real(value); };
  unsent.opened('f', 's1');
  let steps = [];
  const draft = unsent.keep('f', 'text', () => body(steps));
  draft.changed();
  assert.equal(saves, 0);
  await clock.run(1000);
  steps = [step('t', '一')];
  draft.changed();
  assert.equal(saves, 1, '第一下马上存');
  for (const words of ['二', '三', '四']) {
    steps = [step('t', words)];
    draft.changed();
  }
  assert.equal(saves, 1);
  await clock.run(1100);
  assert.equal(saves, 2);
  assert.equal(client.entries()[0].steps[0].write.patch.text, '四');
  // 要走时：编辑器先把刚写的交出来，存下的才是最后的样子。
  const page = new EventTarget();
  page.addEventListener('openartifacts:leaving', () => { steps = [step('t', '五')]; });
  const handlers = {};
  watchLeaving({ on: (name, run) => { handlers[name] = run; } }, page, unsent);
  handlers.visibility(true);
  assert.equal(client.entries()[0].steps[0].write.patch.text, '四');
  handlers.visibility(false);
  assert.equal(client.entries()[0].steps[0].write.patch.text, '五', '宿主停下时客户端给的信号');
  page.addEventListener('openartifacts:leaving', () => { steps = [step('t', '六')]; });
  page.dispatchEvent(new Event('pagehide'));
  assert.equal(client.entries()[0].steps[0].write.patch.text, '六');
});

test('存不进去（没有桥、平台不收）不影响别的', () => {
  const client = slot();
  const { unsent, coda } = client.page();
  coda.setState = () => { throw new Error('不收'); };
  unsent.opened('f', 's1');
  unsent.keep('f', 'text', () => body([step('t', '一')])).changed();
  unsent.leave();
  client.kept = { unsent: [{ 乱: 1 }, null, 3] };
  const next = client.page().unsent;
  next.opened('f', 's1');
  assert.deepEqual(next.leftovers('f', 'text'), [], '看不懂的条目不要');
});

test('装不下：先保最近的，同一个文档的几步一起留、一起丢，丢了的记得下来', () => {
  const big = 'x'.repeat(SPACE);
  const old = { id: '旧', session: 's', path: 'a', kind: 'board', prefix: 'o-', last: 1, at: 1, steps: [step('elements/a', 'y'.repeat(SPACE / 2))] };
  const now = { id: '新', session: 's', path: 'b', kind: 'board', prefix: 'n-', last: 9, at: 2, steps: [step('elements/pic', '一', 7), step('elements/note', '小', 8), step('elements/pic', big, 8)] };
  const [first, second] = fit([old, now]);
  assert.equal(first.id, '旧');
  assert.equal(first.steps.length, 1);
  assert.deepEqual(second.steps.map(({ key }) => key), ['elements/note']);
  assert.deepEqual(second.lost, [{ key: 'elements/pic', after: 7 }]);
  // 两条都大：留新的。
  const both = fit([old, { ...now, steps: [step('elements/n', 'z'.repeat(SPACE / 2))] }]);
  assert.deepEqual(both.map(({ id, steps, lost }) => [id, steps.length, lost?.length ?? 0]), [['旧', 0, 1], ['新', 1, 0]]);
});

test('随机：装得下就原样；装不下时总数不超、每一处不是留着就是记成没保住', () => {
  for (let seed = 1; seed <= 400; seed += 1) {
    const { int } = random(seed);
    const entries = Array.from({ length: 1 + int(5) }, (_, n) => ({
      id: `e${n}`, session: 's', path: `p${int(3)}`, kind: 'board', prefix: 'p-', last: 9, at: int(1000),
      steps: Array.from({ length: 1 + int(6) }, (_, k) => step(`k${int(4)}`, 'x'.repeat(int(300)), k)),
    }));
    const space = 200 + int(2500);
    const kept = fit(entries, space);
    assert.ok(JSON.stringify({ unsent: kept }).length <= space, `种子 ${seed}`);
    if (JSON.stringify({ unsent: entries }).length + entries.length + 2 <= space) assert.deepEqual(kept, entries, `种子 ${seed}`);
    for (const entry of kept) {
      const whole = entries.find(({ id }) => id === entry.id);
      const lost = new Set((entry.lost ?? []).map(({ key }) => key));
      for (const key of new Set(whole.steps.map((one) => one.key))) {
        const [was, now] = [whole, entry].map((one) => one.steps.filter((each) => each.key === key));
        assert.deepEqual(now, lost.has(key) ? [] : was, `种子 ${seed}`);
      }
    }
  }
});

test('一处改动和现在比：还是改之前的样子才写，已经是改之后的样子不用写，都不是就不碰；键的先后不算', () => {
  const base = { type: 'shape', x: 1, text: '原', style: { a: 1, b: 2 } };
  const update = { op: 'update', path: 'elements/a', patch: { text: '新', style: { b: 3 }, w: 5, x: null } };
  const change = { write: update, was: marksOf(update, base) };
  assert.equal(compare(change, { style: { b: 2, a: 1 }, text: '原', x: 1, type: 'shape' }), 'write');
  assert.equal(compare(change, { ...base, type: '别的' }), 'write', '别的字段变了不碍事');
  assert.equal(compare(change, { ...base, text: '别人写的' }), 'clash');
  assert.equal(compare(change, { ...base, w: 9 }), 'clash');
  assert.equal(compare(change, applied(update, base)), 'done');
  assert.equal(compare(change, { ...base, text: '新' }), 'write', '一半已经是了');
  assert.equal(compare(change, undefined), 'clash');
  const made = { write: { op: 'set', path: 'elements/n', data: { text: '新的' } }, was: marksOf({ op: 'set' }, undefined) };
  assert.equal(compare(made, undefined), 'write');
  assert.equal(compare(made, { text: '新的' }), 'done');
  assert.equal(compare(made, { text: '别的' }), 'clash');
  const gone = { write: { op: 'delete', path: 'elements/a' }, was: marksOf({ op: 'delete' }, base) };
  assert.equal(compare(gone, base), 'write');
  assert.equal(compare(gone, undefined), 'done');
  assert.equal(compare(gone, { ...base, text: '别人刚改的' }), 'clash');
  assert.notEqual(digest('ab'), digest('ba'));
  assert.equal(digest(undefined), null);
});

/** 编辑器那边给的规整（whiteboard-core 的 settleWrite）：改之前、改之后都照 `tidy` 的样子。 */
const settleBy = (tidy) => (write, base) => {
  const [before, after] = [base, applied(write, base)].map((data) => data && tidy(data));
  if (write.op === 'delete') return { write, base: before };
  return { write: write.op === 'set' ? { ...write, data: after } : { ...write, patch: createJsonMergePatch(before, after) ?? {} }, base: before };
};
/** 一处改动照 db.mjs 存底时那样记。 */
const kept = (key, after, write, base, tidy) => ({ key, after, ...settled({ write, base, settle: tidy && settleBy(tidy) }) });

test('前一笔写进去了、没等到回答：写出时规整过的不算对不上；别处被助手改过、页面没听说的，字段照改，整个换、删除就留着', () => {
  const key = 'elements/a';
  const was = { text: '原来的', color: 'red', size: '默认', box: { w: 1, h: 1 } };
  const tidy = (data) => ({ size: '默认', ...data, ...(data.color === undefined ? {} : { color: data.color.trim() }) });
  const update = (patch) => ({ op: 'update', path: key, patch });
  const set = { op: 'set', path: key, data: { text: '人写的' } };
  const gone = { op: 'delete', path: key };
  // 头一笔写进去了；第二笔留着底。`others`：头一笔落地之前助手改的，页面没听说。
  const run = (first, second, others = {}) => {
    const entry = { steps: [kept(key, 0, first, was, tidy), kept(key, 1, second, applied(first, was), tidy)] };
    const result = plan(entry, { documents: [{ path: key, sha256: 'now', data: tidy(applied(first, { ...was, ...others })) }] }, (step) => (step.after === 0 ? {} : null));
    return result.writes.length === 1 ? '写' : result.clashed.length === 1 ? '留' : '没有';
  };
  const color = update({ color: 'yellow ' });
  const theirs = { text: '助手改的' };
  assert.equal(run(color, update({ color: 'blue' }), theirs), '写', '同一处接着写');
  assert.equal(run(color, update({ text: '人写的' }), theirs), '留');
  assert.equal(run(color, update({ color: 'blue', text: '人写的' }), theirs), '留', '有一处没听说过就都留着');
  assert.equal(run(color, update({ color: 'yellow' })), '没有', '规整完已经是这样');
  for (const second of [set, gone]) {
    assert.equal(run(color, second, theirs), '留', `${second.op}：别处被助手改过`);
    assert.equal(run(color, second), '写', `${second.op}：没人改过，只是写出时规整了`);
  }
  assert.equal(run(update({ box: { w: 2 } }), update({ box: { w: 3 } }), { box: { w: 1, h: 9 } }), '写');
  assert.equal(run(update({ box: { w: 2 } }), update({ box: { h: 3 } }), { box: { w: 1, h: 9 } }), '留', '里面一层也分开算');
  for (const second of [update({ text: '又写的' }), { ...set, data: { text: '换掉' } }, gone]) assert.equal(run({ op: 'set', path: key, data: { text: '新建的' } }, second), '写', '头一笔是整份的');
});

test('原来没有的那一层里各涂各的格子：旁边那格不相干，同一格助手涂过就不盖；头一笔写成了、没等到回答，接着涂、接着删都照做', () => {
  const key = 'elements/t';
  const paint = (cells) => ({ op: 'update', path: key, patch: { fills: { r2: cells } } });
  const table = { type: 'table' };
  const run = (steps, fills, landed = () => null) => plan({ steps }, { documents: [{ path: key, sha256: 'now', data: { type: 'table', ...(fills ? { fills } : {}) } }] }, landed);
  const one = [kept(key, 0, paint({ c1: 'pink' }), table)];
  assert.deepEqual(applied(run(one, { r2: { c2: 'green' } }).writes[0], { type: 'table', fills: { r2: { c2: 'green' } } }).fills, { r2: { c1: 'pink', c2: 'green' } });
  assert.equal(run(one, { r2: { c1: 'green' } }).clashed.length, 1);
  const two = [...one, kept(key, 1, paint({ c1: 'pink', c2: 'blue' }), applied(one[0].write, table))];
  const first = (step) => (step.after === 0 ? {} : null);
  assert.equal(run(two, { r2: { c1: 'pink', c2: 'green' } }, first).clashed.length, 1);
  assert.equal(run(two, { r2: { c1: 'pink' } }, first).writes.length, 1);
  // 头一笔写进去了、没等到回答：它原样再交，之后的接着涂、接着删是另一笔。
  for (const write of [paint({ c1: 'blue' }), { op: 'delete', path: key }]) {
    const next = [...one, kept(key, 1, write, applied(one[0].write, table))];
    assert.equal(run(next, { r2: { c1: 'pink' } }, first).writes.length, 1, write.op);
    assert.equal(run(next, { r2: { c1: 'green' } }, first).clashed.length, 1, `${write.op}：别人改过的不盖`);
  }
});

test('格式要的话（dropUndone），改了又改回原样，一步都没写进去：别处后来改过也没有要补的，不说对不上；写进去过一步、改的不是同一处，照旧', () => {
  const key = 'elements/a';
  const was = { text: '甲', color: 'red' };
  const update = (patch) => ({ op: 'update', path: key, patch });
  const run = (writes, now, landed = () => null, from = was, how = { dropUndone: true }) => {
    let base = from ?? undefined;
    const steps = writes.map((write, after) => {
      const step = kept(key, after, write, base);
      base = applied(write, base);
      return step;
    });
    const { writes: out, clashed } = plan({ steps }, { documents: now ? [{ path: key, sha256: 'now', data: now }] : [] }, landed, how);
    return [out.map((write) => applied(write, now)), Math.min(clashed.length, 1)];
  };
  const first = (step) => (step.after === 0 ? {} : null);
  const back = [update({ text: '乙' }), update({ text: '甲' })];
  assert.deepEqual(run(back, { ...was, text: '丙' }), [[], 0]);
  assert.equal(run(back, { ...was, text: '丙' }, undefined, undefined, {})[1], 1, '没要的（白板）照样说');
  assert.deepEqual(run(back, was), [[], 0], '没人动过也不写两遍');
  assert.deepEqual(run(back, { ...was, text: '乙' }, first), [[was], 0], '头一步写进去了：撤回的那一步要补');
  assert.equal(run(back, { ...was, text: '丙' }, first)[1], 1, '头一步写进去了又被改过：照旧说');
  assert.equal(run([update({ text: '乙' }), update({ text: '丁' })], { ...was, text: '丙' })[1], 1, '没回到原样');
  assert.equal(run([update({ text: '乙' }), update({ color: 'blue' }), update({ text: '甲' })], { ...was, text: '丙' })[1], 1, '还动了别处');
  assert.deepEqual(run([{ op: 'set', path: key, data: was }, { op: 'delete', path: key }], { text: '别人建的' }, undefined, null), [[], 0], '新建又删掉');
});

// 一个会规整的小模块：标签去掉首尾空格，坐标有上限，新建的补一个默认字段，删掉的行连涂色一起去掉。
// 人写、助手写、别处有人写随便排；写的几批依次落地，落地了的不一定等到回答；随时断开。
test('随机：补交不盖掉页面没听说过的改动；说对不上的，一定有一处要写的被别人改过；没说的，一笔不少都写上', () => {
  const key = 'elements/a';
  const seen = { plain: 0, apart: 0, clashed: 0, tidied: 0 };
  const has = (value) => typeof value === 'object' && value !== null && Object.keys(value).length > 0;
  const tidy = (data) => {
    const { label, x, fills = {}, rows, ...rest } = data;
    const left = Object.fromEntries(Object.entries(fills).filter(([row]) => rows[row] !== undefined));
    return { size: '默认', ...rest, rows, ...(label === undefined ? {} : { label: label.trim() }), ...(x === undefined ? {} : { x: Math.min(x, 100) }), ...(Object.keys(left).length > 0 ? { fills: left } : {}) };
  };
  const tidyOrNot = (data) => data && tidy(data);
  const spots = {
    label: (n) => ({ label: `字${n} ` }), x: (n) => ({ x: n % 3 === 0 ? 900 + n : n / 100 }), color: (n) => ({ color: `漆${n}` }),
    one: (n) => ({ fills: { r: { a: `色${n}` } } }), two: (n) => ({ fills: { r: { b: `色${n}` } } }), wipe: () => ({ fills: null }), row: () => ({ rows: { r: null } }), back: (n) => ({ rows: { r: { a: `格${n}` } } }),
  };
  /** 最里面一层的每一处 → 值。 */
  const flat = (data, at = []) => Object.entries(data ?? {}).flatMap(([name, value]) => (has(value) ? flat(value, [...at, name]) : [[JSON.stringify([...at, name]), JSON.stringify(value)]]));
  const differs = (one, two) => {
    const [a, b] = [one, two].map((data) => new Map(flat(data)));
    return [...new Set([...a.keys(), ...b.keys()])].filter((spot) => a.get(spot) !== b.get(spot));
  };
  const within = (outer, inner) => JSON.parse(outer).every((part, at) => JSON.parse(inner)[at] === part);
  for (let seed = 1; seed <= 6000; seed += 1) {
    const { int, pick } = random(seed);
    let n = 0;
    const edit = () => ({ op: 'update', path: key, patch: spots[pick(Object.keys(spots))]((n += 1)) });
    const fresh = () => ({ rows: { r: {}, s: {} }, ...spots.label((n += 1)), ...spots.x(n) });
    let module = tidy({ label: '原', rows: { r: { a: '甲' }, s: {} }, ...(int(2) === 0 ? { fills: { r: { a: '底' } } } : {}) });
    let heard = module; // 页面听说的最近一份
    let steps = []; // 人的每一笔：{ write（页面上的原样）, after }
    let landed = 0; // 前几笔写进去了
    let count = 0; // 发到第几批
    const arrived = new Set(); // 写进去了的批
    const push = (write) => steps.push({ write, after: count++ });
    const page = (first = steps.length) => steps.slice(0, first).reduce((data, { write }) => applied(write, data), heard);
    for (let acts = 3 + int(8); acts > 0; acts -= 1) {
      const what = int(7);
      if (what < 3) {
        push(page() === undefined || int(8) === 0 ? { op: 'set', path: key, data: fresh() } : int(5) === 0 ? { op: 'delete', path: key } : edit());
      } else if (what < 5) {
        const step = steps[landed];
        if (!step || (step.write.op === 'update' && module === undefined)) continue;
        const next = applied(step.write, module);
        module = next && tidy(next);
        landed += 1;
        arrived.add(step.after + 1);
      } else if (what === 5) {
        module = module === undefined ? (int(2) === 0 ? tidy(fresh()) : undefined) : int(6) === 0 ? undefined : tidy(applied(edit(), module)); // 删掉的也会被人恢复回来
      } else if (module && int(2) === 0) {
        heard = module; // 听说了现在的样子：底稿换成它，没确认的还盖在上面
      }
    }
    if (steps.length === landed) continue;
    const which = `种子 ${seed}`;
    // 写进去的那几笔之后，页面以为文件里是这样。
    const believed = tidyOrNot(page(landed));
    const strange = module && believed ? differs(module, believed) : module || believed ? ['[]'] : []; // 页面没听说过、现在还在的不同
    // 存底：照 db.mjs 的 kept。
    const entry = steps.map(({ write, after }, i) => kept(key, after, write, page(i), tidy));
    // 还没写进去的几笔各要写什么（规整完什么都没变的没有）。
    const rest = entry.slice(landed).map(({ write, was }) => (was.length > 0 ? write : null));
    const { writes, clashed } = plan({ steps: entry.filter(({ was }) => was.length > 0) }, { documents: module ? [{ path: key, sha256: 'now', data: module }] : [] }, ({ after }) => ([...arrived].some((number) => number > after) ? {} : null));
    const after = writes.reduce((data, write) => applied(write, data), module);
    if (steps.some(({ write }, i) => i >= landed && digest(write.patch ?? write.data) !== digest(entry[i].write.patch ?? entry[i].write.data))) seen.tidied += 1;
    if (clashed.length > 0) {
      assert.deepEqual(after, module, `${which}：说了对不上就一处都不写`);
      const touched = rest.flatMap((write) => (write?.op === 'update' ? flat(write.patch).map(([spot]) => spot) : write ? ['[]'] : []));
      assert.ok(strange.some((one) => touched.some((spot) => within(spot, one) || within(one, spot))), `${which}：没人动过要写的那几处，却说对不上`);
      seen.clashed += 1;
      continue;
    }
    // 没说对不上：几笔都写上了，页面没听说过的一处都没被盖掉。
    const want = rest.reduce((data, write) => (write ? applied(write, data) : data), module);
    assert.deepEqual(after, want, which);
    const at = (data, spot) => digest(JSON.parse(spot).reduce((value, part) => value?.[part], data));
    if (strange.length === 0) assert.deepEqual(tidyOrNot(after), tidyOrNot(page()), `${which}：没人动过，和人最后留下的一样`);
    // 跟着一笔笔走：页面没听说过的那一处，在两边变得一样之前不许变；一样之后人再改，就是看着改的。
    const theirs = new Map([['[]', digest(module)], ...flat(module)]); // `[]` 是整份
    const still = (data, spot) => {
      const now = new Map([['[]', digest(data)], ...flat(data)]);
      return now.get(spot) === theirs.get(spot) || (theirs.get(spot) === '{}' && [...now.keys()].some((one) => within(spot, one))); // 空的一层里加了东西，那一层还在
    };
    let now = module;
    const open = new Set(strange);
    rest.forEach((write, i) => {
      if (write) now = applied(write, now);
      const view = page(landed + i + 1);
      for (const spot of open) {
        assert.ok(still(now, spot), `${which}：盖掉了页面没听说过的 ${spot}`);
        if (at(now, spot) === at(tidyOrNot(view), spot)) open.delete(spot);
      }
    });
    seen[strange.length === 0 ? 'plain' : 'apart'] += 1;
  }
  assert.ok(Object.values(seen).every((count) => count > 300), JSON.stringify(seen));
});

test('补上了在名字旁说一句、几秒就收；外壳自己有话时让给它；界面没好之前的话留到好了再说', async () => {
  const { unsent } = slot().page();
  const { unsent: fresh } = { unsent };
  let facts = { name: '甲', path: 'a.md' };
  const file = { watchers: new Set(), get: () => facts, subscribe: (one) => { file.watchers.add(one); return () => file.watchers.delete(one); } };
  const wrapped = showUnsent({ id: 'f', file, unsent: fresh, flashMs: 20, page: null });
  assert.equal(wrapped.get(), facts, '平时就是外壳给的那份');
  fresh.tell({ id: 'f', restored: 1, lost: 0, stuck: null });
  fresh.tell({ id: '别的', restored: 0, lost: 3, stuck: null });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(wrapped.get().problem.text, '刚写的补上了', '外框还没画出来，不数时间');
  const seen = [];
  const stop = wrapped.subscribe((next) => seen.push(next.problem?.text));
  assert.equal(wrapped.get(), wrapped.get());
  facts = { ...facts, problem: { text: '没写进文件' } };
  assert.equal(wrapped.get().problem.text, '没写进文件');
  facts = { name: '甲', path: 'a.md' };
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(seen, [undefined]);
  stop();
  assert.equal(file.watchers.size, 0);
});

/** 只有那一条用得到的几样 DOM。每个元素的下沿由 `bottoms` 给。 */
function smallPage() {
  const style = new Map();
  const sizes = [];
  const marks = new Set();
  let frames = [];
  const make = (tag) => ({
    tag, children: [], dataset: {}, listeners: {}, hidden: false, bottom: 0,
    append(...more) { for (const one of more) { one.parent = this; this.children.push(one); } },
    after(one) { one.parent = this.parent; this.parent.children.splice(this.parent.children.indexOf(this) + 1, 0, one); },
    remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); },
    addEventListener(name, run) { this.listeners[name] = run; },
    getBoundingClientRect() { return { bottom: this.bottom }; },
  });
  const bars = make('div'), gone = make('div'), leave = make('div');
  bars.append(gone, leave);
  class ResizeObserver {
    constructor(run) { this.run = run; this.seen = new Set(); sizes.push(this); }
    observe(one) { this.seen.add(one); }
    unobserve(one) { this.seen.delete(one); }
    disconnect() { this.seen.clear(); }
  }
  return {
    bars, gone, leave, style, marks,
    resized: (one) => sizes.filter((size) => size.seen.has(one)).forEach((size) => size.run()),
    painted: () => { const due = frames; frames = []; for (const run of due) run(); },
    page: { createElement: make, getElementById: (id) => ({ 'ca-gone': gone, 'ca-bars': bars })[id], defaultView: { ResizeObserver, requestAnimationFrame: (run) => frames.push(run), cancelAnimationFrame: (n) => { frames[n - 1] = () => {}; } }, documentElement: { toggleAttribute: (name, on) => (on ? marks.add(name) : marks.delete(name)), style: { setProperty: (name, value) => style.set(name, value), removeProperty: (name) => style.delete(name) } } },
  };
}

test('对不上的那一条：内容让到它下面，「不要了」就收回去；换到别的文件时撤掉，那份底还在', () => {
  const { unsent } = slot().page();
  const settled = [];
  const listening = { ...unsent, settle: (entry) => settled.push(entry.id) };
  const { bars, gone, leave, style, resized, painted, page } = smallPage();
  const file = { get: () => ({}), subscribe: () => () => {} };
  const stuck = (id) => ({ id: 'f', restored: 0, lost: 0, stuck: { id, stuck: { count: 1, words: ['我写的'], why: null } } });

  const first = new AbortController();
  showUnsent({ id: 'f', file, unsent: listening, page, signal: first.signal });
  unsent.tell(stuck('甲'));
  const [, bar] = bars.children;
  assert.deepEqual(bars.children, [gone, bar, leave], '挨着「连不上…了」，在一会儿就收的那几条上面');
  bar.bottom = 86.4;
  resized(bar);
  assert.equal(style.get('--ca-unsent-bottom'), '0px', '听见变高的那一下里不改，浏览器会报错');
  painted();
  assert.equal(style.get('--ca-unsent-bottom'), '86px');
  bar.bottom = 120;
  resized(gone);
  painted();
  assert.equal(style.get('--ca-unsent-bottom'), '120px', '上面那条变高，它跟着挪了');
  bar.children.find((one) => one.dataset.action === 'drop').listeners.click();
  assert.deepEqual(settled, ['甲']);
  assert.deepEqual(bars.children, [gone, leave]);
  assert.equal(style.get('--ca-unsent-bottom'), '0px');

  unsent.tell(stuck('乙'));
  assert.equal(bars.children.length, 3);
  resized(gone);
  first.abort();
  painted();
  assert.deepEqual(bars.children, [gone, leave], '换走以后不挂在别的文件上');
  assert.equal(style.has('--ca-unsent-bottom'), false);
  assert.deepEqual(settled, ['甲'], '没点「不要了」，底还留着');
});

test('那一句：要紧的放在最前面；补上了不用出错的颜色，没保住、外壳自己出错时照用；收了、换走了都不留记号', async () => {
  const { unsent } = slot().page();
  const { page, marks } = smallPage();
  let facts = {};
  let changed = () => {};
  const file = { get: () => facts, subscribe: (one) => { changed = one; return () => {}; } };
  const opened = new AbortController();
  const wrapped = showUnsent({ id: 'f', file, unsent, page, flashMs: 20, signal: opened.signal });
  wrapped.subscribe(() => {});
  const told = (restored, lost) => { unsent.tell({ id: 'f', restored, lost, stuck: null }); return wrapped.get().problem.text; };

  assert.equal(told(2, 0), '刚写的补上了');
  assert.ok(marks.has('data-ca-restored'));
  facts = { problem: { text: '没写进文件' } };
  changed();
  assert.equal(marks.size, 0, '外壳自己出错：照用出错的颜色');
  facts = {};
  changed();
  assert.ok(marks.has('data-ca-restored'));
  assert.equal(told(0, 3), '3 处没保住：改动太大');
  assert.equal(marks.size, 0);
  assert.equal(told(1, 3), '3 处没保住：改动太大；别的补上了');
  assert.equal(marks.size, 0);
  told(1, 0);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(marks.size, 0, '几秒后收了');
  told(1, 0);
  opened.abort();
  assert.equal(marks.size, 0, '换走了');
});

test('存一次要几毫秒的长文档：不在按键那一下里存，隔开到只占五十分之一的时间；要走时照样马上存', async () => {
  const client = slot();
  const clock = virtualClock();
  let ticks = 0;
  let saves = 0;
  const { unsent, coda } = client.page({ clock, tick: () => ticks });
  const real = coda.setState;
  coda.setState = (value) => { saves += 1; real(value); };
  unsent.opened('f', 's1');
  let words = '零';
  const draft = unsent.keep('f', 'text', () => {
    ticks += 4;
    return body([step('t', words)]);
  });
  const typed = (next) => { words = next; draft.changed(); };
  await clock.run(1000);
  typed('一');
  assert.equal(saves, 1);
  await clock.run(1100);
  typed('二');
  assert.equal(saves, 1);
  await clock.run(1199);
  assert.equal(saves, 1);
  await clock.run(1200);
  assert.equal(saves, 2, '隔了 4 × 50 毫秒');
  await clock.run(5000);
  typed('三');
  assert.equal(saves, 2, '隔得够久了也不在按键里存');
  await clock.run(5050);
  assert.equal(saves, 3);
  typed('四');
  unsent.leave();
  assert.equal(client.entries()[0].steps[0].write.patch.text, '四');
});

test('几个会话共用的一格：自己没有新东西的那一页先收、后收，都不把别的会话刚存下的字盖掉；自己有没存的照样存', () => {
  const page = (client, session) => {
    const { unsent } = client.page();
    unsent.opened('f', session);
    let steps = [];
    const draft = unsent.keep('f', 'text', () => body(steps));
    return { unsent, draft, write: (words) => { steps = [step('t', words)]; draft.changed(); }, land: () => { steps = []; draft.changed(); } };
  };
  const words = (client) => client.entries().map((one) => one.steps[0].write.patch.text);
  for (const order of ['先收', '后收']) for (const how of ['leave', 'release', '两样']) {
    const client = slot();
    page(client, 's0').write('早先留下的');
    const idle = page(client, 's1'); // 载入时看得到早先那一条
    const busy = page(client, 's2');
    const leave = () => {
      if (how !== 'leave') idle.draft.release();
      if (how !== 'release') idle.unsent.leave();
    };
    if (order === '先收') leave();
    busy.write('乙写的');
    busy.unsent.leave();
    if (order === '后收') leave();
    assert.deepEqual(words(client), ['早先留下的', '乙写的'], `${order} ${how}`);
  }
  // 写过、都交上了，格子里早没有它了：收的时候也没有新东西。
  const client = slot();
  const done = page(client, 's1');
  done.write('交上了的');
  done.land();
  done.unsent.leave();
  page(client, 's2').write('乙写的');
  done.draft.release();
  done.unsent.leave();
  assert.deepEqual(words(client), ['乙写的']);
  // 自己有没存的：排着的、没人来说一声的，都当场存。
  const own = page(slot(), 's1');
  own.write('一');
  own.write('二');
  own.unsent.leave();
  assert.deepEqual(own.unsent.strays('s1'), []);
  const late = slot();
  const { unsent } = late.page();
  unsent.opened('f', 's1');
  let steps = [];
  unsent.keep('f', 'text', () => body(steps));
  steps = [step('t', '没来得及说')];
  unsent.leave();
  assert.deepEqual(words(late), ['没来得及说']);
  // 上回没存进去的，走的时候再试一次。
  const full = slot();
  const held = full.page();
  const real = held.coda.setState;
  held.coda.setState = () => { throw new Error('一时存不了'); };
  held.unsent.words.write('ca-drafts:["s1","f"]', '一句');
  held.coda.setState = real;
  held.unsent.leave();
  assert.equal(full.kept.words[0].text, '一句');
});

// ---- 没发出去的话：写到一半的批注、「想怎么调」，和没交上的改动存在同一格 ----

/** 新载入一页，按编辑器的写法存取草稿（localDrafts 经 localStorage）。 */
const reload = (client, options) => {
  const page = client.page(options);
  const storage = draftStorage(page.unsent.words);
  const use = (run) => {
    const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
    try {
      return run();
    } finally {
      if (before) Object.defineProperty(globalThis, 'localStorage', before);
      else delete globalThis.localStorage;
    }
  };
  return {
    ...page, storage,
    read: (scope) => use(() => localDrafts(scope).read()),
    write: (scope, text) => { use(() => localDrafts(scope).write(text)); page.unsent.leave(); },
  };
};

test('没发出去的话：重新载入还在，按会话和文件分开；清空、发出去以后不再冒出来；别的键只活在这一页', () => {
  const client = slot();
  const [comments, tune, other] = ['["s1","f"]', 'tune:["s1","f"]', '["s1","g"]'];
  const one = reload(client);
  one.write(comments, '{"drafts":[{"anchor":"a","text":"写到一半"}]}');
  one.write(tune, '疏一点');
  one.storage.setItem('coda-artifacts-markdown-hide-marks', '1');
  one.unsent.opened('f', 's1');
  one.unsent.keep('f', 'text', () => body([step('t', '没交上的')])).changed();
  one.unsent.leave();
  const two = reload(client);
  assert.equal(two.read(comments), '{"drafts":[{"anchor":"a","text":"写到一半"}]}');
  assert.equal(two.read(tune), '疏一点');
  assert.equal(two.read(other), null, '别的文件的看不到');
  assert.equal(two.storage.getItem('coda-artifacts-markdown-hide-marks'), null);
  assert.equal(client.entries()[0].steps[0].write.patch.text, '没交上的', '两样互不挤掉');
  two.write(tune, null);
  assert.equal(reload(client).read(tune), null);
  assert.equal(reload(client).read(comments), '{"drafts":[{"anchor":"a","text":"写到一半"}]}');
  two.storage.clear();
  two.unsent.leave();
  assert.equal(reload(client).read(comments), null);
  assert.equal(client.kept.words, undefined);
});

test('草稿只有一份：上一页留下的载入时读得到，不要了就到处都没了；再写一句照样存；列名字、数个数、清空都对得上', () => {
  for (const kind of ['', 'tune:', 'tune-number:']) {
    const client = slot();
    const [mine, other] = [`${kind}["s1","b"]`, `${kind}["s1","c"]`];
    const before = reload(client);
    before.write(mine, '写到一半');
    before.write(other, '别的文件的');
    const now = reload(client);
    now.storage.setItem('coda-artifacts-markdown-hide-marks', '1');
    const names = () => Array.from({ length: now.storage.length }, (_, n) => now.storage.key(n)).sort();
    assert.deepEqual([now.read(mine), names(), now.storage.key(3)], ['写到一半', [`ca-drafts:${mine}`, `ca-drafts:${other}`, 'coda-artifacts-markdown-hide-marks'], null]);
    now.unsent.forsake('s1', 'b');
    assert.deepEqual([now.read(mine), now.read(other), names().length], [null, '别的文件的', 2]);
    assert.deepEqual(client.kept.words.map(({ text }) => text), ['别的文件的']);
    now.write(mine, '又写一句');
    assert.deepEqual([now.read(mine), reload(client).read(mine), names().length], ['又写一句', '又写一句', 3]);
    now.storage.removeItem(`ca-drafts:${mine}`);
    assert.equal(now.read(mine), null);
    now.storage.clear();
    now.unsent.leave();
    assert.deepEqual([now.storage.length, client.kept], [0, null]);
  }
});

test('装不下：先舍话，没交上的改动都在；地方腾出来话又存上；一条太长就留它最后存得下的那一份', () => {
  const client = slot();
  const page = reload(client);
  page.write('a', '短的一句');
  page.write('b', '后写的一句');
  page.unsent.opened('f', 's1');
  let steps = [step('t', 'x'.repeat(SPACE - 300))];
  const draft = page.unsent.keep('f', 'text', () => body(steps));
  draft.changed();
  page.unsent.leave();
  assert.equal(client.entries()[0].steps.length, 1, '改动留着');
  assert.deepEqual((client.kept.words ?? []).map(({ text }) => text), ['后写的一句'], '剩下的地方先留新的');
  steps = [];
  draft.changed();
  page.unsent.leave();
  assert.deepEqual(client.kept.words.map(({ text }) => text), ['短的一句', '后写的一句']);
  page.write('a', '短的一句'.repeat(SPACE));
  assert.equal(page.read('a').length, 4 * SPACE, '这一页里是全的');
  assert.equal(reload(client).read('a'), '短的一句', '不截半句');
  page.write('a', '改短了');
  assert.equal(reload(client).read('a'), '改短了');
});

test('随机：几页先后写、删、重新载入，存得下时和一张普通的表一样；装不下时留下的都是真写过的整句，改动一处不少', () => {
  for (let seed = 1; seed <= 80; seed += 1) {
    const { int } = random(seed);
    const small = seed % 2 === 0;
    const client = slot();
    const truth = new Map();
    const wrote = new Map();
    let page = reload(client);
    for (let i = 0; i < 40; i += 1) {
      const key = `k${int(4)}`;
      if (int(6) === 0) page = reload(client);
      else {
        const text = int(4) === 0 ? null : `${i}`.repeat(small ? 1 + int(9) : 1 + int(60_000));
        page.write(key, text);
        if (text === null) truth.delete(key);
        else truth.set(key, text);
        if (text !== null) wrote.set(key, (wrote.get(key) ?? new Set()).add(text));
      }
      const kept = reload(client);
      for (let n = 0; n < 4; n += 1) {
        const got = kept.read(`k${n}`);
        if (small) assert.equal(got, truth.get(`k${n}`) ?? null, `种子 ${seed} 第 ${i} 步`);
        else assert.ok(got === null || wrote.get(`k${n}`).has(got), `种子 ${seed} 第 ${i} 步：存了没写过的`);
        if (!truth.has(`k${n}`)) assert.equal(got, null, `种子 ${seed} 第 ${i} 步：删掉的又冒出来`);
      }
    }
  }
  // 挑哪几条：和一条条试的笨办法比。
  for (let seed = 1; seed <= 300; seed += 1) {
    const { int } = random(seed);
    const words = Array.from({ length: int(7) }, (_, n) => ({ key: `k${n}`, text: 'x'.repeat(int(80)), at: n * 7 % 5 + n / 10, ...(int(2) ? { kept: { text: 'y'.repeat(int(20)), at: 0 } } : {}) }));
    const room = int(400);
    let left = room;
    const want = new Map();
    for (const one of [...words].reverse().sort((a, b) => b.at - a.at)) {
      for (const [text, at] of [[one.text, one.at], one.kept && [one.kept.text, one.kept.at]].filter(Boolean)) {
        const cost = JSON.stringify({ key: one.key, text, at }).length + 1;
        if (cost > left) continue;
        left -= cost;
        want.set(one.key, { key: one.key, text, at });
        break;
      }
    }
    assert.deepEqual(fitWords(words, room), words.flatMap(({ key }) => want.get(key) ?? []), `种子 ${seed}`);
  }
});

test('随机：留底、放弃、放一边、交底、换到哪一份、重新载入随便排，格子里的和笨办法算的一样', () => {
  const seen = { gone: 0, stayed: 0 };
  for (let seed = 1; seed <= 2000; seed += 1) {
    const { int, pick } = random(seed);
    const client = slot();
    let { unsent } = client.page();
    const records = []; // 笨办法：每份底记着哪个文件、现在的字、这一页还拿没拿着、放没放弃、放一边了没有、清了没有
    const trail = [];
    let words = 0;
    for (let n = 0; n < 40; n += 1) {
      const file = pick(['a', 'b', 'c']);
      const held = records.filter((one) => one.held);
      const kind = int(8);
      if (kind === 0 && records.length < 8) {
        const one = { file, words: null, held: true, dropped: false, aside: false, gone: false };
        unsent.opened(file, 's');
        one.draft = unsent.keep(file, 'text', () => (one.words === null ? null : body([step('t', one.words)])));
        records.push(one);
        trail.push(`留 ${file}`);
      } else if (kind <= 2 && held.length) {
        const one = pick(held);
        one.words = kind === 1 ? `w${(words += 1)}` : null;
        one.draft.changed();
        trail.push(`${one.file} 的字 ${one.words}`);
      } else if (kind === 3 && held.length) {
        const one = pick(held);
        one.draft.release();
        one.held = false;
        trail.push(`交底 ${one.file}`);
      } else if (kind === 4) {
        const aside = int(3) > 0;
        unsent.discard(file, { aside });
        for (const one of held.filter((each) => each.file === file && !each.dropped)) Object.assign(one, { dropped: true, aside, gone: !aside });
        trail.push(`${aside ? '放一边' : '放弃'} ${file}`);
      } else if (kind === 5) {
        unsent.opened(file, 's');
        unsent.arrived(file);
        for (const one of records.filter((each) => each.aside)) {
          one.aside = false;
          if (one.file !== file && !one.gone) {
            one.gone = true;
            seen.gone += 1;
          } else if (one.file === file && one.words !== null) seen.stayed += 1;
        }
        trail.push(`换到 ${file}`);
      } else if (kind === 6 && int(4) === 0) {
        unsent.leave();
        ({ unsent } = client.page()); // 页面换了：记号没了，存下的都当平常的底
        for (const one of records) Object.assign(one, { held: false, aside: false });
        trail.push('重新载入');
      }
      unsent.leave();
      assert.deepEqual(client.entries().map((entry) => entry.steps[0].write.patch.text).sort(),
        records.filter((one) => !one.gone && one.words !== null).map((one) => one.words).sort(), `种子 ${seed}：${trail.join('；')}`);
    }
  }
  assert.ok(seen.gone > 100 && seen.stayed > 50, `清掉 ${seen.gone} 份，留下 ${seen.stayed} 份`);
});

test('格子里别的文件的字：没交上的不分种类、没发的批注都算；只列这个会话的，不列这一页自己的', () => {
  const client = slot();
  const old = client.page().unsent; // 从前一页里换着看留下的
  for (const [file, session, kind] of [['甲', 's', 'text'], ['乙', 's', 'image'], ['丙', 's', 'board'], ['别的', 't', 'text']]) {
    old.opened(file, session);
    old.keep(file, kind, () => body([step('t', file)])).changed();
  }
  old.words.write('ca-drafts:["s","丁"]', '写到一半');
  old.words.write('ca-drafts:tune:["s","戊"]', '想怎么调');
  old.words.write('ca-drafts:tune-number:["s","己"]', '3');
  old.words.write('ca-drafts:["t","庚"]', '别的会话的');
  old.words.write('ca-drafts:没有编号', '认不得');
  old.leave();
  const { unsent, coda } = client.page();
  assert.deepEqual(unsent.strays('s', ['丙']).sort(), ['丁', '乙', '己', '戊', '甲']);
  assert.deepEqual(unsent.strays('u'), []);
  // 太大只剩「没保住」几个字的、对不上留着的，也算。
  const [left] = client.entries();
  unsent.settle(left, { ...left, steps: [], lost: [{ key: 't', after: 0 }], stuck: { count: 1, words: ['甲'] } });
  assert.ok(unsent.strays('s').includes('甲'));
  let heard = 0;
  unsent.watch(() => { heard += 1; });
  unsent.settle(client.entries()[0]);
  assert.deepEqual([heard, unsent.strays('s').includes('甲')], [1, false], '补交完就没了');
  unsent.words.write('ca-drafts:["s","丁"]', null);
  unsent.forsake('s', '戊');
  unsent.forsake('s', '乙');
  assert.deepEqual([heard, unsent.strays('s').sort()], [4, ['丙', '己']]);
  assert.deepEqual([client.entries().map((one) => one.file), coda.getState().words.map((one) => one.key)], [['丙', '别的'], ['ca-drafts:tune-number:["s","己"]', 'ca-drafts:["t","庚"]', 'ca-drafts:没有编号']], '不要了的真清掉，别人的一个不动');
});

test('留着的字里写了什么：打进去的、便签和图上最后写成的、没发的批注都给出来；对不上的给当时说过的那几句；没有写下字的是空的', () => {
  const client = slot();
  const { unsent } = client.page();
  const put = (file, kind, steps) => {
    unsent.opened(file, 's');
    const draft = unsent.keep(file, kind, () => body(steps));
    draft.release();
  };
  put('文', 'text', [{ after: 0, changes: [{ from: 0, to: 0, insert: '第一句' }, { from: 9, to: 9, insert: '第二句' }] }, { after: 1, changes: [{ from: 3, to: 5, insert: '' }] }]);
  put('板', 'board', [{ key: 'elements/a', after: 0, write: { patch: { text: '便' } } }, { key: 'elements/a', after: 1, write: { patch: { text: '便签' } } }, { key: 'elements/b', after: 1, write: { data: { title: '链接' } } }, { key: 'elements/c', after: 1, write: { patch: { x: 1 } } }]);
  put('图', 'image', [{ key: '1', after: 0, body: { layer: 'l1', data: { text: { t: '图上' } } } }, { key: '2', after: 1, body: { layer: 'l1', set: { 'text.t': '图上的字' } } }]);
  put('动', 'board', [{ key: 'elements/c', after: 1, write: { patch: { x: 1 } } }]);
  unsent.words.write('ca-drafts:["s","文"]', JSON.stringify({ drafts: [{ anchor: '{"quote":"原文"}', text: '批注' }], replies: { t1: '回复' }, edits: { m1: { thread: 't1', text: '改过的' } } }));
  unsent.words.write('ca-drafts:["t","文"]', JSON.stringify({ drafts: [{ anchor: 1, text: '别的会话' }] }));
  unsent.words.write('ca-drafts:["s","板"]', '不是 JSON');
  assert.deepEqual(['文', '板', '图', '动', '没有'].map((id) => unsent.said('s', id)), [['第一句\n第二句', '批注', '改过的', '回复'], ['便签', '链接', '不是 JSON'], ['图上的字'], [], []]);
  const old = client.entries()[0];
  unsent.settle(old, { ...old, stuck: { count: 1, words: ['整行的原话'] } });
  assert.equal(unsent.said('s', '文')[0], '整行的原话');
});

test('这一页还拿着、换走以后才交底的，交底那一下才列出来', async () => {
  const { unsent } = slot().page();
  unsent.opened('甲', 's');
  const draft = unsent.keep('甲', 'text', () => body([step('t', '字')]));
  let heard = 0;
  unsent.watch(() => { heard += 1; });
  draft.changed();
  assert.deepEqual(unsent.strays('s'), []);
  draft.release();
  assert.deepEqual([unsent.strays('s'), heard > 0], [['甲'], true]);
});
