// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 手上的那一处：描着边，贴着它的条、气泡、留话框都照它摆。同时只有一处：正在写的、开着的那条批注说的，或指着选中的。
 * 说得出在哪要等框里答一句，那以前 `at` 是 `undefined`；看不见、没了是 `null`。整页重来的那一会儿照上一个位置，不来回跳。
 */
import { watched, type Watched } from './desk.ts';
import { wholeOf, type Page, type Placed, type Rect, type Target } from './page.ts';

export interface Held {
  /** 是哪一样：文件变了锚会换，还是这一样。 */
  id: string;
  anchor: string;
  /** 说着几处的：现在照哪一处摆。换了一处还是同一样，量到新的以前照原来的位置。 */
  place?: string;
  /** 几个字刚选中的时候在哪：还选着的时候跟着它们所在的那一样，字的位置照这时差多少来算。 */
  box?: Rect;
}
/** `place`：`at` 量的是哪一处（{@link Held.place}）。 */
export interface Where { about: string | null; at: Rect | null | undefined; place: string | null }
export interface Spot extends Watched<Where> {
  hold(held: Held | null): void;
  stop(): void;
}

/** 说看不见了，过这么久还是看不见才算，毫秒：新的一个框起来时，脚本要画的东西晚一点才有。 */
const GONE_MS = 400;
const DOT = 12;

export function createSpot(page: Pick<Page, 'places' | 'select' | 'tools' | 'state' | 'on'>): Spot {
  const state = watched<Where>({ about: null, at: undefined, place: null });
  let held: Held | null = null;
  let turn = 0;
  /** 网页里还选着的几个字；它们离所在的那一样多远，量过一次就记着（回头再选中时网页可能滚过了）。 */
  let few: Rect | null = null;
  const apart = new WeakMap<Rect, { x: number; y: number }>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const find = (text: string): Target | null => {
    const found = held && page.tools.target(text, held.anchor);
    return found && found.sure !== 'gone' ? wholeOf(found.at) : null;
  };
  function put(at: Rect | null): void {
    clearTimeout(timer);
    const place = held?.place ?? null;
    if (at === null && state.get().at !== null) timer = setTimeout(() => state.set({ at: null, place }), GONE_MS);
    else state.set({ at, place });
  }
  const placing = page.places('spot', {
    places: ({ text }) => {
      const at = find(text);
      if (held && !at) put(null);
      if (at && few) delete at.few; // 照所在的那一样量，见 Held.box
      return at ? [{ id: String(turn), at }] : [];
    },
    moved(places) {
      const now: Placed | null | undefined = places.get(String(turn));
      if (now === undefined || !held) return;
      if (now === null || now.out || now.spot === null) return put(null);
      if (now.spot) return put({ x: now.spot.x - DOT / 2, y: now.spot.y - DOT / 2, width: DOT, height: DOT });
      if (!few) return put({ x: now.x, y: now.y, width: now.width, height: now.height });
      const from = apart.get(few) ?? { x: few.x - now.x, y: few.y - now.y };
      apart.set(few, from);
      put({ x: now.x + from.x, y: now.y + from.y, width: few.width, height: few.height });
    },
  });
  /** 几个字：网页里选着的样子还在就不另描；选着的没了（换了框、取消了），描这几个字。 */
  const draw = (): void => page.select(held && !few ? ({ text }) => find(text) : null);
  /** 没有框在跑（老客户端画的静态样子、停下了）就没人答，不等。 */
  function alone(): void {
    const { running, how } = page.state();
    if (held && !running && how !== 'starting') put(null);
  }
  const unstate = page.on('state', alone);
  const stop = page.on('heard', ({ message }) => {
    if (!few || !(message.kind === 'ready' || (message.kind === 'words' && !message.at))) return;
    few = null;
    draw();
    placing.again();
  });

  return {
    get: state.get,
    subscribe: state.subscribe,
    hold(next) {
      const same = next?.id === held?.id;
      const there = same && next?.place === held?.place;
      if (there && next?.anchor === held?.anchor) return;
      held = next;
      if (!there) {
        few = next?.box ?? null;
        turn += 1;
        clearTimeout(timer);
        if (!same) state.set({ about: next?.id ?? null, at: undefined, place: null });
      }
      draw();
      placing.again();
      alone();
    },
    stop() {
      clearTimeout(timer);
      stop();
      unstate();
      placing.stop();
    },
  };
}
