// 栏下要一直挂着的几条（「连不上…了」、「有没存上的改动」）给内容让出多高：把最靠下的那条的下沿写进 <html> 的一个变量，shell.css 照它把内容往下让。
// 自己动它们的时候当场让（make）。窗口、右边的面板变了宽，字折了行，由观察大小的那一个听见，隔到下一帧再让：
// 就在听见的那一下里改内容的高，浏览器会报「ResizeObserver loop…」。

/** `name`：写进哪个变量；`bars()`：现在挂着的那几条（收着的算 0）。 */
export function roomUnder(page, name, bars) {
  const { ResizeObserver, requestAnimationFrame, cancelAnimationFrame } = page.defaultView;
  let frame = null;
  const make = () => {
    const bottom = Math.max(0, ...[...bars()].map((bar) => Math.round(bar.getBoundingClientRect().bottom)));
    page.documentElement.style.setProperty(name, `${bottom}px`);
  };
  const sizes = new ResizeObserver(() => {
    frame ??= requestAnimationFrame(() => {
      frame = null;
      make();
    });
  });
  return {
    make,
    watch: (node) => sizes.observe(node),
    unwatch: (node) => sizes.unobserve(node),
    stop() {
      sizes.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
      page.documentElement.style.removeProperty(name);
    },
  };
}
