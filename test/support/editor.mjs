// 在 Node 里载入编辑器的源码（vendor/open-artifacts）：包名指到源码；zustand 和要页面、要连宿主的几个模块换成替身。
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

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

/** 只给名字：画界面的不在 Node 里跑。 */
const REACT = `data:text/javascript,${encodeURIComponent('const none = () => undefined; export const useEffect = none, useLayoutEffect = none, useState = none, useRef = none, useMemo = none, useCallback = none, useSyncExternalStore = none, createElement = none; export default {};')}`;

/** 顶替 `editor-kit/src/ask/react`：画界面的（.tsx）不在 Node 里跑，只留纯逻辑的几份。 */
export const ASK_LOGIC = { 'editor-kit/src/ask/react': ['ask', 'cover', 'gate', 'shelf', 'strips', 'table', 'model'].map((file) => `export * from '@openartifactsai/editor-kit/ask/${file}';`).join('') };

/** `stubs`：{ 编辑器里的文件（相对 packages/，不带扩展名）: 模块的源码 }，在这次载入里顶替它。回答 load(文件)。 */
/** 同上：Node 里没有要画的东西，当场跑完就是。 */
const REACT_DOM = `data:text/javascript,${encodeURIComponent('export const flushSync = (run) => run(); export default {};')}`;

/** 包给出去的一项是哪个文件（相对 packages/，不带扩展名），照它 package.json 的 exports。 */
function fileOf(name, part) {
  const { exports = {} } = JSON.parse(readFileSync(fileURLToPath(new URL(`${name}/package.json`, PACKAGES)), 'utf8'));
  const to = exports[part ? `./${part}` : '.'];
  if (typeof to === 'string') return `${name}/${to.slice(2).replace(/\.tsx?$/, '')}`;
  const named = `${name}/src/${part ?? 'index'}`;
  return existsSync(fileURLToPath(new URL(`${named}/index.ts`, PACKAGES))) ? `${named}/index` : named;
}

export function editorSource(stubs = {}) {
  const at = new Map(Object.entries(stubs).map(([file, source]) => [file, `data:text/javascript,${encodeURIComponent(source)}`]));
  const load = async (file) => {
    const hooks = registerHooks({
      resolve(name, context, next) {
        if (name === 'react') return { url: REACT, format: 'module', shortCircuit: true };
        if (name === 'react-dom') return { url: REACT_DOM, format: 'module', shortCircuit: true };
        if (name === 'zustand') return { url: ZUSTAND, format: 'module', shortCircuit: true };
        const match = /^@openartifactsai\/([^/]+)(?:\/(.+))?$/.exec(name);
        const inside = match && fileOf(match[1], match[2]);
        if (match && at.has(inside)) return { url: at.get(inside), format: 'module', shortCircuit: true };
        if (match) return next(new URL(`${inside}.ts`, PACKAGES).href, context);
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
