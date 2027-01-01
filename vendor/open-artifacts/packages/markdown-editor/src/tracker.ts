// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 每条批注现在指着正文的哪一段。纯逻辑，不碰界面。
 *
 * 位置由模块照版本记录推算，锚里记着：
 * - 锚照的那一版就是这里的字时，它说在哪就在哪（一样的话不止一份，它会说是哪一份）。
 * - 不是时（有没存的、没合进来的；只是平移的模块也不说）两边的位置不是一回事，自己跟：照换掉的几处平移，对上过、字没变的平移到哪就在哪；字被换了、没对上过的，引文和前后文一字不差的就近那一处是它；整段没了就是没了，撤销、贴回来时再认上。
 * - 是不是推的、是不是没了，听锚的；锚说没了的，字回来了也等模块说。
 */
import type { CommentThread, TextHunk, TextRange, TextTools } from '@openartifactsai/runtime';

export type Tools = Pick<TextTools, 'follow' | 'slide' | 'pieces' | 'settle' | 'near' | 'locate' | 'anchor' | 'standing'>;

/** 没发出去的一处（写着的、写了一半的、还没说话时选着的）在这里的名字：按它的锚。 */
export const draftSlot = (anchor: string): string => `draft:${anchor}`;
/** 一条批注说着的几处各叫什么：头一处就是它的编号。 */
export const threadSlots = ({ id, places = [] }: Pick<CommentThread, 'id' | 'places'>): string[] => [id, ...places.map((_, n) => `${id}:${n + 1}`)];

/** 一段、几段、没有，都当几段说。 */
export const rangesOf = (range: TextRange | readonly TextRange[] | null): readonly TextRange[] => (range === null ? [] : 'from' in range ? [range] : range);
export const sameRange = (a: TextRange, b: TextRange | null | undefined): boolean => a.from === b?.from && a.to === b.to;

interface Spot {
  anchor: string;
  range: TextRange | null;
  /** 说不准：显示时标明。 */
  guessed: boolean;
  /** 这个锚和这里的正文：对上过（met）；它说的字还没到，或别处刚换了它的字，等模块说（coming）；模块说没了（gone，回没回来也等它说）。 */
  state: 'met' | 'coming' | 'gone';
  /** 在这里对上过，后来是一路跟着走的；不是找来的。 */
  followed: boolean;
  /** 锚照的那一版就是手上的字时，它指着的全文：重新记锚时，长引文靠它记下原话。 */
  was?: string;
}

export interface Tracker {
  /** 现在有哪几条（线程，和还没发出去的草稿）：没列出的忘掉。`fixed`：模块不跟着换的锚。`same`：`text` 就是锚照的那一版，不给就当是。 */
  hold(entries: Iterable<{ id: string; anchor: string; fixed?: true }>, text: string, same?: boolean): void;
  /** 正文改了这几处。`text`、`before`（改之前的正文）只在用得着时才取。 */
  moved(hunks: readonly TextHunk[], byPerson: boolean, text: () => string, before: () => string): void;
  at(id: string): TextRange | null;
  /** {@link at} 说不准。 */
  guessed(id: string): boolean;
  /** 按现在的字给它建锚；没有指着的字、说不准是哪几个字、字是别处刚换的回答 `null`（用原来的锚，模块照版本记录推）。 */
  anchorOf(id: string, text: string): string | null;
  /** 存下来给下次打开用的锚：字是别处刚换的，一路跟过来的照跟到的写，不然下次会认到隔壁一样的话上；找来的不写死，回答 `null`。 */
  keptOf(id: string, text: string): string | null;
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
  const written = (id: string, text: string, sure: (spot: Spot) => boolean): string | null => {
    const spot = spots.get(id);
    return spot?.range && !spot.guessed && sure(spot) ? tools.anchor(text, spot.range, spot.anchor, spot.was) : null;
  };
  return {
    hold(entries, text, same = true) {
      const next = new Map<string, Spot>();
      for (const { id, anchor, fixed = false } of entries) {
        const spot = spots.get(id);
        const known = spot?.anchor === anchor;
        if (known && (fixed || spot.state === 'gone')) {
          next.set(id, spot);
          continue;
        }
        const standing = tools.standing(anchor);
        if (standing === 'gone') {
          next.set(id, { anchor, range: null, state: 'gone', guessed: false, followed: false });
          continue;
        }
        const told = !fixed && same;
        const { at: found, met } = tools.settle(text, anchor, { told, at: spot?.range ?? null });
        if (known && !met) {
          next.set(id, spot);
          continue;
        }
        const located = found ? null : tools.locate(text, anchor);
        const was = told && met && found ? text.slice(found.from, found.to) : known ? spot.was : undefined;
        next.set(id, { anchor, range: found ?? (located && { from: located.from, to: located.to }), state: met ? 'met' : 'coming', followed: met, guessed: standing === 'maybe' || located?.sure === false, ...(was === undefined ? {} : { was }) });
      }
      spots = next;
    },
    moved(hunks, byPerson, now, then) {
      if (hunks.length === 0) return;
      const [text, before] = [once(now), once(then)];
      const pieces = once(() => (byPerson ? hunks : tools.pieces(before(), text())));
      for (const spot of spots.values()) {
        if (spot.state === 'gone') continue;
        const was = spot.range;
        // 人打的字没碰到它：编辑器报的几处是准的，换算坐标就够。别取正文：拼整篇很贵，这里每键都走。
        if (byPerson && was && !hunks.some((hunk) => hunk.oldStart <= was.to && hunk.oldEnd >= was.from)) {
          spot.range = tools.follow(was, hunks);
          continue;
        }
        if (was) spot.range = tools.slide(before(), text(), was, pieces());
        if (spot.range && byPerson) continue;
        const { range } = spot;
        if (was && !byPerson && (!range || text().slice(range.from, range.to) !== before().slice(was.from, was.to))) spot.state = 'coming';
        // 对上过、字也没变：平移到哪就在哪。锚是旧的，照它的前后文再找，会找到隔壁一样的话上。
        if (spot.range && spot.state === 'met') continue;
        const near = tools.near(text(), spot.anchor, spot.range?.from);
        if (near && (spot.range || spot.state === 'coming' || fresh(hunks, near))) Object.assign(spot, { range: near, state: 'met', followed: true, guessed: tools.standing(spot.anchor) === 'maybe' });
      }
    },
    at: (id) => spots.get(id)?.range ?? null,
    guessed(id) {
      const spot = spots.get(id);
      return Boolean(spot?.range && spot.guessed);
    },
    anchorOf: (id, text) => written(id, text, ({ state }) => state === 'met'),
    keptOf: (id, text) => written(id, text, ({ followed }) => followed),
  };
}
