// 收起的规矩（editor-kit/src/chrome/tuck.ts，不碰界面）。
// 带随机的几样和一份笨办法算出来的结果比。种子固定，失败时打印是第几个。
import assert from 'node:assert/strict';
import test from 'node:test';
import { baseline, isTucked, newsOf, newsWords, SAY_MS, topTucked, tuckState, tuckStep, tuckView } from '../vendor/open-artifacts/packages/editor-kit/src/chrome/tuck.ts';
import { editorSource } from './support/editor.mjs';
import { random } from './support/random.mjs';

test('收起、放回、开始用内容、指一处：和笨办法比', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const { int: next } = random(seed * 7919);
    const flip = () => next(2) === 0;
    let real = tuckState(flip());
    // 笨办法只记两件事：是谁收的（人、滚动和输入框、没收），在不在指。
    let why = real.chosen ? 'person' : null;
    let aside = false;
    // 看旧版本：在不在看；收着进来的另记两角这会儿放没放出来（放着进来的是 null）。
    let looking = false;
    let peek = null;
    const oldName = () => (!looking ? null : peek === null ? 'plain' : peek ? 'out' : 'in');
    for (let i = 0; i < 60; i += 1) {
      const type = ['collapse', 'restore', 'toggle', 'yield', 'aside', 'old'][next(6)];
      const event = type === 'yield' ? { type, held: next(4) === 0 } : type === 'aside' || type === 'old' ? { type, on: flip() } : { type };
      const before = [why, aside, oldName()].join();
      const act = type === 'toggle' ? (peek !== null ? 'peek' : why ? 'restore' : 'collapse') : type;
      if (act === 'peek') peek = !peek;
      else if (act === 'collapse') {
        if (peek !== null) peek = false;
        else [why, aside] = ['person', false];
      } else if (act === 'restore') { if (why) [why, peek] = [null, null]; }
      else if (act === 'yield') { if (!why && !aside && !looking && !event.held) why = 'content'; }
      else if (act === 'aside') aside = event.on;
      else if (event.on !== looking) [looking, peek] = [event.on, event.on && why ? true : null];
      const old = real;
      real = tuckStep(real, event);
      const where = `种子 ${seed} 第 ${i} 步 ${JSON.stringify(event)}`;
      assert.deepEqual([real.chosen, real.yielded, real.aside, real.old, isTucked(real), topTucked(real)], [why === 'person', why === 'content', aside, oldName(), why !== null, why !== null && !peek], where);
      // 没变化时原样回答（外框靠这个不重画）。
      if (act !== 'collapse' && before === [why, aside, oldName()].join()) assert.equal(real, old, where);
    }
  }
});

test('哪几块让开、细条出不出', () => {
  const off = tuckState(true);
  const out = tuckState(false);
  const aside = tuckStep(out, { type: 'aside', on: true });
  const view = (s, over = {}) => {
    const v = tuckView(s, { urgent: false, plain: true, busy: false, ...over });
    return [v.file, v.assistant, v.bar, v.strip];
  };
  assert.deepEqual(view(out), [false, false, false, false]);
  assert.deepEqual(view(off), [true, true, true, true]);
  // 要人办的话：只有左上自己出来。
  assert.deepEqual(view(off, { urgent: true }), [false, true, true, true]);
  // 拿着笔、看旧版本：底下那一条留着，也没有细条。
  assert.deepEqual(view(off, { busy: true }), [true, true, false, false]);
  assert.deepEqual(view(off, { plain: false }), [true, true, false, false]);
  // 在指：左上、右上让开，底边留着。
  assert.deepEqual(view(aside), [true, true, false, false]);
  // 收着进旧版本：两角出来；⌘\ 放回去。
  const looking = tuckStep(off, { type: 'old', on: true });
  assert.deepEqual(view(looking, { plain: false }), [false, false, false, false]);
  assert.deepEqual(view(tuckStep(looking, { type: 'toggle' }), { plain: false }), [true, true, false, false]);
});

test('收着时来了什么新的：和收起那一刻比；回复、调整各看各的，数还没到手时不算', () => {
  const { int: next } = random(17);
  let base = null;
  let frozen = null;
  for (let i = 0; i < 3000; i += 1) {
    const now = { replies: next(4), tune: next(3), fresh: next(5) === 0 };
    const away = next(3) !== 0;
    const settled = { replies: next(5) !== 0, tune: next(5) !== 0 };
    base = baseline(base, now, away, settled);
    // 笨办法：回复、调整各记住上一次「不该停住」时的数。
    if (!(away && settled.replies && frozen !== null)) frozen = { ...now, tune: frozen?.tune ?? now.tune, fresh: frozen?.fresh ?? now.fresh };
    if (!(away && settled.tune && i > 0)) frozen = { ...frozen, tune: now.tune, fresh: now.fresh };
    assert.deepEqual(base, frozen, `第 ${i} 个`);
    const news = newsOf(base, now);
    assert.equal(news.replies, now.replies > frozen.replies ? now.replies - frozen.replies : 0, `第 ${i} 个：回话`);
    const more = now.tune > frozen.tune ? now.tune - frozen.tune : 0;
    // 数没变、换了一块没看过的也算一块。
    assert.equal(news.tune, more === 0 && now.fresh && !frozen.fresh ? 1 : more, `第 ${i} 个：调整`);
  }
  assert.deepEqual(newsOf(null, { replies: 9, tune: 9, fresh: true }), { replies: 0, tune: 0 });
});

test('那一句怎么说', () => {
  assert.equal(SAY_MS, 5000);
  const say = (replies, tune) => newsWords({ replies, tune });
  assert.equal(say(0, 0), null);
  assert.equal(say(1, 0), '助手回了一句');
  assert.equal(say(3, 0), '助手回了 3 句');
  assert.equal(say(0, 1), '助手给了一块新的调整');
  assert.equal(say(0, 2), '助手给了 2 块新的调整');
  assert.equal(say(2, 1), '助手回了 2 句、给了 1 块调整');
});

test('「看看」开哪一条：助手最后回话的那一条', async () => {
  const { agentReplies, latestReplied } = await editorSource({})('editor-kit/src/collab/comments');
  const said = (kind, at) => ({ author: { kind }, at: `2026-01-01T00:00:${at}Z` });
  const threads = [
    { id: 'a', messages: [said('person', '01'), said('agent', '09')] },
    { id: 'b', messages: [said('agent', '05'), said('person', '30')] },
    { id: 'c', messages: [said('person', '40')] },
  ];
  assert.equal(latestReplied(threads).id, 'a', '别人后说的话不算');
  threads[1].messages.push(said('agent', '31'));
  assert.equal(latestReplied(threads).id, 'b');
  assert.equal(agentReplies(threads), 3);
  assert.equal(latestReplied([threads[2]]), undefined);
});
