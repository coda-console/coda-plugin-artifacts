// 收起的规矩（editor-kit/src/chrome/tuck.ts，不碰界面）和收起那颗摆在哪（place.ts 的 placeHandle）。
// 每一样都带随机的一段，和一份笨办法算出来的结果比。种子固定，失败时打印是第几个。
import assert from 'node:assert/strict';
import test from 'node:test';
import { baseline, HIDE_AFTER, initialReveal, newsOf, PARTS, reveal, SHOW_AFTER, tuck, tuckView, wakeAt } from '../vendor/open-artifacts/packages/editor-kit/src/chrome/tuck.ts';
import { placeHandle } from '../vendor/open-artifacts/packages/editor-kit/src/chrome/place.ts';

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

test('Mac 收起那颗：停够了才露、离开留一会儿、跨过空隙不消失、键盘走到就露', () => {
  const over = (zone, on, t) => ({ type: 'over', zone, on, t });
  const at = (events) => events.reduce(reveal, initialReveal);
  assert.equal(at([over('block', true, 0), { type: 'tick', t: SHOW_AFTER - 1 }]).shown, false);
  assert.equal(at([over('block', true, 0), { type: 'tick', t: SHOW_AFTER }]).shown, true);
  assert.equal(at([over('block', true, 0), over('block', false, 50), { type: 'tick', t: 1000 }]).shown, false, '只是路过');
  const out = [over('block', true, 0), over('block', false, 500)];
  assert.equal(at([...out, over('handle', true, 500 + HIDE_AFTER - 1), { type: 'tick', t: 5000 }]).shown, true, '挪过去点它');
  assert.equal(at([...out, { type: 'tick', t: 500 + HIDE_AFTER }]).shown, false);
  assert.equal(at([{ type: 'focus', on: true, t: 0 }]).shown, true);
  assert.equal(at([{ type: 'focus', on: true, t: 0 }, { type: 'focus', on: false, t: 1 }]).shown, false);
});

test('收起那颗的露面和一毫秒一毫秒推着走的笨办法比', () => {
  for (let seed = 1; seed <= 200; seed += 1) {
    const next = random(seed * 7919);
    let real = initialReveal;
    const naive = { block: false, handle: false, focus: false, shown: false, since: 0 };
    let t = 0;
    const advance = (to) => {
      for (; t <= to; t += 1) {
        if (naive.focus) naive.shown = true;
        else if (naive.block || naive.handle) naive.shown ||= t - naive.since >= SHOW_AFTER;
        else naive.shown &&= t - naive.since < HIDE_AFTER;
      }
      t = to;
    };
    for (let i = 0; i < 40; i += 1) {
      advance(t + next(500));
      const kind = next(4);
      if (kind === 3) {
        const on = next(2) === 0;
        real = reveal(real, { type: 'focus', on, t });
        naive.focus = on;
        naive.since = t;
        naive.shown = on || (naive.shown && (naive.block || naive.handle));
      } else if (kind === 2) real = reveal(real, { type: 'tick', t });
      else {
        const [zone, on] = [kind === 0 ? 'block' : 'handle', next(2) === 0];
        const was = naive.block || naive.handle;
        real = reveal(real, { type: 'over', zone, on, t });
        naive[zone] = on;
        if ((naive.block || naive.handle) !== was) naive.since = t;
        advance(t);
      }
      assert.equal(reveal(real, { type: 'tick', t }).shown, naive.shown, `种子 ${seed} 第 ${i} 步，t=${t}`);
      const due = wakeAt(real);
      // 叫醒的时刻到了，露不露要变。
      if (due !== null && due > t) assert.notEqual(reveal(real, { type: 'tick', t: due }).shown, reveal(real, { type: 'tick', t }).shown, `种子 ${seed} 第 ${i} 步：叫醒`);
    }
  }
});

test('收起那颗：旁边放得下放旁边，放不下挪到那一块外面，离开那一截热区', () => {
  const size = { width: 16, height: 32 };
  const host = { x: 8, y: 8, w: 300, h: 32 };
  const o = { host, size, side: 'right', from: 8, to: 382, gap: 2, reach: 44, away: 'below', off: 6 };
  assert.deepEqual(placeHandle(o), { x: 310, y: 8, at: 'beside' });
  assert.deepEqual(placeHandle({ ...o, to: 353 }), { x: 8, y: 46, at: 'below' });
  assert.deepEqual(placeHandle({ ...o, host: { x: 100, y: 8, w: 282, h: 32 }, side: 'left', from: 55 }), { x: 366, y: 46, at: 'below' });
  assert.equal(placeHandle({ ...o, host: { x: 100, y: 8, w: 282, h: 32 }, side: 'left', from: 54 }).at, 'beside');
  assert.equal(placeHandle({ ...o, off: undefined, to: 353 }).y, 42, '不给 off 就是 gap');
});

test('随机的摆法：放旁边时点按区不出给它的那一段；挪出去时和那一块的热区不重叠', () => {
  const next = random(23);
  for (let i = 0; i < 3000; i += 1) {
    const host = { x: next(300), y: 8 + next(600), w: 40 + next(300), h: 28 + next(3) * 4 };
    const side = next(2) ? 'left' : 'right';
    const away = next(2) ? 'below' : 'above';
    const size = { width: 16, height: 32 };
    const [from, to] = [next(100), 200 + next(500)];
    const reach = next(2) ? 44 : 16;
    const off = Math.max(2, (44 - host.h) / 2);
    const got = placeHandle({ host, size, side, from, to, gap: 2, reach, away, off });
    const span = side === 'right' ? [host.x + host.w + 2, host.x + host.w + 2 + reach] : [host.x - 2 - reach, host.x - 2];
    const fits = side === 'right' ? span[1] <= to : span[0] >= from;
    assert.equal(got.at, fits ? 'beside' : away, `第 ${i} 个`);
    if (fits) continue;
    const ext = Math.max(0, (44 - host.h) / 2);
    const clear = away === 'below' ? got.y >= host.y + host.h + ext : got.y + size.height <= host.y - ext;
    assert.ok(clear, `第 ${i} 个：压着热区 ${JSON.stringify({ host, got })}`);
    assert.ok(got.x >= host.x - 0.001 && got.x + size.width <= host.x + Math.max(host.w, size.width) + 0.001, `第 ${i} 个：横着超出那一块`);
  }
});
