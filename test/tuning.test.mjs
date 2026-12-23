// 整条走一遍（模块的 activate，转发口用空闲的端口）：助手交面板拿到链接 → 人点允许 → 页面拿到值 → 试着调 →
// 采纳成版本 → 撤销、恢复 → 页面跟着回去；视图断开、外部改动、停模块和重启。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { applyWrites, diffWrites } from '../plugin/lib/proposal/apply.mjs';
import { tuneKit } from '../plugin/lib/proposal/kits/tune.mjs';
import { createRunner } from '../plugin/lib/proposal/sandbox.mjs';
import { nodeSpawn } from '../plugin/skills/board/scripts/node-spawn.mjs';
import * as main from '../plugin/main.mjs';
import { ask, freePort, listen, targetOf, upstream } from './support/live.mjs';
import { kindOf, readEvents, request, setup, sleep, waitFor } from './support/mock-coda.mjs';

const skill = await readFile(new URL('../plugin/skills/tune/SKILL.md', import.meta.url), 'utf8');
const blocks = (language) => [...skill.matchAll(new RegExp(`\`\`\`${language}\\n([\\s\\S]*?)\\n\`\`\``, 'g'))].map(([, body]) => body);
// 技能里的例子就是这里走的那一个：参数文件、面板、compute。
const [PARAMS, PANEL] = blocks('json');
const [COMPUTE] = blocks('js');

/** 起模块、写参数文件、打开它；回答视图和助手这两头能做的事。 */
async function start(t) {
  const { workspace, state, mock } = await setup();
  const path = join(workspace, 'feel.tune');
  await writeFile(path, `${PARAMS}\n`);
  const livePort = await freePort();
  const game = await upstream();
  t.after(() => game.close());
  const running = [];
  const activate = async () => {
    await main.activate(mock.coda, { livePort, heartbeatMs: 60_000 });
    running.push(main.buffer);
  };
  await activate();
  t.after(async () => {
    await main.deactivate();
    for (const buffer of running) await buffer.close().catch(() => {});
  });

  const call = (operation, input) => mock.invoke(kindOf(operation), operation, input, 's1');
  const service = async (method, route, body) => {
    const response = await request(mock.services.get('files'), method, route, body);
    return { status: response.status, body: await response.json() };
  };
  const ok = async (method, route, body) => {
    const answer = await service(method, route, body);
    assert.equal(answer.status, 200, `${method} ${route}：${JSON.stringify(answer.body)}`);
    return answer.body;
  };
  const open = async () => (await ok('POST', '/open', { session: 's1', path: 'feel.tune', format: 'tune' })).id;
  /** 视图的事件流（带 live=view）。live() 是最后一次的状态。 */
  const watch = async (id, view) => {
    const controller = new AbortController();
    const stream = readEvents(await request(mock.services.get('files'), 'GET', `/files/${id}/events?live=${view}`, undefined, { signal: controller.signal }), controller);
    t.after(() => stream.close());
    stream.live = () => stream.events.filter((event) => event.type === 'live').at(-1)?.live;
    await waitFor(() => stream.live()?.listening, '收到状态');
    return stream;
  };
  const snapshot = (id) => ok('GET', `/files/${id}/snapshot`);
  const file = () => readFile(path, 'utf8');
  const docsOf = (shot) => Object.fromEntries(shot.documents.map((one) => [one.path, one.data]));
  const valuesOf = (docs) => Object.fromEntries(Object.entries(docs).map(([key, data]) => [key.slice('keys/'.length), data.value]));
  return { workspace, state, path, mock, livePort, game, activate, call, service, ok, open, watch, snapshot, file, docsOf, valuesOf };
}

const propose = (env) => env.call('propose', { file: 'feel.tune', at: ['gravity', 'jumpSpeed'], say: '拖着试试', ...JSON.parse(PANEL), compute: COMPUTE });

/** 照视图的做法算一组取值的改动。 */
async function computed(t, proposal, docs, inputs) {
  const runner = createRunner({ spawn: nodeSpawn, kit: tuneKit, timeoutMs: 5000, firstTimeoutMs: 10_000 });
  t.after(() => runner.close());
  runner.load({ proposal, artifact: { docs } });
  const { writes } = await runner.run(inputs);
  return applyWrites(docs, writes).changed;
}

test('propose 的回答带现成的链接，助手只填端口；白板的回答里没有', async (t) => {
  const env = await start(t);
  const answer = await propose(env);
  const id = await env.open();
  assert.equal(answer.live.link, `http://127.0.0.1:${env.livePort}/__tune/open?file=${id}&port=PORT`);
  assert.match(answer.live.note, /允许/);
  assert.equal(answer.live.problem, undefined);
  const threads = await env.call('threads', { file: 'feel.tune' });
  assert.equal(threads.threads[0].panel, true);
  assert.deepEqual(threads.threads[0].keys, ['gravity', 'jumpSpeed']);
  const board = await env.call('propose', { file: 'board.board.json', at: 'n-goal', title: '挪', controls: [{ id: 'x', kind: 'slider', label: 'x', min: 0, max: 1, value: 0 }], compute: '() => []' })
    .catch((error) => ({ error }));
  assert.equal(board.live, undefined);
});

test('整条：点允许 → 页面拿到值 → 试着调 → 采纳成版本 → 撤销、恢复，页面跟着回去', async (t) => {
  const env = await start(t);
  const answer = await propose(env);
  const link = new URL(answer.live.link.replace('PORT', env.game.port));
  const get = () => ask(env.livePort, link.pathname + link.search);

  assert.match((await get()).body, /点「允许」/);
  const id = await env.open();
  const view = await env.watch(id, 'view-1');
  assert.deepEqual(view.live().pending, [env.game.port]);
  const allowed = await env.ok('POST', `/files/${id}/live/allow`, { port: env.game.port });
  assert.deepEqual([allowed.live.current, allowed.live.pending, allowed.live.allowed], [env.game.port, [], [env.game.port]]);
  assert.equal((await get()).status, 302);
  assert.equal((await ask(env.livePort, '/')).body, '<p>游戏</p>');

  const page = listen(env.livePort, await targetOf(env.livePort));
  t.after(() => page.close());
  await page.until((values) => values?.gravity === 1800, '页面拿到文件里的值');
  assert.deepEqual(page.values(), JSON.parse(PARAMS));
  await waitFor(() => view.live().pages === 1, '视图看到画面接上了');

  // 试着调：文件不动、不成版本。
  const before = await env.snapshot(id);
  const { proposals: [panel] } = await env.ok('GET', `/files/${id}/proposals`);
  const inputs = { gravity: 2600, height: 107, crisp: 0.8 };
  const changed = await computed(t, panel, env.docsOf(before), inputs);
  const tried = { ...env.valuesOf(env.docsOf(before)), ...env.valuesOf(Object.fromEntries(changed)) };
  assert.deepEqual(tried, { gravity: 2600, jumpSpeed: 746, coyote: 0.132, shake: 5.2, hitstop: 0.06 });
  assert.deepEqual(await env.ok('POST', `/files/${id}/live/values`, { view: 'view-1', values: tried, version: before.version }), { pages: 1 });
  await page.until((values) => values?.gravity === 2600, '页面拿到试着的值');
  await waitFor(() => view.live().trying, '状态写明在试');
  assert.equal(await env.file(), `${PARAMS}\n`);
  assert.equal((await env.snapshot(id)).version, before.version);
  // 面板停在打开时的值什么都不改。
  assert.equal((await computed(t, panel, env.docsOf(before), { gravity: 1800, height: 107, crisp: 0 })).size, 0);

  // 收起面板：回到文件里的值。
  assert.deepEqual(await env.ok('POST', `/files/${id}/live/release`, { view: 'view-1' }), { released: true });
  await page.until((values) => values?.gravity === 1800, '收起后回去');

  // 采纳。
  await env.ok('POST', `/files/${id}/live/values`, { view: 'view-1', values: tried, version: before.version });
  await page.until((values) => values?.gravity === 2600, '又试上');
  const writes = diffWrites(env.docsOf(before), { ...env.docsOf(before), ...Object.fromEntries(changed) });
  const receipt = await env.ok('POST', `/files/${id}/commit`, { session: 's1', basis: { kind: 'artifact', version: before.version }, operation: 'c-1', proposal: panel.id, inputs, writes });
  assert.equal(receipt.version, before.version + 1);
  await waitFor(() => !view.live().trying, '采纳后不再是试着的');
  await page.until((values) => values?.jumpSpeed === 746, '页面是新版本的值');
  // 采纳前算的那份晚到了：不收，页面不动。
  const late = await env.service('POST', `/files/${id}/live/values`, { view: 'view-1', values: { ...tried, gravity: 1 }, version: before.version });
  assert.deepEqual([late.status, late.body.error.code, late.body.error.current], [409, 'stale', receipt.version]);
  assert.equal(page.values().gravity, 2600);
  await main.buffer.flush(id);
  assert.equal(await env.file(), `${PARAMS}\n`.replace('1800', '2600').replace('620', '746').replace('0.1,', '0.132,').replace(': 2,', ': 5.2,').replace('0.02', '0.06'));

  // 撤销（视图按原来的值写回去）和恢复到版本。
  await env.ok('POST', `/files/${id}/write`, { writes: diffWrites(env.docsOf(await env.snapshot(id)), env.docsOf(before)), session: 's1' });
  await page.until((values) => values?.gravity === 1800 && values.jumpSpeed === 620, '撤销后页面回去');
  const versions = await env.call('versions', { file: 'feel.tune' });
  const restored = await env.call('restore', { file: 'feel.tune', version: receipt.version, current: versions.current });
  assert.ok(restored.version > receipt.version);
  await page.until((values) => values?.gravity === 2600, '恢复后页面跟过去');
  const compared = await env.call('compare', { file: 'feel.tune', from: before.version, to: receipt.version });
  assert.deepEqual(compared.changed.gravity, { from: 1800, to: 2600 });

  // 外部改文件。
  await main.buffer.flush(id);
  await writeFile(env.path, (await env.file()).replace('2600', '1234'));
  await page.until((values) => values?.gravity === 1234, '外部改动推到页面');

  assert.deepEqual(await env.ok('POST', `/files/${id}/live/reload`, {}), { pages: 1 });
  await waitFor(() => page.events.some((one) => one.event === 'reload'), '页面收到重新载入');
  const gone = await env.ok('POST', `/files/${id}/live/deny`, { port: env.game.port });
  assert.deepEqual([gone.live.current, gone.live.allowed], [null, []]);
  await waitFor(() => page.ended, '页面断开');
});

test('视图断开就收回它试着的值；两个视图同时调后到的算数，先走的那个不影响后来的', async (t) => {
  const env = await start(t);
  const id = await env.open();
  await env.ok('POST', `/files/${id}/live/allow`, { port: env.game.port });
  const page = listen(env.livePort, await targetOf(env.livePort));
  t.after(() => page.close());
  await page.until((values) => values?.gravity === 1800, '接上');
  const { version } = await env.snapshot(id);
  const given = (gravity) => ({ ...JSON.parse(PARAMS), gravity });
  const send = (view, gravity) => env.service('POST', `/files/${id}/live/values`, { view, values: given(gravity), version });

  // 没有开着的事件流的视图不收：它断了没人知道。
  assert.equal((await send('nobody', 1)).body.error.code, 'unavailable');

  const first = await env.watch(id, 'a');
  const second = await env.watch(id, 'b');
  assert.equal((await send('a', 100)).status, 200);
  assert.equal((await send('b', 200)).status, 200);
  await page.until((values) => values?.gravity === 200, '后到的算数');
  assert.deepEqual(await env.ok('POST', `/files/${id}/live/release`, { view: 'a' }), { released: false });
  first.close();
  await sleep(100); // 没有可等的事件：给「误收回」留出发生的时间
  assert.equal(page.values().gravity, 200);
  second.close();
  await page.until((values) => values?.gravity === 1800, '最后那个视图断了，回到文件里的值');
});

test('值和路由的入参不合规的不收；别的格式没有这几条路由，事件流里也没有状态', async (t) => {
  const env = await start(t);
  const id = await env.open();
  await env.watch(id, 'a');
  const bad = [
    ['values', { view: 'a', values: { g: { nested: 1 } }, version: null }],
    ['values', { view: 'a', values: { ['__proto__']: 1 }, version: null }],
    ['values', { view: 'a', values: [1], version: null }],
    ['values', { view: 'a', values: {}, version: 'x' }],
    ['values', { view: 'a', values: {} }],
    ['values', { view: '', values: {}, version: null }],
    ['values', { view: 'a', values: { long: 'x'.repeat(70_000) }, version: null }],
    ['release', {}],
    ['allow', { port: 0 }],
    ['allow', { port: '80' }],
    ['allow', { port: env.livePort }],
    ['deny', {}],
  ];
  for (const [action, body] of bad) {
    const answer = await env.service('POST', `/files/${id}/live/${action}`, body);
    assert.ok(['invalid', 'too_large'].includes(answer.body.error?.code), `${action} ${JSON.stringify(body).slice(0, 80)} → ${JSON.stringify(answer.body).slice(0, 200)}`);
  }
  assert.equal((await env.service('POST', `/files/${id}/live/constructor`, {})).status, 404);

  const board = (await env.ok('POST', '/open', { session: 's1', path: 'board.board.json' })).id;
  assert.equal((await env.service('GET', `/files/${board}/live`)).body.error.code, 'invalid');
  assert.equal((await env.service('POST', `/files/${board}/live/allow`, { port: env.game.port })).body.error.code, 'invalid');
  assert.match((await ask(env.livePort, `/__tune/open?file=${board}&port=${env.game.port}`)).body, /没有这份参数文件/);
  const controller = new AbortController();
  const events = readEvents(await request(env.mock.services.get('files'), 'GET', `/files/${board}/events?live=a`, undefined, { signal: controller.signal }), controller);
  t.after(() => events.close());
  await env.ok('POST', `/files/${board}/write`, { writes: [{ op: 'update', path: 'board/meta', patch: { title: '改' } }] });
  await waitFor(() => events.events.some((event) => event.type === 'change'), '收到改动');
  assert.ok(events.events.every((event) => event.type !== 'live'));
});

test('停模块断干净；重启后还认得，页面自己连得回来', async (t) => {
  const env = await start(t);
  const id = await env.open();
  await env.ok('POST', `/files/${id}/live/allow`, { port: env.game.port });
  const target = await targetOf(env.livePort);
  const page = listen(env.livePort, target);
  await page.until((values) => values?.gravity === 1800, '接上');

  await main.deactivate();
  await waitFor(() => page.ended, '页面断开');
  await assert.rejects(ask(env.livePort, '/'), { code: 'ECONNREFUSED' });
  await main.buffer.close();

  await env.activate();
  const again = listen(env.livePort, target);
  t.after(() => again.close());
  await again.until((values) => values?.gravity === 1800, '重启后页面连回来就有值');
  assert.equal((await ask(env.livePort, `/__tune/open?file=${id}&port=${env.game.port}`)).status, 302);
});

test('端口被占：参数文件别的照常，回答里写明原因', async (t) => {
  const env = await start(t);
  await main.deactivate();
  await main.buffer.close();
  const squatter = await upstream();
  t.after(() => squatter.close());
  await main.activate(env.mock.coda, { livePort: squatter.port });
  t.after(() => main.buffer.close());
  const answer = await propose(env);
  assert.match(answer.live.problem, /被别的程序占着/);
  const id = await env.open();
  const { live } = await env.ok('GET', `/files/${id}/live`);
  assert.deepEqual([live.listening, live.problem.code], [false, 'port_in_use']);
  assert.equal((await env.snapshot(id)).documents.length, 5);
});
