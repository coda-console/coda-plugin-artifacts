// 批注跟随里和线程列表、存锚有关的几步（markdown-editor/src/keeper.ts）：草稿发出去、列表迟到、锚没存上再试。
import assert from 'node:assert/strict';
import test from 'node:test';
import { textTools as tools } from '../plugin/view/host/capabilities/text-comments.mjs';
import { draftSlot } from '../vendor/open-artifacts/packages/markdown-editor/src/keeper.ts';
import { createKeeper } from './support/headless-markdown.mjs';
import { tick, virtualClock } from './support/sync-world.mjs';

const DOC = '甲组：发布前先备份。\n\n乙组：发布前先备份。\n\n丙组：发布前先备份。\n';
const second = { from: DOC.indexOf('先备份', DOC.indexOf('乙')), to: DOC.indexOf('先备份', DOC.indexOf('乙')) + 3 };

function start() {
  const clock = virtualClock();
  const w = { text: DOC, threads: [], moves: [], answer: async () => {}, clock };
  w.keeper = createKeeper({
    tools, clock,
    text: () => w.text,
    threads: () => w.threads,
    move: (thread, to, from) => {
      w.moves.push({ id: thread.id, to, from });
      return w.answer(thread, to, from);
    },
    onSettled: () => {},
  });
  w.edit = (from, to, insert, byPerson = true) => {
    const before = w.text;
    w.text = before.slice(0, from) + insert + before.slice(to);
    w.keeper.moved([{ oldStart: from, oldEnd: to, newStart: from, newEnd: from + insert.length }], byPerson, () => before);
  };
  w.says = (id) => { const at = w.keeper.at(id); return at && w.text.slice(at.from, at.to); };
  w.settle = async () => { w.keeper.saved(); await clock.run(Infinity, tick); };
  return w;
}
const thread = (id, anchor) => ({ id, anchor, status: 'open', location: {} });
const draftOf = (w) => tools.anchor(w.text, second);
/** 起笔一条草稿：回答它在锚跟踪里的名字。 */
const begin = (w, anchor = draftOf(w)) => {
  w.keeper.hold([anchor]);
  return draftSlot(anchor);
};

test('草稿发出去成了线程：接着指原来那段，不照锚重新找；路上字又变了也存一次新锚', async () => {
  const w = start();
  const slot = begin(w);
  const sent = w.keeper.anchorOf(slot);
  // 在路上时，引文前后的字都改了，照旧锚已经认不出。
  w.edit(second.to, second.to + 1, '好！', false);
  w.edit(second.from - 5, second.from, '每次都', false);
  const at = w.keeper.at(slot);
  w.threads = [thread('t1', sent)];
  w.keeper.hold([]);
  assert.deepEqual(w.keeper.at('t1'), at);
  await w.clock.run(Infinity, tick);
  assert.equal(w.moves.length, 1);
  assert.deepEqual(tools.locate(w.text, w.moves[0].to), { ...at, sure: true });
});

test('草稿的位子已经换成下一条时，上一条不会接到新草稿的位置上', () => {
  const w = start();
  const slot = begin(w);
  const sent = w.keeper.anchorOf(slot);
  w.keeper.hold([tools.anchor(DOC, { from: 0, to: 2 })]);
  w.threads = [thread('t1', sent)];
  w.keeper.hold([tools.anchor(DOC, { from: 0, to: 2 })]);
  assert.deepEqual(w.keeper.at('t1'), second);
  assert.equal(w.says(draftSlot(tools.anchor(DOC, { from: 0, to: 2 }))), '甲组');
  assert.equal(w.says(slot), null);
});

test('早一点的列表里还没有它：回来时位置没丢', () => {
  const w = start();
  const one = thread('t1', draftOf(w));
  w.threads = [one];
  w.keeper.hold([]);
  w.threads = [];
  w.keeper.hold([]);
  assert.equal(w.keeper.at('t1'), null);
  w.edit(second.to, second.to + 1, '好！');
  w.edit(second.from - 5, second.from, '每次都');
  w.threads = [one];
  w.keeper.hold([]);
  assert.equal(w.says('t1'), '先备份');
});

test('锚没存上（别处先挪了）：批注有变化时再核对一遍；存上了就不再存', async () => {
  const w = start();
  w.threads = [thread('t1', draftOf(w))];
  w.keeper.hold([]);
  w.answer = async () => { throw new Error('别处改过了'); };
  w.edit(second.from, second.to, '务必备份');
  await w.settle();
  assert.equal(w.moves.length, 1);
  // 别处存的那个锚是按以前的字建的。
  w.answer = async (_, to) => { w.threads = [thread('t1', to)]; };
  w.threads = [thread('t1', tools.anchor(`开头。\n${DOC}`, { from: second.from + 4, to: second.to + 4 }))];
  w.keeper.hold([]);
  await w.clock.run(Infinity, tick);
  assert.equal(w.moves.length, 2);
  assert.equal(tools.quote(w.moves[1].to), '务必备份');
  w.keeper.hold([]);
  await w.settle();
  assert.equal(w.moves.length, 2);
});

test('断线时锚没存上：连上以后批注、正文都没有新的变化，也自己补上；页面关了就不再试', async () => {
  const w = start();
  w.threads = [thread('t1', draftOf(w))];
  w.keeper.hold([]);
  let online = false;
  w.answer = async (_, to) => {
    if (!online) throw Object.assign(new Error('Failed to fetch'), { code: 'unavailable' });
    w.threads = [thread('t1', to)];
  };
  w.edit(second.from, second.to, '务必备份');
  w.keeper.saved();
  await w.clock.run(w.clock.now() + 5_000, tick);
  const tries = w.moves.length;
  assert.ok(tries >= 2 && tries <= 5, `断线时试了 ${tries} 次`);
  online = true;
  await w.clock.run(Infinity, tick);
  assert.equal(w.moves.length, tries + 1);
  assert.equal(tools.quote(w.threads[0].anchor), '务必备份');
  // 又断了，页面关掉：在路上的那次失败了也不再排。
  online = false;
  w.edit(second.from, second.from + 4, '先做备份');
  w.keeper.saved();
  await w.clock.run(w.clock.now() + 700, tick);
  w.keeper.stop();
  const last = w.moves.length;
  await w.clock.run(Infinity, tick);
  assert.equal(w.moves.length, last);
});

test('照改之前的字写下批注，别处的改动后来才套进来：不用等人再打字，锚就换成现在的', async () => {
  const w = start();
  const old = draftOf(w);
  w.threads = [thread('t1', old)];
  w.keeper.hold([]);
  await w.settle();
  assert.equal(w.moves.length, 0);
  // 前后文都换了，照旧锚认不出。
  const at = w.text.indexOf('乙组：发布前');
  w.edit(at, at + 6, '第二小组在上线之前要', false);
  const after = w.text.indexOf('。', w.text.indexOf('先备份', at));
  w.edit(after, after + 1, '好所有数据再开始动手，不要省', false);
  await w.clock.run(Infinity, tick);
  assert.equal(w.moves.length, 1);
  const found = tools.locate(w.text, w.moves[0].to);
  assert.equal(found.from, w.text.indexOf('先备份', w.text.indexOf('第二小组')));
});

test('正文静下来之后才送到的锚，指的是另一处一样的话：换回来，只换一次，不和别的页面来回换', async () => {
  const w = start();
  w.threads = [thread('t1', draftOf(w))];
  w.keeper.hold([]);
  await w.settle();
  const [here, other] = [second.from, DOC.indexOf('先备份')];
  const wrong = tools.anchor(w.text, { from: other, to: other + 3 });
  const send = async () => {
    w.threads = [thread('t1', wrong)];
    w.keeper.hold([]);
    await w.clock.run(Infinity, tick);
  };
  await send();
  assert.equal(w.keeper.at('t1').from, here);
  assert.equal(w.moves.length, 1);
  assert.equal(tools.locate(w.text, w.moves[0].to).from, here);
  w.threads = [thread('t1', w.moves[0].to)];
  w.keeper.hold([]);
  await send();
  assert.equal(w.moves.length, 1);
});

test('草稿发出去、回答还没到，模块已经跟着别处的改动换过它的锚：回答一到就接上草稿的位置', async () => {
  const w = start();
  const slot = begin(w);
  const sent = w.keeper.anchorOf(slot);
  // 列表先到，里面的锚已经不是发出去的那个，照它找到的是另一处。
  const other = DOC.indexOf('先备份');
  w.threads = [thread('t1', tools.anchor(w.text, { from: other, to: other + 3 }))];
  w.keeper.hold([draftOf(w)]);
  w.keeper.became('t1', sent);
  w.keeper.hold([]);
  assert.equal(w.keeper.at('t1').from, second.from);
  await w.clock.run(Infinity, tick);
  assert.equal(tools.locate(w.text, w.moves[0].to).from, second.from);
});

test('存着的锚换成了正文里已经没有的话，字早就到齐了：不用等别的改动，自己再核对一次，不一直指着旧的地方', async () => {
  const w = start();
  w.threads = [thread('t1', draftOf(w))];
  w.keeper.hold([]);
  await w.settle();
  assert.equal(w.says('t1'), '先备份');
  // 锚是照另一份字建的：那句话里多几个字，这份正文里没有。
  const other = '丁组：请把所有材料交给值班的人。\n';
  w.threads = [thread('t1', tools.anchor(other, { from: 3, to: 15 }))];
  w.keeper.hold([]);
  assert.equal(w.says('t1'), '先备份', '字可能还没到，先留着');
  await w.clock.run(Infinity, tick);
  assert.equal(w.keeper.at('t1'), null);
});

test('别处刚把引文连同旁边的字整段换过，还没停下来核对就发出：不引人没选过的字；认得出的引现在的字', async () => {
  const w = start();
  const anchor = draftOf(w);
  const slot = begin(w, anchor);
  w.edit(second.from - 1, second.to + 1, '后再说。\n新来的一行', false);
  assert.equal(w.keeper.anchorOf(slot), null, '换上去的整段不当成引文，用选中时的那句');
  w.threads = [thread('t1', anchor)];
  w.keeper.hold([]);
  await w.settle();
  assert.equal(w.says('t1'), null);
  assert.deepEqual(w.moves, [], '早发晚发都一样：脱锚，不存别的');

  const near = start();
  const its = begin(near);
  near.edit(second.from, second.to, '先备好', false);
  assert.equal(tools.quote(near.keeper.anchorOf(its)), '先备好');
});

test('原话跟着草稿发出去，改了那几个字挪过锚还在，说得出原来说的是什么', async () => {
  const w = start();
  const slot = begin(w);
  const sent = w.keeper.anchorOf(slot);
  assert.equal(JSON.parse(sent).said, '先备份');
  w.threads = [thread('t1', sent)];
  w.keeper.became('t1', sent);
  w.keeper.hold([]);
  // 人把那几个字改了一个：停手后换锚。
  w.edit(second.from + 1, second.to, '快照');
  await w.settle();
  const moved = w.moves.at(-1).to;
  assert.equal(JSON.parse(moved).quote, '先快照');
  assert.equal(JSON.parse(moved).said, '先备份');
  assert.equal(tools.said(moved, '先快照'), '先备份');
  assert.equal(tools.said(moved, '先备份'), null);
  // 从前的批注没记原话：挪了也不补。
  const old = JSON.stringify({ ...JSON.parse(sent), said: undefined });
  assert.equal(JSON.parse(tools.anchor(w.text, second, old)).said, undefined);
});
