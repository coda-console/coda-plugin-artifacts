// 已修改（Coda Artifacts）：新增文件，原来在 remarks.ts 里。见 vendor/open-artifacts/CHANGES.md。
/**
 * 批注气泡把引着的那段字带进看得见的地方：收起时回原处，人自己滚过就不动了。
 */
import type { ChangeDesc } from '@codemirror/state';
import type { Sheet, Spot } from './sheet.ts';
import type { Loan } from './whereabouts.ts';

export interface Borrow {
  /** `run` 里挪正文。挪动了才记；一趟里挪几回，原处认头一回的。 */
  move(sheet: Pick<Sheet, 'scroller' | 'spot' | 'hold'>, run: () => void): void;
  /** 收起：眼前还停在带到的地方才回去。 */
  giveBack(): void;
  /** 这一趟不算了（换了看法）。 */
  forget(): void;
  /** `change` 里改正文底下让出的地方：浏览器跟着把滚动位置夹回来的那一点不是人滚的。 */
  resize(change: () => void): void;
  /** 正文改了：记着的地方跟着走。 */
  map(changes: ChangeDesc): void;
  /** 换文件时问：带过的几段路，后带的在前。 */
  loans(): Loan[];
}

/** 气泡开着这一趟。 */
interface Trip {
  scroller: HTMLElement;
  /** 收起时调它回去。 */
  back(): void;
  at: number;
  /** 换文件时认的几段路：人没动过接着带算一段，从人滚到的地方再带另起一段。 */
  legs: Leg[];
}

interface Leg {
  before: Spot;
  mine: Spot | null;
  at: number;
}

const near = (off: number): boolean => Math.abs(off) < 2;
const here = (from: { scroller: HTMLElement }, at: number): boolean => near(from.scroller.scrollTop - at);

export function createBorrow(later: (run: () => void) => void): Borrow {
  let out: Trip | null = null;
  return {
    move(sheet, run) {
      const { scroller } = sheet;
      const from = scroller.scrollTop;
      const kept = out?.scroller === scroller ? out : null;
      const back = kept ? kept.back : sheet.spot();
      const last = kept?.legs.at(-1);
      const goesOn = kept && last && here(kept, kept.at) ? last : null;
      const before = goesOn ? goesOn.before : sheet.hold(null);
      run();
      if (scroller.scrollTop === from) return;
      const leg: Leg = { before, mine: null, at: scroller.scrollTop };
      const legs = [...(kept?.legs.filter((one) => one !== goesOn) ?? []), leg];
      out = { scroller, back, at: leg.at, legs };
      // 挪完那一下字可能还没画出来：下一帧再认停在哪。
      later(() => {
        if (out?.legs.includes(leg) && here(out, leg.at)) leg.mine = sheet.hold(null);
      });
    },
    giveBack() {
      const trip = out;
      out = null;
      if (trip && here(trip, trip.at)) trip.back();
    },
    forget() {
      out = null;
    },
    resize(change) {
      const trip = out;
      const ours = trip ? [trip, ...trip.legs].filter((one) => here(trip, one.at)) : [];
      change();
      for (const one of ours) one.at = trip!.scroller.scrollTop;
    },
    map(changes) {
      for (const leg of out?.legs ?? []) {
        leg.before.map(changes);
        leg.mine?.map(changes);
      }
    },
    loans() {
      const trip = out;
      if (!trip) return [];
      return trip.legs.map(({ before, mine, at }) => ({ before, mine, here: () => here(trip, at), near })).reverse();
    },
  };
}
