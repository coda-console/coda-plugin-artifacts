// 已修改（Coda Artifacts）：新增文件。文件卡面：取样子（desk.ts）、一张卡的一生（life.ts）、谁快进画面了（near.ts）、几张一起要画时分几帧（pace.ts）、文档里的图（figures.ts）、各格式怎么画。不认识白板。见 vendor/open-artifacts/CHANGES.md。
import type { CardFigures } from './figures.ts';
import { joinStarts } from './ledger.ts';
import type { Draw, Stage } from './life.ts';

export type { CardFigures } from './figures.ts';
export { createDesk, type Desk, type Held, type Place } from './desk.ts';
export { createLife, type Draw, type Given, type Life, type Look } from './life.ts';
export { createNear, type Near } from './near.ts';
export { createPace } from './pace.ts';

/** 文档里的图：整块板一个，见到图才载入。`busy`：先别画。 */
export function lateFigures(busy: () => boolean): { get(): Promise<CardFigures>; end(): void } {
  let made: Promise<CardFigures> | undefined;
  return {
    get: () => (made ??= Promise.all([import('./figures.ts'), joinStarts()]).then(([{ createCardFigures }, ledger]) => createCardFigures(ledger, busy)).catch((error) => {
      made = undefined;
      throw error;
    })),
    end: () => void made?.then((all) => all.end(), () => {}),
  };
}

/** 自己画的格式怎么画。加一种：在这里加一行，宿主的格式说明里写上 `face`。交像素的格式（图片）不用在这里，取 {@link loadPicture}。`figures`：文档里的图。`own`：只有这个编辑器画得了的（白板要它自己的画法）。 */
export const drawsOf = (figures: () => Promise<CardFigures>, own: Record<string, () => Promise<Draw>> = {}) => {
  const DRAWS: Record<string, () => Promise<Draw>> = {
    markdown: () => import('./markdown.ts').then(({ drawWith }) => drawWith(figures)),
    ...own,
  };
  return (format: string): Promise<Draw> | undefined => (Object.hasOwn(DRAWS, format) ? DRAWS[format]!() : undefined);
};

/** 交像素的那一张：照原来的样子整张放得下，不裁不拉，四周留白板的底色。 */
export const loadPicture = async (url: string): Promise<HTMLImageElement> => {
  const image = new Image();
  image.alt = '';
  image.draggable = false;
  image.style.cssText = 'display:block;width:100%;height:100%;object-fit:contain;background:var(--wb-paper)';
  image.src = url;
  await image.decode();
  return image;
};

/** 能真的跑的格式：静的、活的都由 `PageFrame` 画。 */
export const RUNS: ReadonlySet<string> = new Set(['html']);

/** 画在 `host` 里：一次一层影子树，都不接鼠标和键盘（按在上面是按卡片）。 */
export const stageIn = (host: HTMLElement): Stage => ({
  add() {
    const layer = document.createElement('div');
    layer.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none;contain:strict';
    layer.inert = true;
    layer.dataset.box = `${host.clientWidth} ${host.clientHeight}`; // 画的时候层还没放上去，里面多大由这里告诉（板上的单位）
    return { root: layer.attachShadow({ mode: 'open' }), show: () => {
        host.append(layer);
        void layer.offsetHeight; // 当场排好版：排版也算进画它花的时间里，见 pace.ts
      }, remove: () => layer.remove() };
  },
});
