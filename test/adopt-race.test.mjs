// 点了「采纳」以后、提交发出去以前，别处改了内容（editor-kit/src/proposals.ts 的 adopt，判断在 lib/proposal/reach.mjs 的 asSeen）：
// 改的正是要写的那一处就不写、请人再看一眼；改的是别处照写；人自己没存完的先存，不算别处改的。这里是网页和文档，白板在 adopt-race-board.test.mjs。
// 先后都是扣住摆出来的：网页扣着画面（点下去要等它跟上），文档扣着人自己的那次保存（提交要排在它后面）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { unitsOf } from '../plugin/lib/html/units.mjs';
import { asSeen } from '../plugin/lib/proposal/reach.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { format as words, tunePage } from './support/tune-page.mjs';
import { webPage } from './support/tune-web.mjs';

const commits = (net) => net.calls.filter((path) => path.endsWith('/commit')).length;

/* ---- 判断本身 ---- */

const doc = (text) => ({ 'text/body': { text } });
/** 原来是 `was`，人看到的是 `shown`；真要提交前成了 `now`，重算成 `next`。 */
const text = (was, shown, now, next, options) => asSeen({ docs: doc(was), changes: doc(shown) }, { docs: doc(now), changes: doc(next) }, options);

test('文档按行：同一行改过就不算了，别的行、换行写法都算', () => {
  const [A, B] = ['一行\n价格：20\n三行\n', '一行\n价格：32\n三行\n'];
  assert.equal(text(A, B, A, B), true);
  assert.equal(text(A, B, A.replace('20', '24'), B), false);
  assert.equal(text(A, B, A.replace('20', '20 起'), B.replace('32', '32 起')), false, '同一行上别的字');
  assert.equal(text(A, B, `多一行\n${A.replace('三', '四')}`, `多一行\n${B.replace('三', '四')}`), true);
  assert.equal(text(A, B, A.replaceAll('\n', '\r\n'), B.replaceAll('\n', '\r\n')), true);
  assert.equal(text(A, B, A, B.replace('32', '33')), false, '写的不是看到的那个');
  assert.equal(text(A, B, A, B.replace('三行', '三')), false, '多写了一处');
  assert.equal(text(A, B, B, B), false, '已经没有要写的');
  const own = { others: false };
  assert.equal(text(A, B, A.replace('20', '21'), B, own), true, '自己改的，写成的一样');
  assert.equal(text(A, B, A.replace('20', '20 起'), B.replace('32', '32 起'), own), true, '自己在同一行上多打的');
  assert.equal(text(A, B, A.replace('20', '30'), B.replace('32', '42'), own), false, '照内容算，成了另一样');
  assert.equal(text(A, B, A, B.replace('三行', '三'), own), false, '多写了一处');
  // 插一行、删一行
  assert.equal(text(A, `${A}尾\n`, A.replace('20', '24'), `${A.replace('20', '24')}尾\n`), true);
  assert.equal(text(A, '一行\n三行\n', A.replace('20', '24'), '一行\n三行\n'), false, '要删的那一行刚改过');
});

const CSS = (pad, rest = 'color: red', more = '') => `<style>.a{padding:${pad};${rest}}${more}</style><p style="margin:2px;top:1px">一段</p><b>粗</b>`;
test('网页按声明：同一条声明改过就不算了；都挤在一行里，别的声明、别的字、多一条规则都不拦', () => {
  const units = { units: unitsOf };
  const [A, B] = [CSS('20px'), CSS('32px')];
  assert.equal(text(A, B, CSS('24px'), B, units), false);
  assert.equal(text(A, B, CSS('20px !important'), CSS('32px !important'), units), false, '同一条声明里别的字');
  assert.equal(text(A, B, CSS('20px', 'color: blue'), CSS('32px', 'color: blue'), units), true);
  assert.equal(text(A, B, CSS('20px', 'color: red', '.b{top:0}'), CSS('32px', 'color: red', '.b{top:0}'), units), true);
  assert.equal(text(A, B, A.replace('粗', '细'), B.replace('粗', '细'), units), true);
  // 写在标签上的声明、正文的字
  const [C, D] = [A.replace('margin:2px', 'margin:9px'), A.replace('一段', '两段')];
  assert.equal(text(A, C, A.replace('margin:2px', 'margin:3px'), C, units), false);
  assert.equal(text(A, C, A.replace('top:1px', 'top:3px'), C.replace('top:1px', 'top:3px'), units), true);
  assert.equal(text(A, D, A.replace('一段', '一段多'), A.replace('一段', '两段多'), units), false);
  assert.equal(text(A, D, A.replace('粗', '细'), D.replace('粗', '细'), units), true);
  // 补一条声明、添一条规则：旁边的改了不拦
  const E = CSS('20px', 'color: red;gap:4px');
  assert.equal(text(A, E, CSS('20px', 'color: blue'), CSS('20px', 'color: blue;gap:4px'), units), true);
  const F = CSS('20px', 'color: red', '.b{top:0}');
  assert.equal(text(A, F, CSS('24px'), CSS('24px', 'color: red', '.b{top:0}'), units), true);
});

test('白板按元素的字段：同一个字段改过就不算了；同一个元素别的字段、别的元素、先后里多了别人的一个都不拦', () => {
  const docs = { 'elements/a': { x: 1, text: '甲' }, 'elements/b': { x: 5 }, 'board/meta': { order: ['a', 'b'] } };
  const seen = { docs, changes: { 'elements/a': { x: 9, text: '甲' } } };
  const later = (path, data, to = { x: 9, text: '甲' }) => ({ docs: { ...docs, [path]: data }, changes: { 'elements/a': to } });
  assert.equal(asSeen(seen, later('elements/a', { x: 3, text: '甲' })), false);
  assert.equal(asSeen(seen, later('elements/a', { x: 3, text: '甲' }), { others: false }), true, '自己挪的');
  assert.equal(asSeen(seen, later('elements/a', { x: 3, text: '甲' }, { x: 11, text: '甲' }), { others: false }), false, '照内容算，成了另一样');
  assert.equal(asSeen(seen, later('elements/a', { text: '乙', x: 1 }, { x: 9, text: '乙' })), true);
  assert.equal(asSeen(seen, later('elements/b', { x: 6 })), true);
  assert.equal(asSeen({ docs, changes: { 'elements/a': null } }, { docs: { ...docs, 'elements/a': { x: 1, text: '乙' } }, changes: { 'elements/a': null } }), false, '要删的那个刚改过');
  const adds = (order, all) => ({ docs: { ...docs, 'board/meta': { order } }, changes: { 'elements/n': { x: 0 }, 'board/meta': { order: all } } });
  assert.equal(asSeen(adds(['a', 'b'], ['a', 'b', 'n']), adds(['a', 'b', 'c'], ['a', 'b', 'c', 'n'])), true);
  assert.equal(asSeen(adds(['a', 'b'], ['b', 'a', 'n']), adds(['b', 'a'], ['b', 'a', 'n'])), false, '要对调的那两个别人先对调了');
});

/* ---- 网页 ---- */

const PAGE = '<!doctype html>\n<meta charset="utf-8">\n<style>\n  .card { padding: 20px; color: red; }\n</style>\n<h1>标题</h1>\n<div class="card">内容</div>\n';
const SIZE = {
  at: '内容',
  controls: [{ id: 'pad', kind: 'slider', label: '留白', min: 8, max: 48, step: 1, value: 20 }],
  compute: "function (inputs, artifact, kit) { return kit.set('.card', 'padding', inputs.pad + 'px'); }",
};
const padded = (px, page = PAGE) => page.replace(/padding: \d+px/, `padding: ${px}px`);

/** 拨到 32，画面还没跟上就点「采纳」；助手把 `old` 改成 `next`、这一页听到了，画面才跟上。 */
async function web(t, old, next) {
  const painting = Promise.withResolvers();
  const frame = { gate: painting.promise }; // 产品最多等 2 秒
  const env = await webPage(t, { content: PAGE, panels: [SIZE], frame });
  const page = await env.open();
  const panel = page.panel();
  panel.set('pad', 32);
  await waitFor(() => panel.state().ready, '算好');
  panel.adopt();
  assert.equal(panel.state().busy, true);
  await env.agent(old, next);
  await waitFor(() => page.file().includes(next), '这一页听到了');
  assert.deepEqual([panel.state().busy, commits(env.net)], [true, 0], '还没交');
  painting.resolve();
  await waitFor(() => !panel.state().busy, '有结果');
  return { env, page, panel };
}

test('网页：助手先改了同一条声明，不盖，说一句，再点一次写得进', { timeout: 60_000 }, async (t) => {
  const { env, page, panel } = await web(t, 'padding: 20px', 'padding: 24px');
  assert.deepEqual([await env.stored(), commits(env.net)], [padded(24), 0]);
  assert.equal(panel.state().news, '网页刚变了，效果已经重画，再看一眼');
  await waitFor(() => panel.state().ready && page.seen() === padded(32), '照新的重画了');
  panel.adopt();
  await env.onDisk(padded(32));
  assert.equal(commits(env.net), 1);
});

test('网页：助手改的是同一条规则里别的声明，照旧写进去', { timeout: 60_000 }, async (t) => {
  const { env, panel } = await web(t, 'color: red', 'color: blue');
  await env.onDisk(padded(32, PAGE.replace('red', 'blue')));
  assert.deepEqual([panel.state().news, commits(env.net)], [null, 1]);
});

test('网页：点了以后，这一页自己的另一块面板先写成了同一条声明，不算别处改的，照旧写进去', { timeout: 60_000 }, async (t) => {
  const painting = Promise.withResolvers();
  const frame = {};
  const env = await webPage(t, { content: PAGE, panels: [SIZE, { ...SIZE, title: '再调' }], frame });
  const page = await env.open();
  const adopt = async (n, pad) => {
    const panel = page.panel(n);
    panel.set('pad', pad);
    await waitFor(() => panel.state().ready, '算好');
    panel.adopt();
    return panel;
  };
  const release = env.net.holdBefore('/commit');
  await adopt(0, 32);
  await waitFor(() => commits(env.net) === 1, '前一块交出去了');
  frame.gate = painting.promise;
  const second = await adopt(1, 40);
  release();
  await waitFor(() => page.file() === padded(32), '前一块写成了');
  assert.deepEqual([second.state().busy, commits(env.net)], [true, 1], '后一块还没交');
  painting.resolve();
  await waitFor(() => !second.state().busy, '有结果');
  assert.deepEqual([await env.stored(), second.state().news, commits(env.net)], [padded(40), null, 2]);
});

/* ---- 文档 ---- */

const DOC = '# 单子\n\n第一段。\n\n价格：20\n数量：3\n\n末一段。\n';
const priced = (n, content = DOC) => content.replace(/价格：\d+/, `价格：${n}`);
// 不管原来写着多少，整个写成拨到的数。
const PRICE = "(inputs, artifact) => [{ op: 'update', path: 'text/body', patch: { text: artifact.docs['text/body'].text.replace(/价格：\\d+/, '价格：' + inputs.n) } }]";

/** 人刚打的字（`typed`）还没存上，拨到 32 就点「采纳」；扣着那次保存的时候 `meanwhile`，再放行。 */
async function paper(t, typed, meanwhile = async () => {}) {
  const env = await tunePage(t, { content: DOC, compute: PRICE, anchor: '第一段。', controls: [{ id: 'n', kind: 'slider', label: '价格', min: 0, max: 99, step: 1, value: 20 }] });
  const page = await env.open();
  const draw = async (n) => {
    page.panel.set({ n });
    await waitFor(() => page.panel.state().ready && page.effect()?.includes(`价格：${n}`), '画出来');
  };
  const release = env.net.holdBefore('/write');
  page.type(typed);
  await draw(32);
  const adopting = page.panel.adopt();
  await release.reached;
  await meanwhile({ ...env, page });
  assert.deepEqual([page.panel.state().busy, commits(env.net)], [true, 0], '还没交');
  release();
  await adopting;
  return { env, page };
}
const TYPED = DOC.replace('末一段。', '末一段，人刚打的。');

test('文档：助手先改了同一行，不盖，说一句，再点一次写得进；人打的字在', { timeout: 60_000 }, async (t) => {
  const { env, page } = await paper(t, TYPED, ({ agent }) => agent('价格：20', '价格：24'));
  assert.deepEqual([await env.stored(), commits(env.net)], [priced(24, TYPED), 0]);
  assert.equal(page.panel.state().news, words.words.stale);
  await waitFor(() => page.panel.state().ready && page.effect() === priced(32, TYPED), '照新的重画了');
  await page.panel.adopt();
  await env.onDisk(priced(32, TYPED));
  assert.equal(commits(env.net), 1);
});

test('文档：助手改的是紧挨着的下一行，照旧写进去', { timeout: 60_000 }, async (t) => {
  const { env, page } = await paper(t, TYPED, ({ agent }) => agent('数量：3', '数量：5'));
  await env.onDisk(priced(32, TYPED).replace('数量：3', '数量：5'));
  assert.deepEqual([page.panel.state().news, commits(env.net)], [null, 1]);
});

test('文档：人自己在同一行上打的字还没存完，先存、再采纳，不误拦', { timeout: 60_000 }, async (t) => {
  const { env, page } = await paper(t, priced(21));
  await env.onDisk(priced(32));
  assert.deepEqual([page.panel.state().news, commits(env.net)], [null, 1]);
});

test('文档：点了以后人又在别处打字，照旧写进去，字也在', { timeout: 60_000 }, async (t) => {
  const after = TYPED.replace('第一段。', '第一段，点了以后打的。');
  const { env, page } = await paper(t, TYPED, async ({ page: { type } }) => type(after));
  await env.onDisk(priced(32, after));
  assert.deepEqual([page.panel.state().news, commits(env.net)], [null, 1]);
});
