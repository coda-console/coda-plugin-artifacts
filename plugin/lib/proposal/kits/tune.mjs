// 参数文件（.tune）的现成算法（docs/runtime.md 第 4.2 节的 kit），用法见 skills/tune/references/tweak-panel.md。
// tuneKit 是一个自成一体的函数：它的源码原样送进 Worker（sandbox.mjs 的 workerSource），里面不能引用函数外的任何东西。
export function tuneKit(artifact) {
  const docs = artifact?.docs ?? {};
  const read = (name) => {
    const path = `keys/${name}`;
    return (docs instanceof Map ? docs.get(path) : docs[path])?.value;
  };
  const write = (name, value) => ({ op: 'set', path: `keys/${name}`, data: { value } });
  /** 现在的值；没有这个参数是 undefined。 */
  const get = (name) => read(name);
  /** 把这几个参数改成这些值：和现在一样的不写。 */
  const set = (values) => Object.entries(values).filter(([name, value]) => read(name) !== value).map(([name, value]) => write(name, value));
  /**
   * 从现在的值往目标走 t 成（t 从 0 到 1）：给「手感偏哪边」这种滑块用，t 为 0 就是现状。只认数。
   * 结果留 6 位有效数字；走到头是目标原值。
   */
  const toward = (target, t) => set(Object.fromEntries(Object.entries(target).map(([name, to]) => {
    const from = read(name);
    if (typeof from !== 'number' || typeof to !== 'number') throw new Error(`toward 只认数，参数 ${name} 现在是 ${JSON.stringify(from)}`);
    return [name, t <= 0 ? from : t >= 1 ? to : Number((from + (to - from) * t).toPrecision(6))];
  })));
  return { get, set, toward };
}
