// 在 Node 里载入编辑器的源码（vendor/open-artifacts）：包名指到源码；zustand 和要页面、要连宿主的几个模块换成替身。
import { registerHooks } from 'node:module';

const PACKAGES = new URL('../../vendor/open-artifacts/packages/', import.meta.url);
const ZUSTAND = `data:text/javascript,${encodeURIComponent(`export const create = () => (make) => {
  const listeners = new Set();
  let state;
  const set = (change) => {
    const before = state;
    const next = typeof change === 'function' ? change(state) : change;
    if (Object.is(next, before)) return;
    state = { ...state, ...next };
    for (const listener of [...listeners]) listener(state, before);
  };
  const get = () => state;
  const subscribe = (listener) => (listeners.add(listener), () => listeners.delete(listener));
  const store = Object.assign((pick) => pick(state), { getState: get, setState: set, subscribe, getInitialState: () => first });
  state = make(set, get, store);
  const first = state;
  return store;
};`)}`;

/** `stubs`：{ 编辑器里的文件（相对 packages/，不带扩展名）: 模块的源码 }，在这次载入里顶替它。回答 load(文件)。 */
export function editorSource(stubs = {}) {
  const at = new Map(Object.entries(stubs).map(([file, source]) => [file, `data:text/javascript,${encodeURIComponent(source)}`]));
  const load = async (file) => {
    const hooks = registerHooks({
      resolve(name, context, next) {
        if (name === 'zustand') return { url: ZUSTAND, format: 'module', shortCircuit: true };
        const match = /^@openartifactsai\/([^/]+)(?:\/(.+))?$/.exec(name);
        if (match && at.has(`${match[1]}/src/index`)) return { url: at.get(`${match[1]}/src/index`), format: 'module', shortCircuit: true };
        if (match) return next(new URL(`${match[1]}/src/${match[2] ?? 'index'}.ts`, PACKAGES).href, context);
        if (name.startsWith('.') && context.parentURL?.startsWith(PACKAGES.href)) {
          const file = new URL(name, context.parentURL).href.slice(PACKAGES.href.length).replace(/\.tsx?$/, '');
          if (at.has(file)) return { url: at.get(file), format: 'module', shortCircuit: true };
        }
        return next(name, context);
      },
    });
    try {
      return await import(new URL(`${file}.ts`, PACKAGES).href);
    } finally {
      hooks.deregister();
    }
  };
  return load;
}
