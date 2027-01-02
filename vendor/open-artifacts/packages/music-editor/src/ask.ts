// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 「请助手做」：卡片、词表都是 editor-kit 的（`ask/`），这里交音乐这一侧：说的是谁、外面一圈是谁、一个词眼下有没有用、什么时候不能开。
 *
 * 说着的几处写成只剩位置的锚；说的时候循环、独听着什么，交的时候由批注那一层照此刻补上。开着它声音照放：人常常是边听边说。
 */
import { createAsks, MUSIC_ASKS, MUSIC_WHOLE } from '@openartifactsai/editor-kit/ask';
import { createAsk, gated, type AskSubject, type GatedAsk } from '@openartifactsai/editor-kit/ask/react';
import type { CommentsController } from '@openartifactsai/editor-kit';
import type { MusicAsks, MusicCode, MusicPlan, MusicTimeline } from '@openartifactsai/runtime';
import type { Picked } from './picked.ts';
import { anchorOf, bare, peek, type Places } from './places.ts';
import type { Score } from './score.ts';
import type { Waves } from './waves.ts';

/** 音乐的词表。 */
export const ASKS = createAsks(MUSIC_ASKS, MUSIC_WHOLE);
/** 一句话最多说几处：和模块记得下的一样（`lib/places.mjs` 的 `MANY_PLACES`）。 */
export const MOST = 12;
/** 整份叫什么。 */
export const wholeWords = (alone: boolean): { whole: string; say: string } => (alone ? { whole: '整条录音', say: '对整条录音说一句' } : { whole: '整首', say: '对整首说一句' });

/** 一句话说着的一处或几处。 */
export type Said = Pick<AskSubject<string>, 'anchor' | 'others'>;

/* ---- 眼下有没有用 ---- */

export interface Words {
  kindOf(said: Said): string;
  /** 外面一圈的锚；已经是整份的是 `null`。 */
  outer(said: Said): string | null;
  useful(id: string, said: Said): boolean;
}
/** `now`：存着的那一份，方案试着的不在里头；`arrived`：波形到过几回。都没变就接着问同一个，一组说着的每个词只算一次：卡片每一帧都重画。 */
export function newWords({ code, now, waves, arrived }: {
  code: Pick<MusicCode, 'asksOn'>; now(): { documents: ReadonlyMap<string, unknown>; plan: MusicPlan }; waves: Pick<Waves, 'of' | 'dead'>; arrived(): number;
}): Words {
  let known: { documents: unknown; plan: unknown; n: number; asks: MusicAsks; words: Map<string, boolean> } | null = null;
  function asks(): NonNullable<typeof known> {
    const { documents, plan } = now();
    const n = arrived();
    if (known?.documents === documents && known.plan === plan && known.n === n) return known;
    // 每一段的波形都要，不等问到才要：问的时候头一段没到就停了。
    for (const [media, { in: where }] of Object.entries((documents.get('timeline') as MusicTimeline).media)) if (where !== 'unread') waves.of(media);
    return (known = { documents, plan, n, words: new Map(), asks: code.asksOn({ documents, plan, tops: (media) => waves.of(media)?.levels[0] ?? null, dead: waves.dead }) });
  }
  const placesIn = ({ anchor, others = [] }: Said) => [anchor, ...others].flatMap((one) => {
    const said = peek(one);
    return said ? [bare(said)] : [];
  });
  return {
    kindOf: (said) => asks().asks.kindOf(placesIn(said)),
    outer(said) {
      const place = asks().asks.outer(placesIn(said));
      return place && ('whole' in place ? '' : anchorOf(place));
    },
    useful(id, said) {
      const { asks: on, words } = asks();
      const key = `${id} ${said.anchor} ${said.others?.join() ?? ''}`;
      let is = words.get(key);
      if (is === undefined) words.set(key, (is = on.useful(id, placesIn(said))));
      return is;
    },
  };
}

/* ---- 卡片背后 ---- */

export type MusicAsk = GatedAsk<string>;
export interface MusicAskHost {
  comments: CommentsController<string>;
  words: Words;
  picked: Pick<Picked, 'hand' | 'clear'>;
  places: Places;
  score(): Score;
  /** 文件叫什么。 */
  file(): string;
  /** 眼前的这一份为什么不能请助手做；能是 `null`。 */
  refusal(): string | null;
  /** 人手上空着：等来的结果能换选中、开卡片。 */
  calm(): boolean;
  /** 要开了：正挪着的放下。 */
  opening(): void;
  hint(text: string): void;
}

export function createMusicAsk({ comments, words, picked, places, score, file, refusal, calm, opening, hint }: MusicAskHost): MusicAsk {
  const plain = (anchor: string): string => {
    const said = peek(anchor);
    return said ? anchorOf(bare(said)) : '';
  };
  const whole = (): string => wholeWords(score().alone).whole;
  /** 卡片头上写的。 */
  function nameOf(anchor: string): string {
    const { alone, lanes, rows } = score();
    const said = peek(anchor);
    if (!said || (alone && words.outer({ anchor }) === null)) return alone ? `一条录音「${file()}」` : whole();
    const found = places.where(anchor);
    if (!found) return places.name(anchor);
    const names = found.lanes.map((n) => lanes[n]!.name);
    const list = `${names.slice(0, 3).join('、')}${names.length > 3 ? '…' : ''}`;
    if (said.tracks) return names.length === 1 ? `一条轨「${list}」` : `${names.length} 条轨「${list}」`;
    const when = `${places.span(found.first)}${found.parts > 1 ? `等 ${found.parts} 段` : ''}`;
    const block = said.clip === undefined || alone ? undefined : rows[found.lanes[0]!]?.blocks.find(({ clip }) => clip === said.clip);
    if (block) return `片段「${names[0]} · ${block.name === names[0] ? when : block.name}」`;
    return `一段时间「${alone || names.length === 0 || names.length === lanes.length ? '' : `${list}　`}${when}」`;
  }
  const of = (anchor: string, others: readonly string[] = []): AskSubject<string> => ({
    kind: words.kindOf({ anchor, others }), name: others.length > 0 ? `${nameOf(anchor)} 等 ${others.length + 1} 处` : nameOf(anchor), anchor, ...(others.length > 0 ? { others } : {}),
  });
  const chosen = (): number => picked.hand.read().length;
  const tooMany = (): string | null => (chosen() > MOST ? `选了 ${chosen()} 处，一次最多说 ${MOST} 处` : null);
  const ask = createAsk<string>({
    comments, of, calm, table: ASKS,
    get whole() {
      return whole();
    },
    now() {
      const [anchor = '', ...others] = picked.hand.read().map((one) => plain(one.anchor));
      // 单条录音上点着整整一条：说的就是它，不另算一处。
      return others.length === 0 && anchor !== '' && score().alone && words.outer({ anchor }) === null ? of('') : of(anchor, others);
    },
    select(anchor, others = []) {
      const anchors = [anchor, ...others].map(plain).filter((one) => one !== '');
      if (anchors.length === 0) picked.clear();
      else comments.picks!.pick(anchors);
    },
    useful: words.useful,
    outer(subject) {
      const anchor = words.outer(subject);
      if (anchor === null) return null;
      const around = of(anchor);
      return { ...around, short: anchor === '' ? whole() : peek(anchor)!.tracks!.length === 1 ? '这条轨' : '这几条轨' };
    },
  });
  return gated(ask, { refusal, tooMany, opening, hint });
}
