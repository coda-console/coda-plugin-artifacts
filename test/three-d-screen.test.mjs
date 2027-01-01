// 眼前画哪一份（model-editor/src/screen.ts）：从现在的、旧的、正在取的三样算出来；摆着的和还拿着的不收，都没有了的当场收。
import assert from 'node:assert/strict';
import test from 'node:test';
import { newScreen } from '../vendor/open-artifacts/packages/model-editor/src/screen.ts';
import { random } from './fixtures/three-d/make.mjs';

const ROUNDS = Number(process.env.THREE_D_SCREEN_ROUNDS ?? 2000);

function page() {
  const seen = { world: null, old: false, record: null, puts: 0, words: '正在打开…', stopped: [], unreadable: null };
  const screen = newScreen({
    put(world, old) {
      assert.ok(!world || !seen.stopped.includes(world), `摆上了收掉的 ${world?.name}`);
      [seen.world, seen.old, seen.record] = [world, old, screen.record()];
      seen.puts += 1;
    },
    say: (words) => (seen.words = words),
    unreadable: () => seen.unreadable,
  }, seen.words);
  const made = [];
  const world = (name) => {
    const one = { name, stop: () => (assert.ok(!seen.stopped.includes(one), `${name} 收了两次`), seen.stopped.push(one)) };
    made.push(one);
    return one;
  };
  const shows = () => [seen.world?.name ?? null, seen.words];
  return { screen, seen, made, world, shows };
}

/** 两件事两种先后各摆一轮。 */
const both = (first, second) => [['先', [first, second]], ['后', [second, first]]];

for (const [order, steps] of both('换了文件', '旧的到了')) {
  test(`点了旧版本还没出来时换了文件（${order === '先' ? '换在旧的到之前' : '旧的先到'}）：看现在的，画的是新的这一份`, () => {
    const p = page();
    const a = p.world('a'), old = p.world('old'), b = p.world('b');
    p.screen.arrived(a);
    for (const step of steps) {
      if (step === '换了文件') p.screen.arrived(b);
      else {
        p.screen.lend(old);
        p.screen.showOld(old);
      }
    }
    assert.deepEqual(p.shows(), ['old', null]);
    p.screen.showCurrent();
    assert.deepEqual([p.shows(), p.seen.old], [['b', null], false]);
    assert.deepEqual(p.seen.stopped.map((one) => one.name).sort(), ['a', 'old']);
  });
}

test('旧的还没到就不看了：取到一半的那份收掉，画的一直是现在的', () => {
  const p = page();
  const a = p.world('a'), old = p.world('old'), b = p.world('b');
  p.screen.arrived(a);
  p.screen.arrived(b);
  assert.deepEqual(p.shows(), ['b', null]);
  p.screen.showCurrent();
  p.screen.discard(old);
  assert.deepEqual([p.shows(), p.seen.stopped.map((one) => one.name)], [['b', null], ['a', 'old']]);
});

for (const [order, steps] of both('打不开了', '旧的到了')) {
  test(`看旧版本时现在的换成打不开的（${order === '先' ? '坏在旧的到之前' : '旧的先到'}）：旧的照画；看现在的说那句话`, () => {
    const p = page();
    const a = p.world('a'), old = p.world('old');
    p.screen.arrived(a);
    for (const step of steps) {
      if (step === '打不开了') p.screen.failed('这份画不出来');
      else p.screen.showOld(old);
    }
    assert.deepEqual(p.shows(), ['old', null]);
    assert.equal(p.screen.current(), null);
    p.screen.showCurrent();
    assert.deepEqual(p.shows(), [null, '这份画不出来']);
    assert.deepEqual(p.seen.stopped.map((one) => one.name).sort(), ['a', 'old']);
  });
}

test('旧版本要的就是现在这一份：交出去以后现在的换了，它还活着、照样画得上', () => {
  const p = page();
  const a = p.world('a'), b = p.world('b');
  p.screen.arrived(a);
  p.screen.lend(a);
  p.screen.arrived(b);
  assert.deepEqual([p.shows(), p.seen.stopped], [['b', null], []]);
  p.screen.showOld(a);
  assert.deepEqual([p.shows(), p.seen.old], [['a', null], true]);
  p.screen.showCurrent();
  assert.deepEqual([p.shows(), p.seen.stopped.map((one) => one.name)], [['b', null], ['a']]);
});

test('读不出来的旧版本什么也不摆、说那一句；头一份在取时写进度，打不开以后再取也写；画面被收走了一直说它', () => {
  const p = page();
  p.screen.opening('正在打开… 40%');
  assert.deepEqual(p.shows(), [null, '正在打开… 40%']);
  p.screen.failed('坏了');
  p.screen.opening('正在打开…');
  assert.deepEqual(p.shows(), [null, '正在打开…']);
  const a = p.world('a');
  p.screen.arrived(a);
  p.screen.opening('正在打开… 5%');
  assert.deepEqual(p.shows(), ['a', null]);
  p.screen.showOld(null);
  p.seen.unreadable = '这一版已经没有了';
  p.screen.paint();
  assert.deepEqual([p.shows(), p.screen.past()], [[null, '这一版已经没有了'], true]);
  p.screen.lost('画面被系统收走了');
  p.screen.showCurrent();
  assert.deepEqual(p.shows(), ['a', '画面被系统收走了']);
});

test('两版旧版本是同一个对象树：换了那一版记下的表就再摆一次，没换不摆', () => {
  const p = page();
  const a = p.world('a'), one = { v: 1 }, two = { v: 2 };
  p.screen.arrived(a);
  p.screen.lend(a);
  p.screen.showOld(a, one);
  assert.deepEqual([p.seen.old, p.seen.record === one], [true, true]);
  const before = p.seen.puts;
  p.screen.showOld(a, two);
  assert.deepEqual([p.seen.puts - before, p.seen.record === two], [1, true]);
  p.screen.showOld(a, two);
  p.screen.paint();
  assert.equal(p.seen.puts - before, 1);
  p.screen.showOld(null);
  assert.equal(p.screen.record(), null);
  p.screen.showOld(a, one);
  p.screen.showCurrent();
  assert.deepEqual([p.seen.old, p.screen.record(), p.seen.record], [false, null, null]);
});

test(`随机：四件事和取旧版本怎么交错，画的都照三样算、摆着和拿着的都没收，收场时每一份都收过一次（${ROUNDS} 轮）`, () => {
  for (let seed = 1; seed <= ROUNDS; seed += 1) {
    const r = random(seed);
    const p = page();
    let [current, why, old, lent, record] = [null, null, undefined, null, null];
    const log = [];
    for (let step = 0; step < 30; step += 1) {
      const kind = r.int(9);
      log.push(kind);
      if (kind === 0) {
        current = p.world(`c${step}`);
        why = null;
        p.screen.arrived(current);
      } else if (kind === 1) {
        [current, why] = [null, `坏${step}`];
        p.screen.failed(why);
      } else if (kind === 2) {
        lent = current && r.chance(0.3) ? current : p.world(`o${step}`);
        p.screen.lend(lent);
      } else if (kind === 3 && lent) {
        [old, lent, record] = [lent, null, { step }];
        p.screen.showOld(old, record);
      } else if (kind === 4) {
        [old, lent] = [null, null];
        p.screen.showOld(null);
      } else if (kind === 5) {
        [old, lent] = [undefined, null];
        p.screen.showCurrent();
      } else if (kind === 6 && !current) {
        why = null;
        p.screen.opening('正在打开…');
      } else if (kind === 8 && old) {
        // 同一个对象树上的另一版。
        [record, lent] = [{ step }, null];
        p.screen.showOld(old, record);
      } else if (kind === 7) {
        const stray = p.world(`s${step}`);
        p.screen.discard(stray);
        assert.ok(p.seen.stopped.includes(stray), `种子 ${seed}：用不上的没收`);
      }
      const label = `种子 ${seed}：${log.join(' ')}`;
      const want = old === undefined ? current : old;
      assert.equal(p.seen.world === want, true, `${label} 画的不是该画的`);
      assert.equal(p.seen.record === (old ? record : null), true, `${label} 摆的不是这一版的表`);
      if (old === undefined && !current) assert.equal(p.seen.words, why ?? '正在打开…', label);
      for (const held of [current, old, lent]) assert.ok(!held || !p.seen.stopped.includes(held), `${label} 收了还拿着的 ${held?.name}`);
      // 三样里都没有了的当场收，不攒着。
      for (const one of p.made) assert.ok(p.seen.stopped.includes(one) || [current, old, lent].includes(one), `${label} 没收 ${one.name}`);
    }
    p.screen.stop();
    assert.equal(p.seen.stopped.length, p.made.length, `种子 ${seed}：收场没收干净`);
  }
});
