// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 打开「调整」、换了停的地方以后，什么时候把面板说的那样东西带到眼前。三种格式同一套规矩，怎么带各管各的：
 *
 * - 块里把这块面板画出来以后才看：先只有标题的时候占得少，那时看见的露着不作数。
 * - 外框要到下一两帧才给它让出地方：等那一片连着几帧没变了再办。
 * - 画面还没换到该看的那一份（刚从旧版本回来，换过去是另起的一下）：等它换上来，再从头等稳。画面当场就换的格式不用说。
 * - 从打开这一块起人动过，就不再替人带，头一回也一样；等画面的时候也算。换一块、收起再开从头算。
 *
 * 不碰页面，帧由外面给。
 */

/**
 * 连着这么多帧一样算稳了；最多等这么多帧。块画出来的下一帧外框才量到它，再下一帧让出地方，内容那一片又晚一步才知道：
 * 第三眼看得出来，多留一帧。
 */
const STEADY = 4;
const PATIENCE = 30;

export interface Room {
  /** 内容占的那一片现在什么样（多大、被盖住多少）：一样的字就是没变。 */
  room(): string;
  /** 下一帧再办。 */
  frame(run: () => void): void;
}

/** 那一片不再变了就 `run`；一直在变的，等够了也办。 */
export function whenSteady({ room, frame }: Room, run: () => void): void {
  const wait = (last: string, same: number, left: number): void =>
    frame(() => {
      const now = room();
      const still = now === last ? same + 1 : 0;
      if (still < STEADY && left > 1) wait(now, still, left - 1);
      else run();
    });
  wait(room(), 0, PATIENCE);
}

export interface ArrivalHost extends Room {
  /** 画面到了没有；不给就是一直到了。没到的先留着，等 {@link Arrival.changed}。 */
  there?(): boolean;
}

export interface Arrival {
  /** 现在开着哪一块面板，`null` 是没有（可以反复说）。 */
  open(id: string | null): void;
  /** 块里现在画着哪一块，`null` 是没有。 */
  drawn(id: string | null): void;
  /** 画面换过了：上次因为它没到而留着的，再看一次。 */
  changed(): void;
  /** 人动过了：在内容上滚、按、打字，或者从面板去了别处。 */
  act(): void;
  /** 把开着的这一块说的带到眼前：到时候叫 `run`。连着叫几回只办最后一回。 */
  bring(run: () => void): void;
}

export function createArrival(host: ArrivalHost): Arrival {
  let current: string | null = null;
  let painted: string | null = null;
  let acted = false;
  /** 还没办的那一回。 */
  let wanted: (() => void) | null = null;
  /** 就差画面了。 */
  let waiting = false;
  let round = 0;
  const start = (): void => {
    const mine = ++round;
    waiting = false;
    if (!wanted || painted !== current) return;
    whenSteady(host, () => {
      if (mine !== round) return;
      if (wanted && host.there?.() === false) return void (waiting = true);
      const run = wanted;
      wanted = null;
      run?.();
    });
  };
  return {
    open(id) {
      if (id === current) return;
      [current, acted, wanted] = [id, false, null];
      start();
    },
    drawn(id) {
      if (id === painted) return;
      painted = id;
      start();
    },
    changed() {
      if (waiting) start();
    },
    act() {
      [acted, wanted] = [true, null];
    },
    bring(run) {
      if (acted || current === null) return;
      wanted = run;
      start();
    },
  };
}
