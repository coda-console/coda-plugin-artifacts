// 已修改（Coda Artifacts）：新增文件。文件卡面：取样子（desk.ts）、一张卡的一生（life.ts）、谁快进画面了（near.ts）、几张一起要画时分几帧（pace.ts）、各格式怎么画。不认识白板。见 vendor/open-artifacts/CHANGES.md。
import type { FacesCapability } from '@openartifactsai/runtime';
import { boardDraw } from './board.ts';
import type { Draw, Stage } from './life.ts';

export { createDesk, type Desk, type Held, type Place } from './desk.ts';
export { createLife, type Given, type Life, type Look } from './life.ts';
export { createNear, type Near } from './near.ts';
export { createPace } from './pace.ts';

/** 自己画的格式怎么画。加一种：在这里加一行，宿主的格式说明里写上 `face`。交像素的格式第一版不画，不在这里。 */
export const drawsOf = (host: Pick<FacesCapability, 'boardPicture'>) => {
  const DRAWS: Record<string, () => Promise<Draw>> = {
    markdown: () => import('./markdown.ts').then(({ draw }) => draw),
    board: async () => boardDraw(host.boardPicture),
  };
  return (format: string): Promise<Draw> | undefined => (Object.hasOwn(DRAWS, format) ? DRAWS[format]!() : undefined);
};

/** 能真的跑的格式：静的、活的都由 `PageFrame` 画。 */
export const RUNS: ReadonlySet<string> = new Set(['html']);

/** 画在 `host` 里：一次一层影子树，都不接鼠标和键盘（按在上面是按卡片）。 */
export const stageIn = (host: HTMLElement): Stage => ({
  add() {
    const layer = document.createElement('div');
    layer.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none;contain:strict';
    layer.inert = true;
    return { root: layer.attachShadow({ mode: 'open' }), show: () => {
        host.append(layer);
        void layer.offsetHeight; // 当场排好版：排版也算进画它花的时间里，见 pace.ts
      }, remove: () => layer.remove() };
  },
});
