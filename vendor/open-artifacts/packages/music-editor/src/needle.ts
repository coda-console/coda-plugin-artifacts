// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 播放头：自己一层，放着的时候只挪它，轨不重画。 */
import type { Layout } from './layout.ts';

export interface Needle { draw(layout: Layout, at: number): void }

export function newNeedle(into: HTMLElement): Needle {
  const needle = document.createElement('div');
  needle.className = 'ms-now';
  into.append(needle);
  return {
    draw(layout, at) {
      const x = layout.x(at);
      needle.hidden = x < layout.head - 1 || x > layout.ruler.x + layout.ruler.w + 1;
      needle.style.height = `${layout.ruler.h + layout.body.h}px`;
      needle.style.transform = `translate(${x}px, ${layout.ruler.y}px)`;
    },
  };
}
