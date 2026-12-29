// 换走以后才知道的话（交给助手没交成、一句批注没记上）：编辑器已经在说另一份了，由宿主在现在这一页的提示条上说，话里带着是哪一份的。
/**
 * 回答 { say(text), unsay(text), on(show, signal, hide?) }：`on` 是新的一页挂好了，`signal` 是它的。换页那一会儿没有页，先攒着，挂好再说。
 * `unsay`：这一句不用说了，还写着、还攒着的都收掉。
 */
export function lateNotice() {
  let showing = null; // { show, hide }
  const owed = new Set();
  return {
    say(text) {
      if (showing) showing.show(text);
      else owed.add(text);
    },
    unsay(text) {
      owed.delete(text);
      showing?.hide(text);
    },
    on(show, signal, hide = () => {}) {
      if (signal.aborted) return;
      const mine = (showing = { show, hide });
      signal.addEventListener('abort', () => {
        if (showing === mine) showing = null;
      }, { once: true });
      if (owed.size > 0) show([...owed].join(' '));
      owed.clear();
    },
  };
}
