// 在编辑器加载前装好 window.openartifacts（OA 能力契约 1.8.0）。OA 的 installRuntime 见到已装的运行时就用它，
// 所以编辑器的数据存取全部经这里，不会去连 OA 的类型服务。
// 能力的实现由 capabilities（能力名 → 命名空间，见 capabilities/index.mjs）给出，这里不管它们怎么实现。

export const CONTRACT_VERSION = '1.8.0';

/** 装上运行时；`capabilities` 里没有的能力名，`use()` 给 null（契约里「这个视图不能用」）。 */
export function installRuntime(capabilities) {
  const use = (name) => Promise.resolve(capabilities[name] ?? null);
  // 当场要答得出的（画第一帧就照它摆，如哪几块收着）。
  const peek = (name) => capabilities[name] ?? null;
  const runtime = Object.freeze({ version: CONTRACT_VERSION, use, peek });
  // 和 OA 一样不可改写；旧名 openartifact 指向同一个对象（改名前构建的编辑器找它）。
  Object.defineProperty(window, 'openartifacts', { value: runtime, enumerable: true });
  Object.defineProperty(window, 'openartifact', { value: runtime });
  return runtime;
}
