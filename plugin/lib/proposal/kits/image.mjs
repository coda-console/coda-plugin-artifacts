// 图片面板的现成算法（docs/runtime.md 第 4.2 节的 kit）。坐标、项的写法照图层文档（lib/image/doc.mjs）。
// imageKit 是一个自成一体的函数：它的源码原样送进 Worker（sandbox.mjs 的 workerSource），里面不能引用函数外的任何东西。
export function imageKit(artifact) {
  const docs = artifact?.docs ?? {};
  const read = (id) => (docs instanceof Map ? docs.get(`layers/${id}`) : docs[`layers/${id}`]);
  const layerOf = (id) => {
    const layer = read(id);
    if (!layer) throw new Error(`没有图层 ${id}`);
    return layer;
  };
  /** 一层里的一项：`text.size`、`adjust.light`、`at`、`opacity` 这样写；没有是 undefined。 */
  const get = (id, item) => item.split('.').reduce((one, key) => one?.[key], layerOf(id));
  /** 改一层里的几项：和现在一样的不写，null 是去掉这一项。 */
  const set = (id, items) => {
    const patch = {};
    for (const [item, value] of Object.entries(items)) {
      if (JSON.stringify(get(id, item) ?? null) === JSON.stringify(value)) continue;
      const keys = item.split('.');
      const last = keys.pop();
      keys.reduce((one, key) => (one[key] ??= {}), patch)[last] = value;
    }
    return Object.keys(patch).length > 0 ? [{ op: 'update', path: `layers/${id}`, patch }] : [];
  };
  return { get, set };
}
