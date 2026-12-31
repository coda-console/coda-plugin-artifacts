// 整条走一遍（模块的 activate，转发口用空闲的端口）：助手交面板拿到链接 → 人点允许 → 页面拿到值 → 试着调 →
// 采纳成版本 → 撤销、恢复 → 页面跟着回去；视图断开、外部改动、停模块和重启。
import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { applyWrites, diffWrites } from '../plugin/lib/proposal/apply.mjs';
import { tuneKit } from '../plugin/lib/proposal/kits/tune.mjs';
import { createRunner } from '../plugin/lib/proposal/sandbox.mjs';
import { nodeSpawn } from '../plugin/skills/board/scripts/node-spawn.mjs';
import * as main from '../plugin/main.mjs';
import { ask, freePort, listen, targetOf, upstream } from './support/live.mjs';
import { panel as PANEL, params } from './support/tune-example.mjs';
import { kindOf, readEvents, request, setup, sleep, waitFor } from './support/mock-coda.mjs';

// 技能里的例子就是这里走的那一个。
const PARAMS = JSON.stringify(params, null, 2);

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
    const stream = readEvents(await request(mock.services.get('files'), 'GET', `/files/${id}/events?view=${view}`, undefined, { signal: controller.signal }), controller);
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

const propose = (env) => env.call('propose', PANEL);

/** 照视图的做法问 start 各控件停在哪。 */
async function measured(t, proposal, docs) {
  const runner = createRunner({ spawn: nodeSpawn, kit: tuneKit, timeoutMs: 5000, firstTimeoutMs: 10_000 });
  t.after(() => runner.close());
  runner.load({ proposal, artifact: { docs } });
  return (await runner.measure()).values;
}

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
  assert.equal(threads.threads[0].keys, undefined, '给了旧写法的参数名，照样挂在整份上');
  const board = await env.call('propose', { file: 'board.board.json', at: 'n-goal', title: '挪', controls: [{ id: 'x', kind: 'slider', label: 'x', min: 0, max: 1, value: 0 }], compute: '() => []' })
    .catch((error) => ({ error }));
  assert.equal(board.live, undefined);
});

test('面板挂哪、要不要 at 照打开的那个文件说：链接叫参数文件、指到文档的照文档，反过来的照参数文件', async (t) => {
  const env = await start(t);
  await writeFile(join(env.workspace, 'notes.md'), '# 手感\n\n跳得高一点。\n');
  await symlink(join(env.workspace, 'notes.md'), join(env.workspace, 'panel.tune'));
  await symlink(env.path, join(env.workspace, '手感.md'));
  const { at: _at, file: _file, ...rest } = PANEL;
  const kept = () => readdir(join(env.state, 'files')).catch(() => []);
  const before = await kept();
  await assert.rejects(env.call('propose', { ...rest, file: 'panel.tune' }), { code: 'invalid', message: /thread 和 at/ });
  await assert.rejects(env.call('propose', { ...rest, file: 'panel.tune', at: '跳得高一点', controls: [] }), { code: 'invalid', message: /技能 markdown/ });
  assert.deepEqual(await kept(), before, '写法不对的，文件不登记、不载入');
  await assert.rejects(env.call('propose', { ...rest, file: 'panel.tune', at: '没有这一句' }), { code: 'not_found' });
  assert.deepEqual((await env.call('threads', { file: 'notes.md', status: 'all' })).threads, []);
  const { thread } = await env.call('propose', { ...rest, file: 'panel.tune', at: '跳得高一点' });
  assert.deepEqual((await env.call('threads', { file: 'notes.md', thread })).thread.places.map(({ at }) => at.replace(/@\d+/, '')), ['notes.md#text/body[6:11]「跳得高一点」']);

  const whole = await env.call('propose', { ...rest, file: '手感.md' });
  assert.deepEqual((await env.call('threads', { file: 'feel.tune' })).threads.map((one) => [one.id, one.label]), [[whole.thread, '整份参数']]);
});

test('不给 at 也能交面板：挂在整份上，信里念整份，采纳写得进；thread 和 at 都给照旧不收，别的格式照旧要给', async (t) => {
  const env = await start(t);
  const { at: _at, ...rest } = PANEL;
  const answer = await env.call('propose', rest);
  /** 这一条叫什么、说着哪几处：地址里没有 `#` 就是整份。 */
  const said = async (id) => {
    const { thread } = await env.call('threads', { file: 'feel.tune', thread: id });
    return [thread.label, thread.places.map(({ at }) => at.replace(/@\d+/, ''))];
  };
  assert.deepEqual(await said(answer.thread), ['整份参数', ['feel.tune']]);
  const old = await env.call('propose', { ...rest, at: ['gravity', '早就没有的'] });
  assert.deepEqual(await said(old.thread), ['整份参数', ['feel.tune']]);
  await assert.rejects(env.call('propose', { ...rest, at: 'gravity', thread: answer.thread }), { code: 'invalid' });
  await assert.rejects(env.call('propose', { ...rest, file: 'board.board.json' }), { code: 'invalid' });

  const id = await env.open();
  const before = await env.snapshot(id);
  const { proposals } = await env.ok('GET', `/files/${id}/proposals`);
  const panel = proposals.find((one) => one.id === answer.proposal);
  const inputs = { gravity: 2600, height: 107, crisp: 0 };
  const writes = diffWrites(env.docsOf(before), { ...env.docsOf(before), ...Object.fromEntries(await computed(t, panel, env.docsOf(before), inputs)) });
  await env.ok('POST', `/files/${id}/commit`, { session: 's1', basis: { kind: 'artifact', version: before.version }, operation: 'c-1', proposal: panel.id, inputs, writes });
  await main.buffer.flush(id);
  assert.equal(JSON.parse(await env.file()).gravity, 2600);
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
  // start 量出来的就是现在的样子；文件里换了数，量的也跟着换。
  assert.deepEqual(await measured(t, panel, env.docsOf(before)), { height: 107 });
  assert.deepEqual(await measured(t, panel, { ...env.docsOf(before), 'keys/jumpSpeed': { value: 900 } }), { height: 180 }, '225，夹进范围');
  // 都停在现在的样子上：起跳只差在取整。没拨过的控件算出来的，视图不写（tune-follow.test.mjs）。
  assert.deepEqual([...(await computed(t, panel, env.docsOf(before), { gravity: 1800, height: 107, crisp: 0 })).keys()], ['keys/jumpSpeed'], '620 变 621');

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
  const events = readEvents(await request(env.mock.services.get('files'), 'GET', `/files/${board}/events?view=a`, undefined, { signal: controller.signal }), controller);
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

test('同一个视图按先后号认：迟到的取值不把收回了的又放出来，迟到的收回不碰后来的；重发同一个号照收', async (t) => {
  const env = await start(t);
  const id = await env.open();
  const view = await env.watch(id, 'a');
  await env.watch(id, 'b');
  await env.ok('POST', `/files/${id}/live/allow`, { port: env.game.port });
  const page = listen(env.livePort, await targetOf(env.livePort));
  t.after(() => page.close());
  const { version } = await env.snapshot(id);
  const send = (who, turn, gravity) => env.ok('POST', `/files/${id}/live/values`, { view: who, turn, version, values: { ...JSON.parse(PARAMS), gravity } });
  const release = (who, turn) => env.ok('POST', `/files/${id}/live/release`, { view: who, turn });

  // 收回先到，没东西可收也记着。
  assert.deepEqual(await release('a', 2), { released: false });
  assert.deepEqual(await send('a', 1, 100), { pages: 1, late: true });
  assert.equal(view.live().trying, false);
  await send('a', 3, 300);
  await page.until((values) => values?.gravity === 300, '新的照推');
  assert.deepEqual(await release('a', 2), { released: false });
  assert.equal(view.live().trying, true, '迟到的收回不算');
  await send('a', 3, 300);
  await send('b', 1, 111); // 各数各的
  await page.until((values) => values?.gravity === 111, '别的视图从头数');
  await send('a', 4, 400);
  await page.until((values) => values?.gravity === 400, '又归它');
  assert.deepEqual(await release('a', 5), { released: true });
  await page.until((values) => values?.gravity === 1800, '回去');
  assert.equal((await send('a', 4, 400)).late, true);
  await sleep(20);
  assert.equal(page.values().gravity, 1800);
  for (const turn of [-1, 1.5, '1', null]) assert.equal((await env.service('POST', `/files/${id}/live/release`, { view: 'a', turn })).body.error?.code, 'invalid', String(turn));
});

test('正试着的时候不再接、停模块：画面手上有文件里的那份，收了 gone 就退回去', async (t) => {
  const env = await start(t);
  const id = await env.open();
  const view = await env.watch(id, 'a');
  const { version } = await env.snapshot(id);
  const tried = async () => {
    await env.ok('POST', `/files/${id}/live/allow`, { port: env.game.port });
    const page = listen(env.livePort, await targetOf(env.livePort));
    await env.ok('POST', `/files/${id}/live/values`, { view: 'a', values: { ...JSON.parse(PARAMS), gravity: 2600 }, version });
    await page.until((values) => values?.gravity === 2600, '试上了');
    return page;
  };
  const denied = await tried();
  await env.ok('POST', `/files/${id}/live/deny`, { port: env.game.port });
  await waitFor(() => denied.ended, '断开');
  const left = (page) => page.events.slice(-2).map(({ event, data }) => [event, data.calm]);
  assert.deepEqual(left(denied), [['message', JSON.parse(PARAMS)], ['gone', undefined]]);
  assert.equal(view.live().trying, true, '面板还开着，还在试');
  const stopped = await tried();
  await main.deactivate();
  await waitFor(() => stopped.ended, '停了');
  assert.deepEqual(left(stopped), [['message', JSON.parse(PARAMS)], ['gone', undefined]]);
});

test('「允许」「不再接」没记下来：当场照办，回答一句给人看的话', async (t) => {
  const env = await start(t);
  const id = await env.open();
  t.mock.method(console, 'warn', () => {});
  await mkdir(join(env.state, 'live.json')); // 写不进去
  for (const [act, current, message] of [
    ['allow', env.game.port, '已经接上，但没能记下来（磁盘写不进去），重启以后要再点一次'],
    ['deny', null, '画面已经断开，但没能记下来（磁盘写不进去），重启以后可能又接上'],
  ]) {
    const { status, body } = await env.service('POST', `/files/${id}/live/${act}`, { port: env.game.port });
    assert.deepEqual([status, body.error], [500, { code: 'write_failed', message }]);
    assert.equal((await env.ok('GET', `/files/${id}/live`)).live.current, current);
  }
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

// ---- 画面往回报 ----

/** 接着的一张画面：看它收到的，替它往回报。 */
async function screen(env, more) {
  const page = listen(env.livePort, await targetOf(env.livePort));
  await waitFor(() => page.events.some((one) => one.event === 'screen'), '接上');
  await page.until((values) => values !== undefined, '拿到值');
  const { key } = page.events.find((one) => one.event === 'screen').data;
  const applied = () => page.events.filter((one) => one.event === 'message').at(-1).data.seq;
  page.key = key;
  page.say = async (body = {}) => {
    const answer = await ask(env.livePort, `/__tune/report?key=${key}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ applied: applied(), failed: null, tuned: true, hidden: false, missing: [], ...body }) });
    return answer.status;
  };
  if (more) assert.equal(await page.say(more), 204);
  return page;
}
const HERO = { name: '主角', keys: ['gravity', 'jumpSpeed'] };

async function live(t) {
  const env = await start(t);
  const id = await env.open();
  await env.ok('POST', `/files/${id}/live/allow`, { port: env.game.port });
  return { env, id, act: (what, body) => env.service('POST', `/files/${id}/live/${what}`, body) };
}

test('记录整本换掉时缓冲层先断开、紧接着又载入：接着的画面照样跟着文件', async (t) => {
  const { env, id } = await live(t);
  const { buffer } = main;
  const { connect } = buffer;
  t.after(() => { buffer.connect = connect; });
  const cuts = [];
  // 换本时每个订着的都这样断开（buffer.mjs 的 carry）。
  buffer.connect = async (file, position, client) => {
    const stop = await connect.call(buffer, file, position, client);
    cuts.push(() => (stop(), client.end()));
    return stop;
  };
  const page = await screen(env);
  t.after(() => page.close());
  await waitFor(() => cuts.length > 0, '跟着文件');
  cuts[0]();
  await env.ok('POST', `/files/${id}/write`, { session: 's1', writes: [{ op: 'update', path: 'keys/gravity', patch: { value: 1555 } }] });
  await page.until((values) => values.gravity === 1555, '断开以后又跟上了');
});

test('试着的时候改别的参数：画面收到的每一次都还是试着的那个数，不先回去一下；改到正在试的一个，只停那一个，全改到了才算不试', async (t) => {
  const { env, id, act } = await live(t);
  const stream = await env.watch(id, 'a');
  const page = await screen(env);
  t.after(() => page.close());
  const { version } = await env.snapshot(id);
  assert.equal((await act('values', { view: 'a', values: { ...JSON.parse(PARAMS), gravity: 2600, jumpSpeed: 700 }, version })).status, 200);
  await page.until((values) => values.gravity === 2600, '试上');

  const from = page.events.length;
  await env.ok('POST', `/files/${id}/write`, { session: 's1', writes: [{ op: 'update', path: 'keys/shake', patch: { value: 9 } }] });
  await page.until((values) => values.shake === 9, '新写的也到了');
  await env.ok('POST', `/files/${id}/write`, { session: 's1', writes: [{ op: 'delete', path: 'keys/hitstop' }] });
  await page.until((values) => values.hitstop === undefined, '删掉的也到了');
  const seen = page.events.slice(from).filter((one) => one.event === 'message').map((one) => [one.data.values.gravity, one.data.values.jumpSpeed]);
  assert.ok(seen.length >= 2 && seen.every(([gravity, jump]) => gravity === 2600 && jump === 700), JSON.stringify(seen));

  await env.ok('POST', `/files/${id}/write`, { session: 's1', writes: [{ op: 'update', path: 'keys/gravity', patch: { value: 1500 } }] });
  await page.until((values) => values.gravity === 1500, '被改的那个照文件里的');
  assert.equal(page.values().jumpSpeed, 700, '别的还在试');
  assert.equal(stream.live().trying, true);
  await env.ok('POST', `/files/${id}/write`, { session: 's1', writes: [{ op: 'delete', path: 'keys/jumpSpeed' }] });
  await page.until((values) => values.jumpSpeed === undefined, '删掉的也不再试');
  await waitFor(() => !stream.live().trying, '一个都不剩，就不算在试');
});

test('采纳：试着的几个一起写进文件，就不算在试了；之后文件里再改，画面照文件里的', async (t) => {
  const { env, id, act } = await live(t);
  const stream = await env.watch(id, 'a');
  const page = await screen(env);
  t.after(() => page.close());
  const { version } = await env.snapshot(id);
  assert.equal((await act('values', { view: 'a', values: { ...JSON.parse(PARAMS), gravity: 2600, jumpSpeed: 700 }, version })).status, 200);
  await page.until((values) => values.gravity === 2600, '试上');
  await waitFor(() => stream.live().trying, '算在试');
  await env.ok('POST', `/files/${id}/write`, { session: 's1', writes: [{ op: 'update', path: 'keys/gravity', patch: { value: 2600 } }, { op: 'update', path: 'keys/jumpSpeed', patch: { value: 700 } }] });
  await waitFor(() => !stream.live().trying, '不算在试了');
  await env.ok('POST', `/files/${id}/write`, { session: 's1', writes: [{ op: 'update', path: 'keys/gravity', patch: { value: 1500 } }] });
  await page.until((values) => values.gravity === 1500 && values.jumpSpeed === 700, '照文件里的');
});

test('状态写明是哪个视图在试、在选；试的不是自己时别的视图也看得到', async (t) => {
  const { env, id, act } = await live(t);
  const [a, b] = [await env.watch(id, 'a'), await env.watch(id, 'b')];
  assert.deepEqual([a.live().tryingBy, a.live().pickingBy, a.live().screens, a.live().unread], [null, null, [], []]);
  const { version } = await env.snapshot(id);
  await act('values', { view: 'a', values: { ...JSON.parse(PARAMS), gravity: 2600 }, version });
  await waitFor(() => b.live().tryingBy === 'a' && b.live().trying, '另一处看得到');
  await act('release', { view: 'a' });
  await waitFor(() => b.live().tryingBy === null, '收起了');
});

test('在画面里选：点到的只告诉按的那一个视图，参数是文件里真有的；视图断了就取消；页面和助手都走不到「允许」', async (t) => {
  const { env, id, act } = await live(t);
  const [a, b] = [await env.watch(id, 'a'), await env.watch(id, 'b')];
  assert.equal((await act('pick', { view: 'a' })).body.error.code, 'unavailable', '没有画面接着');
  const page = await screen(env, { parts: [{ ...HERO, keys: ['gravity', '没有的'] }, { name: '光', keys: [] }] });
  t.after(() => page.close());
  await waitFor(() => a.live().screens[0]?.parts.length === 2, '看得到登记的');
  assert.equal((await act('pick', { view: 'nobody' })).body.error.code, 'unavailable');
  assert.equal((await act('pick', {})).body.error.code, 'invalid');

  const picked = (stream) => stream.events.filter((event) => event.type === 'picked').map((event) => event.parts);
  assert.equal((await act('pick', { view: 'a' })).body.live.pickingBy, 'a');
  await waitFor(() => page.events.at(-1).event === 'pick', '画面在等');
  await waitFor(() => b.live().pickingBy === 'a', '另一处知道');
  await page.say({ hit: { n: page.events.at(-1).data.n, names: ['光', '主角'] } });
  await waitFor(() => picked(a).length === 1, '点到了');
  assert.deepEqual(picked(a), [[{ name: '光', keys: [] }, { name: '主角', keys: ['gravity'] }]]);
  assert.equal(a.live().pickingBy, null);
  assert.deepEqual(picked(b), []);

  await act('pick', { view: 'a' });
  await act('unpick', { view: 'b' });
  assert.equal(b.live().pickingBy, 'a', '别人取消不掉');
  a.close();
  await waitFor(() => b.live().pickingBy === null, '按的那个视图断了');
  assert.equal(page.events.at(-1).event, 'unpick');

  const second = await upstream();
  t.after(() => second.close());
  await ask(env.livePort, `/__tune/open?file=${id}&port=${second.port}`);
  const tools = [...await env.call('versions', { file: 'feel.tune' }).then((answer) => JSON.stringify(answer))].join('');
  assert.ok(!tools.includes('allow'));
  for (const operation of ['allow', 'deny', 'live', 'pick']) await assert.rejects(async () => env.call(operation, { file: 'feel.tune', port: second.port }));
  assert.deepEqual(b.live().allowed, [env.game.port]);
});

test('助手问得到画面用上了第几版、登记了什么、哪些参数没人认、没人管；没接着画面时一句不多', async (t) => {
  const { env, id, act } = await live(t);
  assert.equal((await env.call('versions', { file: 'feel.tune' })).live, undefined);
  await env.watch(id, 'a');
  const page = await screen(env, { tuned: false, missing: ['shake'] });
  t.after(() => page.close());
  const report = async () => (await env.call('versions', { file: 'feel.tune' })).live;
  const { version } = await env.snapshot(id);
  // 还没调过 window.tune、什么都没登记：不说哪些没认出、没人管。
  assert.deepEqual(await report(), { screens: [{ version, parts: [] }] });

  await page.say({ missing: ['shake', 'hitstop', '早就没有的'], parts: [{ ...HERO, keys: ['gravity', 'jumpSped'] }] });
  assert.deepEqual(await report(), {
    screens: [{ version, parts: [{ name: '主角', params: ['gravity'], unknown: ['jumpSped'] }] }],
    unread: ['shake', 'hitstop'], unclaimed: ['coyote', 'hitstop', 'jumpSpeed', 'shake'],
  });
  // 几张画面都没认出才算。
  const other = await screen(env, { missing: ['hitstop'] });
  assert.deepEqual((await report()).unread, ['hitstop']);
  other.close();
  await waitFor(async () => (await report()).screens.length === 1, '走了一张');

  // 试着的：第几版加试着的；改了文件，第几版跟着走。
  await act('values', { view: 'a', values: { ...JSON.parse(PARAMS), gravity: 2600 }, version });
  await page.until((values) => values.gravity === 2600, '试上');
  await page.say({ failed: '没有\n这张图' });
  assert.deepEqual((await report()).screens.map(({ version: at, trying, error }) => [at, trying, error]), [[version, true, '没有 这张图']]);
  await env.ok('POST', `/files/${id}/write`, { session: 's1', writes: [{ op: 'update', path: 'keys/shake', patch: { value: 9 } }] });
  await page.until((values) => values.shake === 9, '改了别的');
  assert.equal((await report()).screens[0].version, version, '还没报用上新的');
  await page.say();
  assert.deepEqual((await report()).screens.map(({ version: at, trying }) => [at, trying]), [[version + 1, true]]);

  const panel = await propose(env);
  assert.match(panel.live.link, /PORT$/);
  assert.equal(panel.live.screens.length, 1);
});

test('模块重启：旧编号不收，画面按名字重新登记才又有', async (t) => {
  const { env, id } = await live(t);
  const page = await screen(env, { parts: [HERO] });
  await main.deactivate();
  await main.buffer.close();
  await env.activate();
  assert.equal(await page.say({ parts: [HERO] }), 404);
  const a = await env.watch(id, 'a');
  assert.deepEqual(a.live().screens, []);
  const again = await screen(env, { parts: [HERO] });
  t.after(() => again.close());
  await waitFor(() => a.live().screens[0]?.parts.length === 1, '重新登记了');
  assert.deepEqual(a.live().screens, [{ late: false, failed: null, parts: [HERO] }]);
});

test('浮窗的票只认头一页：没收到回答再交一次还是它，别的页一概不认；话不合规的不收', async (t) => {
  const { act } = await live(t);
  const claim = async (ticket, page) => (await act('claim', { ticket, page })).body.ok;
  assert.equal(await claim('t1', 'a'), true);
  assert.equal(await claim('t1', 'a'), true);
  assert.equal(await claim('t1', 'b'), false);
  assert.equal(await claim('t2', 'b'), true);
  assert.equal(await claim('t1', 'a'), true);
  for (const body of [{}, { ticket: 't1' }, { page: 'a' }, { ticket: 'x'.repeat(101), page: 'a' }]) assert.equal((await act('claim', body)).body.error.code, 'invalid');
  for (const body of [{ view: 'v' }, { view: 'v', act: 'allow' }, { act: 'keep' }, { view: 'v', act: 'keep', proposal: 1 }, { view: 'v', act: 'keep', inputs: [] }, { view: 'v', act: 'keep', inputs: { text: 'x'.repeat(17_000) } }]) {
    assert.equal((await act('home', body)).body.error.code, 'invalid', JSON.stringify(body).slice(0, 80));
  }
  assert.deepEqual((await act('home', { view: 'v', act: 'keep' })).body, { there: false });
  const step = { id: 's1', at: 1, moved: 1, undone: false, by: 'p', pairs: [['gravity', 1800, null]] };
  assert.deepEqual((await act('home', { view: 'v', act: 'keep', steps: [step] })).body, { there: false });
  for (const steps of [{}, [null], [{ ...step, id: 1 }], [{ ...step, at: '1' }], [{ ...step, undone: 1 }], [{ ...step, by: 1 }], [{ ...step, pairs: [['a', 1]] }], [{ ...step, pairs: [['a', {}, 1]] }], [{ ...step, pairs: [['a', 'x'.repeat(17_000), 1]] }]]) {
    assert.equal((await act('home', { view: 'v', act: 'keep', steps })).body.error.code, 'invalid', JSON.stringify(steps).slice(0, 80));
  }
});
