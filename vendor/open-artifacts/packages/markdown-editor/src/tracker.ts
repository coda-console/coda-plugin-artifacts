// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 每条批注现在指着正文的哪一段。纯逻辑，不碰界面。
 *
 * - 刚拿到一条：按它的锚在正文里定位（算法是宿主给的，和模块用的是同一份）。
 * - 正文变了：知道改了哪几处，就顺着换算，不重新猜。人改掉引文里的字，批注跟到新的字上。
 * - 引文整段没了就脱锚：旁边那一行这次添的字、隔壁长得像的一句都不算它。撤销、剪切后贴回来会再认上；别处本来就有的同样一句话算不算，和模块一样由定位的算法说了算。
 * - 助手（或别的窗口）改到引文上时先跟着，停一下再按锚核对一遍：模块可能已经把锚挪好了；认不出就脱锚，和重新打开时看到的一样。
 * - 人改过、旧锚已经认不准的，停下来时给出新锚去存。别人改了引文的不存：谁改的谁挪；引文没动、只是周围改得旧锚认不出了，也存一次
 *   （外部程序改的没有人挪），不然重新打开、助手那边都会说它没了。
 */
import type { TextHunk, TextRange, TextTools } from '@openartifactsai/runtime';

export type Tools = Pick<TextTools, 'follow' | 'trace' | 'locate' | 'anchor' | 'quote' | 'said' | 'realign' | 'fits'>;

interface Spot {
  anchor: string;
  range: TextRange | null;
  /** 凭相近的字猜的：显示，但不把猜测存下来。 */
  guessed: boolean;
  /** 别人改到了引文上，还没核对。 */
  doubt: boolean;
  /** 人改到了引文上，还没存。 */
  edited: boolean;
  /** 这会儿没列出它。位置照跟：刚建的那条会被一份早一点的列表漏掉，回来时接着用。 */
  away: boolean;
  /** 正文没变时已经为它坚持过一次。 */
  insisted: boolean;
  /** 引文是眼看着删掉的，那时按锚找会找到的一处：是隔壁长得像的一句，不是它。 */
  other: TextRange | null;
  slot: boolean;
}

export interface Entry {
  id: string;
  anchor: string;
  /** 它就是原来的这一条（草稿发出去成了线程）：指着哪里接着用，不按锚重新找。 */
  was?: string | null;
  /** 这个名字会轮着用（草稿）：没列出就忘掉，下次是另一条。 */
  slot?: boolean;
}

/** 锚该换成什么：`to` 是按现在的字新建的。 */
export interface Move {
  id: string;
  from: string;
  to: string;
}

export interface Tracker {
  /** 现在有哪几条（没列出的不显示、不存）。锚换过的重新定位。回答要不要再核对一遍。 */
  hold(entries: Iterable<Entry>, text: string): boolean;
  /** 正文改了这几处。`text`、`before`（改之前的正文）只在用得着时才取。 */
  moved(hunks: readonly TextHunk[], byPerson: boolean, text: () => string, before?: () => string): void;
  /** 停手并且存下之后：核对、找回，回答该存的新锚。 */
  settle(text: string): Move[];
  /** 给出的新锚没存上：下次核对时还按人改过的算，别的锚先到了也不丢掉现在的位置。 */
  unsaved(id: string): void;
  /** 这一条就是 `from` 那一条：指着它现在指的地方。回答位置有没有变。 */
  adopt(id: string, from: string): boolean;
  at(id: string): TextRange | null;
  /** 现在就要按它建锚：别人刚改到引文上、还没核对的先核对，和停下来时一样。认不出、只是凭相近的字猜的回答 `null`。 */
  certain(id: string, text: string): TextRange | null;
  has(id: string): boolean;
  /** 现在指着的地方是凭相近的字猜的：要标明，也不存。 */
  guessed(id: string): boolean;
}

const same = (a: TextRange, b: TextRange): boolean => a.from === b.from && a.to === b.to;
const hits = (hunk: TextHunk, { from, to }: TextRange): boolean =>
  hunk.oldStart === hunk.oldEnd ? hunk.oldStart > from && hunk.oldStart < to : hunk.oldStart < to && hunk.oldEnd > from;
/** 碰到了，或者紧挨着。 */
const meets = (hunk: TextHunk, { from, to }: TextRange): boolean => hunk.oldStart <= to && hunk.oldEnd >= from;
/** 这一段是不是这次才写进去的（剪切再贴、整段挪动）。 */
const fresh = (hunks: readonly TextHunk[], { from, to }: TextRange): boolean => hunks.some((hunk) => hunk.newStart < to && hunk.newEnd > from);

/** 整份正文取一次就够。 */
const once = (read: () => string): (() => string) => {
  let kept: string | null = null;
  return () => (kept ??= read());
};

export function createTracker(tools: Tools): Tracker {
  const spots = new Map<string, Spot>();
  let dirty = false;

  const place = (spot: Spot, text: string): void => {
    const at = tools.locate(text, spot.anchor);
    const found = at && spot.other && at.from < spot.other.to && at.to > spot.other.from ? null : at;
    spot.range = found ? { from: found.from, to: found.to } : null;
    spot.guessed = found !== null && !found.sure;
  };

  /** 改写过的又恢复成当初说的那句：现在的字没了，原话回到了原处。不是这样回答 null。 */
  const restored = (spot: Spot, text: string): TextRange | null => {
    const said = tools.said(spot.anchor, null);
    if (said === null || tools.quote(spot.anchor) === said) return null;
    const found = tools.locate(text, spot.anchor);
    return found?.sure && text.slice(found.from, found.to) === said ? { from: found.from, to: found.to } : null;
  };
  /** 按行看像是删了（恢复时一样的两行去掉了一行），可换算到的地方和存着的锚一字不差，两边紧挨着的字也是：正是存的时候的样子，它就还在。 */
  const agreed = (spot: Spot, next: TextRange | null, text: string): TextRange | null => (next && tools.fits(text, spot.anchor, next.from) ? next : null);
  /** 眼看着删掉的：往后按锚找到的那一处不算它。 */
  const erased = (spot: Spot, text: string): void => {
    const found = tools.locate(text, spot.anchor);
    Object.assign(spot, { range: null, guessed: false, other: found && { from: found.from, to: found.to } });
  };

  return {
    hold(entries, text) {
      const gone = new Set(spots.keys());
      let recheck = false;
      for (const { id, anchor, was, slot = false } of entries) {
        gone.delete(id);
        const spot = spots.get(id);
        if (!spot) {
          const same = was ? spots.get(was) : undefined;
          const next: Spot = same?.range ? { ...same, anchor, slot } : { anchor, range: null, guessed: false, doubt: false, edited: false, away: false, insisted: false, other: null, slot };
          if (!next.range) place(next, text);
          spots.set(id, next);
          continue;
        }
        spot.away = false;
        if (spot.anchor === anchor) continue;
        const { range, guessed } = spot;
        spot.anchor = anchor;
        spot.other = null;
        // 跟着走到的地方正是新锚说的那段话：它比按锚找更准（同样的话可能不止一处）。
        if (range && text.startsWith(tools.quote(anchor), range.from)) {
          Object.assign(spot, { guessed: false, doubt: false, edited: false });
          // 照新锚找却是另一处一样的话：要再核对一遍，把它换回来。正文没变就只坚持一次，免得两个页面来回换。
          const found = spot.insisted ? null : tools.locate(text, anchor);
          if (!spot.insisted && !(found?.sure && same(found, range))) spot.insisted = recheck = true;
          continue;
        }
        place(spot, text);
        spot.doubt = false;
        if (spot.range) spot.edited = false;
        // 锚先到、字还没到：先留在原处，停下来再核对。字早就到了的话不会再有别的来叫它核对，所以这就要一次。猜的不留。
        if (!spot.range && range && !guessed) {
          Object.assign(spot, { range, doubt: true });
          recheck = true;
        }
      }
      for (const id of gone) {
        const spot = spots.get(id)!;
        if (spot.slot) spots.delete(id);
        else spot.away = true;
      }
      return recheck;
    },
    moved(hunks, byPerson, now, then) {
      if (hunks.length === 0) return;
      const [text, before] = [once(now), then && once(then)];
      dirty ||= byPerson;
      for (const spot of spots.values()) {
        spot.insisted = false;
        spot.other &&= tools.follow(spot.other, hunks);
        if (!spot.range) continue;
        const was = spot.range;
        const hit = hunks.some((hunk) => hits(hunk, was));
        // 别人改的，碰到或挨着这一段：和模块问的是同一个判断，直接用它的回答。只照改动段换算会指到隔壁一样的几个字上
        // （前一句删了，后一句开头正好是同样的字：比出来的改动段只挨着它，看着像没碰到）。
        if (!byPerson && before && hunks.some((hunk) => meets(hunk, was))) {
          const back = restored(spot, text());
          const traced = back ?? tools.trace(before(), text(), was, hunks, false) ?? agreed(spot, tools.follow(was, hunks), text());
          // 整份重写、恢复时重复的句子可能对错行，再对一下。说不准就先脱开，停下来再按存着的锚找：宁可不指，也不指到另一句一样的话上。
          const at = back ?? (traced && tools.realign(before(), text(), was, traced));
          // 一字没动、只是换了地方的不用再核对：旧锚的前后文全变了，照它找反而会丢。一样的话不止一句的照旧核对，说不准是哪句就算没了。
          const words = before().slice(was.from, was.to);
          const only = text().indexOf(words) === text().lastIndexOf(words);
          if (hit && !(only && at && text().slice(at.from, at.to) === words)) spot.doubt = true;
          if (traced) spot.range = at;
          else erased(spot, text());
          continue;
        }
        const next = tools.follow(was, hunks);
        const quote = hit ? tools.quote(spot.anchor) : '';
        if (hit && byPerson) spot.edited = true;
        else if (hit) spot.doubt = true;
        // 连着旁边的字一起换掉的、整段没了的：看它自己那一行还在不在。只在引文里面打字的不用看。
        const wide = hit && (!next || hunks.some((hunk) => hits(hunk, was) && (hunk.oldStart < was.from || hunk.oldEnd > was.to)));
        if (wide && before && !tools.trace(before(), text(), was, hunks, byPerson)) {
          erased(spot, text());
          continue;
        }
        // 只剩下空白，也是整段没了；引的本来就是空白的不算。
        const blank = hit && next && text().slice(next.from, next.to).trim() === '' && quote.trim() !== '';
        if (next && !blank) {
          // 别处整份重写、恢复时改动是比出来的，重复的句子可能对错行，挪走的一行也会被看成原处换了字：按改之前的前后文再对一下。
          const found = !byPerson && before ? tools.locate(text(), tools.anchor(before(), spot.range), next) : null;
          const now = found?.sure && found.to - found.from === spot.range.to - spot.range.from ? { from: found.from, to: found.to } : next;
          // 前后文说在别处、那里又对错了行的，再看照改动换算的。都说不准就先脱开，停下来再按存着的锚找：宁可不指，也不指到另一句一样的话上。
          const { range } = spot;
          const right = (at: TextRange): TextRange | null => tools.realign(before!(), text(), range, at);
          spot.range = byPerson || !before ? now : right(now) ?? (same(now, next) ? null : right(next));
          continue;
        }
        const found = tools.locate(text(), spot.anchor);
        spot.range = found && fresh(hunks, found) ? { from: found.from, to: found.to } : null;
        spot.guessed = Boolean(spot.range && !found!.sure);
      }
    },
    settle(text) {
      const moves: Move[] = [];
      for (const [id, spot] of spots) {
        if (spot.away) continue;
        const typed = dirty || spot.edited; // 上次没存上的，这次没人打字也接着存
        // 凭相近的字猜的不存，每次都重新找：和重新打开、和模块看到的一样。
        if (!spot.range || spot.guessed || (spot.doubt && !spot.edited)) place(spot, text);
        if (spot.range && !spot.guessed) {
          const found = tools.locate(text, spot.anchor);
          // 位置认得出、但字已经被人改成别的了，也换：下次才不用靠前后文去认。
          if (!found?.sure || !same(found, spot.range) || (typed && !text.startsWith(tools.quote(spot.anchor), spot.range.from))) moves.push({ id, from: spot.anchor, to: tools.anchor(text, spot.range, spot.anchor) });
        }
        spot.doubt = false;
        spot.edited = false;
      }
      dirty = false;
      return moves;
    },
    unsaved(id) {
      const spot = spots.get(id);
      if (spot?.range) spot.edited = true;
    },
    adopt(id, from) {
      const [spot, source] = [spots.get(id), spots.get(from)?.range];
      if (!spot || !source || (spot.range && same(spot.range, source))) return false;
      Object.assign(spot, { range: { ...source }, guessed: false, doubt: false, edited: true });
      return true;
    },
    at(id) {
      const spot = spots.get(id);
      return spot && !spot.away ? spot.range : null;
    },
    certain(id, text) {
      const spot = spots.get(id);
      if (!spot) return null;
      if (spot.doubt && !spot.edited) {
        place(spot, text);
        spot.doubt = false;
      }
      return spot.guessed ? null : spot.range;
    },
    has: (id) => spots.has(id),
    guessed(id) {
      const spot = spots.get(id);
      return Boolean(spot && !spot.away && spot.range && spot.guessed);
    },
  };
}
