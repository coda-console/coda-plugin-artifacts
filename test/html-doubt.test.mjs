// 只能猜的那一处，记在账上：网页别处再怎么改，也不会从「可能是」变成「多半是」；换一个会话、重开一页还是猜的。原话两头又对上了（撤销、恢复旧版本）才回到原来那一档。
import assert from 'node:assert/strict';
import { rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import * as main from '../plugin/main.mjs';
import { anchorOf, findAnchor, keepAnchor } from '../plugin/lib/html/anchor.mjs';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { htmlFormat } from '../plugin/lib/formats/html.mjs';
import { TEXT_KIND } from '../plugin/lib/protocols.mjs';
import { seenFor } from '../plugin/lib/seen.mjs';
import { pageTools } from '../plugin/view/host/capabilities/page-comments.mjs';
import { setup, workspaceOf } from './support/mock-coda.mjs';

const NAME = 'index.html';
const card = ([name, words]) => `<section class="plan">\n<h3>${name}</h3>\n<p>${words}</p>\n<button>立即购买</button>\n</section>\n`;
const page = (...cards) => `<!doctype html>\n<h1>选一个合适的</h1>\n${cards.map(card).join('')}<footer>有问题找客服。</footer>\n`;
const [ONE, TWO, TEAM] = [['个人版', '一个人用，随时能退'], ['学生版', '凭学生证半价，按学期付'], ['团队版', '十个人以内，按月结算']];
const MORE = ['学生版', '凭学生证半价，按学期付，送一个月'];
// 批注在学生版上；这一张抄成一样的两份，分不清哪份是原来的；再改其中一份，就只剩另一份和原话像。
const [START, TWICE, ...CHANGED] = [page(ONE, TWO, TEAM), page(ONE, TWO, TWO, TEAM), page(ONE, MORE, TWO, TEAM), page(ONE, TWO, MORE, TEAM)];
const at = (text, tag, n) => anchorOf(text, pageOf(text).byTag.get(tag)[n].n);
const doubtOf = ({ element }) => element.doubt;

for (const way of ['经工具写', '外面直接改', '没开着时改']) {
  test(`${way}：猜的那一处，别处再改几个字还是猜的，信里不说「多半是」；换一个会话重开也一样；撤销回来又说得准`, async (t) => {
    const env = await setup();
    env.mock.threads.s2 = workspaceOf(env.workspace);
    const file = join(env.workspace, NAME);
    const swap = async (text) => {
      await writeFile(`${file}.new`, text);
      await rename(`${file}.new`, file);
    };
    const reopen = async (session, between = () => {}) => {
      await main.buffer.close();
      await seenFor(main.buffer, env.state).settled();
      await between();
      await main.activate(env.mock.coda);
      return (await main.buffer.open({ session, path: NAME })).id;
    };
    await writeFile(file, START);
    await main.activate(env.mock.coda);
    t.after(() => main.buffer.close().catch(() => {}));
    const { id } = await main.buffer.open({ session: 's1', path: NAME });
    const change = {
      async 经工具写(text) {
        const { hash } = await env.mock.invoke(TEXT_KIND, 'read', { file: NAME }, 's1');
        await env.mock.invoke(TEXT_KIND, 'write', { file: NAME, content: text, hash }, 's1');
      },
      async 外面直接改(text) {
        await main.buffer.flush(id);
        await swap(text);
        await main.buffer.snapshot(id, { checkDisk: true });
      },
      没开着时改: (text) => reopen('s1', () => swap(text)),
    }[way];
    const marks = [];
    for (const tag of ['section', 'h3', 'button']) marks.push(await main.comments.create(id, { anchor: '', label: tag, location: at(START, tag, 1), text: '改一下' }));
    /** 每一条现在有几分准，以及写给助手的那一句。 */
    const said = async (where = id) => Promise.all(marks.map(async (one) => {
      const thread = await main.comments.thread(where, one.id);
      const { documents } = await main.buffer.snapshot(where);
      return [findAnchor(documents[0].data.text, thread.location).sure, htmlFormat.describeAnchor(thread, new Map(documents.map(({ path, data }) => [path, data]))).slice(0, 3)];
    }));
    const guessed = Array(3).fill(['guess', '说不准']);
    await change(TWICE);
    assert.deepEqual(await said(), guessed, '抄成两份');
    for (const text of CHANGED) {
      await change(text);
      assert.deepEqual(await said(), guessed, '改了其中一份');
    }
    assert.deepEqual(await said(await reopen('s2')), guessed, '换一个会话重开');
    await change(START);
    assert.deepEqual((await said()).map(([sure]) => sure), Array(3).fill('exact'), '改回去');
  });
}

test('助手处理自己这一条、用改几处的写法：猜的时候回答里说是猜的，账上也还是猜的', async (t) => {
  const env = await setup();
  await writeFile(join(env.workspace, NAME), TWICE);
  await main.activate(env.mock.coda);
  t.after(() => main.buffer.close().catch(() => {}));
  const { id } = await main.buffer.open({ session: 's1', path: NAME });
  const location = keepAnchor(at(START, 'section', 1), START, TWICE);
  const one = await main.comments.create(id, { anchor: '', label: '卡片', location, text: '改一下' });
  await main.comments.send(id, one.id, { session: 's1' });
  await env.mock.invoke(TEXT_KIND, 'read', { file: NAME }, 's1');
  // 先改别处，再改和它一样的另一份：没猜中的那份变了，剩下的也不因此说准。
  for (const [old, next] of [['一个人用', '一个人用着'], [`${card(TWO)}${card(TEAM)}`, `${card(['全家福', '五口人一起用，按年付'])}${card(TEAM)}`]]) {
    const done = await env.mock.invoke(TEXT_KIND, 'write', { file: NAME, item: one.id, edits: [{ old, new: next }] }, 's1');
    assert.equal(done.anchor.places[0].sure, 'guess', JSON.stringify(done.anchor));
    const text = (await main.buffer.snapshot(id)).documents[0].data.text;
    const thread = await main.comments.thread(id, one.id);
    assert.equal(findAnchor(text, thread.location).sure, 'guess');
    assert.deepEqual(doubtOf(thread.location), doubtOf(location));
  }
});

test('写了一半的话也一样：猜的接着是猜的，改回去又说得准', () => {
  let anchor = pageTools.anchor(START, { n: pageOf(START).byTag.get('button')[1].n, tag: 'button', wide: 390, size: [300, 40] });
  const steps = [START, TWICE, ...CHANGED, START];
  const said = steps.slice(1).map((text, n) => {
    anchor = pageTools.follow(anchor, steps[n], text);
    return pageTools.target(text, anchor).sure;
  });
  assert.deepEqual(said, ['guess', 'guess', 'guess', 'exact']);
});

test('账上只记一次：已经记着是猜的，别处再改不重写；记着的那一笔不动原话', () => {
  const first = at(START, 'h3', 1);
  const next = keepAnchor(first, START, TWICE);
  assert.deepEqual(next, { ...first, element: { ...first.element, doubt: next.element.doubt } });
  assert.equal(next.element.doubt.length, 2);
  assert.equal(keepAnchor(next, TWICE, CHANGED[0]), null);
  assert.deepEqual(keepAnchor(next, TWICE, START), first);
});

test('本来就是「多半是」的，猜过以后改回去，最多还是「多半是」', () => {
  const one = pageOf(START).byTag.get('h3')[1];
  const likely = anchorOf(START, one.n, { sure: 'likely' });
  const back = keepAnchor(keepAnchor(likely, START, TWICE), TWICE, START);
  assert.deepEqual([back, findAnchor(START, back).sure], [likely, 'likely']);
});

test('抄成一样的两份以后，不管哪一份整个换掉，剩下的那份和原话一字不差也还是猜的', () => {
  for (const tag of ['section', 'h3', 'button']) {
    const kept = keepAnchor(at(START, tag, 1), START, TWICE);
    for (const n of [1, 2]) {
      const after = page(...[ONE, TWO, TWO, TEAM].with(n, ['全家福', '五口人一起用，按年付']));
      const location = keepAnchor(kept, TWICE, after) ?? kept;
      assert.match(findAnchor(after, location).sure, /^(?:guess|gone)$/, `${tag}，换掉第 ${n + 1} 张`);
    }
  }
});

test('那一块回来了：外面一层也一样、或它原来就装着猜的那一处才算；另一块改成了它的样子不算', () => {
  const list = (...items) => `<ul>\n${items.map((words) => `<li>${words}</li>\n`).join('')}</ul>\n`;
  const whole = (one, two, end = '最后一行') => `<!doctype html>\n<body>\n<h1>带什么</h1>\n${list(...one)}<h2>第二天</h2>\n${list(...two)}<footer>${end}</footer>\n</body>\n`;
  const [first, less, second] = [['带上水杯', '穿平底鞋', '带上水杯'], ['穿平底鞋', '带上水杯'], ['早点睡觉', '晚点起床']];
  const start = whole(first, second);
  const guess = whole(less, second);
  const kept = keepAnchor(at(start, 'li', 2), start, guess);
  assert.deepEqual([findAnchor(guess, kept).sure, Array.isArray(doubtOf(kept))], ['guess', true]);
  const said = (after) => findAnchor(after, keepAnchor(kept, guess, after) ?? kept).sure;
  assert.equal(said(start), 'exact', '撤销');
  assert.equal(said(whole(first, second, '最后两行')), 'exact', '放回来时别处也改了：那一排原来就装着它');
  assert.match(said(whole(['换成别的', '也换成别的'], first)), /^(?:guess|gone)$/, '第二排改成了第一排原来的样子');
});

test('拆掉外面那层壳再包回来：外面也一模一样，说得准；别处同时也改了就不说准', () => {
  const [first, one] = ['乙', '甲'].map((name) => card([name, '一样。']));
  const inside = one + one;
  const whole = (middle, end = '最后一行') => `<!doctype html>\n<body>\n<h1>都在这里</h1>\n${middle}<footer>${end}</footer>\n</body>\n`;
  const [start, bare] = [whole(`${first}<div class="all">\n${inside}</div>\n`), whole(first + inside)];
  const kept = keepAnchor(at(start, 'section', 1), start, bare);
  assert.deepEqual([findAnchor(bare, kept).sure, Array.isArray(doubtOf(kept))], ['guess', true]);
  assert.equal(findAnchor(start, keepAnchor(kept, bare, start)).sure, 'exact');
  const other = whole(`${first}<div class="all">\n${inside}</div>\n`, '最后两行');
  assert.equal(findAnchor(other, keepAnchor(kept, bare, other) ?? kept).sure, 'guess');
});

test('猜着的连同那一排都没了，放回来时别处又多出一样的：重新记的也还是猜的', () => {
  const list = (...items) => `<ul>\n${items.map((words) => `<li>${words}</li>\n`).join('')}</ul>\n`;
  const whole = (...parts) => `<!doctype html>\n<body>\n<h1>带什么</h1>\n${parts.join('')}<footer>最后一行</footer>\n</body>\n`;
  const less = list('带上水杯', '带上水杯', '穿平底鞋');
  const [start, guess, gone, back] = [whole(list('带上水杯', '带上水杯', '带上水杯')), whole(less), whole(), whole(less, list('带上水杯'))];
  const kept = keepAnchor(at(start, 'li', 2), start, guess);
  assert.equal(findAnchor(guess, kept).sure, 'guess');
  const lost = keepAnchor(kept, guess, gone);
  assert.equal(findAnchor(gone, lost).sure, 'gone');
  assert.equal(findAnchor(back, keepAnchor(lost, gone, back)).sure, 'guess');
});

test('猜的时候删掉的，恢复旧版本回到猜的那时：还是猜的', () => {
  const kept = keepAnchor(at(START, 'section', 1), START, TWICE);
  const gone = keepAnchor(kept, TWICE, page(ONE, TEAM));
  assert.equal(findAnchor(page(ONE, TEAM), gone).sure, 'gone');
  const back = keepAnchor(gone, page(ONE, TEAM), TWICE);
  assert.deepEqual([findAnchor(TWICE, back).sure, doubtOf(back)], ['guess', doubtOf(kept)]);
});

test('没写 body 的网页：删掉以后接着改别处不出错，还是没了；整页退回去就回来', () => {
  const [gone, later] = [page(ONE, TEAM), page(ONE, ['团队版', '二十个人以内，按月结算'])];
  const kept = keepAnchor(at(START, 'button', 1), START, TWICE);
  const lost = keepAnchor(kept, TWICE, gone);
  assert.equal(keepAnchor(lost, gone, later), null);
  assert.equal(findAnchor(later, lost).sure, 'gone');
  assert.equal(findAnchor(TWICE, keepAnchor(lost, later, TWICE)).sure, 'guess');
});

test('一开始就认不出的那一条：记一笔没了，接着改别处不出错', () => {
  const [strange, gone, later] = [at(page(TWO, TWO), 'h3', 0), page(ONE, TEAM), page(TEAM, ONE)];
  const lost = keepAnchor(strange, gone, later);
  assert.deepEqual(lost.element.gone, []);
  assert.equal(keepAnchor(lost, later, gone), null);
});

test('一层没名字的壳拆掉，同一步又给旁边那一块包上一层：原来那层没了，不说可能是新包的那层', { todo: '等修：说成「可能是」新包的那一层' }, () => {
  const list = '<ul>\n<li>带上水杯</li>\n<li>穿平底鞋</li>\n</ul>\n';
  const cards = `${card(TWO)}${card(TWO)}`;
  const whole = (middle) => `<!doctype html>\n<body>\n<h3>出发以前先把东西备好</h3>\n${middle}<footer>最后一行</footer>\n</body>\n`;
  const [before, after] = [whole(`${list}<div>\n${cards}</div>\n`), whole(`<div>\n${list}</div>\n${cards}`)];
  const next = keepAnchor(at(before, 'div', 0), before, after);
  assert.equal(findAnchor(after, next).sure, 'gone');
});
