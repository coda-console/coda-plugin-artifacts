// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 轨名那一列：在哪、多高照版面。圈着整条的亮着，只听着的、静音的带一颗小图标。Mac 上指着一条轨，露出独听、静音两颗。单条录音没有这一列。 */
import type { Layout } from './layout.ts';
import type { Score } from './score.ts';

export interface Heads { draw(layout: Layout, score: Score, chosen: readonly string[], solo: readonly string[], locked: boolean): void }
export interface HeadsHost {
  touch: boolean;
  pick(lane: number, shift: boolean): void;
  solo(track: string): void;
  mute(track: string): void;
}

const EARS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-label="只听着"><path d="M4 15v-2.5a8 8 0 0116 0V15"/><rect x="3.5" y="13.5" width="4.2" height="6.5" rx="1.8"/><rect x="16.3" y="13.5" width="4.2" height="6.5" rx="1.8"/></svg>';

const MUTE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-label="静音着"><path d="M10.5 5.5L6.5 9H3.500v6h3l4 3.500z"/><path d="M15.5 9.5l5 5M20.5 9.5l-5 5"/></svg>';
/** 一条轨矮于这么多，iPhone 上只写名字。 */
const TIGHT = 34;

export function newHeads(into: HTMLElement, host: HeadsHost): Heads {
  const column = document.createElement('div');
  column.className = 'ms-heads';
  const mini = (row: HTMLElement, name: string, label: string, icon: string, on: boolean, run: () => void): void => {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = 'ms-mini';
    node.dataset.mini = name;
    node.title = label;
    node.setAttribute('aria-label', label);
    node.setAttribute('aria-pressed', String(on));
    node.innerHTML = icon;
    node.addEventListener('click', (event) => {
      event.stopPropagation();
      run();
    });
    row.append(node);
  };
  const list = document.createElement('div');
  column.append(list);
  into.append(column);
  let [drawn, placed] = ['', ''];
  return {
    draw(layout, score, chosen, solo, locked) {
      column.hidden = score.alone;
      if (score.alone) return;
      const { head, lane, body } = layout;
      const now = JSON.stringify([head, lane, body, locked, score.lanes.map(({ key, name, level, muted }) => [key, name, level > 0, muted, chosen.includes(key), solo.includes(key)])]);
      if (now !== drawn) {
        drawn = now;
        column.style.cssText = `width:${head}px;top:${body.y}px;height:${body.h}px`;
        list.replaceChildren(...score.lanes.map(({ key, name, level, muted }, n) => {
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
          if (host.touch) {
            if (lane >= TIGHT && (solo.includes(key) || muted)) row.insertAdjacentHTML('beforeend', solo.includes(key) ? EARS : MUTE);
            return row;
          }
          row.addEventListener('click', (event) => host.pick(n, event.shiftKey || event.metaKey));
          mini(row, 'solo', `独听「${name}」`, EARS, solo.includes(key), () => host.solo(key));
          if (!locked || muted) mini(row, 'mute', `静音「${name}」`, MUTE, muted, () => host.mute(key));
          return row;
        }));
      }
      const shift = `translateY(${layout.y(0) - body.y}px)`;
      if (shift !== placed) list.style.transform = placed = shift;
    },
  };
}
