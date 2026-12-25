// 外框哪几块收着：打开文件时模块一起交来，人收起、放出时记回去。记不上不提示，这一页里照用。

/** 模块按这个分着记；和外框认 iPhone 摆法的办法一样（editor-kit chrome/facts.ts 的 touchLayout）。 */
export function deviceOf(win) {
  const platform = win.coda?.platform;
  if (platform) return platform === 'ios' ? 'ios' : 'mac';
  return win.matchMedia?.('(hover: none) and (pointer: coarse)').matches ? 'ios' : 'mac';
}

/**
 * `save({ format, device, tucked })` 记到模块。回答 `of(format, stored)`：给编辑器的能力 `{ get, set }`，
 * `stored` 是这次打开时模块交来的。还有没记上的改动时用这一页里记着的，不用交来的旧值。
 */
export function tuckedStore({ device, save }) {
  const kept = new Map(); // 格式 → { value, unsaved }
  let chain = Promise.resolve();
  return (format, stored) => {
    let one = kept.get(format);
    if (!one) kept.set(format, (one = { value: {}, unsaved: false }));
    if (!one.unsaved) one.value = stored ?? {};
    return {
      get: () => one.value,
      set(next) {
        one.value = next;
        one.unsaved = true;
        // 一个接一个记：后记的不会被先发的盖掉。
        chain = chain.then(async () => {
          await save({ format, device, tucked: next });
          if (one.value === next) one.unsaved = false;
        }).catch(() => {});
      },
    };
  };
}
