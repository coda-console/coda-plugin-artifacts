// 已修改（Coda Artifacts）：新增文件。一张文件卡的一生：什么时候去取、画、换、收，和眼下该是什么样子。见 vendor/open-artifacts/CHANGES.md。
/**
 * 外面说它现在指着哪一处、看不看得见、画不画里面（{@link Life.set}）；这里去要（`desk.ts`）、画好、换上，再说现在是什么样子（{@link Look}）。
 *
 * - 新的画好才换掉旧的，中间不闪白。画法要现载入、画要排队，所以画之前再核一次号：等的时候旧了、换了地址、收掉了，就不画；核对说没变，再排上。
 * - 看不见的、不画里面的（太窄、在看旧版本）什么都不留：松手、收掉画的，取回来的由 desk 留着。
 * - 能跑的格式（网页）自己不画，把手上的那一份交出去（`page`），由放网页的那个部件画静的、跑活的。
 * - 交像素的（图片）给的是地址：图解开了才换上去。取不到的不带手上的那一版再要一次，还不行只写文件名。
 *
 * 往哪画由外面给（{@link Stage}），所以能单测。
 */
import type { StartClock } from '../frame/start.ts';
import type { Desk, Held, Place, Seen, Size } from './desk.ts';

/** 画的时候要知道的：卡片多大（板上的单位）、深浅、是不是只画得出一截。 */
export interface How extends Size {
  cut: boolean;
}
/** 自己画的格式各有一个：画进 `root`，回答收掉时要做的。 */
export type Draw = (root: ShadowRoot, data: unknown, how: How) => { close(): void };

/** 画布：一次画一层，画好再放上去。 */
export interface Stage {
  /** 新的一层，还没放上去。 */
  add(how: How): { root: ShadowRoot; show(): void; remove(): void };
}

/** 现在的样子。`wait` 还没取到（`slow`：等了一阵了）；`still` 画好了；`none` 看不到里面，`why` 是为什么；`name` 只写文件名。 */
export interface Look {
  state: 'wait' | 'still' | 'none' | 'name';
  rev?: string;
  why?: string;
  slow?: true;
  /** 能跑的：交出去画的那一份。 */
  page?: Extract<Held, { kind: 'drawn' }>;
}

/** 外面定的事。`place` 没有就是指不到工作目录里的文件；`plain`：不画里面。 */
export interface Given extends Size {
  place: Place | undefined;
  near: boolean;
  plain: boolean;
}

export interface Life {
  set(given: Given): void;
  close(): void;
}

/** 过了这么久还没取到才说正在载入，毫秒。 */
export const SLOW_MS = 300;

export function createLife({ desk, stage, draws, picture, runs, pace, clock, tell }: {
  desk: Desk;
  stage: Stage;
  /** 格式的画法；不认得的回答 undefined。 */
  draws: (format: string) => Promise<Draw> | undefined;
  /** 把交来的地址取成一张解开了的图。 */
  picture: (url: string) => Promise<Node>;
  /** 能跑的格式。 */
  runs: ReadonlySet<string>;
  /** 画这一步什么时候做（`pace.ts`：几张一起要画时分到几帧里）。 */
  pace: (job: () => void) => void;
  clock: StartClock;
  tell: (look: Look) => void;
}): Life {
  let given: Given | null = null;
  let look: Look = { state: 'wait' };
  let leave: (() => void) | null = null;
  let turn = 0;
  let slow: unknown = null;
  let closed = false;
  /** 要画的、画着的是哪一版、深还是浅。 */
  type Which = { rev: string; dark: boolean };
  let wanted: Which | null = null;
  let on: (Which & { close(): void }) | null = null;
  let held: Held | null = null;
  /** 哪一版的图刚有一回没取到：接着又没取到才算取不到。 */
  let broke: string | null = null;

  const say = (next: Look): void => {
    if (closed) return;
    if (slow !== null) clock.clearTimeout(slow);
    slow = null;
    const same = look.state === next.state && look.rev === next.rev && look.why === next.why && look.slow === next.slow && look.page === next.page;
    look = next;
    if (!same) tell(next);
  };
  const clear = (): void => {
    turn += 1;
    on?.close();
    on = null;
    wanted = null;
    held = null;
  };
  const is = (which: Which | null, rev: string, dark: boolean): boolean => which?.rev === rev && which.dark === dark;

  function draw(face: Held): void {
    held = face;
    const { dark, width, height } = given!;
    const { rev, format, cut } = face;
    if (face.kind === 'drawn' && runs.has(format)) {
      // 只是又核对了一遍、还是那张票的，不当成新的。
      const old = look.page;
      if (old?.rev === rev && old.run?.ticket === face.run?.ticket) return;
      return say({ state: 'still', rev, page: face });
    }
    if (face.kind === 'pixels') return paste(face);
    const load = draws(format);
    if (!load) {
      clear();
      return say({ state: 'name' });
    }
    if (is(wanted, rev, dark)) return;
    const mine = (turn += 1);
    wanted = { rev, dark };
    if (is(on, rev, dark)) return; // 又变回画着的这一版：等着画的那一版不要了
    const how: How = { width, height, dark, cut };
    const fail = (error: unknown): void => {
      if (mine !== turn) return;
      console.error(error);
      clear();
      say({ state: 'name' });
    };
    load.then((paint) => pace(() => {
      if (mine !== turn) return;
      const layer = stage.add(how);
      try {
        const drawn = paint(layer.root, face.data, how);
        put({ rev, dark }, layer, () => drawn.close());
      } catch (error) {
        layer.remove();
        fail(error);
      }
    }), fail);
  }

  /** 画好的一层放上去，原来那层再撤：中间不闪白。 */
  function put(which: Which, layer: ReturnType<Stage['add']>, done: () => void): void {
    const before = on;
    on = { ...which, close: () => { done(); layer.remove(); } };
    layer.show();
    before?.close();
    say({ state: 'still', rev: which.rev });
  }

  /** 交像素的那一张。图不分深浅。 */
  function paste(face: Extract<Held, { kind: 'pixels' }>): void {
    const { rev, url, cut } = face;
    if (is(wanted, rev, false)) return;
    const mine = (turn += 1);
    wanted = { rev, dark: false };
    if (is(on, rev, false)) return;
    const how: How = { width: given!.width, height: given!.height, dark: false, cut };
    const fail = (error: unknown): void => {
      if (mine !== turn) return;
      wanted = on && { rev: on.rev, dark: on.dark };
      if (broke !== rev) {
        broke = rev;
        return desk.again(given!.place!);
      }
      console.error(error);
      clear();
      say({ state: 'name' });
    };
    picture(url).then((image) => pace(() => {
      if (mine !== turn) return;
      const layer = stage.add(how);
      try {
        layer.root.append(image);
        put({ rev, dark: false }, layer, () => {});
        broke = null;
      } catch (error) {
        layer.remove();
        fail(error);
      }
    }), fail);
  }

  /** 手上的旧了：画着的留着，等着画的都不画了。画着的那一份还能换深浅。 */
  const outdated = (): void => {
    turn += 1;
    wanted = on && { rev: on.rev, dark: on.dark };
    if (held?.rev !== on?.rev) held = null;
  };

  const hear = ({ face, problem, lost, old }: Seen): void => {
    if (old) {
      outdated();
      if (lost && look.state === 'wait') say({ state: 'name' });
      return;
    }
    if (face) return draw(face);
    if (problem) {
      clear();
      say({ state: 'none', why: problem.message });
    }
  };

  return {
    set(next) {
      if (closed) return;
      const was = given;
      given = next;
      const sees = (one: Given | null): boolean => one !== null && one.near && !one.plain && one.place !== undefined;
      if (was && sees(was) === sees(next) && was.plain === next.plain && was.place?.path === next.place?.path && was.place?.at === next.place?.at) {
        if (sees(next) && held && was.dark !== next.dark) draw(held);
        if (sees(next) && (was.width !== next.width || was.height !== next.height)) desk.sharper(next.place!);
        return;
      }
      leave?.();
      leave = null;
      clear();
      if (next.plain || next.place === undefined) return say({ state: 'name' });
      say({ state: 'wait' });
      if (!next.near) return;
      slow = clock.setTimeout(() => {
        slow = null;
        if (look.state === 'wait') say({ state: 'wait', slow: true });
      }, SLOW_MS);
      leave = desk.see(next.place, () => ({ width: given!.width, height: given!.height, dark: given!.dark }), hear);
    },
    close() {
      if (closed) return;
      closed = true;
      if (slow !== null) clock.clearTimeout(slow);
      leave?.();
      clear();
    },
  };
}
