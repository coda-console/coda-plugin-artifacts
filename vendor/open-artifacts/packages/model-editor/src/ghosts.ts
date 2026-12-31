// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 转到背面、被挡住的那几颗标记：同一个位置，淡成一个小空心点，点它就转到说话时的角度。助手指着的在背面时也是一颗，紫的。
 * 朝着人的归 editor-kit 画（RemarksView.tsx）。
 */
import type { At } from './stage.ts';

export interface Ghost { id: string; at: At; pointed?: true; open(): void }

const SAID = { talk: '在背面，点一下转过去', pointed: '助手指的在背面，点一下转过去' };

export function newGhosts(into: HTMLElement): { draw(list: readonly Ghost[], size: { w: number; h: number }): void } {
  const drawn = new Map<string, { node: HTMLButtonElement; now: Ghost }>();
  return {
    draw(list, { w, h }) {
      const kept = new Set(list.map(({ id }) => id));
      for (const [id, { node }] of drawn) {
        if (kept.has(id)) continue;
        node.remove();
        drawn.delete(id);
      }
      for (const ghost of list) {
        let one = drawn.get(ghost.id);
        if (!one) {
          const node = document.createElement('button');
          node.type = 'button';
          node.className = 'td-ghost';
          node.toggleAttribute('data-pointed', ghost.pointed === true);
          node.title = ghost.pointed ? SAID.pointed : SAID.talk;
          node.setAttribute('aria-label', ghost.pointed ? SAID.pointed : `这条批注${SAID.talk}`);
          node.append(document.createElement('i'));
          const made = { node, now: ghost };
          node.addEventListener('click', () => made.now.open());
          into.append(node);
          drawn.set(ghost.id, one = made);
        }
        one.now = ghost;
        const [x, y] = ghost.at;
        one.node.style.transform = `translate(${x}px,${y}px)`;
        one.node.hidden = x < 0 || y < 0 || x > w || y > h;
      }
    },
  };
}
