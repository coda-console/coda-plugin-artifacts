// 页面这头的「要点一下才下的大件」接上真的下载服务：真路由、真进程，下载全连本机假服务器（models-world.mjs）。
// 一个 page() 是一个页面：能力是产品的那一份，听状态照事件流的样子（连上先来一次，之后一变就来），断开、接回由测试说。
import { connectModel } from '../../plugin/view/host/capabilities/model.mjs';
import { failureOf } from '../../plugin/view/host/service.mjs';
import { filesHandler } from '../../plugin/lib/service.mjs';
import { world } from './models-world.mjs';

export async function pickWorld(t, options) {
  const w = await world(t, options);
  let models, handler;
  const pages = new Set();
  const boot = (more) => {
    models = w.service(more);
    handler = filesHandler({}, {}, w.root, { proposals: {}, focus: {}, kept: {}, models });
  };
  boot();
  return {
    ...w,
    models: () => models,
    /** 模块停了，再起一份：页面的事件流跟着断、接回。 */
    async restart() {
      for (const page of pages) page.cut();
      await models.close();
      boot();
      for (const page of pages) page.join();
    },
    /** `fault(路径, 第几次交)`：'before' 没到模块就断，'after' 模块做完了回答丢了。 */
    page({ fault = () => null, join = true } = {}) {
      const halt = new AbortController(), asked = [];
      const raw = async (path, body, { signal, read }) => {
        asked.push(path);
        const lost = Object.assign(new Error('连不上插件'), { code: 'unavailable', unknown: true });
        const how = fault(path, asked.length);
        if (how === 'before') throw lost;
        const answer = await handler(new Request(`http://service/${path.replace(/^files\//, '')}`, { method: 'POST', body }), { caller: { local: true }, signal });
        if (how === 'after') throw lost;
        if (!answer.ok) throw await failureOf(answer);
        return read(answer);
      };
      const ask = (path, body, more) => raw(path, JSON.stringify(body), { ...more, read: (answer) => answer.json() });
      const part = connectModel({ name: 'thing', signal: halt.signal, ask, raw, retryMs: [1] });
      let off = null;
      const one = {
        pick: part.capability, asked,
        take: part.take,
        join: () => void (off ??= models.watch('thing', (model) => part.take({ type: 'model', model }))),
        cut() {
          off?.();
          off = null;
        },
        close() {
          one.cut();
          halt.abort();
          part.close();
          pages.delete(one);
        },
      };
      pages.add(one);
      if (join) one.join();
      t.after(() => one.close());
      return one;
    },
  };
}
