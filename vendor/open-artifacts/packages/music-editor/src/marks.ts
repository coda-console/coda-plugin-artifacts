// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 画在轨上面的框：圈着的、正圈着的、正说着的、助手指着的、挪着的要插到哪、刚挪好的闪一下、两版比时没了、多了、挪了的。一处断成几段就是几个框；在哪全问版面。 */
import type { MusicTarget } from '@openartifactsai/runtime';
import type { Box, Layout } from './layout.ts';

/** 两版比时的三种。一条轨一块，不并成一大块：空着的轨上也看得出是这条轨没了一段。 */
export type Differs = 'gone' | 'more' | 'moved';
const DIFFERS: readonly string[] = ['gone', 'more', 'moved'] satisfies Differs[];
/** 时间也没了的，合上的那一处画一道这么宽的缝。 */
const SEAM = 4;

/** `grips`：两头能拖。 */
export interface Mark { look: 'sel' | 'drag' | 'talk' | 'point' | 'into' | 'glow' | Differs; targets: readonly MusicTarget[]; grips?: boolean }
export interface Marks { draw(layout: Layout, marks: readonly Mark[]): void }

/** 几块怎么摆：两版比时的按轨分开，没有长短的是一道缝，开头那道往里让，不被轨名列盖掉一半。 */
export function placed(layout: Layout, { look, targets }: Mark): Box[] {
  if (!DIFFERS.includes(look)) return layout.boxes(targets);
  return layout.boxes(targets).flatMap(({ x, y, w, h }) => Array.from({ length: Math.round(h / layout.lane) }, (_, n) => ({
    x: w === 0 ? Math.max(layout.x(0), x - SEAM / 2) : x, y: y + n * layout.lane, w: w === 0 ? SEAM : w, h: layout.lane,
  })));
}

export function newMarks(into: HTMLElement): Marks {
  const layer = document.createElement('div');
  layer.className = 'ms-marks';
  into.append(layer);
  const pool: HTMLElement[] = [];
  let drawn = '';
  return {
    draw(layout, marks) {
      const { body } = layout;
      const all = marks.flatMap((mark) => placed(layout, mark).flatMap((box) => (layout.clip(box) ? [{ look: mark.look, grips: mark.grips === true, ...box }] : [])));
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
