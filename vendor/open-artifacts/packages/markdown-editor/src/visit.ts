// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 开一趟「调整」：把面板说的字带到眼前，收起时回到人自己最后停的地方（账记在 `borrow.ts`，和批注气泡是同一笔）。
 */
import { createArrival } from '@openartifactsai/editor-kit/tune/arrive';
import type { Borrow } from './borrow.ts';
import type { Spot } from './sheet.ts';

export interface Visit {
  /** 「调整」开着没有（可以反复说）。 */
  show(open: boolean): void;
  /**
   * 把面板 `id` 说的字带到眼前：`scroll` 里看，露着的不动，露不全才挪。什么时候办、人动过就不办，规矩见 editor-kit 的
   * `tune/arrive.ts`。
   */
  bring(id: string, scroll: () => void): void;
  /** 块里现在画着哪块面板；`null`：没有。 */
  drawn(id: string | null): void;
  /** 人动过了：打了字、滚了、从面板去了别处。收起也不回去。 */
  drop(): void;
  /** 人在正文上按了一下：不再替他带，收起照样回去。 */
  pressed(): void;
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

export function createVisit({ borrow, resting, size, looking, later }: VisitHost): Visit {
  /** 开着的这一趟，打开时看的是哪儿。 */
  let seen: Spot | null = null;
  /** 收起以后那一下回去排着队时又开了：不回了。 */
  let turn = 0;
  const arrival = createArrival({ room: size, frame: (run) => later(1, run) });
  /** 这一块带过一回了：从那时起正文还停在那儿没有。没听见动静、位置却变了的（拖滚动条、去了目录里的一处）靠它。 */
  let untouched: (() => boolean) | null = null;
  let current: string | null = null;
  const turnTo = (id: string | null): void => {
    if (id !== current) untouched = null;
    current = id;
    arrival.open(id);
  };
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
      turnTo(null);
      const mine = ++turn;
      // 正文这时刚变回原来的宽：等眼前头一段归位了再认。
      later(3, () => {
        if (mine !== turn) return;
        if (looking()) borrow.drop();
        borrow.close('panel');
      });
    },
    bring(id, scroll) {
      turnTo(id);
      arrival.bring(() => {
        if (untouched?.() === false) return arrival.act();
        if (seen) borrow.move('panel', scroll, seen);
        else scroll();
        untouched = borrow.untouched();
      });
    },
    drawn: arrival.drawn,
    drop() {
      arrival.act();
      borrow.drop();
    },
    pressed: arrival.act,
  };
}
