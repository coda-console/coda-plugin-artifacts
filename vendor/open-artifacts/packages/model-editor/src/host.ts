// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 宿主给三维的那一样能力（`parts`）：零件表、原件的字节、three、认件和写角度时刻的那几个函数（模块和后台画图用的同一份，`plugin/lib/three-d/`）。
 * 都由宿主载好交进来，不打进这个包；这里不另写一份规则。
 */
import type { Libs } from './three.ts';

export interface PartData { name: string; up: number | null; at: number; nodes: number[]; box: { center: [number, number, number]; size: [number, number, number] }; tris: number; bone: boolean; count: number; lacks: string[] }
export interface ModelData { src: string; by: string; name: string; clips: { name: string; long: number }[]; tris: number; lacks: string[]; parts: number; over?: boolean; moreClips?: number }
/** 文档路径 → 数据：`model` 一份，每件一份 `parts/<节点号>`。 */
export type Table = ReadonlyMap<string, PartData | ModelData>;

/** `plugin/lib/three-d/` 的三个文件，原样。 */
export interface ModelCode {
  glb: { readGlb(bytes: Uint8Array): { json: unknown; bin: unknown } | { problem: string } };
  parts: {
    tableOf(json: unknown, about: { src: string }): Table;
    partOfNode(table: Table, node: number): string | null;
    labelsOf(table: Table): Map<string, { label: string; path: string }>;
    matchParts(before: Table, after: Table): Map<string, { to: string | null; sure?: boolean }>;
  };
  view: {
    FOV: number;
    LIGHT: { dir: readonly number[]; color: readonly number[]; sky: readonly number[]; ground: readonly number[] };
    OPEN: { yaw: number; pitch: number };
    VIEWS: readonly { words: readonly string[]; yaw: number; pitch: number }[];
    directionOf(yaw: number, pitch: number): number[];
    clipKey(clips: ModelData['clips'], index: number): string;
    clipIndex(clips: ModelData['clips'], key: string): number;
    roundTime(time: number): number;
    writePoint(point: readonly number[]): string;
    readPoint(inner: string): [number, number, number] | null;
  };
}

export interface PartsCapability {
  /** 零件表读到了没有。 */
  ready(): boolean;
  /** 没变就是同一个对象。 */
  table(): Table;
  /** 手上这张表是第几版；说不出是 `null`。 */
  version(): number | null;
  /** 表换了、读到了：外面换了文件也从这里说。 */
  onChange(listener: () => void): () => void;
  /** 原件的字节。`progress` 到一点说一次，不知道多大时 `total` 是 0。取不到的抛一句给人看的话。 */
  matter(src: string, options: { signal: AbortSignal; progress(got: number, total: number): void }): Promise<ArrayBuffer>;
  /** three 0.188.0 和几个载入器：头一回要的时候才取，取过就是同一份。 */
  libs(): Promise<Libs>;
  code: ModelCode;
}

declare module '@openartifactsai/runtime' {
  interface CapabilityMap { parts: PartsCapability }
}

export const MODEL = 'model';
export const modelOf = (table: Table): ModelData => table.get(MODEL) as ModelData;
