// live 能力（OA 契约之外，我们加的）：参数文件接着的那个运行中的画面。形状见 runtime/src/capabilities.ts 的 LiveCapability，模块的路由见 docs/module-api.md 第 16 节。
// - 状态：跟着文件的那条事件流走（{ type: 'live', live }，stream 让 db.mjs 连的时候带上这个视图的编号），自己不去问。
// - 在画面里选：pick 之后点到的那一条（{ type: 'picked', parts }）只发给按的这一个视图，交给 onPicked。
// - allow、deny、reload：只有人在界面上点的才走这里；助手的工具、画面自己的网页都没有这条路。
// - float：把「调整」弹成 Coda 的浮窗（float.mjs，它自己另开一条事件流，这一页关了它照样在）。浮窗里没有会话，要用的都从 args 带过去；
//   每次一张新的票，App 重开时照原样再开的那一页据此认出来、自己收掉。浮窗收起、停回来时说的话（{ type: 'home' }）交给 onHome。
// - 看效果：outward 接 proposals.mjs 的「效果变了、收起了」。一次只有一个请求在路上，回来后只发最新的，拖得多快都不排长队；
//   收回（release）也排在同一处，但不等前面的：在途的取值当场放弃，马上发。每次请求带一个往上数的先后号（turn），放弃了的那次晚到模块，
//   模块认得出它是旧的，不会把已经收起的又放出来。一次请求最多等 LIMIT_MS。
//   对不上版本（409 stale）：不重发旧的，文件的改动会让面板重算，算出来再叫一次 drawn。没送到就隔一会儿再送；
//   事件流断过，模块已经收回了这个视图试着的，连上后收到第一条状态（那时模块认得这个视图了）再发一次。
import { ArtifactError } from '../errors.mjs';
import { call } from '../service.mjs';

const PREFIX = 'keys/';
const RETRY_MS = [250, 500, 1000, 2000, 5000];
const LIMIT_MS = 10_000;

/** 效果画着的整份取值：名字 → 值。 */
export function valuesOf({ docs, changes }) {
  const all = { ...docs, ...changes };
  return Object.fromEntries(Object.entries(all).filter(([path, data]) => path.startsWith(PREFIX) && data !== null).map(([path, data]) => [path.slice(PREFIX.length), data.value]));
}

/**
 * `id`：/open 回答的文件编号。`floating`：{ session, path, to() }，弹浮窗时带过去的；不给就没有 float。`retryMs`、`limitMs`：重送的等待、一次请求的时限（测试给短的）。
 * 回答 { capability, outward, stream, take(event), close() }。
 */
export function connectLive({ id, floating = null, retryMs = RETRY_MS, limitMs = LIMIT_MS }) {
  const base = `files/files/${id}/live`;
  // 不是安全上下文，没有 crypto.randomUUID。
  const own = (kind) => `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const view = own('view');
  const controller = new AbortController();
  const { signal } = controller;
  const listeners = new Set();
  const pickers = new Set();
  const homes = new Set();
  let state = null;
  let back = true; // 事件流刚连上，还没收到这一次的状态
  let wanted = { hide: true }; // 要模块那边是什么样：{ values, version } 或收回
  let settled = wanted; // 已经送到的（或不用送了的）那一个
  let shown = false; // 模块那边可能还放着这个视图试着的
  let sending = false;
  let wake = null;
  let turn = 0; // 发过几次请求
  let giveUp = () => {}; // 在途的是取值时，放弃它

  const learn = (next) => {
    state = next;
    for (const listener of [...listeners]) listener();
  };

  async function ask(what, body) {
    const attempt = new AbortController();
    const stop = (reason) => attempt.abort(reason);
    const timer = setTimeout(stop, limitMs, new Error(`${limitMs / 1000} 秒没有回答`));
    signal.addEventListener('abort', stop, { once: true });
    if (what === 'values') giveUp = stop;
    try {
      return await call(`${base}/${what}`, { view, turn: (turn += 1), ...body }, { signal: attempt.signal });
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      giveUp = () => {};
    }
  }

  async function pump() {
    if (sending) return;
    sending = true;
    for (let failures = 0; wanted !== settled && !signal.aborted;) {
      const one = wanted;
      if (one.hide && !shown) {
        settled = one;
        break;
      }
      try {
        if (one.hide) {
          await ask('release');
          shown = false;
        } else {
          shown = true;
          await ask('values', { values: one.values, version: one.version });
        }
        settled = one;
        failures = 0;
      } catch (error) {
        if (signal.aborted) break;
        // 版本对不上，等重算；取值本身不合的，再送也一样。
        if (error.code !== 'unavailable' && !error.unknown) {
          settled = one;
          if (error.code !== 'stale') console.warn(`画面没有跟着变：${error.message}`);
          continue;
        }
        if (wanted.hide && !one.hide) continue; // 收回不用等
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, retryMs[Math.min(failures++, retryMs.length - 1)]);
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
        wake = null;
      }
    }
    sending = false;
  }
  const want = (next) => {
    wanted = next;
    if (next.hide) {
      giveUp();
      wake?.();
    }
    pump();
  };

  const act = async (what, body) => {
    try {
      const answer = await call(`${base}/${what}`, body, { signal });
      if (answer.live) learn(answer.live);
      return answer;
    } catch (error) {
      throw new ArtifactError(error.code ?? 'unavailable', error.message);
    }
  };

  return {
    capability: {
      /** 模块给的状态，还没到是 null。 */
      state: () => state,
      onChange(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      allow: async (port) => void (await act('allow', { port })),
      deny: async (port) => void (await act('deny', { port })),
      /** 让接着的画面重新载入；回答发给了几张。 */
      reload: async () => (await act('reload', {})).pages,
      /** 状态里 tryingBy、pickingBy 是这个就是自己。 */
      view,
      pick: async () => void (await act('pick', { view })),
      unpick: async () => void (await act('unpick', { view })),
      onPicked(listener) {
        pickers.add(listener);
        return () => pickers.delete(listener);
      },
      ...(floating ? {
        float: async ({ proposal, inputs, steps }) => {
          const { session, path } = floating;
          await globalThis.coda.open({ view: 'float', args: { session, path, to: floating.to(), home: view, ticket: own('ticket'), at: Date.now(), proposal, inputs, ...(steps ? { steps } : {}) }, presentation: 'float' });
        },
        onHome(listener) {
          homes.add(listener);
          return () => homes.delete(listener);
        },
      } : {}),
    },
    outward: {
      drawn: (effect) => want({ values: valuesOf(effect), version: effect.version }),
      cleared: () => want({ hide: true }),
    },
    stream: { live: view },
    take(event) {
      if (event.type === 'connection') back = event.connected;
      if (event.type === 'picked') for (const listener of [...pickers]) listener(event.parts);
      if (event.type === 'home') for (const listener of [...homes]) listener({ act: event.act, proposal: event.proposal, inputs: event.inputs, ...(event.steps ? { steps: event.steps } : {}) });
      if (event.type !== 'live') return;
      if (back) {
        back = false;
        // 断的时候模块已经收回了：画着的再送一次。
        if (!wanted.hide) want({ ...wanted });
        wake?.();
      }
      learn(event.live);
    },
    close() {
      controller.abort();
      wake?.();
      listeners.clear();
      pickers.clear();
      homes.clear();
    },
  };
}
