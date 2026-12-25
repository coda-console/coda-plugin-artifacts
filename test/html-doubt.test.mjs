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
  assert.deepEqual(next, { ...first, element: { ...first.element, doubt: true } });
  assert.equal(keepAnchor(next, TWICE, CHANGED[0]), null);
  assert.deepEqual(keepAnchor(next, TWICE, START), first);
});

test('本来就是「多半是」的，猜过以后改回去，最多还是「多半是」', () => {
  const one = pageOf(START).byTag.get('h3')[1];
  const likely = anchorOf(START, one.n, { sure: 'likely' });
  const back = keepAnchor(keepAnchor(likely, START, TWICE), TWICE, START);
  assert.deepEqual([back, findAnchor(START, back).sure], [likely, 'likely']);
});

test('猜的时候，另一份和原话一字不差，可改之前它就在：不算原话对上', () => {
  // 抄成两份以后猜着的那一份整个换掉了，剩下的另一份就是原话。分不清原来说的是哪份，不说准，也不说多半是。
  for (const tag of ['section', 'h3', 'button']) {
    const kept = keepAnchor(at(START, tag, 1), START, TWICE);
    const guess = findAnchor(TWICE, kept).element;
    const n = pageOf(TWICE).byTag.get(tag).indexOf(guess);
    const cards = [ONE, TWO, TWO, TEAM].with(n, ['全家福', '五口人一起用，按年付']);
    const after = page(...cards);
    const location = keepAnchor(kept, TWICE, after) ?? kept;
    assert.match(findAnchor(after, location).sure, /^(?:guess|gone)$/, tag);
  }
});

test('猜的时候删掉的，恢复旧版本回到猜的那时：还是猜的', () => {
  const kept = keepAnchor(at(START, 'section', 1), START, TWICE);
  const gone = keepAnchor(kept, TWICE, page(ONE, TEAM));
  assert.equal(findAnchor(page(ONE, TEAM), gone).sure, 'gone');
  const back = keepAnchor(gone, page(ONE, TEAM), TWICE);
  assert.deepEqual([findAnchor(TWICE, back).sure, doubtOf(back)], ['guess', true]);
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
