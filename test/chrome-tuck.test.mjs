// 收起的规矩（editor-kit/src/chrome/tuck.ts，不碰界面）。
// 每一样都带随机的一段，和一份笨办法算出来的结果比。种子固定，失败时打印是第几个。
import assert from 'node:assert/strict';
import test from 'node:test';
import { baseline, HIDE_AFTER, initialReveal, newsOf, PARTS, reveal, SHOW_AFTER, tuck, tuckView, wakeAt } from '../vendor/open-artifacts/packages/editor-kit/src/chrome/tuck.ts';

const random = (seed) => {
  let s = seed >>> 0 || 1;
  return (n) => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s % n;
  };
};

test('收起、放出：各记各的，没变化时原样回答', () => {
  const next = random(3);
  let now = {};
  const naive = new Set();
  for (let i = 0; i < 2000; i += 1) {
    const [part, on] = [PARTS[next(3)], next(2) === 0];
    const before = now;
    now = tuck(now, part, on);
    assert.equal(now === before, naive.has(part) === on, `第 ${i} 个：有没有变`);
    if (on) naive.add(part);
    else naive.delete(part);
    assert.deepEqual(Object.keys(now).sort(), [...naive].sort(), `第 ${i} 个`);
    assert.ok(Object.values(now).every((value) => value === true));
  }
});

const facts = (over) => ({ present: { file: true, assistant: true, bar: true }, tucked: { file: true, assistant: true, bar: true }, urgent: false, standing: false, busy: false, news: false, ...over });

test('要人办的话：收着的左上自己出来、不给收起；说完回去。一直在的话只让小条变色', () => {
  const urgent = tuckView(facts({ urgent: true }));
  assert.deepEqual(urgent.file, { shown: true, handle: false, strip: 'none', dot: false });
  assert.equal(urgent.assistant.shown, false, '只有左上出来');
  assert.equal(tuckView(facts({ urgent: true, tucked: {} })).file.handle, false, '放着的时候也不给收起');
  assert.equal(tuckView(facts({})).file.strip, 'plain');
  const standing = tuckView(facts({ standing: true }));
  assert.deepEqual([standing.file.shown, standing.file.strip, standing.assistant.strip, standing.bar.strip], [false, 'warn', 'plain', 'plain']);
  assert.equal(tuckView(facts({ standing: true, tucked: {} })).file.handle, true, '放出来还能再收');
});

test('拿着工具时底边的小条亮，有新事时右上的小条带点；放着的时候没有小条也没有点', () => {
  assert.deepEqual([tuckView(facts({ busy: true })).bar.strip, tuckView(facts({ busy: true })).file.strip], ['accent', 'plain']);
  assert.deepEqual(PARTS.map((part) => tuckView(facts({ news: true }))[part].dot), [false, true, false]);
  const out = tuckView(facts({ tucked: {}, busy: true, news: true, standing: true }));
  assert.deepEqual(PARTS.map((part) => out[part]), PARTS.map(() => ({ shown: true, handle: true, strip: 'none', dot: false })));
});

test('随机的场面和笨办法比', () => {
  const next = random(11);
  const flip = () => next(2) === 0;
  for (let i = 0; i < 3000; i += 1) {
    const f = {
      present: { file: flip(), assistant: flip(), bar: flip() },
      tucked: Object.fromEntries(PARTS.filter(flip).map((part) => [part, true])),
      urgent: flip(), standing: flip(), busy: flip(), news: flip(),
    };
    const seen = tuckView(f);
    for (const part of PARTS) {
      const forced = part === 'file' && f.urgent;
      const hidden = f.present[part] && part in f.tucked && !forced;
      const want = {
        shown: f.present[part] && !hidden,
        handle: f.present[part] && !hidden && !forced,
        strip: !hidden ? 'none' : part === 'bar' && f.busy ? 'accent' : part === 'file' && f.standing ? 'warn' : 'plain',
        dot: hidden && part === 'assistant' && f.news,
      };
      assert.deepEqual(seen[part], want, `第 ${i} 个 ${part}：${JSON.stringify(f)}`);
    }
  }
});

test('右上收着时的点：和收起那一刻比；数还没到手时不算新事', () => {
  const next = random(17);
  let base = null;
  let frozen = null;
  for (let i = 0; i < 3000; i += 1) {
    const now = { comments: next(3), tune: next(3) };
    const tucked = next(3) !== 0;
    const settled = next(5) !== 0;
    base = baseline(base, now, tucked, settled);
    // 笨办法：记住上一次「不该停住」时的数。
    if (!(tucked && settled && frozen !== null)) frozen = now;
    assert.deepEqual(base, frozen, `第 ${i} 个`);
    const fresh = next(7) === 0;
    assert.equal(newsOf(base, now, fresh), fresh || frozen.comments !== now.comments || frozen.tune !== now.tune, `第 ${i} 个：点`);
  }
  assert.equal(newsOf(null, { comments: 9, tune: 9 }, false), false);
});

test('「收起」那一格：停够了才长、离开留一会儿、键盘走到就长', () => {
  const over = (on, t) => ({ type: 'over', on, t });
  const at = (events) => events.reduce(reveal, initialReveal);
  assert.deepEqual([SHOW_AFTER, HIDE_AFTER], [200, 300]);
  assert.equal(at([over(true, 0), { type: 'tick', t: SHOW_AFTER - 1 }]).shown, false);
  assert.equal(at([over(true, 0), { type: 'tick', t: SHOW_AFTER }]).shown, true);
  const out = [over(true, 0), over(false, 500)];
  assert.equal(at([...out, over(true, 500 + HIDE_AFTER - 1), { type: 'tick', t: 5000 }]).shown, true, '回来得快不收');
  assert.equal(at([...out, { type: 'tick', t: 500 + HIDE_AFTER }]).shown, false);
  // 只是路过的不长。
  assert.equal(at([over(true, 0), over(false, SHOW_AFTER - 1), { type: 'tick', t: 5000 }]).shown, false);
  assert.equal(at([{ type: 'focus', on: true, t: 0 }]).shown, true);
  assert.equal(at([{ type: 'focus', on: true, t: 0 }, { type: 'focus', on: false, t: 1 }]).shown, false);
});

test('「收起」那一格和一毫秒一毫秒推着走的笨办法比', () => {
  for (let seed = 1; seed <= 200; seed += 1) {
    const next = random(seed * 7919);
    let real = initialReveal;
    const naive = { over: false, focus: false, shown: false, since: 0 };
    let t = 0;
    const advance = (to) => {
      for (; t <= to; t += 1) {
        if (naive.focus) naive.shown = true;
        else if (naive.over) naive.shown ||= t - naive.since >= SHOW_AFTER;
        else naive.shown &&= t - naive.since < HIDE_AFTER;
      }
      t = to;
    };
    for (let i = 0; i < 40; i += 1) {
      advance(t + next(500));
      const kind = next(4);
      const on = next(2) === 0;
      if (kind === 3) {
        real = reveal(real, { type: 'focus', on, t });
        naive.focus = on;
        naive.since = t;
        naive.shown = on || (naive.shown && naive.over);
      } else if (kind === 2) real = reveal(real, { type: 'tick', t });
      else {
        const was = naive.over;
        real = reveal(real, { type: 'over', on, t });
        naive.over = on;
        if (naive.over !== was) naive.since = t;
        advance(t);
      }
      assert.equal(reveal(real, { type: 'tick', t }).shown, naive.shown, `种子 ${seed} 第 ${i} 步，t=${t}`);
      const due = wakeAt(real);
      // 叫醒的时刻到了，长没长要变。
      if (due !== null && due > t) assert.notEqual(reveal(real, { type: 'tick', t: due }).shown, reveal(real, { type: 'tick', t }).shown, `种子 ${seed} 第 ${i} 步：叫醒`);
    }
  }
});
