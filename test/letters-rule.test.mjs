// 说不准的信怎么认（plugin/lib/letters.mjs，docs/module-api.md「当场开始」的三条）：纯函数，照定义穷举。
import assert from 'node:assert/strict';
import test from 'node:test';
import { bookLetter } from '../plugin/lib/items.mjs';
import { certain, covered, pending, replays, saidPrint } from '../plugin/lib/letters.mjs';

const at = (n) => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
const card = (time, threads, to = 's1') => ({ letter: `l-${time}`, to, at: at(time), threads: threads.map((thread) => ({ thread, round: 1 })) });
const subsets = (list) => list.reduce((all, one) => [...all, ...all.map((some) => [...some, one])], [[]]);
const THREADS = ['a', 'b', 'c'];

test('拿着编号来：只记不管到的是哪几封都成立的，照最早那封的时刻（最多三封、三条，全摆一遍）', () => {
  let count = 0;
  const kinds = subsets(THREADS).filter((some) => some.length > 0);
  for (const first of kinds) for (const second of [null, ...kinds]) for (const third of second ? [null, ...kinds] : [null]) {
    const cards = [first, second, third].filter(Boolean).map((threads, n) => card(n + 1, threads));
    for (const came of THREADS) {
      const holding = cards.filter((one) => one.threads.some(({ thread }) => thread === came));
      if (holding.length === 0) continue;
      // 至少到了一封的每一种情形里，它手里有某一条到哪个时刻为止的话：到了的里面最晚的那封；一封都没有就是没有。
      const cases = subsets(holding).filter((some) => some.length > 0);
      const want = THREADS.flatMap((thread) => {
        const until = cases.map((some) => some.filter((one) => one.threads.some((each) => each.thread === thread)).map((one) => one.at).toSorted().at(-1));
        return until.includes(undefined) ? [] : [[thread, until.toSorted()[0]]];
      });
      assert.deepEqual(certain(holding).map(({ thread }) => [thread, holding[0].at]), want, JSON.stringify([cards, came]));
      count += 1;
    }
  }
  assert.ok(count > 500);
});

test('同一条的另一轮不算同一条', () => {
  const [one, two] = [card(1, ['a', 'b']), card(2, ['a', 'b'])];
  two.threads[1].round = 2;
  assert.deepEqual(certain([one, two]).map(({ thread }) => thread), ['a']);
});

test('还说不准的只看账：批注没了、那一轮撤回了、给同一个会话记过不早于它的，都不算；给别人的、更早的不管用', () => {
  const threads = [{ id: 'a' }, { id: 'b' }];
  const ledger = (letters, end) => ({ threads, rounds: { a: [{ round: 1, letters, ...(end ? { end } : {}) }] } });
  const left = (book) => pending(card(5, ['a', 'b', 'c']), book).map(({ thread }) => thread);
  assert.deepEqual(left({ threads }), ['a', 'b']);
  assert.deepEqual(left(ledger([{ letter: 'l-x', to: 's1', at: at(5) }])), ['b']);
  assert.deepEqual(left(ledger([{ letter: 'l-x', to: 's1', at: at(9) }])), ['b']);
  assert.deepEqual(left(ledger([{ letter: 'l-x', to: 's1', at: at(4) }])), ['a', 'b']);
  assert.deepEqual(left(ledger([{ letter: 'l-x', to: 's2', at: at(9) }])), ['a', 'b']);
  assert.deepEqual(left(ledger([], { state: 'withdrawn' })), ['b']);
  assert.deepEqual(left(ledger([], { state: 'done' })), ['a', 'b']);
});

test('同一封先后给过两个会话：账上各记一行；同一个会话再记一次还是一行', () => {
  const rounds = [];
  for (const to of ['s1', 's2', 's1']) assert.equal(bookLetter(rounds, { round: 1 }, { letter: 'l-1', from: 's1', to, at: at(1), how: 'start', base: 1 }), true);
  assert.deepEqual(rounds[0].letters.map((one) => [one.letter, one.to]), [['l-1', 's1'], ['l-1', 's2']]);
});

// ---- 再点一次 ----

const person = (n, text, editedAt) => ({ id: `m${n}`, author: { kind: 'person' }, text, at: at(n), ...(editedAt ? { editedAt: at(editedAt) } : {}) });
const thread = (id, messages, more = {}) => ({ id, status: 'open', messages, ...more });
const mail = (letter, to, time, how = 'start') => ({ letter, from: 's1', to, at: at(time), how });

test('不用再叫：还是已交出、助手没回过话，给这个会话的当场叫的一封不早于人说的、改的每一句', () => {
  const one = (messages, status = 'delivered') => thread('a', messages, { agent: { status } });
  const record = (letters, state = 'delivered') => ({ state, letters });
  const said = [person(1, '甲')];
  assert.equal(covered(one(said), record([mail('l-1', 's1', 2)]), ['s1']).letter, 'l-1');
  assert.equal(covered(one(said), record([mail('l-1', 's1', 2), mail('l-1', 's2', 2)]), ['s2']).to, 's2', '同一封给过两个会话的，取给这边的那一行');
  for (const [why, ...args] of [
    ['没有轮次', one(said), undefined, ['s1']],
    ['助手动手了', one(said), record([mail('l-1', 's1', 2)], 'processing'), ['s1']],
    ['助手回过话', one(said, 'replied'), record([mail('l-1', 's1', 2)]), ['s1']],
    ['只给过别的会话', one(said), record([mail('l-1', 's2', 2)]), ['s1']],
    ['是留的话', one(said), record([mail('l-1', 's1', 2, 'tell')]), ['s1']],
    ['后来又说了', one([...said, person(3, '乙')]), record([mail('l-1', 's1', 2)]), ['s1']],
    ['后来又说了，只给了别的会话', one([...said, person(3, '乙')]), record([mail('l-1', 's1', 2), mail('l-2', 's2', 4)]), ['s1']],
    ['后来改过字', one([person(1, '甲', 3)]), record([mail('l-1', 's1', 2)]), ['s1']],
  ]) assert.equal(covered(...args), undefined, why);
});

test('原样再叫：每条都点到、开着、话没变、轮次正是新写一封会用的，后来没有另写过，而且还有说不准又还用叫的', () => {
  const a = thread('a', [person(1, '甲')]);
  const b = thread('b', [person(1, '乙')]);
  const letter = (time, list, more = {}) => ({ v: 2, letter: `l-${time}`, asker: 's1', to: 's1', at: at(time), threads: list.map((one) => ({ thread: one.id, round: 1, said: saidPrint(one) })), ...more });
  const ab = letter(2, [a, b]);
  const base = { threads: [a, b], rounds: {}, ids: ['a', 'b'], flying: [], next: () => 1, covers: () => false };
  const again = (cards, more = {}) => replays(cards, { ...base, ...more }).map((one) => one.letter);
  assert.deepEqual(again([ab]), ['l-2']);
  assert.deepEqual(again([{ ...ab, v: 1 }]), [], '以前的版本留下的：那时叫会话走的是另一个操作');
  assert.deepEqual(again([{ ...ab, moved: true }]), [], '平台答过话的，或给先前那个会话留的底');
  assert.deepEqual(again([ab], { ids: ['a'] }), [], '有一条没点到');
  assert.deepEqual(again([ab], { threads: [a, { ...b, status: 'resolved' }] }), [], '有一条关了');
  assert.deepEqual(again([ab], { threads: [a] }), [], '有一条没了');
  assert.deepEqual(again([ab], { threads: [a, thread('b', [person(1, '乙'), person(3, '又')])] }), [], '又说了');
  assert.deepEqual(again([ab], { threads: [a, thread('b', [person(1, '乙', 3)])] }), [], '改了又改回来');
  assert.deepEqual(again([ab], { next: (id) => (id === 'b' ? 2 : 1) }), [], '新写一封是下一轮了');
  assert.deepEqual(again([ab, letter(3, [a])]), ['l-3'], '有一条后来另写过：只有后写的能再叫');
  assert.deepEqual(again([ab], { flying: [letter(3, [a], { to: undefined })] }), [], '后写的那封正在叫，也算');
  assert.deepEqual(again([letter(2, [a]), letter(3, [b])]), ['l-2', 'l-3'], '各不相干的都能');
  assert.deepEqual(again([ab], { covers: (id) => id === 'a' }), ['l-2'], '还有一条要叫');
  assert.deepEqual(again([ab], { covers: () => true }), [], '都不用叫了');
  const booked = { a: [{ round: 1, letters: [mail('l-2', 's1', 2)] }] };
  assert.deepEqual(again([ab], { rounds: booked }), ['l-2']);
  assert.deepEqual(again([ab], { rounds: booked, covers: (id) => id === 'b' }), [], '说不准的那条不用叫，要叫的那条不是说不准');
});

test('原样再叫的几封里没有同一条；再按一次还是这几封（最多三封、三条，全摆一遍）', () => {
  const list = THREADS.map((id) => thread(id, [person(0, id)]));
  const kinds = subsets(THREADS).filter((some) => some.length > 0);
  for (const first of kinds) for (const second of kinds) for (const third of kinds) for (const ids of kinds) {
    const cards = [first, second, third].map((some, n) => ({ ...card(n + 1, some), v: 2, threads: some.map((id) => ({ thread: id, round: 1, said: saidPrint(list.find((one) => one.id === id)) })) }));
    const more = { threads: list, rounds: {}, ids, flying: [], next: () => 1, covers: () => false };
    const called = replays(cards, more);
    const inside = called.flatMap((one) => one.threads.map((each) => each.thread));
    assert.equal(new Set(inside).size, inside.length);
    assert.ok(inside.every((id) => ids.includes(id)), '只有点到的');
    const left = ids.filter((id) => !inside.includes(id));
    const fresh = left.length > 0 ? [{ ...card(4, left), v: 2, threads: left.map((id) => ({ thread: id, round: 1, said: saidPrint(list.find((one) => one.id === id)) })) }] : [];
    // 都没有回音：下一次同样按，叫的还是这几封，一条不剩。
    const next = replays([...cards, ...fresh], more);
    assert.deepEqual(next.map((one) => one.letter).toSorted(), [...called, ...fresh].map((one) => one.letter).toSorted());
  }
});
