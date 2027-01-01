// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 看着哪：缩放、滚到哪、松手以后还滑一点、滑过去、播着时翻页。这里只记着现在是哪一份 `View`，往哪儿挪都问版面。 */
import type { MusicTarget } from '@openartifactsai/runtime';
import { between, newLayout, NOWHERE, type Layout, type Screen, type View } from './layout.ts';
import type { Score } from './score.ts';

const GLIDE_MS = 240;
/** 松手以后：每过这么多毫秒慢到三分之一；慢到每毫秒这么多像素就停。 */
const FLING = { ms: 325, least: 0.02 };

export interface Sight {
  now(): Layout;
  /** 换了编排、换了大小。看着整首的还看整首。 */
  lay(score: Score, screen: Screen): void;
  /** 放回上次停着的地方。 */
  put(view: View): void;
  pan(dx: number, dy: number): void;
  zoom(by: number, x: number): void;
  /** 松手时的快慢，每毫秒几个像素。 */
  fling(speed: number): void;
  hold(): void;
  all(): void;
  close(targets: readonly MusicTarget[]): void;
  show(targets: readonly MusicTarget[]): void;
  /** 播着：播放头走到边上就翻页。手在动、正滑着的时候不翻。 */
  follow(at: number): void;
  /** 不管人挪到哪了，接着跟播放头。 */
  chase(): void;
  /** 走一帧。回答还在不在动。 */
  tick(time: number): boolean;
}

export function newSight(first: Score, size: Screen, still: () => boolean): Sight {
  let [score, screen] = [first, size];
  let layout = newLayout(score, screen, newLayout(score, screen, NOWHERE).open());
  const entire = (view: View): boolean => {
    const all = layout.all();
    return view.scale <= all.scale * 1.0001;
  };
  let whole = entire(layout.view);
  let glide: { from: View; to: View; start: number } | null = null;
  /** 人自己挪开了，或带他去看别处：播放头回到眼前以前不拽他回来。 */
  let loose = false;
  let slide: { speed: number; time: number } | null = null;
  const see = (view: View): void => {
    layout = newLayout(score, screen, view);
    whole = entire(layout.view);
  };
  const hold = (): void => {
    glide = null;
    slide = null;
  };
  const go = (to: View): void => {
    hold();
    loose = true;
    if (still()) see(to);
    else glide = { from: layout.view, to, start: 0 };
  };
  return {
    now: () => layout,
    lay(next, to) {
      const had = whole;
      [score, screen] = [next, to];
      hold();
      see(layout.view);
      if (had) see(layout.all());
    },
    put(view) {
      hold();
      see(view);
    },
    pan(dx, dy) {
      hold();
      loose = true;
      see(layout.pan(dx, dy));
    },
    zoom(by, x) {
      hold();
      loose = true;
      see(layout.zoom(by, x));
    },
    fling(speed) {
      hold();
      if (!still() && Math.abs(speed) > FLING.least) slide = { speed, time: 0 };
    },
    hold,
    all: () => go(layout.all()),
    close: (targets) => go(layout.close(targets)),
    show: (targets) => go(layout.show(targets)),
    follow(at) {
      if (glide || slide) return;
      const next = layout.turn(at);
      if (!next) loose = false;
      else if (!loose && next.from !== layout.view.from) see(next);
    },
    chase() {
      loose = false;
    },
    tick(time) {
      if (glide) {
        glide.start ||= time;
        const k = Math.min(1, (time - glide.start) / GLIDE_MS);
        const { from, to } = glide;
        see(k === 1 ? to : between(from, to, 1 - (1 - k) ** 3));
        if (k === 1) glide = null;
      } else if (slide) {
        const gone = slide.time ? Math.min(50, time - slide.time) : 0;
        slide.time = time;
        const was = layout.view.from;
        see(layout.pan(slide.speed * gone, 0));
        slide.speed *= Math.exp(-gone / FLING.ms);
        if (Math.abs(slide.speed) < FLING.least || (gone > 0 && layout.view.from === was)) slide = null;
      }
      return glide !== null || slide !== null;
    },
  };
}
