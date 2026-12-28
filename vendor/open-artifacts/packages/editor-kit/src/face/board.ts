// 已修改（Coda Artifacts）：新增文件。白板在卡片里的样子：和「全部文件」里那张缩略图同一种画法，由宿主给。见 vendor/open-artifacts/CHANGES.md。
import type { FacesCapability } from '@openartifactsai/runtime';
import type { Draw } from './life.ts';

/** `data`：{ size, shapes }，空白板是 { blank: true }。 */
export const boardDraw = (picture: FacesCapability['boardPicture']): Draw => (root, data, { dark }) => {
  const paper = document.createElement('div');
  // 小图的颜色跟着 color-scheme 走：照白板自己的深浅，不看系统的。
  paper.style.cssText = `color-scheme:${dark ? 'dark' : 'light'};box-sizing:border-box;height:100%;display:grid;place-items:center;background:light-dark(#fff,#20201e);color:light-dark(#76736c,#9b988f);font:14px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC",system-ui,sans-serif`;
  if ((data as { blank?: true }).blank) paper.textContent = '空白板';
  else {
    const drawn = picture(data) as SVGElement;
    drawn.style.cssText = 'display:block;width:100%;height:100%;min-height:0';
    paper.append(drawn);
  }
  root.append(paper);
  return { close: () => root.replaceChildren() };
};
