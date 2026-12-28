// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 贴着选中的那一条：叫什么、那一点底下还有谁、说一句。圈好一块以后只有「说一句」。 */
import type { Act, Chrome, Rect } from '@openartifactsai/editor-kit/chrome';
import type { Desk } from './desk.ts';
import { boundsOf, type Bounds, type Point } from './sight.ts';

/** iPhone 上点中字：过了双击那一会儿再出，不然正好冒在手指底下，第二下就点到它上面。毫秒。 */
const WAIT_MS = 400;

export interface SelectionHost {
  chrome: Chrome;
  desk: Desk;
  content: HTMLElement;
  /** 看得见的批注标记。 */
  pins(): Rect[];
  say(about: { layer: string; p: Point | null } | { area: Point[] }): void;
}

/** 回答「再看一遍」。 */
export function connectSelection({ chrome, desk, content, pins, say }: SelectionHost): () => void {
  const { camera, sight, touch } = desk;
  let given = '';
  let since: { id: string; until: number } | null = null;

  /** 画布上的一块 → 页面上露着的那一截；全在外面是 `null`。 */
  function onPage([left, top, right, bottom]: Bounds): Rect | null {
    const around = content.getBoundingClientRect();
    const { x, y, zoom } = camera.get();
    const [l, t] = [Math.max(0, left * zoom + x), Math.max(0, top * zoom + y)];
    const [r, b] = [Math.min(around.width, right * zoom + x), Math.min(around.height, bottom * zoom + y)];
    return r <= l || b <= t ? null : { x: around.x + l, y: around.y + t, w: r - l, h: b - t };
  }
  /** 旁边能挪的字和小图：选中条别压住它们。铺满的原图、调色躲不开，不算。 */
  const beside = (): Rect[] => sight.list(desk.docs())
    .filter(({ id }) => id !== desk.hand.get().picked?.id && desk.movable(id))
    .flatMap(({ id }) => {
      const box = sight.box(desk.docs(), id);
      return (box && onPage(box)) ?? [];
    });
  const act = (id: string, label: string, run: () => void, more: Partial<Act> = {}): Act => ({ kind: 'act', id, label, run, ...more });

  function draw(): void {
    const { picked, area, drag, path, tool } = desk.hand.get();
    const layer = picked && desk.layer(picked.id);
    if (drag || path || tool || (!layer && !area)) {
      given = '';
      since = null;
      return chrome.selection(null);
    }
    if (area) {
      if (given === 'area') return chrome.moved();
      given = 'area';
      return chrome.selection({ rect: () => onPage(boundsOf(desk.hand.get().area ?? area)), tools: [], say: () => say({ area }), marks: pins });
    }
    const { id, p } = picked!;
    if (touch && p && layer!.kind === 'text' && since?.id !== id) {
      since = { id, until: performance.now() + WAIT_MS };
      setTimeout(draw, WAIT_MS + 10);
    } else if (since?.id !== id) since = { id, until: 0 };
    if (performance.now() < since!.until) {
      given = '';
      return chrome.selection(null);
    }
    // 上下是谁照此刻的画面算：藏了、换了先后都跟着变。
    const all = p ? desk.under(p) : [];
    const at = all.indexOf(id);
    const below = at < 0 ? undefined : all[at + 1];
    const other = below ?? (at > 0 ? all[0] : undefined);
    const wide = !touch && chrome.layout.get().wide;
    const now = JSON.stringify([id, p, layer!.name, below, other && desk.layer(other)!.name, wide]);
    if (now === given) return chrome.moved();
    given = now;
    const name = act('what', layer!.name, () => {}, { still: true });
    const next = other === undefined ? null : act('other', `${below ? '下面' : '上面'}是${desk.layer(other)!.name}`, () => desk.hold({ picked: { id: other, p } }));
    chrome.selection({
      rect: () => {
        const box = sight.box(desk.docs(), id);
        return box && onPage(box);
      },
      tools: [wide || !next ? [name, ...(next ? [next] : [])] : [next]], // 窄的时候先收名字：描着框，看得出是谁
      say: () => say({ layer: id, p }),
      marks: () => [...pins(), ...beside()],
    });
  }
  return draw;
}
