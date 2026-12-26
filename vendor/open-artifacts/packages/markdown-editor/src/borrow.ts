// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 程序替人挪正文（「调整」面板、批注气泡把说的那段字带到眼前），收起、换文件都回到人自己最后停的那个地方。
 * 两样记在同一笔账上。人自己动过（滚了、打了字、从面板去了别处），之前记的就作废。
 * 认字不认像素：别人在上面插了几行，照样认得出。
 */
import type { ChangeDesc } from '@codemirror/state';
import type { Sheet, Spot } from './sheet.ts';
import { topSpot } from './steady.ts';

export type Holder = 'panel' | 'bubble';

export interface Borrow {
  /** `who` 开着了（可以反复说）。 */
  open(who: Holder): void;
  /** `run` 里替人挪正文。`seen` 是打开时就记好的一处，眼前还是它才认。 */
  move(who: Holder, run: () => void, seen?: Spot): void;
  /** `who` 收起了：开着的最后一样收起，才回到人停的那处。 */
  close(who: Holder): void;
  /** 人动过了（或换了看法）。 */
  drop(): void;
  /** `change` 让正文自己挪了位置（气泡让出地方、预览重画）：不是人动的。 */
  reflow(change: () => void): void;
  /** 正文改了：记着的几处跟着走。 */
  map(changes: ChangeDesc): void;
  /** 记下眼前这一处，回答一个函数：从这时起人没动过（没滚、没打字、没换看法、没开气泡）回答 true。 */
  untouched(): () => boolean;
  /** 该回的地方；没带过、人动过了是 null（就停在眼前）。 */
  home(): Spot | null;
}

export interface BorrowHost {
  /** 现在这一种看法。 */
  sheet(): Pick<Sheet, 'scroller' | 'hold'>;
  /** 过几帧再办。 */
  later(frames: number, run: () => void): void;
}

interface Loan {
  sheet: Pick<Sheet, 'scroller' | 'hold'>;
  /** 人停在哪。 */
  home: Spot;
  /** 我们挪到了哪；刚挪完、字可能还没画出来的那两帧是 null。 */
  landed: Spot | null;
  /**
   * 那两帧里认什么：气泡挪完当场记下滚动位置，这中间人滚走了就不拉回来；「调整」带过去以后正文还要自己排一下
   * （null），滚轮和手指另由 `drop` 听着。
   */
  at: number | null;
  /** 最后一回是谁挪的。 */
  last: Holder | null;
}

export function createBorrow({ sheet, later }: BorrowHost): Borrow {
  /** 开着的几样，和各自这一串挪动之前在哪。 */
  const held = new Map<Holder, Spot | null>();
  let loan: Loan | null = null;
  let turn = 0;
  /** 听见人动过几回（滚轮、手指、打字、换看法、开气泡）。 */
  let acts = 0;
  /** 没替人挪过时，{@link Borrow.untouched} 记下的那一处。 */
  let mark: Spot | null = null;
  const standing = (): boolean => {
    if (!loan || loan.sheet !== sheet()) return false;
    if (loan.landed) return loan.landed.still();
    return loan.at === null || Math.abs(loan.sheet.scroller.scrollTop - loan.at) < 2;
  };
  const forget = (): void => {
    loan = null;
    for (const who of held.keys()) held.set(who, null);
  };
  const settle = (now: Loan): void => {
    const mine = ++turn;
    now.landed = null;
    later(2, () => {
      if (loan !== now || mine !== turn) return;
      if (standing()) now.landed = sheet().hold(null);
      else forget();
    });
  };
  /** 停在顶上就记「顶上」：上面插了字也还回顶上。 */
  const spotOf = (page: Loan['sheet']): Spot => (page.scroller.scrollTop <= 1 ? topSpot(page.scroller) : page.hold(null));
  return {
    open(who) {
      if (who === 'bubble') acts += 1;
      if (!held.has(who)) held.set(who, null);
    },
    move(who, run, seen) {
      if (loan && !standing()) forget();
      const page = sheet();
      const from = page.scroller.scrollTop;
      const here = !loan && seen?.still() ? seen : spotOf(page);
      if (!held.has(who)) held.set(who, null);
      run();
      if (page.scroller.scrollTop === from) return;
      loan ??= { sheet: page, home: here, landed: null, at: null, last: null };
      if (loan.last !== who || !held.get(who)) held.set(who, here);
      loan.last = who;
      loan.at = who === 'bubble' ? page.scroller.scrollTop : null;
      settle(loan);
    },
    close(who) {
      if (!held.has(who)) return;
      const from = held.get(who);
      held.delete(who);
      if (loan && !standing()) forget();
      if (!loan) return;
      if (held.size === 0) {
        const { home } = loan;
        loan = null;
        home();
        return;
      }
      // 面板还开着、收起的是后挪的气泡：退回面板那一处。别的情形不动，还开着的那一样正看着它那段字。
      if (who === 'bubble' && from && loan.last === who) {
        loan.last = null;
        // 回去那一下下一帧才滚到，先不认位置。
        loan.at = null;
        from();
        settle(loan);
      }
    },
    drop() {
      acts += 1;
      forget();
    },
    reflow(change) {
      const ours = standing() ? loan : null;
      change();
      if (ours?.landed) ours.landed = sheet().hold(null);
      else if (ours && ours.at !== null) ours.at = ours.sheet.scroller.scrollTop;
    },
    map(changes) {
      for (const spot of new Set([loan?.home, loan?.landed, mark, ...held.values()])) spot?.map(changes);
    },
    untouched() {
      const [since, page, lent] = [acts, sheet(), loan];
      const here = lent ? null : spotOf(page);
      mark = here;
      return () => since === acts && sheet() === page && loan === lent && (here ? here.still() : standing());
    },
    home: () => (standing() ? loan!.home : null),
  };
}
