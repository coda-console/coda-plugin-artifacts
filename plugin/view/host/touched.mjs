// 人最后碰这一页是什么时候：载入、又点开、按下、敲键。只有手机上一份文件一个标签的页记它：几页都说自己露着时，模块靠它认哪一页在眼前（lib/focus.mjs）。
// 记的是这台设备的钟：几页各自载入，要比先后就得看同一个钟（performance.now() 各页从自己载入时数起，比不得）。

/** `now`：测试给的。回答 { at()（那一刻，这台设备的钟）, ago()（多少毫秒以前）, mark(pressed)（真：人按下、敲键了；假：又点开了，那时画面他还没看见）, onMark(run) }：run(pressed)。 */
export function createTouched(page = document, now = Date.now) {
  let at = now();
  const listeners = new Set();
  const mark = (pressed) => {
    at = now();
    for (const listener of [...listeners]) listener(pressed);
  };
  for (const type of ['pointerdown', 'keydown']) page.addEventListener(type, () => mark(true), { capture: true });
  return { at: () => at, ago: () => now() - at, mark, onMark: (run) => (listeners.add(run), () => listeners.delete(run)) };
}
