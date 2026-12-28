// 换走以后才知道的话（交给助手没交成、一句批注没记上）：编辑器已经在说另一份了，由宿主在现在这一页的提示条上说，话里带着是哪一份的。
/** 回答 { say(text), on(show, signal) }：`on` 是新的一页挂好了，`signal` 是它的。换页那一会儿没有页，先攒着，挂好再说。 */
export function lateNotice() {
  let showing = null;
  const owed = new Set();
  return {
    say(text) {
      if (showing) showing(text);
      else owed.add(text);
    },
    on(show, signal) {
      if (signal.aborted) return;
      showing = show;
      signal.addEventListener('abort', () => {
        if (showing === show) showing = null;
      }, { once: true });
      if (owed.size > 0) show([...owed].join(' '));
      owed.clear();
    },
  };
}
