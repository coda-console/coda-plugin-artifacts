// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 轨名那一列：在哪、多高照版面。单条录音没有这一列。 */
import type { Layout } from './layout.ts';
import type { Score } from './score.ts';

export interface Heads { draw(layout: Layout, score: Score): void }

export function newHeads(into: HTMLElement): Heads {
  const column = document.createElement('div');
  column.className = 'ms-heads';
  const list = document.createElement('div');
  column.append(list);
  into.append(column);
  let [drawn, placed] = ['', ''];
  return {
    draw(layout, score) {
      column.hidden = score.alone;
      if (score.alone) return;
      const { head, lane, body } = layout;
      const now = JSON.stringify([head, lane, body, score.lanes.map(({ key, name, level }) => [key, name, level > 0])]);
      if (now !== drawn) {
        drawn = now;
        column.style.cssText = `width:${head}px;top:${body.y}px;height:${body.h}px`;
        list.replaceChildren(...score.lanes.map(({ key, name, level }) => {
          const row = document.createElement('div');
          row.className = 'ms-head';
          row.dataset.track = key;
          row.style.height = `${lane}px`;
          row.toggleAttribute('data-off', level === 0);
          const words = document.createElement('span');
          words.textContent = name;
          row.title = name;
          row.append(words);
          return row;
        }));
      }
      const shift = `translateY(${layout.y(0) - body.y}px)`;
      if (shift !== placed) list.style.transform = placed = shift;
    },
  };
}
