// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 画在轨上面的框：圈着的、正圈着的、正说着的、助手指着的、挪着的要插到哪、刚挪好的闪一下。一处断成几段就是几个框；在哪全问版面。 */
import type { MusicTarget } from '@openartifactsai/runtime';
import type { Layout } from './layout.ts';

/** `grips`：两头能拖。 */
export interface Mark { look: 'sel' | 'drag' | 'talk' | 'point' | 'into' | 'glow'; targets: readonly MusicTarget[]; grips?: boolean }
export interface Marks { draw(layout: Layout, marks: readonly Mark[]): void }

export function newMarks(into: HTMLElement): Marks {
  const layer = document.createElement('div');
  layer.className = 'ms-marks';
  into.append(layer);
  const pool: HTMLElement[] = [];
  let drawn = '';
  return {
    draw(layout, marks) {
      const { body } = layout;
      const all = marks.flatMap(({ look, targets, grips }) => layout.boxes(targets).flatMap((box) => (layout.clip(box) ? [{ look, grips: grips === true, ...box }] : [])));
      const now = JSON.stringify([body, all]);
      if (now === drawn) return;
      drawn = now;
      layer.style.cssText = `left:${body.x}px;top:${body.y}px;width:${body.w}px;height:${body.h}px`;
      while (pool.length < all.length) pool.push(layer.appendChild(document.createElement('div')));
      pool.forEach((node, n) => {
        const one = all[n];
        node.hidden = !one;
        if (!one) return;
        node.className = 'ms-box';
        node.dataset.look = one.look;
        node.toggleAttribute('data-grips', one.grips);
        node.style.cssText = `transform:translate(${one.x - body.x}px,${one.y - body.y}px);width:${Math.max(2, one.w)}px;height:${one.h}px`;
      });
    },
  };
}
