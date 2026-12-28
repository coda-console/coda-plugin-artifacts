// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 「请助手做」：卡片、词表都是 editor-kit 的（`ask/`），这里交图片这一侧：手上选中的是谁、圈一块、画面怎么让开它。 */
import type { ImageKind } from '@openartifactsai/editor-kit/ask';
import { createAsk, type AskDesk, type AskSubject } from '@openartifactsai/editor-kit/ask/react';
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { Desk, Hand } from './desk.ts';
import { ASKS, WHOLE, type Remarks } from './remarks.ts';
import type { Point } from './sight.ts';

export interface PictureAsk extends AskDesk<string> {
  /** 底下那张卡片盖住内容多高：画面在它上面重新摆。 */
  covers(): number;
  /** 画面、手上的变了：说的是谁跟着换，圈完了回来，不能改了就收。 */
  tick(): void;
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
}

/** 盖住的变了这么多才重新摆一次画面：写字时卡片一行一行地长，画面别跟着抖。 */
const SHIFT = 20;

export function createPictureAsk({ desk, chrome, content, remarks, typing }: PictureAskHost): PictureAsk {
  const { comments } = remarks;
  /** 去圈以前手上拿着什么。 */
  let before: Pick<Hand, 'picked' | 'area'> | null = null;
  let covered = 0;

  const of = (anchor: string): AskSubject<string> => {
    const layer = remarks.ring(anchor) ? null : remarks.layerOf(anchor);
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
      const [area, layer] = [remarks.ring(anchor), remarks.layerOf(anchor)];
      if (area) desk.hold({ area });
      else desk.hold(layer !== null && desk.layer(layer) ? { picked: { id: layer, p: remarks.spotOn(anchor) } } : {});
    },
    circle() {
      const { picked, area } = desk.hand.get();
      before = { picked, area };
      desk.hold({ tool: 'area' });
      if (!desk.touch) chrome.hint('拖出一个框，或随手圈一圈');
    },
  });

  function cover(): void {
    const card = ask.store.getState().full && (desk.touch || !chrome.layout.get().wide) ? content.ownerDocument.querySelector('.ca-chrome .cc-near:not([hidden])') : null;
    const now = card ? Math.max(0, content.getBoundingClientRect().bottom - card.getBoundingClientRect().top) : 0;
    if (Math.abs(now - covered) < SHIFT && now !== 0) return;
    if (now === covered) return;
    covered = now;
    desk.camera.again();
  }
  return {
    ...ask,
    covers: () => covered,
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
      cover();
    },
  };
}
