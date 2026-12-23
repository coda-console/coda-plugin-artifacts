// 文档写成了、回执丢了、模块重启、按原编号重发：回来的是现在的正文，它是第几版也要是现在的，不然采纳一直报「没跟上」。
// 「重启」是另起一套模块（同一份状态目录）、掐断事件流。重发的回执和新进程的快照谁先到都走。
import assert from 'node:assert/strict';
import { chmod } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { sleep, waitFor } from './support/mock-coda.mjs';
import { tunePage } from './support/tune-page.mjs';

const LONG = '第二段说得很细，细到不必要。';
const SHORT = '第二段。';
const DOC = `# 题\n\n第一段。\n\n${LONG}\n\n第三段。\n\n第四段。\n`;
const MINE = DOC.replace('第一段。', '第一段，我改的。');
const THEIRS = MINE.replace('第四段。', '第四段，别人改的。');
const COMPUTE = `(inputs, artifact, kit) => inputs.brief > 0.5 ? kit.replace(${JSON.stringify(LONG)}, ${JSON.stringify(SHORT)}) : []`;

/** 打开一页，人写成第 `v` 版而回执丢了，重发扣着；事件流先装聋，由用例放。 */
async function lost(t) {
  const env = await tunePage(t, { content: DOC, compute: COMPUTE, anchor: '第二段', controls: [{ id: 'brief', kind: 'slider', label: '详略', min: 0, max: 1, step: 0.1, value: 0 }] });
  const page = await env.open();
  const gone = env.net.lose('/write');
  const resend = env.net.holdBefore('/write', 1);
  page.deaf = true;
  page.type(MINE);
  await gone;
  const v = env.net.answers[0].version;
  page.events.length = 0; // 旧进程的事件也没到
  return { ...env, page, resend, v };
}

/** 重发的回答到了、同步核心收下了。 */
async function answered({ net, page }) {
  await waitFor(() => net.answers.length > 1, '重发有了回答');
  assert.equal(await page.binding.settled(), true);
}

async function adopts({ page, onDisk }, text) {
  page.panel.set({ brief: 0.6 });
  await waitFor(() => page.panel.state().ready, '效果画出来');
  await page.panel.adopt();
  assert.equal(page.panel.state().problem, null);
  await onDisk(text.replace(LONG, SHORT));
  assert.equal(page.value(), text.replace(LONG, SHORT));
}

const heard = (page, version) => waitFor(() => page.events.some((event) => event.type === 'snapshot' && event.version === version), '新进程的快照到了');

for (const [name, next, by] of [['之后别人又写了一版', THEIRS, 1], ['之后没人写过', MINE, 0]]) {
  test(`重发的回执比新进程的快照先到，${name}：快照一到两边就是同一版，采纳马上能用`, async (t) => {
    const env = await lost(t);
    const { net, page, resend, restart, person, v } = env;
    await restart();
    if (by) await person(next);
    resend();
    await answered(env);
    assert.deepEqual([net.answers[1].recorded, net.answers[1].version], [true, v]);
    assert.equal(page.value(), next);
    assert.equal(page.binding.version(), v + by);
    await heard(page, v + by);
    page.hear();
    assert.equal(page.version(), v + by);
    await waitFor(() => page.binding.caughtUp(), '现取的快照回来了');
    assert.equal(page.binding.version(), page.version());
    await adopts(env, next);
  });

  test(`外壳先听说新进程，正文的重取还在路上时重发的回执到了，${name}：两边是同一版，采纳马上能用`, async (t) => {
    const env = await lost(t);
    const { net, page, resend, restart, person, v } = env;
    await restart();
    if (by) await person(next);
    await heard(page, v + by);
    const snapshot = net.hold('/snapshot');
    page.hear();
    assert.equal(page.version(), v + by);
    resend();
    await answered(env);
    assert.equal(net.answers[1].recorded, true);
    assert.equal(page.binding.version(), page.version());
    snapshot();
    await waitFor(() => page.binding.caughtUp(), '重取的回来了');
    assert.equal(page.binding.version(), page.version());
    await adopts(env, next);
  });
}

test('重启后版本记录读不了：重发不被认作写成过（按依据变了重新合），两边都不说是第几版；读得了、又有改动之后采纳能用', async (t) => {
  const env = await lost(t);
  const { id, net, page, resend, restart, person, v, env: { state } } = env;
  await restart();
  const log = join(state, 'files', id, 'ops.jsonl');
  await chmod(log, 0);
  t.after(() => chmod(log, 0o600).catch(() => {}));
  resend();
  await answered(env);
  assert.equal(net.answers[1].error?.code, 'conflict');
  assert.equal(page.value(), MINE);
  await heard(page, null);
  page.hear();
  await waitFor(() => page.binding.caughtUp(), '重取的回来了');
  assert.deepEqual([page.binding.version(), page.version()], [undefined, undefined]);
  await chmod(log, 0o600);
  await person(THEIRS);
  await waitFor(() => page.value() === THEIRS, '别人的改动到了');
  assert.deepEqual([page.binding.version(), page.version()], [v + 1, v + 1]);
  await adopts(env, THEIRS);
});
