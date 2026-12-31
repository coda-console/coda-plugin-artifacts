// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 「请助手做」：卡片、词表都是 editor-kit 的（`ask/`），这里交图片这一侧：手上选中的是谁、圈一块、画面怎么让开它。 */
import type { Ask, ImageKind } from '@openartifactsai/editor-kit/ask';
import { createAsk, type AskDesk, type AskSubject } from '@openartifactsai/editor-kit/ask/react';
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { Desk, Hand } from './desk.ts';
import { ASKS, WHOLE, type Remarks } from './remarks.ts';
import type { Bounds, Point } from './sight.ts';

export interface PictureAsk extends AskDesk<string> {
  /** 底下那张卡片盖住内容多高：画面在它上面重新摆。 */
  covers(): number;
  /** 画面、手上的变了：说的是谁跟着换，圈完了回来，不能改了就收。 */
  tick(): void;
  /** 打开，把这个词写进那句话；已经写着的不动。人按 `↑` 才走。 */
  want(word: Ask): void;
  /** 小号开着时点了另一样。 */
  turnTo(layer: string, p: Point): boolean;
}

export interface PictureAskHost {
  desk: Desk;
  chrome: Chrome;
  content: HTMLElement;
  remarks: Remarks;
  /** 正打着字。 */
  typing(): boolean;
  /** 左上、右上那一排占掉多高。 */
  top(): number;
}

/** 盖住的变了这么多才重新摆一次画面：写字时卡片一行一行地长，画面别跟着抖。 */
const SHIFT = 20;
/** 底下被盖掉这么多算键盘上来了。 */
const KEYS = 80;
const GAP = 8;

export function createPictureAsk({ desk, chrome, content, remarks, typing, top }: PictureAskHost): PictureAsk {
  const { comments } = remarks;
  /** 去圈以前手上拿着什么。 */
  let before: Pick<Hand, 'picked' | 'area'> | null = null;
  let covered = 0;

  const of = (anchor: string): AskSubject<string> => {
    const layer = remarks.areaOf(anchor) ? null : remarks.layerOf(anchor);
    const kind: ImageKind = anchor === '' ? 'whole' : layer === null ? 'area' : desk.layer(layer)?.kind ?? 'adjust';
    return { kind, name: comments.labelOf(anchor), anchor };
  };
  const ask = createAsk<string>({
    comments, of, table: ASKS, whole: WHOLE.whole,
    calm: () => !desk.viewing() && !desk.busy(),
    now() {
      const { picked, area } = desk.hand.get();
      const place = area ? remarks.placeOf({ area }) : picked ? remarks.placeOf({ layer: picked.id, p: picked.p }) : null;
      return of(place ? JSON.stringify(place) : '');
    },
    select(anchor) {
      if (before && (before.picked || before.area)) return desk.hold({ picked: before.picked, area: before.area });
      const [area, layer] = [remarks.areaOf(anchor), remarks.layerOf(anchor)];
      if (area) desk.hold({ area });
      else desk.hold(layer !== null && desk.layer(layer) ? { picked: { id: layer, p: remarks.pointOf(anchor) } } : {});
    },
    circle() {
      const { picked, area } = desk.hand.get();
      before = { picked, area };
      desk.hold({ tool: 'area' });
      if (!desk.touch) chrome.hint('点一样东西，或拖出一个框，圈好就回来接着说');
    },
  });

  /** 键盘上来，说的是哪一处：画面挪上去露着它。 */
  let raised: string | null = null;
  let zoom = 1;
  const vv = window.visualViewport;
  function cover(): void {
    const { full } = ask.store.getState();
    const card = full && (desk.touch || !chrome.layout.get().wide) ? near() : null;
    const { top: high, bottom: low, width } = content.getBoundingClientRect();
    const now = card ? Math.max(0, low - card.getBoundingClientRect().top) : 0;
    const box = card && desk.touch && vv && window.innerHeight - vv.height - vv.offsetTop > KEYS && !typing() ? remarks.boxOf(full!.anchor) : null;
    const about = box && JSON.stringify([full!.anchor, box]);
    if (about === raised && Math.abs(now - covered) < SHIFT && now !== 0) return;
    if (about === raised && now === covered) return;
    covered = now;
    if (box) raise(box, width, low - high - now);
    else {
      if (raised !== null && !typing()) desk.camera.release(); // 改字自己占着画面的不碰
      desk.camera.again();
    }
    raised = about;
  }
  /** 和改字一样把画面挪上来：说的那一处放到卡片上面那一条的正中，原来多大还多大，放不下才小一点。 */
  function raise([left, up, right, down]: Bounds, wide: number, bottom: number): void {
    const [w, h] = [Math.max(1, right - left), Math.max(1, down - up)];
    const [from, to] = [top() + GAP, bottom - GAP];
    if (raised === null) zoom = desk.camera.get().zoom;
    desk.camera.take([(left + right) / 2, (up + down) / 2], [wide / 2, (from + to) / 2], Math.min(zoom, (wide - 2 * GAP) / w, Math.max(40, to - from) / h));
  }
  // 卡片换了高矮、键盘上来下去，外框不另说：自己看着。
  const near = (): HTMLElement | null => content.ownerDocument.querySelector('.ca-chrome .cc-near:not([hidden])');
  const later = (): void => void requestAnimationFrame(() => requestAnimationFrame(cover)); // 等外框摆好
  const sizes = new ResizeObserver(later);
  let eyed: HTMLElement | null = null;
  const watch = (): void => {
    const card = near();
    if (!card || card === eyed) return;
    if (eyed) sizes.unobserve(eyed);
    sizes.observe((eyed = card));
  };
  vv?.addEventListener('resize', later);
  return {
    ...ask,
    covers: () => covered,
    want(word) {
      ask.open();
      const { full } = ask.store.getState();
      if (!full) return;
      const talk = comments.store.getState();
      const text = talk.drafts[comments.wordsIndex(talk, full.anchor)]?.text ?? '';
      if (!ASKS.wordsIn(text).some(({ id }) => id === word.id)) ask.press(word, full); // 再按一次是拿掉
    },
    turnTo(layer, p) {
      const place = comments.store.getState().draft ? remarks.placeOf({ layer, p }) : null;
      return place !== null && ask.turn(JSON.stringify(place));
    },
    tick() {
      const { away, full } = ask.store.getState();
      const { tool, area } = desk.hand.get();
      if (full && !desk.mayEdit()) ask.close();
      if (away && !tool && !typing()) {
        ask.back(area !== null);
        before = null;
      } else ask.follow();
      const { full: said, away: gone } = ask.store.getState();
      remarks.hold(said?.anchor ?? gone?.anchor ?? null);
      watch();
      cover();
    },
    stop() {
      vv?.removeEventListener('resize', later);
      sizes.disconnect();
      ask.stop();
    },
  };
}
