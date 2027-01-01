// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 编排换成要画的：轨的次序和名字、片段、循环的接口、哪些是空心的、波形每一段对着素材的哪里。
 * 一份编排只算一次，没有像素：缩放、滚动都不重算。
 */
import type { MusicClip, MusicCode, MusicPiece, MusicPlan, MusicTimeline, MusicTrack, MusicSpan as Span } from '@openartifactsai/runtime';
import { newGrid, type Grid } from './grid.ts';

export interface Lane { key: string; name: string; kind: string; /** 现在多响，0 是不响。 */ level: number; /** 这条轨自己的：音量多大（1 是原声那么响）、原件里多大、静音着没有。 */ gain: number; own: number; muted: boolean; lacks: readonly string[] }
/** 波形的一截：现在的 `now` 对着素材的第几秒到第几秒，中间匀着走。 */
export interface Wave { now: Span; on: Span }
/** 画出来的一块：一个片段接得上的几遍是一块，断开了是几块。 */
export interface Block {
  clip: string;
  name: string;
  from: number;
  to: number;
  media: string | undefined;
  /** 放不出来：音符、拉伸过的、录音没了的。为什么看 `state().gaps`。 */
  hollow: boolean;
  /** 停用的片段。 */
  off: boolean;
  /** 循环每一遍的接口。 */
  seams: readonly number[];
  pieces: readonly MusicPiece[];
}
/** 一条轨上的几块，照先后；叠着的后放的在上面。`reach[n]` 是前 n+1 块里最晚到哪。 */
export interface Row { blocks: readonly Block[]; reach: Float64Array }
export interface Score {
  readonly length: number;
  /** 单条录音：只有一条轨，没有拍子。 */
  readonly alone: boolean;
  readonly grid: Grid;
  readonly lanes: readonly Lane[];
  readonly rows: readonly Row[];
  waves(block: Block): readonly Wave[];
}

/** 速度匀着变的一程，波形切成这么多小段当直线画。 */
const BEND = 16;

export function rowOf(blocks: readonly Block[]): Row {
  const reach = new Float64Array(blocks.length);
  let far = -Infinity;
  blocks.forEach((block, n) => {
    far = Math.max(far, block.to);
    reach[n] = far;
  });
  return { blocks, reach };
}

/** 一条轨的内容并成块。次序：先放的在前；同时放的照原件。 */
function blocksOf(pieces: readonly MusicPiece[], clips: ReadonlyMap<string, MusicClip>, rank: ReadonlyMap<string, number>, name: string): Block[] {
  const out: (Block & { pieces: MusicPiece[]; seams: number[] })[] = [];
  const last = new Map<string, (typeof out)[number]>();
  for (const piece of pieces) {
    const had = last.get(piece.clip);
    const before = had?.pieces.at(-1);
    if (had && before && before.now[1] === piece.now[0] && before.was[1] === piece.was[0]) {
      had.pieces.push(piece);
      had.seams.push(piece.now[0]);
      had.to = piece.now[1];
      continue;
    }
    const clip = clips.get(piece.clip)!;
    const block = {
      clip: piece.clip, name: clip.name || name, from: piece.now[0], to: piece.now[1], media: clip.media,
      hollow: clip.media === undefined || clip.media.startsWith('unread:') || clip.stretch !== undefined,
      off: clip.level === 0, seams: [], pieces: [piece],
    };
    last.set(piece.clip, block);
    out.push(block);
  }
  return out.sort((a, b) => a.from - b.from || rank.get(a.clip)! - rank.get(b.clip)!);
}

/** `solo`：独听着的轨，只管谁响。 */
export function newScore(code: MusicCode, documents: ReadonlyMap<string, unknown>, plan: MusicPlan, solo: readonly string[] = []): Score {
  const timeline = documents.get('timeline') as MusicTimeline;
  const t = code.index(documents);
  const levels = code.levels(documents, solo);
  const grid = newGrid(code, timeline, plan);
  const rank = new Map(t.clips.map(({ key }, n) => [key, n]));
  const placed = new Map(t.clips.map((clip) => [clip.key, clip]));
  const data = timeline.order.map((key) => ({ key, track: documents.get(`tracks/${key}`) as MusicTrack }));
  const named = new Map(data.flatMap(({ track }) => track.clips.map((clip) => [clip.key, clip] as const)));
  const drawn = new WeakMap<Block, readonly Wave[]>();
  const knots = t.tempo.flatMap(([at, , shape], n) => {
    const next = t.tempo[n + 1];
    return shape === 'line' && next ? Array.from({ length: BEND }, (_, k) => at + ((next[0] - at) * k) / BEND) : [at];
  });

  // 同名的轨编个号，说得出是哪一条。
  const twins = new Map<string, number>();
  for (const { track } of data) twins.set(track.name, (twins.get(track.name) ?? 0) + 1);
  const seen = new Map<string, number>();
  const nameOf = ({ name }: MusicTrack, n: number): string => {
    if (!name) return `第 ${n + 1} 条轨`;
    if (twins.get(name) === 1) return name;
    seen.set(name, (seen.get(name) ?? 0) + 1);
    return `${name} ${seen.get(name)}`;
  };

  return {
    length: plan.length,
    alone: data.length === 1 && !grid.beaten,
    grid,
    lanes: data.map(({ key, track }, n) => ({ key, name: nameOf(track, n), kind: track.kind, level: levels.get(key) ?? 1, gain: track.gain ?? track.level ?? 1, own: track.level ?? 1, muted: track.mute ?? track.muted ?? false, lacks: track.lacks ?? [] })),
    rows: data.map(({ key, track }) => rowOf(blocksOf(plan.lanes.get(key) ?? [], named, rank, track.name))),
    waves(block) {
      const had = drawn.get(block);
      if (had) return had;
      const clip = placed.get(block.clip)!;
      const { media } = code.materialOf(t, clip);
      // 照原速放的，轴上一个单位走几秒跟着速度表变：在速度点上断开。
      const bends = t.unit === 'b' && clip.stretch === undefined ? knots : [];
      const waves = block.pieces.flatMap(({ was, now, pass }) => {
        const cuts = [was[0], ...bends.filter((at) => at > was[0] && at < was[1]), was[1]];
        return cuts.slice(1).map((to, n): Wave => {
          const from = cuts[n]!;
          return { now: [now[0] + from - was[0], now[0] + to - was[0]], on: [media(from, pass), media(to, pass)] };
        });
      });
      drawn.set(block, waves);
      return waves;
    },
  };
}
