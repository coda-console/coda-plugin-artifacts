// 人在外框的输入框里写着时，键盘归谁（editor-kit 的 frame/writing.ts）：只测判断。真的焦点在 scripts/harness-html.mjs 的 guard-* 和 harness-inside.mjs 的「外面在写」里走。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createWriting, TAKES, WITHIN_MS } from '../vendor/open-artifacts/packages/editor-kit/src/frame/writing.ts';
import { random } from './support/random.mjs';

const field = (name = '留话') => ({ field: name, taken: false, over: false });
const taken = (over = false) => ({ field: null, taken: true, over });
const NONE = { field: null, taken: false, over: false };

test('没有输入框在用：网页随时拿得到键盘', () => {
  const writing = createWriting();
  for (let now = 0; now < 1000; now += 16) assert.equal(writing.look(taken(now % 3 === 0), now), 'none');
  assert.equal(writing.look(NONE, 2000), 'none');
});

test('写着时被拿走就放回；从一个框换到另一个还是在写；自己去点别的、框没了就是写完了', () => {
  const writing = createWriting();
  assert.equal(writing.look(field(), 0), 'begin');
  assert.equal(writing.look(field(), 16), 'none');
  assert.equal(writing.look(taken(), 32), 'back');
  assert.equal(writing.field, '留话', '放回到哪');
  assert.equal(writing.look(field(), 48), 'none', '放回去了不用再说一遍');
  assert.equal(writing.look(field('回复'), 64), 'none');
  assert.equal(writing.field, '回复');
  assert.equal(writing.look(NONE, 80), 'end');
  assert.equal(writing.field, null);
  assert.equal(writing.look(taken(), 96), 'none');
});

test('人按了网页：指针在网页上、口子上也说了才算；只有一样的算抢；等不到那一句的放回', () => {
  const start = (now) => { const writing = createWriting(); writing.look(field(), now); return writing; };
  let writing = start(0);
  writing.pressed(100);
  assert.equal(writing.look(taken(true), 110), 'end', '先听说、后看见');
  writing = start(0);
  assert.equal(writing.look(taken(true), 100), 'none', '指针在上面，等一等那句话');
  writing.pressed(110);
  assert.equal(writing.look(taken(true), 116), 'end', '先看见、后听说');
  writing = start(0);
  writing.pressed(100);
  assert.equal(writing.look(taken(false), 110), 'back', '指针不在网页上：是冒充的');
  writing = start(0);
  writing.pressed(0);
  assert.equal(writing.look(taken(true), 700), 'none');
  assert.equal(writing.look(taken(true), 760), 'back', '很久以前按的不算');
});

test('开始写以前按过网页不算：刚指中一处就打开留话框，网页趁这时要键盘，照样放回', () => {
  const writing = createWriting();
  writing.pressed(0);
  writing.tabbed(0);
  assert.equal(writing.look(field(), 100), 'begin');
  assert.equal(writing.look(taken(true), 110), 'none');
  assert.equal(writing.look(taken(true), 170), 'back');
});

test('输入框收掉了，放不回去：不算在写，也不算网页抢；攒多少回都不停它', () => {
  const writing = createWriting();
  for (let now = 0; now < 5000; now += 100) {
    writing.look(field(), now);
    assert.equal(writing.look(taken(), now + 16), 'back');
    writing.gone();
    assert.equal(writing.field, null);
    assert.equal(writing.look(taken(), now + 32), 'none');
  }
});

test('按 Tab 走进网页的不拦', () => {
  const writing = createWriting();
  writing.look(field(), 0);
  writing.tabbed(100);
  assert.equal(writing.look(taken(), 110), 'end');
});

test('短时间里抢个没完才停；隔得开的一直只放回；停过以后从头数', () => {
  const writing = createWriting();
  writing.look(field(), 0);
  const steal = (now) => { const said = writing.look(taken(), now); writing.look(field(), now + 1); return said; };
  let now = 100;
  for (let round = 0; round < 2; round += 1) {
    for (let i = 0; i < TAKES; i += 1) assert.equal(steal(now += 50), 'back');
    assert.equal(steal(now += 50), 'stop');
    assert.equal(writing.field, '留话', '停了网页，人接着写');
  }
  now += WITHIN_MS;
  for (let i = 0; i < 100; i += 1) assert.equal(steal(now += WITHIN_MS / TAKES), 'back');
});

test('随机先后：键盘在网页手里一回只有四种下场，没在写时从不动它', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const { int } = random(seed);
    const writing = createWriting();
    let now = 0;
    let busy = false;
    let waited = 0;
    for (let i = 0; i < 200; i += 1) {
      now += 1 + int(40);
      const what = int(6);
      if (what === 0) writing.pressed(now);
      const seen = what < 3 ? field() : what === 3 ? NONE : taken(int(2) === 0);
      const said = writing.look(seen, now);
      if (seen.field) assert.equal(said, busy ? 'none' : 'begin');
      else if (!busy) assert.equal(said, 'none');
      else if (!seen.taken) assert.equal(said, 'end');
      waited = said === 'none' && seen.taken && busy ? waited + 1 : 0;
      assert.ok(waited < 60, '不会一直等着');
      busy = writing.field !== null;
      if (said === 'end') assert.equal(busy, false);
      if (said === 'back' || said === 'stop') assert.equal(busy, true);
    }
  }
});
