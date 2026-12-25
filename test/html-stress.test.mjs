// 一份网页，两个窗口、助手、别的程序同时动它，网络断断续续（怎么做、怎么核对见 support/html-stress-rounds.mjs）。种子是固定的。
// 平常只跑 8 轮：一轮半秒，机器忙、只用省电核时要五秒，别挤着别的检查。放大：HTML_STRESS_ROUNDS=2000 HTML_STRESS_SEED=5000 node --test test/html-stress.test.mjs；重放一轮给它的种子、轮数 1。
// 长得像的邻居在 html-stress-near.test.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { waitFor } from './support/mock-coda.mjs';
import { rounds } from './support/html-stress-rounds.mjs';
import { quicken } from './support/rounds.mjs';
import { webPage } from './support/tune-web.mjs';

const { HTML_STRESS_ROUNDS = 8, HTML_STRESS_SEED = 1 } = process.env;

test(`随机 ${HTML_STRESS_ROUNDS} 轮：说写进去的真有、说没有的真没有，谁的改动都不悄悄没了，恢复一字不差，批注不挂到别处`, { timeout: 120_000 + HTML_STRESS_ROUNDS * 5000 }, async () => {
  quicken(30);
  const { failed } = await rounds(Number(HTML_STRESS_SEED), (count) => count < HTML_STRESS_ROUNDS);
  assert.deepEqual(failed.map(({ seed, log, problems }) => ({ seed, log, problems })), []);
});

const CARD = '<style>\n.card { padding: 20px; }\n</style>\n<div class="card">内容</div>\n';
const PAD = {
  at: '内容',
  controls: [{ id: 'pad', kind: 'slider', label: '留白', min: 8, max: 48, step: 1, value: 20 }],
  compute: `function (inputs, artifact, kit) { return kit.set('.card', 'padding', inputs.pad + 'px'); }`,
};

test('不确定写进去没有的那一次，后来查清没写进去：别的窗口这时采纳了同一块，也得说一声', { todo: '等修：「还不确定」自己没了，不说刚才那次怎样' }, async (t) => {
  const env = await webPage(t, { content: CARD, panels: [PAD] });
  const here = (await env.open({ session: 's1' })).panel();
  const there = (await env.open({ session: 's2', beside: true })).panel();
  here.set('pad', 30);
  await waitFor(() => here.state().ready, '这边算好');
  // 这边的提交没送到，查回执也断着；那边一直连着。
  const outage = env.net.outage('never');
  here.adopt();
  await waitFor(() => here.state().unsure === 1, '这边说不确定');
  const asking = env.net.holdBefore('/operations/');
  outage.over();
  there.set('pad', 40);
  await waitFor(() => there.state().ready, '那边算好');
  there.adopt();
  await waitFor(() => here.state().last?.inputs.pad === 40, '这边知道那边采纳了');
  asking();
  await waitFor(() => here.state().unsure === 0, '查清了');
  assert.equal(await env.stored(), CARD.replace('20px', '40px'), '30 没写进去');
  const { news, inputs } = here.state();
  assert.equal(inputs.pad, 30, '拨着的还是 30');
  assert.match(news ?? '（没说话）', /刚才那次没写进去/);
});

test('点了采纳、画面还没跟上时又拨：写进去的是点的那一档，不然就不写、说一声', { todo: '等修：写进去的是后来拨到的那一档' }, async (t) => {
  const env = await webPage(t, { content: CARD, panels: [PAD], frame: { patchMs: 1000 } });
  const panel = (await env.open()).panel();
  panel.set('pad', 32);
  await waitFor(() => panel.state().ready, '算好');
  panel.adopt();
  panel.set('pad', 40);
  await waitFor(async () => panel.state().news || panel.state().problem || (await env.stored()) !== CARD, '有个结果');
  assert.ok([CARD, CARD.replace('20px', '32px')].includes(await env.stored()), await env.stored());
});
