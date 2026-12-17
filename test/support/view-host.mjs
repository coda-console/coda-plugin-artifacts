// 视图侧宿主代码（plugin/view/host/）的测试共用：把视图里 fetch 的 coda-view://service/files/… 换成直接调模块的服务处理函数。
import { request } from './mock-coda.mjs';

/** 把视图里的 fetch 接到模块的服务；`override(path, method)` 给了回答就用它（桩）。回答调用记录。 */
export function viaModule(t, env, { override = () => undefined } = {}) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const path = String(url).replace('coda-view://service/files/', '');
    const method = init.method ?? 'GET';
    calls.push({ method, path });
    const stub = override(path, method);
    if (stub) return new Response(JSON.stringify(stub.body), { status: stub.status ?? 200 });
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    const response = await request(env.handler, method, `/${path}`, body);
    return response;
  };
  t.after(() => { globalThis.fetch = real; });
  return calls;
}
