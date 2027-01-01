// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 说着的一处：编辑器手里是一串 JSON（锚），里面是原件上的拍和轨（`lib/timeline` 的位置），另带两样不算位置的：
 * `hear` 说的时候循环、独听着什么，`words` 当时叫什么。空串是整首。
 *
 * 现在亮在哪、叫什么都照眼前这份编排现问，不记：剪了、挪了、换了版，什么都不用搬。
 */
import type { JsonRecord, MusicCode, MusicHearing, MusicPlace, MusicPlan, MusicTarget, MusicSpan as Span } from '@openartifactsai/runtime';
import { clockWords } from './grid.ts';
import type { Score } from './score.ts';

export type Said = MusicPlace & { tracks?: string[]; clip?: string; parts?: unknown[]; hear?: JsonRecord; words?: string };
/** 这一处现在在哪。`lanes` 空着是全部轨；`now` 是从头一截到末一截。 */
export interface Where { targets: readonly MusicTarget[]; lanes: readonly number[]; now: Span; /** 头一段。 */ first: Span; /** 断成几段。 */ parts: number }

export const GONE = '这一处没了';
export const UNSURE = '音乐换过，说不准这一处在哪了';

/** 锚里写的是什么；整首、读不出的是 `null`。 */
export function peek(anchor: string): Said | null {
  try {
    const said = JSON.parse(anchor) as Said | null;
    return typeof said?.src === 'string' ? said : null;
  } catch {
    return null;
  }
}
export const anchorOf = (place: object): string => JSON.stringify(place);
/** 只剩位置：不管当时怎么听着的、叫什么。 */
export function bare({ hear: _, words: __, ...place }: Said): MusicPlace {
  return place as MusicPlace;
}
/** 写成锚，一条批注最多记得下 `most` 个字：位置最要紧，一字不少；听法、叫法放得下才带，放不下先去掉听法。 */
function fitted(said: object, most: number): string {
  const { hear: _, ...unheard } = said as Said;
  const [whole, named] = [anchorOf(said), anchorOf(unheard)];
  return whole.length <= most ? whole : named.length <= most ? named : anchorOf(bare(said as Said));
}

/** 换过原件：这一处、当时的听法照模块的规矩跟过去，叫法带着；跟过以后长了，放不下的照 {@link fitted}。 */
export function carried(anchor: string, follow: (place: MusicPlace) => MusicPlace, most: number): string {
  const said = peek(anchor);
  if (!said) return anchor;
  const { words: _, ...place } = said;
  return fitted({ ...said, ...follow(place) }, most);
}

export interface Places {
  /** 在眼前这份原件上是不是同一处：换过录音跟过来的，和重新点的是一处。和模块问的是同一条。 */
  same(a: string, b: string): boolean;
  /** 现在亮在哪；没了、说不准、整首是 `null`。 */
  where(anchor: string): Where | null;
  /** 为什么不亮；亮着的、整首的是 `null`。 */
  lost(anchor: string): string | null;
  /** 亮着的是推的：录音换过一份，照长短一样认的。换回原件就不是了。 */
  guessed(anchor: string): boolean;
  /** 现在叫什么；找不到了说当时的叫法，带一句没了。 */
  name(anchor: string): string;
  /** 一段怎么说：第几小节到第几小节，或几秒到几秒。 */
  span(now: Span): string;
  /** 放到哪儿怎么说：`第 5 小节前`、`第 5 小节第 3 拍前`、`最后`。 */
  spot(at: number): string;
  /** 听法怎么说：`循环着第 5–8 小节，只听着鼓`；什么都没有是空串。 */
  heard(hearing: MusicHearing): string;
  /** 说的时候怎么听着的，换成现在的：认不全的那样放开，`reason` 里说。没记过是 `null`。 */
  hearing(anchor: string): { loop: Span | null; solo: readonly string[]; reason: string | null } | null;
  /** 写成锚，带上现在叫它什么；听法、叫法放得下才带。 */
  named(anchor: string): string;
}

/** `now`：眼前这份编排和要画的。 */
export function newPlaces(code: MusicCode, now: () => { plan: MusicPlan; score: Score }): Places {
  let of: Score | null = null;
  const known = new Map<string, Where | null>();
  function where(anchor: string): Where | null {
    const { plan, score } = now();
    if (of !== score || known.size > 2000) {
      of = score;
      known.clear();
    }
    const had = known.get(anchor);
    if (had !== undefined) return had;
    const said = peek(anchor);
    const { targets } = said ? code.reveal(bare(said), plan) : { targets: [] };
    let found: Where | null = null;
    if (targets.length > 0) {
      const spans = targets.map((one) => one.now).toSorted((a, b) => a[0] - b[0]);
      const runs: [number, number][] = [];
      for (const [from, to] of spans) {
        const last = runs.at(-1);
        if (last && from <= last[1]) last[1] = Math.max(last[1], to);
        else runs.push([from, to]);
      }
      const keys = new Set(targets.flatMap(({ track }) => track ?? []));
      found = { targets, parts: runs.length, first: runs[0]!, now: [runs[0]![0], runs.at(-1)![1]], lanes: score.lanes.flatMap(({ key }, n) => (keys.has(key) ? [n] : [])) };
    }
    known.set(anchor, found);
    return found;
  }
  /** 照眼前这份原件，用的是哪一份说法；都不是是 `null`。 */
  const under = (said: Said): MusicPlace | null => code.under(said, now().plan.src);
  const lost = (anchor: string): string | null => {
    const said = peek(anchor);
    if (!said || where(anchor)) return null;
    const here = under(said);
    return here && !here.sure ? GONE : UNSURE;
  };
  const guessed = (anchor: string): boolean => {
    const said = peek(anchor);
    return said !== null && where(anchor) !== null && under(said)?.sure === 'likely';
  };
  function span([from, to]: Span): string {
    const { grid, length } = now().score;
    if (!grid.beaten) {
      const [start, end] = [grid.seconds(from), grid.seconds(to)];
      const tenth = (value: number): string => String(Math.round(value * 10) / 10);
      return end < 60 ? `${tenth(start)}–${tenth(end)} 秒` : `${clockWords(start)} 到 ${clockWords(end)}`;
    }
    const last = Math.max(from, to - code.TICK);
    const [a, b] = [grid.bar(from), grid.bar(last)];
    const edge = (at: number): boolean => at >= length || grid.cell(at, 'bar')[0] === at;
    if (edge(from) && edge(to)) return a === b ? `第 ${a} 小节` : `第 ${a}–${b} 小节`;
    const [c, d] = [grid.beatIn(from), grid.beatIn(last)];
    if (a === b) return `第 ${a} 小节第 ${c === d ? c : `${c}–${d}`} 拍`;
    return `第 ${a} 小节第 ${c} 拍到第 ${b} 小节第 ${d} 拍`;
  }
  function spot(at: number): string {
    const { grid, length } = now().score;
    if (at >= length) return '最后';
    if (!grid.beaten) return `${clockWords(grid.seconds(at))} `;
    return grid.cell(at, 'bar')[0] === at ? `第 ${grid.bar(at)} 小节前` : `第 ${grid.bar(at)} 小节第 ${grid.beatIn(at)} 拍前`;
  }
  const who = (lanes: readonly number[], most = 3): string => {
    const { score } = now();
    if (score.alone) return '';
    if (lanes.length === 0 || lanes.length === score.lanes.length) return '全部轨';
    return lanes.length > most ? `${lanes.length} 条轨` : lanes.map((n) => score.lanes[n]!.name).join('、');
  };
  function name(anchor: string): string {
    const { score } = now();
    const said = peek(anchor);
    if (!said) return score.alone ? '整条录音' : '整首';
    const found = where(anchor);
    if (!found) return said.words ? `${said.words}${lost(anchor) === GONE ? '（没了）' : '（说不准在哪了）'}` : '说不准的一处';
    if (said.tracks) return score.alone ? '整条录音' : found.lanes.length === 1 ? `整条「${who(found.lanes)}」` : `${who(found.lanes)}，整条`;
    const block = said.clip === undefined ? undefined : score.rows[found.lanes[0]!]?.blocks.find(({ clip }) => clip === said.clip);
    const first = block && !score.alone ? `「${block.name}」` : who(found.lanes);
    return `${[first, span(found.first)].filter(Boolean).join('　')}${found.parts > 1 ? `等 ${found.parts} 段` : ''}`;
  }
  const heard = ({ loop, solo = [] }: MusicHearing): string => {
    const { score } = now();
    const lanes = score.lanes.flatMap(({ key }, n) => (solo.includes(key) ? [n] : []));
    return [loop ? `循环着${span(loop)}` : '', lanes.length > 0 ? `只听着${who(lanes)}` : ''].filter(Boolean).join('，');
  };
  return {
    same(a, b) {
      const [one, other] = [peek(a), peek(b)];
      const { src } = now().plan;
      return one && other ? code.placeKey(one, src) === code.placeKey(other, src) : a === b;
    },
    where, lost, guessed, name, span, spot, heard,
    hearing(anchor) {
      const said = peek(anchor);
      if (!said?.hear) return null;
      const { plan } = now();
      // 只问听法认不认得回来：在哪另问。整首总在，原因里就只剩听法的。
      const { view = {}, reason } = code.reveal({ whole: true } as unknown as MusicPlace, plan, said.hear);
      return { loop: view.loop ?? null, solo: view.solo ?? [], reason: reason ?? null };
    },
    named(anchor) {
      const said = peek(anchor);
      return said ? fitted({ ...said, words: name(anchor) }, code.most) : anchor;
    },
  };
}
