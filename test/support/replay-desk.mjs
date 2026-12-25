// 「页面走了、下次打开补交」整条链子的台子：真的模块、真的 db.mjs、真的白板同步文档，编辑器留底用真的 settleWrite。
// 判定只看状态：页面走的那一刻人看到的样子、模块每次写前后的样子。
import { registerHooks } from 'node:module';
import { createBuffer } from '../../plugin/lib/buffer.mjs';
import { createComments } from '../../plugin/lib/comments.mjs';
import { filesHandler } from '../../plugin/lib/service.mjs';
import { connectDb } from '../../plugin/view/host/capabilities/db.mjs';
import { slot } from './kept.mjs';
import { setup, sleep, waitFor } from './mock-coda.mjs';

const hooks = registerHooks({
  resolve(name, context, next) {
    const match = /^@openartifactsai\/([^/]+)(?:\/(.+))?$/.exec(name);
    if (!match) return next(name, context);
    return next(new URL(`../../vendor/open-artifacts/packages/${match[1]}/src/${match[2] ?? 'index'}.ts`, import.meta.url).href, context);
  },
});
const { decomposeBoard } = await import('../../vendor/open-artifacts/packages/whiteboard-core/src/index.ts');
const { settleWrite } = await import('../../vendor/open-artifacts/packages/whiteboard-core/src/settle.ts');
const { createLiveBoardDocument } = await import('../../vendor/open-artifacts/packages/whiteboard-core/src/sync/live-board.ts');
hooks.deregister();

export { decomposeBoard, sleep, waitFor };

/**
 * net 决定每个请求的下场：
 *   write(body) 编辑器的写：'ok' | 'lost'（没到模块）| 'deaf'（写进去了、回答丢了）
 *   recover('ask' | 'write', body) 补交的请求，同上
 *   blind 快照取不到；hush() 压住事件、unhush() 放开，pass(块) 为真的那几块照过
 * net.wrote(谁, 写前, 写后, 请求, 收下了没有) 每次写都来说一声；net.log 记编辑器和补交的写请求。
 */
export async function desk({ limitMs = 40, attemptMs = 40 } = {}) {
  const env = await setup();
  const options = { host: env.mock.host, state: env.state, writeDelayMs: 5, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 };
  const load = () => {
    env.buffer = createBuffer(options);
    env.handler = filesHandler(env.buffer, createComments({ host: env.mock.host, state: env.state, buffer: env.buffer }), env.state);
  };
  load();
  const net = { write: () => 'ok', recover: () => 'ok', blind: false, mute: null, pass: null, log: [], busy: 0, wrote: null };
  let release = null;
  net.hush = () => { net.mute ??= new Promise((resolve) => { release = resolve; }); };
  net.unhush = () => { release?.(); net.mute = null; release = null; };
  // 「写之前、写、写之后」一次做完：两边同时写的时候各取各的样子，会把助手刚写的算到人头上。
  let last = Promise.resolve();
  const alone = (run) => {
    const next = last.then(run, run);
    last = next.catch(() => {});
    return next;
  };
  const { id } = await env.buffer.open({ session: 's1', path: 'board.board.json' });
  const docs = async () => new Map((await env.buffer.snapshot(id)).documents.map((doc) => [doc.path, structuredClone(doc.data)]));
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const path = String(url).slice('coda-view://service/files/'.length);
    const writing = path.endsWith('/write');
    if (path.endsWith('/snapshot') && net.blind) throw new TypeError('Failed to fetch');
    const body = writing ? JSON.parse(init.body) : null;
    const recovering = body?.origin?.startsWith('unsent-');
    const probe = recovering && body.writes[0].path === 'elements/unsent-probe';
    const how = writing ? (recovering ? net.recover(probe ? 'ask' : 'write', body) : net.write(body)) : 'ok';
    if (writing && !probe) net.log.push({ recovering, how, id: body.writeId, writes: body.writes });
    if (how === 'lost') throw new TypeError('Failed to fetch');
    const request = new Request(`http://service/${path}`, init);
    let answer;
    if (writing && !probe) {
      net.busy += 1;
      try {
        answer = await alone(async () => {
          const before = await docs();
          const got = await env.handler(request, { caller: { local: true }, signal: new AbortController().signal });
          net.wrote?.(recovering ? 'recover' : 'page', before, await docs(), body, got.ok);
          return got;
        });
      } finally {
        net.busy -= 1;
      }
    } else {
      answer = await env.handler(request, { caller: { local: true }, signal: init.signal ?? new AbortController().signal });
    }
    init.signal?.throwIfAborted();
    if (how === 'deaf') throw new TypeError('Failed to fetch');
    if (!/\/events(\?|$)/.test(path) || !answer.ok) return answer;
    const decoder = new TextDecoder();
    return new Response(answer.body.pipeThrough(new TransformStream({
      async transform(chunk, stream) {
        const text = decoder.decode(chunk);
        while (net.mute && !net.pass?.(text)) await net.mute;
        stream.enqueue(chunk);
      },
    })), answer);
  };

  const client = slot();
  const pages = [];
  return {
    env,
    net,
    client,
    id,
    docs,
    /** 开一页；`on` 是它留底用的那一格。 */
    async open({ on = client, ...timing } = {}) {
      const { unsent, told, coda } = on.page();
      unsent.opened(id, 's1');
      const reported = [];
      const db = await connectDb({ id, session: 's1', report: (event) => reported.push(event), unsent, attemptMs, limitMs, recoverRetryMs: [1, 3, 5], ...timing });
      const live = createLiveBoardDocument({ transport: { ...db.capability, unsent: (changes) => db.capability.unsent(changes, settleWrite) } });
      await waitFor(() => live.getSnapshot().loadState === 'live', '载入');
      const elements = () => live.content().elements;
      let dead = false;
      const page = {
        db, live, unsent, told, reported, elements,
        get: (key) => elements().find((one) => one.id === key),
        set: (next) => live.setContent({ ...live.content(), elements: next }),
        /** 改一个元素的几个字段；给 undefined 的字段拿掉。 */
        edit: (key, patch) => page.set(elements().map((one) => (one.id === key ? Object.fromEntries(Object.entries({ ...one, ...patch }).filter(([, value]) => value !== undefined)) : one))),
        add: (element) => page.set([...elements(), element]),
        remove: (...keys) => page.set(elements().filter((one) => !keys.includes(one.id))),
        toBack: (key) => page.set([elements().find((one) => one.id === key), ...elements().filter((one) => one.id !== key)]),
        /** 页面上现在的样子，按模块的文档分。 */
        shown: () => decomposeBoard(live.value()),
        unknowns: () => reported.filter((event) => event.type === 'write-failed' && event.unknown).length,
        leave() {
          void live.flush();
          unsent.leave();
        },
        die() {
          if (dead) return;
          dead = true;
          coda.setState = () => {};
          live.dispose();
          db.close();
        },
      };
      pages.push(page);
      return page;
    },
    recovered: (page) => waitFor(() => page.told.length >= 1, '补交完', 3000),
    async restart() {
      await env.buffer.close();
      load();
      await env.buffer.open({ session: 's1', path: 'board.board.json' });
    },
    agent: (writes) => alone(async () => {
      const before = await docs();
      const receipt = await env.buffer.write(id, writes, { actor: 'agent' });
      net.wrote?.('agent', before, await docs(), { writes }, true);
      return receipt;
    }),
    /** 网通了：等手上的写都有了下场。 */
    async calm() {
      await sleep(120);
      await waitFor(() => net.busy === 0, '写都有了下场');
      Object.assign(net, { write: () => 'ok', blind: false, pass: null });
      net.unhush();
    },
    async close() {
      net.unhush();
      for (const page of pages) page.die();
      await sleep(10);
      globalThis.fetch = real;
      await env.buffer.close();
    },
  };
}
