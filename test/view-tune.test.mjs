// 文档上的可调面板从头接到尾：真的缓冲层和服务、视图的 db、text、proposals 能力，编辑器里的控制器（markdown-editor 的 panel.ts 和它用的
// editor-kit 共用部分）；编辑器的正文和画面换成替身。采纳写进文件、当作人的一步套进编辑器；依据看整份文字、撤销按确切的前后两份、
// 再调追到第一次采纳之前、没读到不当没有。
import assert from 'node:assert/strict';
import test from 'node:test';
import { effectMarks } from '../plugin/lib/text/marks.mjs';
import { sleep, waitFor } from './support/mock-coda.mjs';
import { FILE, format, tunePage } from './support/tune-page.mjs';

const LONG = '第二段说得很细，细到不必要。';
const SHORT = '第二段。';
const DOC = `# 题\n\n第一段。\n\n${LONG}\n\n第三段。\n\n第四段。\n`;
// 拉过一半把第二段说短，拉到顶连第三段也说短：两次采纳改的地方不一样，看再调能不能追到第一次之前。
const COMPUTE = `(inputs, artifact, kit) => [
  ...(inputs.brief > 0.5 ? kit.replace(${JSON.stringify(LONG)}, ${JSON.stringify(SHORT)}) : []),
  ...(inputs.brief > 0.8 ? kit.replace('第三段。', '三。') : []),
]`;
const short = (content) => content.replace(LONG, SHORT);
const shortest = (content) => short(content).replace('第三段。', '三。');

const setup = (t, { content = DOC } = {}) => tunePage(t, { content, compute: COMPUTE, anchor: '第一段。', controls: [{ id: 'brief', kind: 'slider', label: '详略', min: 0, max: 1, step: 0.1, value: 0 }] });

/** 动控件、等效果画出来。 */
async function draw(page, brief) {
  const drawn = page.draws();
  page.panel.set({ brief });
  await waitFor(() => page.draws() > drawn && page.panel.state().ready, '效果画出来');
}
/** 动控件、等效果画出来、采纳。 */
async function adopt(page, brief) {
  await draw(page, brief);
  await page.panel.adopt();
  assert.equal(page.panel.state().problem, null);
}
const writes = (net) => net.calls.filter((path) => path.endsWith('/write')).length;

test('看效果不写；采纳写进文件，当作人的一步套进编辑器，归人', async (t) => {
  const { env, id, net, open, stored, onDisk } = await setup(t);
  const page = await open();
  await draw(page, 0.6);
  assert.equal(page.effect(), short(DOC));
  assert.equal(page.value(), DOC);
  assert.equal(await stored(), DOC);
  await page.panel.adopt();
  await onDisk(short(DOC));
  assert.equal(page.value(), short(DOC));
  assert.equal(page.effect(), null);
  assert.equal(page.steps(), 1);
  assert.deepEqual(page.panel.state().adopted, { brief: 0.6 });
  assert.equal(page.panel.stands(), true);
  await sleep(80);
  assert.equal(writes(net), 0, '套进来的改动又交了一次');
  const { body } = await env.svc('POST', `/files/${id}/history`, { session: 's1', scope: 'all' });
  assert.equal(body.versions[0].actor, 'person');
});

test('面板挂着的批注删了：停在最后的样子等界面收走，之后动它、采纳它都不写；已经采纳的照样能撤销', async (t) => {
  const { env, id, thread, net, open, onDisk } = await setup(t);
  const page = await open();
  await adopt(page, 0.6);
  await draw(page, 0.9);
  const last = page.panel.state();
  const lists = (paths) => paths.filter((path) => path.endsWith('/proposals')).length;
  const asked = lists(net.calls); // 删之前问过几次
  assert.equal((await env.svc('POST', `/files/${id}/comments/remove`, { thread })).status, 200);
  await waitFor(() => lists(net.answered) > asked, '删了以后重取的列表到了');
  await sleep(60);
  assert.equal(page.panel.state(), last);
  page.panel.set({ brief: 0.2 });
  await page.panel.adopt();
  assert.equal(page.panel.state(), last, '界面拿到的状态要稳得住，不然会一直重画');
  assert.equal(net.calls.filter((path) => path.endsWith('/commit')).length, 1);
  page.undo();
  await onDisk(DOC);
});

test('两块面板前后脚采纳：前一次没落定，后一块不交；之后按新的正文再看一眼，撤销按发起先后倒着退', async (t) => {
  const { net, open, stored, onDisk } = await setup(t);
  const page = await open();
  await draw(page, 0.6);
  const other = await page.another({ anchor: '第三段。', compute: `(inputs, artifact, kit) => (inputs.brief ? kit.replace('第四段。', '四。') : [])`, controls: [{ id: 'brief', kind: 'slider', label: '详略', min: 0, max: 1, step: 0.1, value: 0 }] });
  other.set({ brief: 1 });
  await waitFor(() => other.state().ready, '另一块的效果画出来');
  const commits = () => net.calls.filter((path) => path.endsWith('/commit')).length;

  const release = net.hold('/commit');
  const first = page.panel.adopt();
  await waitFor(async () => (await stored()) === short(DOC), '写进去了');
  const second = other.adopt();
  await sleep(60);
  assert.equal(commits(), 1, '前一次还在路上，后一次就交了');
  release();
  await Promise.all([first, second]);
  await onDisk(short(DOC));
  assert.equal(other.state().news, format.words.stale);

  await waitFor(() => other.state().ready, '按现在的正文重算');
  await other.adopt();
  const both = short(DOC).replace('第四段。', '四。');
  await onDisk(both);
  assert.equal(page.steps(), 2);
  page.undo();
  await onDisk(short(DOC));
  page.undo();
  await onDisk(DOC);
});

test('CRLF 的文件：效果按 \\n 画，写回去逐字节按原来的换行', async (t) => {
  const crlf = DOC.replaceAll('\n', '\r\n');
  const { open, onDisk } = await setup(t, { content: crlf });
  const page = await open();
  await adopt(page, 0.6);
  await onDisk(short(crlf));
  assert.equal(page.value(), short(DOC));
});

test('CRLF 的文件删到只剩一行、一个换行也没有：采纳插进来的行还是原来的换行写法', async (t) => {
  const { open, stored, onDisk } = await tunePage(t, { content: '第一段。\r\n第二段。\r\n', compute: `(inputs, artifact, kit) => (inputs.brief ? [{ op: 'update', path: 'text/body', patch: { text: '开头。\\n' + artifact.docs['text/body'].text } }] : [])`, anchor: '第一段。', controls: [{ id: 'brief', kind: 'slider', label: '详略', min: 0, max: 1, step: 0.1, value: 0 }] });
  const page = await open();
  page.type('第一段。');
  await waitFor(async () => (await stored()) === '第一段。', '只剩一行');
  await adopt(page, 0.6);
  await onDisk('开头。\r\n第一段。');
  assert.equal(page.value(), '开头。\n第一段。');
  page.undo();
  await onDisk('第一段。');
});

test('改动事件比回执先到：只套一次，之后不回写', async (t) => {
  const { net, open, stored } = await setup(t);
  const page = await open();
  await draw(page, 0.6);
  const release = net.hold('/commit');
  const adopting = page.panel.adopt();
  await waitFor(async () => (await stored()) === short(DOC), '写进去了');
  await waitFor(() => page.heard() === short(DOC), '这一页听到改动'); // 事件到了，编辑器不该动
  assert.equal(page.value(), DOC);
  release();
  await adopting;
  assert.equal(page.value(), short(DOC));
  assert.equal(page.steps(), 1);
  await sleep(100);
  assert.equal(writes(net), 0);
});

test('提交时人在打字：两处都留下，采纳仍是一步', async (t) => {
  const { net, open, stored, onDisk } = await setup(t);
  const page = await open();
  await draw(page, 0.6);
  const release = net.hold('/commit');
  const adopting = page.panel.adopt();
  await waitFor(async () => (await stored()) === short(DOC), '写进去了');
  page.type(page.value().replace('第四段。', '第四段，改过。'));
  release();
  await adopting;
  const both = short(DOC).replace('第四段。', '第四段，改过。');
  assert.equal(page.value(), both);
  await onDisk(both);
  // 打的字和采纳各是一步（真编辑器把采纳放回提交的那一刻，在打的字下面，见测试台；这里的替身按到的先后记）。
  assert.equal(page.steps(), 2);
  page.undo();
  await onDisk(DOC.replace('第四段。', '第四段，改过。'));
});

// 依据看整份文字：效果没碰到的地方改了（哪怕只改了换行写法），也不写。
for (const [what, changed] of [
  ['别处的一句改了', DOC.replace('第四段。', '第四段，别人改的。')],
  ['只改了换行写法', DOC.replaceAll('\n', '\r\n')],
]) {
  test(`交之前${what}、这一页还没听说：什么都不写，听到后按现在的重算，请人再看`, async (t) => {
    const { open, stored, onDisk, person } = await setup(t);
    const page = await open();
    await draw(page, 0.6);
    page.deaf = true;
    await person(changed);
    await page.panel.adopt();
    assert.equal(await stored(), changed);
    const drawn = page.draws();
    page.hear();
    await waitFor(() => page.draws() > drawn && page.panel.state().ready, '按现在的重画');
    assert.equal(await stored(), changed, '没经人再看一眼就写了');
    assert.equal(page.steps(), 0);
    assert.equal(page.panel.state().news, format.words.stale);
    assert.equal(page.effect(), short(changed.replaceAll('\r\n', '\n')));
    await page.panel.adopt();
    await onDisk(short(changed));
  });
}

test('画着自己的效果时别的窗口采纳了同一块：拨了一下、新的还没画出来就点采纳，一个字不写；画出来的从采纳前算，再点才写', async (t) => {
  const { open, stored, onDisk, window: elsewhere } = await setup(t);
  const page = await open();
  await draw(page, 0.9);
  await elsewhere({ brief: 0.6 }, short(DOC));
  await waitFor(() => page.value() === short(DOC), '别的窗口采纳的到了');
  // 从这里到点采纳都在同一拍里：这一页按新内容重画过没有都一样，画面上还是 0.9 的那一笔。
  page.panel.set({ brief: 0 });
  assert.deepEqual([page.panel.state().ready, page.effect()], [true, shortest(DOC)]);
  await page.panel.adopt();
  assert.equal(await stored(), short(DOC), '没经人再看一眼就写了');
  assert.equal(page.steps(), 0);
  assert.equal(page.panel.state().news, format.words.stale);
  await waitFor(() => page.panel.state().ready && page.effect() === DOC, '按新取值画出来');
  await page.panel.adopt();
  await onDisk(DOC);
});

test('提交途中人回到正文打字、提交被拒：效果不再盖上去，面板收起并说没写成', async (t) => {
  const { net, open, person } = await setup(t);
  const page = await open();
  await draw(page, 0.6);
  const release = net.holdBefore('/commit');
  const adopting = page.panel.adopt();
  await waitFor(() => net.calls.some((path) => path.endsWith('/commit')), '交出去了');
  page.type(DOC.replace('第一段。', '第一段！'));
  assert.equal(page.effect(), null, '人回到正文，画面还盖着');
  await person(DOC.replace('第四段。', '第四段，别人改的。'));
  const painted = page.painted();
  release();
  await adopting;
  await waitFor(() => page.value().includes('别人改的') && page.value().includes('第一段！'), '两边的合上');
  assert.equal(page.effect(), null);
  assert.equal(page.painted(), painted, '收起之后又画了');
  assert.deepEqual([page.panel.state().hidden, page.panel.state().news, page.panel.state().problem], [true, format.words.stale, null]);
});

test('采纳写完紧接着别人改了别处：撤销只退这次采纳', async (t) => {
  const { net, open, stored, onDisk, agent } = await setup(t);
  const page = await open();
  await draw(page, 0.6);
  const release = net.hold('/commit');
  const adopting = page.panel.adopt();
  await waitFor(async () => (await stored()) === short(DOC), '写进去了');
  await agent('第四段。', '第四段，助手改的。');
  await waitFor(() => page.heard().includes('第四段，助手改的。'), '两条事件都到了'); // 还压着
  release();
  await adopting;
  const theirs = (content) => content.replace('第四段。', '第四段，助手改的。');
  assert.equal(page.value(), theirs(short(DOC)));
  assert.equal(page.steps(), 1);
  page.undo();
  await onDisk(theirs(DOC));
});

test('看效果时人打字：效果收起、取值留着；再动控件按新的字算', async (t) => {
  const { open } = await setup(t);
  const page = await open();
  await draw(page, 0.6);
  page.type(DOC.replace('第一段。', '第一段！'));
  assert.equal(page.effect(), null);
  assert.deepEqual([page.panel.state().inputs, page.panel.state().ready, page.panel.state().hidden, page.panel.state().news], [{ brief: 0.6 }, false, true, format.words.typed]);
  await sleep(80);
  assert.equal(page.effect(), null, '收起之后自己又画出来了');
  await draw(page, 0.7);
  assert.equal(page.effect(), short(DOC).replace('第一段。', '第一段！'));
});

test('采纳后再调：拉回去原来的句子回得来；别处后来改的留着；撤销后控件归位', async (t) => {
  const { open, onDisk } = await setup(t);
  const page = await open();
  await adopt(page, 0.6);
  await onDisk(short(DOC));
  const edited = (content) => content.replace('第四段。', '第四段，改过。');
  page.type(edited(short(DOC)));
  await onDisk(edited(short(DOC)));
  await adopt(page, 0);
  await onDisk(edited(DOC));
  assert.equal(page.steps(), 3);
  page.undo();
  await onDisk(edited(short(DOC)));
  await waitFor(() => page.panel.state().inputs.brief === 0.6, '控件回到上一次采纳');
  await waitFor(() => !page.panel.stands(), '立着的不是最后一次采纳了');
  page.type(edited(DOC).replace(LONG, '第二段换了说法。'));
  await waitFor(() => page.panel.state().inputs.brief === 0, '那几处自己改过了，控件回到方案给的位置');
});

test('重新载入、采纳两次、再重新载入：一路追到第一次采纳之前', async (t) => {
  const { open, onDisk } = await setup(t);
  await adopt(await open(), 0.6);
  await onDisk(short(DOC));
  const second = await open();
  await waitFor(() => second.panel.stands(), '认出还立在上次采纳上');
  assert.deepEqual(second.panel.state().adopted, { brief: 0.6 });
  await adopt(second, 1);
  await onDisk(shortest(DOC));
  const third = await open();
  await waitFor(() => third.panel.stands(), '认出还立在上次采纳上');
  assert.deepEqual(third.panel.state().adopted, { brief: 1 });
  await adopt(third, 0);
  await onDisk(DOC);
});

test('两次采纳之间人改过别处、重开页面再调：原来的句子回得来，人改的留着', async (t) => {
  const { open, onDisk } = await setup(t);
  const first = await open();
  await adopt(first, 0.6);
  await onDisk(short(DOC));
  const edited = (content) => content.replace('第四段。', '第四段，改过。');
  first.type(edited(short(DOC)));
  await onDisk(edited(short(DOC)));
  await adopt(first, 1);
  await onDisk(edited(shortest(DOC)));
  const again = await open();
  await waitFor(() => again.panel.stands(), '认出还立在上次采纳上');
  await adopt(again, 0);
  await onDisk(edited(DOC));
});

test('采纳前后的版本暂时读不到：不在采纳后的样子上再算一遍，说明白，读到了再画', async (t) => {
  const { net, open, onDisk } = await setup(t);
  await adopt(await open(), 0.6);
  await onDisk(short(DOC));
  const readable = net.refuse('/history/');
  const page = await open();
  page.panel.set({ brief: 1 });
  await waitFor(() => page.panel.state().problem !== null, '说明读不到', 5000);
  assert.deepEqual([page.panel.state().problem, page.panel.state().ready, page.effect()], [format.words.unread, false, null]);
  readable();
  await waitFor(() => page.panel.state().ready, '读到之后画出来', 10_000);
  assert.equal(page.effect(), shortest(DOC));
  assert.equal(page.panel.state().problem, null);
});

test('记号：换掉的字上底色，删掉的行有接缝；划线的画法带原文', () => {
  const before = '# 题\n\n各部门：\n\n请提前提交。\n\n## 原因\n\n排队久。\n';
  const after = '# 题\n\n须提前提交。\n';
  const gap = effectMarks(before, after);
  assert.deepEqual(gap.added.map(([from, to]) => after.slice(from, to)), ['须']);
  assert.equal(gap.struck.length, 0);
  const struck = effectMarks(before, after, 'struck');
  const gone = struck.struck.map((one) => one.text).join('|');
  for (const words of ['各部门：', '请', '排队久。']) assert.ok(gone.includes(words), words);
  assert.deepEqual([struck.cuts, struck.gone], [[], []]);
});

test('记号：句中删的字记在删处；整节删掉记一处，写着几行、是什么；换成更少的几行画短线', () => {
  const at = (before, after) => {
    const { cuts, gone, gaps } = effectMarks(before, after);
    return { cuts: cuts.map((one) => after.slice(0, one)), gone: gone.map((one) => [after.slice(one.at).split('\n')[0], one.lines, one.title]), gaps: gaps.map((one) => after.slice(one).split('\n')[0]) };
  };
  const doc = '# 通知\n\n访客进入办公区需要先在前台登记，并佩戴访客证。\n\n## 调整原因\n\n以往影响办公。\n\n## 办理\n\n发证。\n';
  assert.deepEqual(at(doc, doc.replace('，并佩戴访客证', '')), { cuts: ['# 通知\n\n访客进入办公区需要先在前台登记'], gone: [], gaps: [] });
  assert.deepEqual(at(doc, doc.replace('## 调整原因\n\n以往影响办公。\n\n', '')), { cuts: [], gone: [['## 办理', 3, '调整原因']], gaps: [] });
  // 最后一节：占位在全文末尾。
  assert.deepEqual(at(doc, doc.replace('\n## 办理\n\n发证。\n', '')), { cuts: [], gone: [['', 3, '办理']], gaps: [] });
  assert.deepEqual(at('甲甲甲。\n乙乙乙。\n丙丙丙。\n尾\n', 'xyz\n尾\n').gone, []);
  // 删光、只剩换行、空文件、表情、很长的第一行。
  assert.deepEqual(at('🎉 庆祝\n', '').gone, [['', 1, '🎉 庆祝']]);
  assert.deepEqual(at('- [ ] **买** [票](https://x.test)\n\n\n', '\n\n').gone.map((one) => one.slice(1)), [[1, '买 票']]);
  assert.deepEqual(at('---\n\n尾\n', '\n尾\n').gone.map((one) => one.slice(1)), [[1, '']]);
  assert.equal(at(`${'👨‍👩‍👧'.repeat(40)}\n尾\n`, '尾\n').gone[0][2], `${'👨‍👩‍👧'.repeat(16)}…`);
  assert.deepEqual(at('', ''), { cuts: [], gone: [], gaps: [] });
  assert.deepEqual(at('\n\n', '\n'), { cuts: [], gone: [], gaps: [] });
});

test('「内容变过没有」只算不画：停着的取值在现在的正文上有改动才算有；采纳过的从采纳前算', async (t) => {
  const { open, person, onDisk } = await setup(t);
  const page = await open();
  // 默认取值什么都不改。
  assert.equal(await page.panel.restChanges(), false);
  await adopt(page, 0.6);
  // 停在立着的采纳上：正文已经是那个样子。
  assert.equal(await page.panel.restChanges(), false);
  // 别人把采纳改的那一处改了回去：照停着的取值又有改动了。
  await person(DOC.replace('第四段。', '第四段改过。'));
  await onDisk(DOC.replace('第四段。', '第四段改过。'));
  await waitFor(() => page.value() === DOC.replace('第四段。', '第四段改过。'), '别处的改动套进来');
  assert.equal(await page.panel.restChanges(), true);
  assert.equal(page.effect(), null);
  // 改回去的采纳不算了，控件停回默认：默认什么都不改，手上拨着别的取值时也照样答。
  page.panel.set({ brief: 0.9 });
  await waitFor(() => page.effect() !== null, '画出效果');
  assert.equal(await page.panel.restChanges(), false);
});

test('没带 start 的老面板，手上拨着控件时内容被别处改了：照停着的取值有改动就答有，画着的效果不动', async (t) => {
  // 默认取值就会改第二段：停着的取值算得出改动。
  const { open, person, onDisk } = await tunePage(t, { content: DOC, compute: COMPUTE, anchor: '第一段。', controls: [{ id: 'brief', kind: 'slider', label: '详略', min: 0, max: 1, step: 0.1, value: 0.6 }] });
  const page = await open();
  page.panel.set({ brief: 0.9 });
  await waitFor(() => page.panel.state().ready, '效果画出来');
  const next = DOC.replace('第四段。', '第四段改过。');
  await person(next);
  await onDisk(next);
  await waitFor(() => page.value() === next, '别处的改动套进来');
  await waitFor(() => page.effect() === short(next).replace('第三段。', '三。'), '效果按新内容重算');
  const drawn = page.effect();
  assert.equal(await page.panel.restChanges(), true);
  assert.equal(page.effect(), drawn);
});
