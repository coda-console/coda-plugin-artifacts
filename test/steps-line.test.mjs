// 账的那条线（steps.mjs 的 within）在整项增删、圈着谁这两处上：三维的格式人加不了删不了件、也没有圈，走不到，这里用一个假格式。
// 随机混着人（两条栈）、助手、外面动文件、撤、重做；每一下都照同样的记录重建一本，每条栈一路退到底再重做回来，和当场记的步步一样。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ledgerFor, ledgerOf, PASSED } from '../plugin/lib/steps.mjs';
import { random } from './support/random.mjs';

const format = {
  labels: { entity: '方块', file: '图' },
  isPersisted: () => true,
  entityId: (path) => path,
  itemsOf: (path, data) => new Map(Object.entries(data).filter(([key]) => key !== 'kind')),
  putItem: (path, data, item, value) => ({ ...data, [item]: value }),
  /** 一块的 `around` 指着谁，就是圈着谁。 */
  heldBy: (documents, path) => [...documents].filter(([, data]) => data.around === path).map(([other]) => other),
  validate: () => undefined,
  sayOf: () => '改了',
  carry: (before, after) => new Map([...before.keys()].map((path) => [path, after.has(path) ? { path, keeps: () => true, value: (item, value) => value } : { path: null }])),
};
const PATHS = ['a', 'b', 'c'], STACKS = ['st', 'st2'], SEEDS = Number(process.env.LINE_SEEDS ?? 60);

function someWrite(r, documents) {
  const next = new Map(documents), path = r.pick(PATHS), had = next.get(path);
  if (had && !r.int(3)) next.delete(path);
  else next.set(path, { kind: 'box', x: had?.x ?? 0, y: had?.y ?? 0, around: had?.around ?? '', ...r.pick([{ x: r.int(5) }, { y: r.int(5) }, { around: r.pick(PATHS) }]) });
  return next;
}

async function round(seed, tally) {
  const r = random(seed), fed = [], versions = [], passed = [], live = ledgerFor(format);
  const externals = [], born = new Map(); // 外面动过文件的版本号；一步（撤、重做出来的也算它）起头在第几版
  let documents = new Map(), v = 0;
  const entriesOf = (was, next, at, actor, mark) => {
    const paths = PATHS.filter((path) => JSON.stringify(was.get(path)) !== JSON.stringify(next.get(path)));
    return paths.map((path) => ({ v: at, b: `b${at}`, n: paths.length, actor, ...mark, path, before: was.get(path) ?? null, after: next.get(path) ?? null }));
  };
  const record = (next, actor, mark) => {
    const entries = entriesOf(documents, next, v + 1, actor, mark);
    if (!entries.length) return;
    v += 1;
    versions.push({ v, actor, entries });
    if (actor === 'external') externals.push(v);
    born.set(`b${v}`, born.get(mark?.undoes) ?? v);
    fed.push(entries);
    live.follow(entries);
    documents = next;
  };
  const walk = async (stack) => {
    const copy = ledgerFor(format);
    for (const lines of fed) copy.follow(lines);
    const two = [copy, ledgerOf({ versions, passed, format })], begun = new Map(born);
    let now = documents, at = v;
    for (const redo of [false, true]) {
      for (let n = 0; ; n += 1) {
        assert.ok(n < 100, `种子 ${seed}：退不到头`);
        assert.deepEqual(two[1].top(stack), two[0].top(stack), `种子 ${seed}：栈顶不一样`);
        const [back, again] = [await two[0].back(stack, redo, now, (one) => one), await two[1].back(stack, redo, now, (one) => one)];
        assert.deepEqual([again.step?.b, again.next, again.skipped], [back.step?.b, back.next, back.skipped], `种子 ${seed}：一路${redo ? '重做' : '退'}第 ${n + 1} 步不一样`);
        if (back.step === null) break;
        // 线在倒数第四次外面动文件那一批（打开那一版也算）：起头不在它以后的步都该忘了。
        assert.ok(begun.get(back.step.b) > (externals.at(-4) ?? 0), `种子 ${seed}：该忘的步还在栈里`);
        for (const { why } of back.skipped) tally[why] = (tally[why] ?? 0) + 1;
        const next = new Map(now);
        for (const [path, data] of back.next) data === null ? next.delete(path) : next.set(path, data);
        const entries = entriesOf(now, next, at + 1, 'person', { stack, undoes: back.step.b, ...(redo ? { redo } : {}) });
        if (entries.length) {
          at += 1;
          now = next;
          begun.set(`b${at}`, begun.get(back.step.b));
        }
        for (const one of two) one.follow(entries.length ? entries : [{ type: PASSED, actor: 'person', stack, of: back.step.b, redo, version: at }]);
      }
    }
  };
  record(new Map(PATHS.map((path) => [path, { kind: 'box', x: 0, y: 0, around: '' }])), 'external');
  for (let step = 0; step < 40; step += 1) {
    const what = r.pick(['put', 'put', 'put', 'agent', 'swap', 'swap', 'undo', 'undo', 'redo']), stack = r.pick(STACKS);
    if (what === 'put') record(someWrite(r, documents), 'person', { stack });
    else if (what === 'agent') record(someWrite(r, documents), 'agent');
    else if (what === 'swap') record(someWrite(r, documents), 'external');
    else {
      const redo = what === 'redo', back = await live.back(stack, redo, documents, (one) => one);
      if (back.step === null) continue;
      const next = new Map(documents), was = v;
      for (const [path, data] of back.next) data === null ? next.delete(path) : next.set(path, data);
      record(next, 'person', { stack, undoes: back.step.b, ...(redo ? { redo } : {}) });
      if (v !== was) continue;
      const line = { type: PASSED, actor: 'person', stack, of: back.step.b, redo, version: v };
      passed.push(line);
      fed.push([line]);
      live.follow([line]);
    }
    for (const name of STACKS) await walk(name);
  }
}

test(`整项增删、圈着谁：过线以后当场记的和重建的一样（${SEEDS} 颗种子）`, async (t) => {
  const tally = {};
  for (let seed = 1; seed <= SEEDS; seed += 1) await round(seed, tally);
  t.diagnostic(JSON.stringify(tally));
  assert.ok(tally['有一块圈着它'] > 0 && tally['后来在上面改过'] > 0 && tally['这个编号又用上了'] > 0, `没走到：${JSON.stringify(tally)}`);
});

test('先问认不认得准，再问占没占着：说不准的整步不退，格式问都不问；外面动过、原件没换的照样问占着的', async () => {
  const asked = [], box = (more) => ({ kind: 'box', x: 0, y: 0, around: '', ...more });
  const entry = (v, actor, path, before, after, mark = {}, n = 1) => ({ v, b: `b${v}`, n, actor, ...mark, path, before, after });
  const bookOf = (carry) => {
    asked.length = 0;
    const book = ledgerFor({ ...format, carry, heldBy: (result, path) => {
      asked.push(path);
      return [{ stay: true, why: '占着这几拍', by: 'c', held: [1, 2] }];
    } });
    book.follow([entry(1, 'external', 'b', null, box(), {}, 2), entry(1, 'external', 'c', null, box(), {}, 2)]);
    book.follow([entry(2, 'person', 'a', null, box(), { stack: 'st' }, 2), entry(2, 'person', 'b', box(), box({ x: 3 }), { stack: 'st' }, 2)]);
    book.follow([entry(3, 'agent', 'c', box(), box({ y: 1 }))]);
    book.follow([entry(4, 'external', 'c', box({ y: 1 }), box({ y: 2 }))]);
    return book;
  };
  const now = new Map([['a', box()], ['b', box({ x: 3 })], ['c', box({ y: 2 })]]), back = (book) => book.back('st', false, now, (one) => one);

  const lost = await back(bookOf((before) => new Map([...before.keys()].map((path) => [path, path === 'b' ? { path: null, name: '乙' } : { path, keeps: () => true, value: (item, value) => value }]))));
  assert.deepEqual([lost.next.size, lost.skipped.map(({ layer, why }) => [layer, why]), asked], [0, [['a', '同一步里有一块说不准，整步没退'], ['b', '文件换过，说不准是哪一块']], []]);

  const held = await back(bookOf(() => null));
  assert.deepEqual([held.next.size, asked], [0, ['a']]);
  assert.deepEqual(held.skipped, [['a', null], ['b', 'x']].map(([layer, item]) => ({ layer, item, by: 'external', why: '占着这几拍', holder: 'c', held: [1, 2] })));
});
