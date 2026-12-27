// 把页面和模块之间的每一段路都扣住、由测试一段一段放行：请求到模块之前、回执回到页面之前、事件流的每一段。
// 套在现在的 globalThis.fetch 外面（它已经接到模块上）；不开的时候原样通过。要在开页之前装上：事件流是开页时连的，装晚了扣不到它。
import { setTimeout as real } from 'node:timers/promises';

const EVENTS = /\/events(\?|$)/;

/** `gives`：哪几种请求算「写」（丢回执、拒绝只管它们），照地址最后一段认。 */
export function wireGate({ gives = /^write$/ } = {}) {
  const inner = globalThis.fetch;
  const queue = []; // { label, go }，先扣住的在前
  const streams = new Set(); // 现在开着的事件流，cut() 掐断它们
  let gating = false;
  let lose = 0;
  let slow = 0;
  const refusals = []; // 接下来几个写请求的下场，先到先得
  const late = []; // 堵在路上的写：页面那边已经当断了，deliver() 才到模块
  const reached = []; // 到了模块、模块收下的写请求体
  const wait = (label, signal) => {
    if (!gating) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const stop = () => reject(signal.reason ?? new TypeError('断开'));
      // 模块写得慢，页面的时限在它写的时候就到了：不会再有一次中止，和真的 fetch 一样当场失败。
      if (signal?.aborted) return stop();
      const one = { label, go: resolve };
      queue.push(one);
      signal?.addEventListener('abort', () => {
        const at = queue.indexOf(one);
        if (at >= 0) queue.splice(at, 1);
        stop();
      }, { once: true });
    });
  };
  const events = (response, signal) => {
    const reader = response.body.getReader();
    let cut;
    const stream = new ReadableStream({
      start(controller) {
        cut = () => {
          streams.delete(cut);
          reader.cancel().catch(() => {});
          try {
            controller.error(new TypeError('事件流断了'));
          } catch {}
        };
        streams.add(cut);
        if (signal?.aborted) cut();
        else signal?.addEventListener('abort', cut, { once: true }); // 页面关了，浏览器会断开它的流
      },
      async pull(controller) {
        const { value, done } = await reader.read();
        if (done) {
          streams.delete(cut);
          return controller.close();
        }
        // 心跳不扣：它不带内容。
        if (!new TextDecoder().decode(value).includes('"ping"')) await wait('事件', signal);
        controller.enqueue(value);
      },
      cancel: () => (streams.delete(cut), reader.cancel()),
    });
    return new Response(stream, { status: response.status, headers: response.headers });
  };
  const gated = async (input, init = {}) => {
    const url = String(input);
    if (EVENTS.test(url)) {
      const response = await inner(input, init);
      return response.ok ? events(response, init.signal) : response;
    }
    const name = url.slice(url.lastIndexOf('/') + 1).split('?')[0];
    await wait(`发 ${name}`, init.signal);
    const how = gives.test(name) ? refusals.shift() : undefined;
    if (how === '断') throw new TypeError('断开');
    if (how === '晚到') {
      late.push(() => inner(input, { ...init, signal: undefined }));
      throw new TypeError('断开');
    }
    // 平台挡下的（没有模块的错误码）和模块自己说现在不行，页面的认法不一样。
    if (how === '平台忙') return new Response('忙', { status: 429 });
    if (how === '模块忙') return Response.json({ error: { code: 'unavailable', message: '忙' } }, { status: 503 });
    const response = await inner(input, init);
    if (slow > 0 && gives.test(name)) await real(slow);
    if (gives.test(name) && response.ok) reached.push(init.body && JSON.parse(init.body));
    if (lose > 0 && gives.test(name)) {
      lose -= 1;
      throw new TypeError('回执丢了');
    }
    await wait(`回 ${name}`, init.signal);
    return response;
  };
  globalThis.fetch = gated;
  return {
    start: () => (gating = true),
    /** 全放开，之后不再扣。 */
    open() {
      gating = false;
      lose = 0;
      slow = 0;
      for (const one of queue.splice(0)) one.go();
    },
    waiting: () => queue.map((one) => one.label),
    /** 放第 n 个；回答它是什么。 */
    release(n) {
      const [one] = queue.splice(n, 1);
      one?.go();
      return one?.label;
    },
    /** 放掉所有配得上的。 */
    releaseAll(pattern) {
      const gone = queue.filter((one) => pattern.test(one.label));
      for (const one of gone) queue.splice(queue.indexOf(one), 1), one.go();
      return gone.length;
    },
    refuse: (...hows) => refusals.push(...hows),
    /** 堵着的（`refuse('晚到')`）这时才到模块；回答到了几个。 */
    deliver: async () => (await Promise.all(late.splice(0).map((send) => send()))).length,
    refusals: () => refusals.length,
    reached: () => reached,
    /** 下一个写请求交给了模块，回执丢掉。 */
    loseNextReceipt: () => (lose += 1),
    /** 写请求到了模块以后，回答再过这么多毫秒才出来（按真实时钟，不被 quicken 缩短）。 */
    slower: (ms) => (slow = ms),
    /** 掐断事件流（页面按位置接着连）；回答掐了几条。 */
    cut: () => [...streams].map((one) => one()).length,
    restore: () => {
      if (globalThis.fetch === gated) globalThis.fetch = inner;
    },
  };
}
