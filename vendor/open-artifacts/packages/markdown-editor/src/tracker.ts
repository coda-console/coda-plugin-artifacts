// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 每条批注现在指着正文的哪一段。纯逻辑，不碰界面。
 *
 * 位置由模块照版本记录推算，锚里记着。这里只管字还没存下、模块还没说到的那一小会儿：
 * - 正文变了，照换掉的几处平移；整段没了就是没了，撤销、贴回来时原样回到正文里再认上。
 * - 锚换了、别处的改动套进来了：锚记的位置正好就是那几个字，就是它（一样的话不止一份，模块会告诉是哪一份）；不然引文和前后文一字不差的那一处是它；还对不上（字没到，或这里又打了几个），留在自己跟到的地方。
 * - 是不是推的、是不是没了，听锚的；锚说没了的，字回来了也等模块说。
 */
import type { TextHunk, TextRange, TextTools } from '@openartifactsai/runtime';

export type Tools = Pick<TextTools, 'slide' | 'pieces' | 'here' | 'near' | 'locate' | 'anchor' | 'standing'>;

/** 没发出去的草稿在标记和这里的名字（按它起笔时的锚）；线程用自己的编号。 */
export const draftSlot = (anchor: string): string => `draft:${anchor}`;
/** 名字是草稿的：它的锚；是线程的回答 `null`。 */
export const draftOf = (id: string): string | null => (id.startsWith('draft:') ? id.slice('draft:'.length) : null);

interface Spot {
  anchor: string;
  /** 锚不会有人跟着换（草稿、助手指着的）：位置过了时就不算数。 */
  fixed: boolean;
  range: TextRange | null;
  /** 说不准：显示时标明。 */
  guessed: boolean;
  /** 这个锚和这里的正文：对上过（met）；它说的字还没到，或别处刚换了它的字，等模块说（coming）；模块说没了（gone，回没回来也等它说）。 */
  state: 'met' | 'coming' | 'gone';
}

export interface Tracker {
  /** 现在有哪几条（线程，和还没发出去的草稿）：没列出的忘掉。`fixed`：模块不跟着换的锚。 */
  hold(entries: Iterable<{ id: string; anchor: string; fixed?: true }>, text: string): void;
  /** 正文改了这几处。`text`、`before`（改之前的正文）只在用得着时才取。 */
  moved(hunks: readonly TextHunk[], byPerson: boolean, text: () => string, before: () => string): void;
  at(id: string): TextRange | null;
  /** {@link at} 说不准。 */
  guessed(id: string): boolean;
  /** 按现在的字给它建锚；没有指着的字、说不准是哪几个字、字是别处刚换的回答 `null`（用原来的锚，模块照版本记录推）。 */
  anchorOf(id: string, text: string): string | null;
}

/** 这一段里有这次才写进去的字（撤销、贴回来、整段挪动）。 */
const fresh = (hunks: readonly TextHunk[], { from, to }: TextRange): boolean => hunks.some((hunk) => hunk.newStart < to && hunk.newEnd > from);
/** 用得着才取，取一次就够。 */
const once = <T>(read: () => T): (() => T) => {
  let kept: T | null = null;
  return () => (kept ??= read());
};

export function createTracker(tools: Tools): Tracker {
  let spots = new Map<string, Spot>();
  return {
    hold(entries, text) {
      const next = new Map<string, Spot>();
      for (const { id, anchor, fixed = false } of entries) {
        const spot = spots.get(id);
        if (spot?.anchor === anchor) {
          next.set(id, spot);
          continue;
        }
        const standing = tools.standing(anchor);
        if (standing === 'gone') {
          next.set(id, { anchor, fixed, range: null, state: 'gone', guessed: false });
          continue;
        }
        const near = tools.here(text, anchor) ?? tools.near(text, anchor, spot?.range?.from);
        const found = near ?? spot?.range ?? null;
        const located = found ? null : tools.locate(text, anchor);
        next.set(id, { anchor, fixed, range: found ?? (located && { from: located.from, to: located.to }), state: near ? 'met' : 'coming', guessed: standing === 'maybe' || located?.sure === false });
      }
      spots = next;
    },
    moved(hunks, byPerson, now, then) {
      if (hunks.length === 0) return;
      const [text, before] = [once(now), once(then)];
      const pieces = once(() => tools.pieces(before(), text(), byPerson ? hunks : undefined));
      for (const spot of spots.values()) {
        if (spot.state === 'gone') continue;
        const was = spot.range;
        if (was) spot.range = tools.slide(before(), text(), was, pieces());
        if (spot.range && byPerson) continue;
        const { range } = spot;
        if (was && !byPerson && (!range || text().slice(range.from, range.to) !== before().slice(was.from, was.to))) spot.state = 'coming';
        const near = (spot.fixed ? null : tools.here(text(), spot.anchor)) ?? tools.near(text(), spot.anchor, spot.range?.from);
        if (near && (spot.range || spot.state === 'coming' || fresh(hunks, near))) Object.assign(spot, { range: near, state: 'met', guessed: tools.standing(spot.anchor) === 'maybe' });
      }
    },
    at: (id) => spots.get(id)?.range ?? null,
    guessed(id) {
      const spot = spots.get(id);
      return Boolean(spot?.range && spot.guessed);
    },
    anchorOf(id, text) {
      const spot = spots.get(id);
      return spot?.range && spot.state === 'met' && !spot.guessed ? tools.anchor(text, spot.range, spot.anchor) : null;
    },
  };
}
