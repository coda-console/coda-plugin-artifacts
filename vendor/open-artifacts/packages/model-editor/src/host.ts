// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 宿主给三维的那一样能力（`parts`）：零件表、原件的字节、three、认件和写角度时刻的那几个函数（模块和后台画图用的同一份，`plugin/lib/three-d/`）。
 * 都由宿主载好交进来，不打进这个包；这里不另写一份规则。
 */
import type { Insets, Turn } from './eye.ts';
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
    /** 这几段数（x y z 连着排）合起来的外框中心和半径。 */
    extent(arrays: readonly ArrayLike<number>[]): { center: number[]; radius: number };
    /** 从 `yaw`、`pitch` 看过去，把这些点全放进 `w`×`h` 的画面、四边各留 `insets`：对着哪、离多远。 */
    fit(arrays: readonly ArrayLike<number>[], how: { yaw: number; pitch: number; w: number; h: number; insets: Insets; big: number }): Turn;
    /** 凑近一件：在刚好放进它的那一眼上再退开一点。 */
    closer(turn: Turn, big: number): Turn;
    /** 近处、远处切在哪。 */
    planes(dist: number, big: number): [near: number, far: number];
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
