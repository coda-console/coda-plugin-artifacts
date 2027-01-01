// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 轨名那一列：在哪、多高照版面。圈着整条的亮着，只听着的带一颗小耳机。单条录音没有这一列。 */
import type { Layout } from './layout.ts';
import type { Score } from './score.ts';

export interface Heads { draw(layout: Layout, score: Score, chosen: readonly string[], solo: readonly string[]): void }

const EARS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-label="只听着"><path d="M4 15v-2.5a8 8 0 0116 0V15"/><rect x="3.5" y="13.5" width="4.2" height="6.5" rx="1.8"/><rect x="16.3" y="13.5" width="4.2" height="6.5" rx="1.8"/></svg>';

export function newHeads(into: HTMLElement): Heads {
  const column = document.createElement('div');
  column.className = 'ms-heads';
  const list = document.createElement('div');
  column.append(list);
  into.append(column);
  let [drawn, placed] = ['', ''];
  return {
    draw(layout, score, chosen, solo) {
      column.hidden = score.alone;
      if (score.alone) return;
      const { head, lane, body } = layout;
      const now = JSON.stringify([head, lane, body, score.lanes.map(({ key, name, level }) => [key, name, level > 0, chosen.includes(key), solo.includes(key)])]);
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
          row.toggleAttribute('data-on', chosen.includes(key));
          if (solo.includes(key)) row.insertAdjacentHTML('beforeend', EARS);
          return row;
        }));
      }
      const shift = `translateY(${layout.y(0) - body.y}px)`;
      if (shift !== placed) list.style.transform = placed = shift;
    },
  };
}
