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
   * 把面板 `id` 说的字带到眼前：`scroll` 里看，露着的不动，露不全才挪。
   * 停在底下时块画多高，下一两帧正文就让多少：等正文的尺寸连着几帧没变了再办。
   * 办的时候块里还没画出来（{@link drawn}），那时看见的露着不作数：画出来以后再办一回，人这中间动过就算了。
   */
  bring(id: string, scroll: () => void): void;
  /** 块里现在画着哪块面板；`null`：没有。 */
  drawn(id: string | null): void;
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
  let painted: string | null = null;
  /** 最后叫的那一回还没等到画出来的：画出来就照它再办。 */
  let owed: { id: string; look(): void } | null = null;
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
    bring(id, scroll) {
      const trip = turn;
      const latest = ++asked;
      let round = 0;
      /** 办过一回了：从那时起人动过没有。 */
      let untouched: (() => boolean) | null = null;
      const look = (): void => {
        const mine = ++round;
        const go = (): void => {
          // 这中间又叫了一回、内容画出来了从头等，或者已经收起了：不挪。
          if (mine !== round || latest !== asked || trip !== turn || untouched?.() === false) return;
          if (seen) borrow.move('panel', scroll, seen);
          else scroll();
          if (owed) untouched = borrow.untouched();
        };
        const wait = (last: string, same: number, left: number): void =>
          later(1, () => {
            const now = size();
            const run = now === last ? same + 1 : 0;
            if (run < STEADY && left > 1) wait(now, run, left - 1);
            else go();
          });
        wait(size(), 0, PATIENCE);
      };
      owed = painted === id ? null : { id, look };
      look();
    },
    drawn(id) {
      painted = id;
      if (id === null || owed?.id !== id) return;
      const { look } = owed;
      owed = null;
      look();
    },
    drop() {
      owed = null;
      borrow.drop();
    },
  };
}
