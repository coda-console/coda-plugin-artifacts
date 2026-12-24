// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 开一趟「调整」：打开前看的是哪儿，收起时回去。前提是这中间眼前的地方只被我们自己挪过（让位、把面板说的那段字带过来），
 * 人没滚、没打字，也没从面板去别处。和白板关掉面板视角回原处是同一条。
 */
import type { ChangeDesc } from '@codemirror/state';
import type { Sheet, Spot } from './sheet.ts';
import type { Loan } from './whereabouts.ts';

export interface Visit {
  /** 「调整」开着没有（可以反复说）。 */
  show(open: boolean): void;
  /**
   * 把面板说的字带到眼前：`scroll` 里挪。挪之前认一下人动过没有，挪完记下停在哪。
   * 块里的内容晚一两帧才画出来，停在底下时正文的高跟着变：等正文的尺寸连着几帧没变了再办。
   */
  bring(scroll: () => void): void;
  /** 这一趟不回去了：人打了字、从面板去了别处。 */
  drop(): void;
  /** 别人的改动、采纳进了正文：记着的地方跟着走。 */
  map(changes: ChangeDesc): void;
  /** 这一趟现在还欠着的回去（换文件时问）。 */
  loan(): Loan | null;
}

export interface VisitHost {
  /** 现在这一种看法。 */
  sheet(): Pick<Sheet, 'hold'>;
  /** 停稳时看的是哪儿（{@link steady}）。 */
  resting(): Spot;
  /** 正文那一片现在多大。 */
  size(): string;
  /** 别的东西正要定眼前的地方（开着批注气泡、正在写一条）：不回去。 */
  busy(): boolean;
  /** 过几帧再办。 */
  later(frames: number, run: () => void): void;
}

/** `mine` 是我们挪完停在哪；刚挪完、还没量好的那两帧是 `'moving'`，这时收起也算只被我们挪过。 */
interface Trip {
  sheet: Pick<Sheet, 'hold'>;
  before: Spot;
  mine: Spot | 'moving' | null;
  away: boolean;
}

/** 尺寸连着这么多帧一样算稳了；最多等这么多帧。 */
const STEADY = 3;
const PATIENCE = 30;

export function createVisit({ sheet, resting, size, busy, later }: VisitHost): Visit {
  let trip: Trip | null = null;
  const still = (mine: Spot | 'moving'): boolean => mine === 'moving' || mine.still();
  /** 要不要回、回哪：没放弃、挪过、还是那一种看法；`here` 是眼前还停在挪到的地方。收起和换文件问的是同一句。 */
  const owed = (one: Trip | null): Loan | null => {
    if (!one || one.away || !one.mine || sheet() !== one.sheet) return null;
    const { before, mine } = one;
    // 差在 8 像素里算没动，和 `Spot.still` 一样。
    return { before, mine: mine === 'moving' ? null : mine, here: () => still(mine), near: (off) => Math.abs(off) <= 8 };
  };
  /** 收起以后那一下回去排着队时又开了：不回了。 */
  let turn = 0;
  /** 连着叫了几回「带过来」：只办最后一回。 */
  let asked = 0;
  return {
    show(open) {
      if (open) {
        if (trip) return;
        turn += 1;
        trip = { sheet: sheet(), before: resting(), mine: null, away: false };
        return;
      }
      const done = trip;
      trip = null;
      if (!done || done.away || !done.mine) return;
      const mine = ++turn;
      // 正文这时刚变回原来的宽：等眼前头一段归位了再认。
      later(3, () => {
        const loan = owed(done);
        if (mine === turn && loan?.here() && !busy()) loan.before();
      });
    },
    bring(scroll) {
      const now = trip;
      const latest = ++asked;
      const go = (): void => {
        // 这中间又叫了一回，或者已经收起了：不挪。
        if (latest !== asked || trip !== now) return;
        if (now?.mine && !still(now.mine)) now.away = true;
        scroll();
        if (now) now.mine = 'moving';
        later(2, () => {
          if (now && trip === now) now.mine = sheet().hold(null);
        });
      };
      const wait = (last: string, same: number, left: number): void =>
        later(1, () => {
          const seen = size();
          const run = seen === last ? same + 1 : 0;
          if (run < STEADY && left > 1) wait(seen, run, left - 1);
          else go();
        });
      wait(size(), 0, PATIENCE);
    },
    drop() {
      if (trip) trip.away = true;
    },
    map(changes) {
      trip?.before.map(changes);
      if (trip?.mine && trip.mine !== 'moving') trip.mine.map(changes);
    },
    loan: () => owed(trip),
  };
}
