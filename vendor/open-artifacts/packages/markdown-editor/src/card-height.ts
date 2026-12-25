// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。

/** 用到的窗口那几样（单测给假的）。 */
export type HeightView = Pick<Window & typeof globalThis, 'ResizeObserver' | 'requestAnimationFrame' | 'cancelAnimationFrame'>;

/**
 * 气泡多高：现在告诉一次，以后尺寸变了下一帧再告诉。回答停下的办法。
 *
 * 不在尺寸回调里当场告诉：正文听了马上改让出的地方，正文那一栏比气泡层级浅，也有人在看它的尺寸，浏览器这一帧派不到它，
 * 就报「ResizeObserver loop completed with undelivered notifications」。客户端里视图的来源不透明，这一条只剩「Script error.」，
 * 错误收集器滤不掉。
 */
export function followHeight(element: HTMLElement, tell: (height: number) => void, view: HeightView): () => void {
  const measure = (): void => tell(element.offsetHeight);
  measure();
  let frame = 0;
  const observer = new view.ResizeObserver(() => {
    view.cancelAnimationFrame(frame);
    frame = view.requestAnimationFrame(measure);
  });
  observer.observe(element);
  return () => {
    view.cancelAnimationFrame(frame);
    observer.disconnect();
  };
}
