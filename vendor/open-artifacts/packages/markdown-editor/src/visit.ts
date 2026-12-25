// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 开一趟「调整」：把面板说的字带到眼前，收起时回到人自己最后停的地方（账记在 `borrow.ts`，和批注气泡是同一笔）。
 */
import type { Borrow } from './borrow.ts';
import type { Spot } from './sheet.ts';

export interface Visit {
  /** 「调整」开着没有（可以反复说）。 */
  show(open: boolean): void;
  /**
   * 把面板说的字带到眼前：`scroll` 里挪。
   * 块里的内容晚一两帧才画出来，停在底下时正文的高跟着变：等正文的尺寸连着几帧没变了再办。
   */
  bring(scroll: () => void): void;
  /** 人动过了：打了字、滚了、从面板去了别处。 */
  drop(): void;
}

export interface VisitHost {
  borrow: Borrow;
  /** 停稳时看的是哪儿（{@link steady}）。 */
  resting(): Spot;
  /** 正文那一片现在多大。 */
  size(): string;
  /** 正在看旧版本：不回去。 */
  looking(): boolean;
  /** 过几帧再办。 */
  later(frames: number, run: () => void): void;
}

/** 尺寸连着这么多帧一样算稳了；最多等这么多帧。 */
const STEADY = 3;
const PATIENCE = 30;

export function createVisit({ borrow, resting, size, looking, later }: VisitHost): Visit {
  /** 开着的这一趟，打开时看的是哪儿。 */
  let seen: Spot | null = null;
  /** 收起以后那一下回去排着队时又开了：不回了。 */
  let turn = 0;
  /** 连着叫了几回「带过来」：只办最后一回。 */
  let asked = 0;
  return {
    show(open) {
      if (open) {
        if (seen) return;
        turn += 1;
        seen = resting();
        borrow.open('panel');
        return;
      }
      if (!seen) return;
      seen = null;
      const mine = ++turn;
      // 正文这时刚变回原来的宽：等眼前头一段归位了再认。
      later(3, () => {
        if (mine !== turn) return;
        if (looking()) borrow.drop();
        borrow.close('panel');
      });
    },
    bring(scroll) {
      const trip = turn;
      const latest = ++asked;
      const go = (): void => {
        // 这中间又叫了一回，或者已经收起了：不挪。
        if (latest !== asked || trip !== turn) return;
        if (seen) borrow.move('panel', scroll, seen);
        else scroll();
      };
      const wait = (last: string, same: number, left: number): void =>
        later(1, () => {
          const now = size();
          const run = now === last ? same + 1 : 0;
          if (run < STEADY && left > 1) wait(now, run, left - 1);
          else go();
        });
      wait(size(), 0, PATIENCE);
    },
    drop: () => borrow.drop(),
  };
}
