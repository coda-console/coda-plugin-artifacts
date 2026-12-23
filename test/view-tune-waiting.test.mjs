// 文档面板的迟到采纳：改动可能已经在正文里、撤销那一步还没记下的时候，撤销、重做、按钮怎么办（docs/runtime.md 的采纳一节）。
// 整套接到底（support/tune-page.mjs），正文和撤销历史是编辑器自己的。
import assert from 'node:assert/strict';
import test from 'node:test';
import { textTools } from '../plugin/view/host/capabilities/text-comments.mjs';
import { headlessEditor } from './support/headless-markdown.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { rounds as placeRounds } from './support/tune-places.mjs';
import { rounds as pageRounds } from './support/tune-page-rounds.mjs';
import { tunePage } from './support/tune-page.mjs';

const LONG = '第二段说得很细，细到不必要。';
const SHORT = '第二段。';
const DOC = `# 题\n\n第一段。\n\n${LONG}\n\n第三段。\n\n第四段。\n`;
// 0.6 只把第二段说短，1 连第三段也说短。
const COMPUTE = `(inputs, artifact, kit) => [
  ...(inputs.brief > 0.5 ? kit.replace(${JSON.stringify(LONG)}, ${JSON.stringify(SHORT)}) : []),
  ...(inputs.brief > 0.8 ? kit.replace('第三段。', '三。') : []),
]`;
const short = (text) => text.replace(LONG, SHORT);
const shortest = (text) => short(text).replace('第三段。', '三。');
const early = (text) => text.replace('第四段。', '第四段。早。');
const titled = (text) => text.replace('# 题', '# 题目');
const far = (text) => text.replace('第一段。', '第一段。别处。');

const setup = (t) => tunePage(t, { content: DOC, compute: COMPUTE, anchor: '第一段。', real: true, controls: [{ id: 'brief', kind: 'slider', label: '详略', min: 0, max: 1, step: 0.1, value: 0 }] });

async function draw(page, brief) {
  const drawn = page.draws();
  page.panel.set({ brief });
  await waitFor(() => page.draws() > drawn && page.panel.state().ready, '效果画出来');
}
/** 打开一页，先在第四段打几个字（撤销历史里比采纳早的一步）。 */
async function started(t, brief = 1) {
  const env = await setup(t);
  const page = await env.open();
  page.type(early(page.value()));
  await env.onDisk(early(DOC));
  await draw(page, brief);
  return {
    ...env, page,
    asked: () => env.net.calls.filter((path) => path.includes('/operations/')).length,
    /** 正文、文件里都是 `text`，按钮听说的和实际的一样。 */
    async is(text) {
      await waitFor(() => page.value() === text, `正文没到：${JSON.stringify(page.value())}`);
      await env.onDisk(text);
      assert.deepEqual(page.told(), page.can());
    },
    /** 正文此刻就是 `text`（没有要等的），按钮是 `can`。 */
    still(text, can) {
      assert.equal(page.value(), text);
      assert.deepEqual([page.told(), page.can()], [can, can]);
    },
  };
}
/** 采纳而回答都丢了（`commits`：到底写没写成）。 */
async function unsure(t, commits, brief) {
  const env = await started(t, brief);
  const outage = env.net.outage(commits);
  await env.page.panel.adopt();
  assert.equal(env.page.panel.state().unsure, 1);
  return { ...env, outage, settled: () => waitFor(() => env.page.panel.state().unsure === 0, '弄清了', 15_000) };
}
/** 写成了、改动已经到了正文，回执还没查到（`answer()` 放它过来）。 */
async function arrived(t) {
  const env = await unsure(t, 'written');
  await env.is(shortest(early(DOC)));
  const answer = env.net.hold('/operations/');
  env.outage.over();
  return { ...env, answer };
}
/** 没写成、正文却已经越过依据（别处改过），回执还没查到。 */
async function passed(t) {
  const env = await unsure(t, 'never');
  await env.agent('第一段。', '第一段。别处。');
  await env.is(far(early(DOC)));
  const answer = env.net.hold('/operations/');
  env.outage.over();
  return { ...env, answer };
}

/* ---------- 越过依据的四个来源 ---------- */

/** 查过一次说没有、当时还没越过：之后一越过就再问一次。回答问了几次的计数。 */
async function missed(t) {
  const env = await unsure(t, 'never');
  env.outage.over();
  await env.settled();
  return env;
}

test('自己写入的回执也算越过依据', async (t) => {
  const { page, asked } = await missed(t);
  page.deaf = true;
  const before = asked();
  page.type(titled(page.value()));
  await waitFor(() => asked() > before, '又问了一次', 3000);
});

test('编辑器重读到的快照也算越过依据', async (t) => {
  const { page, asked, person, net } = await missed(t);
  page.deaf = true;
  await person(far(early(DOC)));
  // 交上去对不上、重读；合并后重交的那一次扣着，不让它的回执先说。
  const release = net.holdBefore('/write', 1);
  const before = asked();
  page.type(titled(page.value()));
  await waitFor(() => asked() > before, '又问了一次', 3000);
  release();
});

/* ---------- 等着的撤销 ---------- */

test('改动已经在正文里、那一步还没记下时按撤销：先等它，记下后退它', async (t) => {
  const { page, answer, is, still, settled } = await arrived(t);
  page.type(titled(page.value()));
  await is(titled(shortest(early(DOC))));
  page.undo();
  await is(shortest(early(DOC)));
  page.undo();
  still(shortest(early(DOC)), { undo: true, redo: true });
  answer();
  await settled();
  await is(early(DOC));
  page.redo();
  await is(shortest(early(DOC)));
  page.redo();
  await is(titled(shortest(early(DOC))));
});

test('按两下：记下后退它，再退更早的；按得再多也不记到没有的步子上', async (t) => {
  const { page, answer, is, still, settled } = await arrived(t);
  for (let n = 0; n < 4; n += 1) page.undo();
  still(shortest(early(DOC)), { undo: true, redo: true });
  answer();
  await settled();
  await is(DOC);
  page.redo();
  page.redo();
  await is(shortest(early(DOC)));
  assert.equal(page.can().redo, false);
});

test('等的时候按重做：取消等待', async (t) => {
  const { page, answer, is, still, settled } = await arrived(t);
  still(shortest(early(DOC)), { undo: true, redo: false });
  page.undo();
  still(shortest(early(DOC)), { undo: true, redo: true });
  page.redo();
  still(shortest(early(DOC)), { undo: true, redo: false });
  answer();
  await settled();
  still(shortest(early(DOC)), { undo: true, redo: false });
  page.undo();
  await is(early(DOC));
});

test('等的时候又打了字：不再等', async (t) => {
  const { page, answer, is, still, settled } = await arrived(t);
  page.undo();
  page.type(titled(page.value()));
  await is(titled(shortest(early(DOC))));
  still(titled(shortest(early(DOC))), { undo: true, redo: false });
  answer();
  await settled();
  await is(titled(shortest(early(DOC))));
  page.undo();
  await is(shortest(early(DOC)));
  page.undo();
  await is(early(DOC));
});

test('没写成：等着的撤销照常退更早的', async (t) => {
  const { page, answer, is, still, settled } = await passed(t);
  page.undo();
  still(far(early(DOC)), { undo: true, redo: true });
  answer();
  await settled();
  await is(far(DOC));
  assert.equal(page.can().undo, false);
  page.redo();
  await is(far(early(DOC)));
});

/* ---------- 占位的时候 ---------- */

test('提交堵在路上又落进去：越过依据当场占位，撤销等它，之后打的字排在它上面', async (t) => {
  const { page, outage, net, is, still, settled } = await unsure(t, 'late');
  outage.over();
  await settled();
  const answer = net.hold('/operations/');
  await outage.deliver();
  await is(shortest(early(DOC)));
  page.type(titled(page.value()));
  await is(titled(shortest(early(DOC))));
  page.undo();
  await is(shortest(early(DOC)));
  page.undo();
  still(shortest(early(DOC)), { undo: true, redo: true });
  answer();
  await is(early(DOC));
});

test('占位之后打的字：查到时不用撤销也排在采纳上面', async (t) => {
  const { page, outage, net, is, settled } = await unsure(t, 'late');
  outage.over();
  await settled();
  const answer = net.hold('/operations/');
  await outage.deliver();
  await is(shortest(early(DOC)));
  page.type(titled(page.value()));
  await is(titled(shortest(early(DOC))));
  const ended = page.ended();
  answer();
  await waitFor(() => page.ended() > ended, '占的那一步了结了', 15_000);
  page.undo();
  await is(shortest(early(DOC)));
  page.undo();
  await is(early(DOC));
});

test('前一次还没了结时另一次提交正按着：它开始处的位置不被抢走', async (t) => {
  const { page, outage, net, is, settled } = await unsure(t, 'late', 0.6);
  outage.over();
  await settled();
  await draw(page, 1);
  const release = net.holdBefore('/commit');
  const commits = net.calls.filter((path) => path.endsWith('/commit')).length;
  const adopting = page.panel.adopt();
  await waitFor(() => net.calls.filter((path) => path.endsWith('/commit')).length > commits, '交了');
  page.type(titled(page.value()));
  release();
  await adopting;
  await is(titled(shortest(early(DOC))));
  page.undo();
  await is(shortest(early(DOC)));
  page.undo();
  await is(early(DOC));
  page.undo();
  await is(DOC);
});

test('回执先到、改动还没到正文：位置占在提交开始处，撤销等它到了再退', async (t) => {
  const { page, is, still, net } = await started(t);
  page.slow = true;
  const adopting = page.panel.adopt();
  await waitFor(() => net.calls.some((path) => path.endsWith('/commit')), '交了');
  await waitFor(() => page.can().undo, '提交回来了');
  page.undo();
  still(early(DOC), { undo: true, redo: true });
  page.hear();
  await adopting;
  await is(early(DOC));
  page.redo();
  await is(shortest(early(DOC)));
});

/* ---------- 能重做的步子 ---------- */

test('越过依据时占位不丢掉能重做的步子（其实没写成）', async (t) => {
  const { page, is } = await missed(t);
  const ended = page.ended();
  // 撤销本身也是一次写：它的回执让这一页越过依据，当场占位、再问。
  page.undo();
  await is(DOC);
  await waitFor(() => page.ended() > ended, '又问过了', 15_000);
  assert.deepEqual(page.can(), { undo: false, redo: true });
  page.redo();
  await is(early(DOC));
});

for (const commits of ['written', 'never']) {
  test(`提交前撤过一步、回答丢了（其实${commits === 'written' ? '写成了' : '没写成'}）：查清后能重做的和回答没丢一样`, async (t) => {
    const env = await started(t);
    const { page, is } = env;
    page.type(titled(page.value()));
    await is(titled(early(DOC)));
    page.undo();
    await is(early(DOC));
    await draw(page, 1);
    const outage = env.net.outage(commits);
    await page.panel.adopt();
    outage.over();
    await waitFor(() => page.panel.state().unsure === 0, '弄清了', 15_000);
    if (commits === 'written') {
      await is(shortest(early(DOC)));
      assert.deepEqual(page.can(), { undo: true, redo: false });
      page.undo();
      await is(early(DOC));
      return;
    }
    assert.deepEqual(page.can(), { undo: true, redo: true });
    page.redo();
    await is(titled(early(DOC)));
  });
}

test('提交按着时打了字又删掉：撤销历史里这两步只有一份', async (t) => {
  const { page, is, net } = await started(t);
  const release = net.holdBefore('/commit');
  const adopting = page.panel.adopt();
  await waitFor(() => net.calls.some((path) => path.endsWith('/commit')), '交了');
  page.type(titled(page.value()));
  page.type(early(DOC));
  release();
  await adopting;
  await is(shortest(early(DOC)));
  page.undo();
  await is(titled(shortest(early(DOC))));
  page.undo();
  await is(shortest(early(DOC)));
  page.undo();
  await is(early(DOC));
  page.undo();
  await is(DOC);
  assert.equal(page.can().undo, false);
});

/* ---------- 按钮 ---------- */

test('提交途中撤销键不响应，按钮也灭着；回来了再亮', async (t) => {
  const { page, is, still, net } = await started(t);
  const release = net.holdBefore('/commit');
  const adopting = page.panel.adopt();
  await waitFor(() => net.calls.some((path) => path.endsWith('/commit')), '交了');
  still(early(DOC), { undo: false, redo: false });
  release();
  await adopting;
  await is(shortest(early(DOC)));
  assert.deepEqual(page.can(), { undo: true, redo: false });
});

test('别处的改动让页面越过依据：占位停得住撤销了，按钮跟着亮', async (t) => {
  const env = await setup(t);
  const page = await env.open();
  await draw(page, 1);
  const outage = env.net.outage('never');
  await page.panel.adopt();
  assert.deepEqual([page.told(), page.can()], [{ undo: false, redo: false }, { undo: false, redo: false }]);
  env.net.hold('/operations/');
  await env.agent('第一段。', '第一段。别处。');
  outage.over();
  await waitFor(() => page.value() === far(DOC) && page.can().undo, '越过了');
  await waitFor(() => page.told().undo, '按钮听说了', 2000);
});

test('另一次提交按着时查清了没写成、又占了一步：欠着的两下撤销做完才占', async () => {
  let at = 0;
  const editor = headlessEditor('甲\n乙\n丙', { now: () => (at += 1000), tools: textTools, onChange: () => {} });
  editor.type(0, 1, '甲一');
  editor.type(3, 4, '乙一');
  const first = editor.port.keep(() => true, true);
  editor.undo();
  editor.undo();
  assert.equal(editor.text(), '甲一\n乙一\n丙');
  editor.port.holding(true);
  first.drop();
  editor.port.keep(() => true, true);
  editor.port.holding(false);
  await new Promise(setImmediate);
  assert.equal(editor.text(), '甲\n乙\n丙');
  assert.deepEqual([editor.steps(), editor.told()], [{ undo: true, redo: true }, { undo: true, redo: true }]);
});

/* ---------- 随机 ---------- */

test('随机 1500 轮（撤销历史这一层）：正文、撤销历史和模型一样，按钮听说的和实际的一样', { timeout: 120_000 }, async () => {
  const { failed, tags } = await placeRounds(1, (count) => count < 1500);
  assert.deepEqual(failed.map(({ seed, log, problems }) => ({ seed, log, problems })), []);
  for (const tag of ['从空文件起', '只有换行的文件', '撤销停在占位上', '重做取消等待', '欠着撤销时写成了', '欠着撤销时没写成', '按着时最上面占位', '有能重做的时占位', '占位下面垫着打的字']) assert.ok(tags.get(tag) > 0, `没走到：${tag}`);
});

test('随机 30 轮（整套接到底）：打字、撤销、重做、采纳、扣住回执、丢掉回答、迟到写成', { timeout: 120_000 }, async () => {
  const { failed, tags } = await pageRounds(1, (count) => count < 30);
  assert.deepEqual(failed.map(({ seed, log, problems }) => ({ seed, log, problems })), []);
  for (const tag of ['采纳 written', '采纳 never', '采纳 late', '采纳 slow', '撤销停在占位上']) assert.ok(tags.get(tag) > 0, `没走到：${tag}`);
});

/* ---------- 占着位的时候，人打的字又因超过 2 MB 被拒 ---------- */

const LIMIT = 2 * 1024 * 1024;
/** 离上限只差 20 字节的那份：采纳让它短下来 30 多字节，正好放得下人再打的 40 个字母。 */
const FULL = DOC + 'x'.repeat(LIMIT - 20 - Buffer.byteLength(early(DOC))) + '\n';
const more = (text) => text.replace('# 题', `# 题${'m'.repeat(40)}`);
/** 采纳的回答丢了，改动还没到正文；人接着打字，超过上限被当场拒绝。 */
async function refused(t, commits) {
  const env = await tunePage(t, { content: FULL.slice(0, -1), compute: COMPUTE, anchor: '第一段。', real: true, controls: [{ id: 'brief', kind: 'slider', label: '详略', min: 0, max: 1, step: 0.1, value: 0 }] });
  const page = await env.open();
  const START = early(FULL.slice(0, -1));
  page.type(START);
  await env.onDisk(START);
  await draw(page, 1);
  const outage = env.net.outage(commits);
  await page.panel.adopt();
  assert.equal(page.panel.state().unsure, 1);
  const writes = () => env.net.calls.filter((path) => path.endsWith('/write')).length;
  page.type(more(START));
  assert.equal(await page.binding.settled(), false, '被拒了');
  assert.equal(await env.stored(), START);
  const is = async (text, what) => {
    await waitFor(() => page.value() === text, `正文没到：${what}`);
    await waitFor(async () => (await env.stored()) === text, `没写进去：${what}`);
    assert.equal(await page.binding.settled(), true, what);
    assert.deepEqual(page.told(), page.can(), what);
  };
  return { ...env, page, outage, START, writes, is, settled: () => waitFor(() => page.panel.state().unsure === 0, '弄清了', 15_000) };
}

test('占着位时人打的字超限被拒，迟到的采纳让文档短下来：自己再交，撤销先退字再退采纳', async (t) => {
  const { page, outage, START, is, settled, writes } = await refused(t, 'late');
  const before = writes();
  await outage.deliver();
  await is(more(shortest(START)), '采纳到了，被拒的字跟着写进去');
  assert.ok(writes() > before);
  outage.over();
  await settled();
  page.undo();
  await is(shortest(START), '退字');
  page.undo();
  await is(START, '退采纳');
  page.redo();
  await is(shortest(START), '重做采纳');
  page.redo();
  await is(more(shortest(START)), '重做字');
});

test('同上，回执没到就按两下撤销：第二下等它，记下后退掉采纳', async (t) => {
  const { page, outage, net, START, is, settled } = await refused(t, 'late');
  await outage.deliver();
  await is(more(shortest(START)), '采纳到了');
  const answer = net.hold('/operations/');
  outage.over();
  page.undo();
  page.undo();
  await is(shortest(START), '第二下等着');
  answer();
  await settled();
  await is(START, '退采纳');
});

test('同上，采纳撤掉以后又超限：被拒的字留着，撤回去就又能写', async (t) => {
  const { page, outage, START, is, settled, stored } = await refused(t, 'late');
  await outage.deliver();
  outage.over();
  await settled();
  await is(more(shortest(START)), '采纳到了');
  page.undo();
  page.undo();
  await is(START, '都退了');
  page.type(more(START));
  assert.equal(await page.binding.settled(), false);
  assert.equal(await stored(), START);
  page.undo();
  await is(START, '退回放得下的');
});

test('采纳没写成，被拒的字等别处删短了自己再交；占的位收掉，撤销照常退字', async (t) => {
  const { page, outage, START, is, settled, person } = await refused(t, 'never');
  const cut = (text) => text.replace(`${LONG}\n\n`, '');
  await person(cut(START));
  await is(more(cut(START)), '别处删短了');
  page.undo();
  page.undo(); // 停在占着的位上等
  assert.equal(page.value(), cut(START));
  outage.over();
  await settled();
  await is(cut(FULL.slice(0, -1)), '没写成：退更早的那一步');
  page.redo();
  page.redo();
  await is(more(cut(START)), '重做回来');
});
