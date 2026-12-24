// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 调整面板那一块：完整排法放不下，就在根上挂 `data-compact`。每次都先摘掉再量，量的是装它的地方这会儿给多高，和页面
 * 多高无关。装它的地方常只给个最高值（高度随内容走），所以不用 CSS 的尺寸容器：那会把这一块塌成没有。
 *
 * `block` 里滚的那一段是 `.cds-tune-block-scroll`。回一个停下来的函数。
 */
export function watchFit(block: HTMLElement): () => void {
  const win = block.ownerDocument.defaultView;
  if (!win) return () => {};
  const fit = (): void => {
    const region = block.querySelector<HTMLElement>('.cds-tune-block-scroll');
    if (!region) return;
    // 先摘后挂在同一拍里，画面看不到；滚到的位置不受影响（完整的排法只会更高）。
    block.removeAttribute('data-compact');
    if (region.scrollHeight > region.clientHeight + 1) block.setAttribute('data-compact', '');
  };
  fit();
  let queued = 0;
  const later = (): void => {
    queued ||= win.requestAnimationFrame(() => {
      queued = 0;
      fit();
    });
  };
  const size = new win.ResizeObserver(later);
  for (const node of [block, ...block.querySelectorAll('.cds-tune-block-scroll, .cds-tune-block-scroll > *')]) size.observe(node);
  // 收紧以后内容装得下，上面放宽了这一块自己的大小不变：看着上面各层改样式，跨出影子根。
  const styles = new win.MutationObserver(later);
  for (let node = above(block); node; node = above(node)) {
    if (node.nodeType === 1) styles.observe(node, { attributes: true, attributeFilter: ['style', 'class'] });
  }
  win.addEventListener('resize', later);
  return () => {
    size.disconnect();
    styles.disconnect();
    win.removeEventListener('resize', later);
    win.cancelAnimationFrame(queued);
  };
}

/** 父节点；到了影子根上，是挂着它的那个元素。 */
const above = (node: Node): Node | null => node.parentNode ?? (node as ShadowRoot).host ?? null;
