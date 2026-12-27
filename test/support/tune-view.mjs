// 参数页的测试页（tune-view.test.mjs）：真的模块（main.activate，转发口用空闲端口）、视图的整条接线（capabilities/index.mjs 的 connectFile
// 按参数文件的格式说明接）、编辑器里的面板模型（tune-editor 的 panels.ts）。没有界面。
import './blob-worker.mjs';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as main from '../../plugin/main.mjs';
import { connectFile } from '../../plugin/view/host/capabilities/index.mjs';
import { tune } from '../../plugin/view/host/formats/tune.mjs';
import { editorSource } from './editor.mjs';
import { slot } from './kept.mjs';
import { freePort, listen, targetOf, upstream, ask } from './live.mjs';
import { kindOf, request, setup, sleep, waitFor } from './mock-coda.mjs';

const SERVICE = 'coda-view://service/files/';
export const editor = editorSource();
const { tunePanels } = await editor('tune-editor/src/panels');

export const FEEL = { gravity: 1800, jumpSpeed: 620, shake: 2, trail: true, title: '跳一跳' };

/** 技能里的写法：重力和参数同名，跟着文件里的停；爽快是抽象的，0 是现状。 */
export const PANEL = {
  title: '手感',
  controls: [
    { id: 'gravity', kind: 'slider', label: '重力', min: 600, max: 3600, step: 50, value: 1800 },
    { id: 'crisp', kind: 'slider', label: '爽快', min: 0, max: 1, step: 0.01, value: 0 },
  ],
  compute: `(inputs, artifact, kit) => [
    ...kit.set({ gravity: inputs.gravity }),
    ...kit.toward({ shake: 12 }, inputs.crisp),
  ]`,
};

/**
 * open({ limits? }) 开一页（再开就是另一页；limits 是写和读的时限），回答 { params, live, proposals, history, panels, events, unsent, told, close, die }。
 * client 是客户端留东西的那一格（kept.mjs），各页共用；die() 是页面被换掉：之后一个请求都发不出、一个字都存不下。
 * net：calls 收到的请求；refuse(part) 让这种请求回 503、lose(part) 做了不给回答、hold(part) 扣住请求（那边中止了照样会晚些到模块），都回答撤掉的函数；delay(route) 换成回答一个 Promise 的函数就等它；drop() 断开全部事件流，offline 为真时连不上。
 */
export async function tuneView(t, { content = `${JSON.stringify(FEEL, null, 2)}\n`, panel = PANEL } = {}) {
  const { workspace, state, mock } = await setup();
  const path = join(workspace, 'feel.tune');
  await writeFile(path, content);
  const livePort = await freePort();
  const game = await upstream();
  const buffers = [];
  const activate = async () => {
    await main.activate(mock.coda, { livePort, heartbeatMs: 60_000 });
    buffers.push(main.buffer);
  };
  await activate();
  const pages = new Set();
  const streams = new Set();
  const reached = new Set(); // 已经到了模块、还没做完的请求
  const gone = new Set(); // 没了的页（写的时候报的 origin）：真的页面没了，代码也就停了；这里它还在跑，再发的一律不通
  const rules = { refuse: new Set(), lose: new Set(), hold: new Map() };
  const net = {
    calls: [],
    offline: false,
    delay: () => null,
    refuse: (part) => (rules.refuse.add(part), () => rules.refuse.delete(part)),
    lose: (part) => (rules.lose.add(part), () => rules.lose.delete(part)),
    hold(part) {
      const { promise, resolve } = Promise.withResolvers();
      rules.hold.set(part, promise);
      return () => {
        rules.hold.delete(part);
        resolve();
      };
    },
    /** 上面定的都不算了。 */
    allow() {
      rules.refuse.clear();
      rules.lose.clear();
    },
    drop() {
      for (const controller of [...streams]) controller.abort();
      streams.clear();
    },
  };
  const hit = (set, route) => [...set].some((part) => route.includes(part));
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const route = String(url).slice(SERVICE.length);
    const method = init.method ?? 'GET';
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    net.calls.push({ method, route, body });
    if (net.offline || gone.has(body?.origin)) throw new TypeError('Failed to fetch');
    if (hit(rules.refuse, route)) return new Response(JSON.stringify({ error: { code: 'unavailable', message: '测试里不通' } }), { status: 503 });
    const go = async () => {
      if (net.offline) throw new TypeError('Failed to fetch');
      const controller = new AbortController();
      if (init.signal?.aborted) controller.abort();
      init.signal?.addEventListener('abort', () => controller.abort(), { once: true });
      if (/\/events(\?|$)/.test(route)) streams.add(controller);
      const asked = request(mock.services.get('files'), method, `/${route}`, body, { signal: controller.signal });
      reached.add(asked);
      const response = await asked.finally(() => reached.delete(asked));
      if (hit(rules.lose, route)) throw new TypeError('Failed to fetch');
      return response;
    };
    const gates = [...[...rules.hold].filter(([part]) => route.includes(part)).map(([, gate]) => gate), ...[net.delay(route)].filter(Boolean)];
    if (gates.length === 0) return go();
    // 扣住的：那边不等了就当场失败，请求照样会晚些到模块。
    const late = Promise.all(gates).then(go);
    late.catch(() => {});
    if (init.signal?.aborted) throw init.signal.reason;
    return Promise.race([late, new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal.reason), { once: true }))]);
  };
  t.after(async () => {
    for (const page of [...pages]) page.close();
    await main.deactivate();
    for (const buffer of buffers) await buffer.close().catch(() => {});
    await game.close();
    globalThis.fetch = realFetch;
  });

  const client = slot();
  const { id } = await (await request(mock.services.get('files'), 'POST', '/open', { session: 's1', path: 'feel.tune', format: 'tune' })).json();
  const propose = (more = {}) => mock.invoke(kindOf('propose'), 'propose', { file: 'feel.tune', at: ['gravity'], say: '拖着试试', ...panel, ...more }, 's1');

  async function open({ limits } = {}) {
    const abort = new AbortController();
    const events = [];
    const { unsent, told, coda } = client.page();
    unsent.opened(id, 's1');
    let left = () => null; // 这一页还没交成的
    const keep = (file, kind, body) => (kind === 'board' && (left = body), unsent.keep(file, kind, body));
    const parts = await connectFile({ unsent: { ...unsent, keep }, limits, id, path: 'feel.tune', session: 's1', target: () => 's1', signal: abort.signal, report: (event) => events.push(event), connect: tune.connect, versionText: tune.versionText });
    const caps = Object.fromEntries(tune.capabilities.map((name) => [name, parts[name].capability]));
    const panels = tunePanels(caps.proposals, caps.params);
    const page = {
      ...caps, panels, events, unsent, told, sync: parts.db.sync,
      /** 清单上：名字 → 值。 */
      values: () => Object.fromEntries(caps.params.entries()),
      /** 正试着的：名字 → 会变成的值。 */
      trying: () => panels.effect() && Object.fromEntries(Object.entries(panels.effect()).map(([key, data]) => [key.slice(5), data?.value])),
      close() {
        if (!pages.delete(page)) return;
        panels.close();
        abort.abort();
      },
      async die() {
        coda.setState = () => {};
        const prefix = left()?.prefix;
        if (prefix) gone.add(prefix.slice(0, -1));
        net.offline = true;
        page.close();
        await sleep(5);
        await Promise.allSettled([...reached]); // 已经到了模块的等它做完，后面别人的改动才真的在它后面
        net.offline = false;
      },
    };
    pages.add(page);
    await waitFor(() => caps.live.state()?.listening, '收到画面的状态');
    return page;
  }

  return {
    id, path, net, client, game, livePort, mock, propose, open,
    /** 模块里现在的，不等写回文件。 */
    now: async () => Object.fromEntries((await main.buffer.snapshot(id)).documents.map(({ path: at, data }) => [at.slice(5), data.value])),
    agent: (values) => main.buffer.write(id, Object.entries(values).map(([name, value]) => ({ op: 'update', path: `keys/${name}`, patch: { value } })), { actor: 'agent' }),
    onDisk: async () => JSON.parse(await readFile(path, 'utf8')),
    external: (values) => writeFile(path, `${JSON.stringify(values, null, 2)}\n`),
    async restart() {
      await main.deactivate();
      await main.buffer.close();
      net.drop();
      await activate();
    },
    /** 打开链接、点允许、接上一张画面。 */
    async connectGame(page) {
      await ask(livePort, `/__tune/open?file=${id}&port=${game.port}`);
      await waitFor(() => page.live.state().pending.includes(game.port), '在等点头');
      await page.live.allow(game.port);
      assert.deepEqual(page.live.state().pending, []);
      const target = await targetOf(livePort);
      const screen = listen(livePort, target);
      t.after(() => screen.close());
      await waitFor(() => page.live.state().pages === 1, '画面接上');
      return screen;
    },
    versions: async (page) => (await page.history.list()).versions,
  };
}
