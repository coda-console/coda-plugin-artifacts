// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 「这一件」里的数，和填进去的数怎么变成一个动作。给人看的都是眼前的：左右、前后是它转、缩绕着的那个中心现在在哪（手柄也摆在那里），「高」是它最低的那一点离地多高（地是模型坐标里高 0 的那一面，填 0 就落在上面），
 * 转动、大小是和原件比一共转了多少、大了多少，
 * 上面几层转过、缩过的也算。填一个数就是让眼前变成那个数，换算成记在件上的由 `dragged` 做。不碰画面，单测直接跑。
 */
import type { ModelEdits, ModelLook } from '@openartifactsai/runtime';
import { MODEL, type ModelCode, type PartData, type Table } from './host.ts';

type Edit = ModelCode['edit'];
type Three<T> = [T, T, T];
/** 几件不一样的是 `null`。 */
export interface Numbers { place: Three<number | null>; spin: Three<number | null>; size: number | null }
export type Typed = { place: Three<number | null> } | { spin: Three<number | null> } | { size: number };
/** 表里算不出、要从画面上量的。 */
export interface Seen {
  /** 这一件此刻最低的那一点有多高；没有可量的是 `null`。 */
  low(part: string): number | null;
  /** 这一件此刻的中心（`world.ts` 的 `center`）。 */
  center(part: string): readonly number[];
  /** 各件上面此刻多出来的那一下，把画面上挪的换算到上一层的坐标里；没给的照改动算。 */
  above?: Readonly<Record<string, readonly number[]>>;
}

/* ---- 打进来的字 ---- */

/** 全角的数字、句点、减号，和它们的半角。 */
const HALF: Readonly<Record<string, string>> = { ...Object.fromEntries([...'０１２３４５６７８９'].map((one, n) => [one, String(n)])), '．': '.', '。': '.', '－': '-', '−': '-' };
/** 格子里打的字是多少：整串是一个数才算，后面可以跟这一格自己的单位；不是的没有数，不猜。 */
export function numberIn(text: string, unit: string): number | null {
  const said = [...text.trim()].map((one) => HALF[one] ?? one).join('');
  const bare = said.endsWith(unit) ? said.slice(0, -unit.length).trimEnd() : said;
  return /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(bare) && Number.isFinite(Number(bare)) ? Number(bare) : null;
}

/* ---- 转：R = Ry·Rx·Rz，度 ---- */

type Quat = [x: number, y: number, z: number, w: number];
const half = (degrees: number): [number, number] => [Math.sin((degrees * Math.PI) / 360), Math.cos((degrees * Math.PI) / 360)];
const times = ([ax, ay, az, aw]: Quat, [bx, by, bz, bw]: Quat): Quat => [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
const back = ([x, y, z, w]: Quat): Quat => [-x, -y, -z, w];
function turnOf([x, y, z]: readonly number[]): Quat {
  const [[sx, cx], [sy, cy], [sz, cz]] = [half(x!), half(y!), half(z!)];
  return times(times([0, sy, 0, cy], [sx, 0, 0, cx]), [0, 0, sz, cz]);
}
function degreesOf([x, y, z, w]: Quat): Three<number> {
  const up = Math.max(-1, Math.min(1, 2 * (x * w - y * z)));
  const locked = Math.abs(up) > 0.9999999;
  const out = [Math.asin(up), locked ? Math.atan2(2 * (y * w - x * z), 1 - 2 * (y * y + z * z)) : Math.atan2(2 * (x * z + y * w), 1 - 2 * (x * x + y * y)), locked ? 0 : Math.atan2(2 * (x * y + z * w), 1 - 2 * (x * x + z * z))];
  return out.map((v) => Math.round(((v * 180) / Math.PI) * 1e6) / 1e6 + 0) as Three<number>;
}

/* ---- 树 ---- */

const upOf = (table: Table, part: string): string | null => {
  if (part === MODEL) return null;
  const { up } = table.get(part) as PartData;
  return up === null ? MODEL : `parts/${up}`;
};
/** 从它往上一路到整个模型，连它自己。 */
function line(table: Table, part: string): string[] {
  const out = [];
  for (let at: string | null = part; at !== null; at = upOf(table, at)) out.push(at);
  return out;
}
/** 几件里最上面的那些：上一层也选着的不算。 */
export const topmost = (table: Table, parts: readonly string[]): string[] => parts.filter((part) => !line(table, part).slice(1).some((one) => parts.includes(one)));
/** 这几件连底下的，自己有料的那些。 */
export function dyeable(table: Table, parts: readonly string[]): string[] {
  const all = new Set(parts);
  return [...table.keys()].filter((part) => (table.get(part)!.looks?.length ?? 0) > 0 && line(table, part).some((one) => all.has(one)));
}

/* ---- 数 ---- */

const turned = (raw: Table, part: string): Quat => line(raw, part).reduce<Quat>((sum, one) => times(turnOf(raw.get(one)!.rotate ?? [0, 0, 0]), sum), [0, 0, 0, 1]);
const grown = (raw: Table, part: string): number => line(raw, part).reduce((sum, one) => sum * (raw.get(one)!.scale ?? 1), 1);
const same = (values: readonly number[], slack: number): number | null => (values.every((v) => Math.abs(v - values[0]!) <= slack) ? values[0]! : null);

/** 这一件的「位置」三个数。 */
function placeOf(part: string, seen: Seen): Three<number> {
  const [x, y, z] = seen.center(part) as Three<number>;
  return [x, seen.low(part) ?? y, z];
}
const sizesOf = (raw: Table, list: readonly string[]): number | null => same(list.map((part) => grown(raw, part)), 1e-5);
/** 几件和原件比大了多少；不一样的是 `null`。 */
export const sizeAt = (raw: Table, parts: readonly string[]): number | null => sizesOf(raw, topmost(raw, parts));
/** `raw`：认的加上改的。 */
export function numbersOf(edit: Edit, raw: Table, parts: readonly string[], seen: Seen): Numbers {
  const list = topmost(raw, parts);
  const size = edit.sizeOf(raw.get(MODEL) as never);
  const places = list.map((part) => placeOf(part, seen));
  const spins = list.map((part) => degreesOf(turned(raw, part)));
  const three = (of: (k: 0 | 1 | 2) => number | null): Three<number | null> => [of(0), of(1), of(2)];
  return {
    // 记下的数归过步长：各自落到地上的几件，高差不到一步的算一样。
    place: three((k) => same(places.map((one) => one[k]), size * (k === 1 ? 2e-5 : 1e-6))),
    spin: three((k) => same(spins.map((one) => one[k]), 1e-3)),
    size: sizesOf(raw, list),
  };
}
/** 填了一个数：各件自己变成那个数。回答各件该记的；单挪不了的不在里头。 */
export function typed(edit: Edit, raw: Table, parts: readonly string[], to: Typed, seen: Seen): Record<string, ModelEdits> {
  return Object.assign({}, ...topmost(raw, parts).map((part) => {
    const above = seen.above ? { above: seen.above as never } : {};
    const pivot = [...seen.center(part)];
    if ('size' in to) return edit.dragged(raw, [part], { scale: to.size / grown(raw, part), pivot, ...above });
    if ('place' in to) {
      const now = placeOf(part, seen);
      return edit.dragged(raw, [part], { move: to.place.map((v, k) => (v === null ? 0 : v - now[k]!)), ...above });
    }
    const was = turned(raw, part);
    const want = degreesOf(was).map((v, k) => to.spin[k] ?? v);
    // 「转动」只数改动转了多少，上一层正播着的不在里头：照上一层自己的轴转，眼前歪着多少都落在填的那个数上。
    const own = turnOf(raw.get(part)!.rotate ?? [0, 0, 0]);
    const up = times(was, back(own));
    return edit.dragged(raw, [part], { rotate: degreesOf(times(times(back(up), turnOf(want)), back(own))), inside: true, pivot, ...above });
  })) as Record<string, ModelEdits>;
}

/* ---- 料 ---- */

/** 正看着的是哪几种料：正好一件有料的，一种一种挑；几件的全算。 */
export type Dyes = readonly { part: string; slot: number; look: ModelLook; first: ModelLook }[];
export function dyesOf(facts: Table, now: Table, parts: readonly string[], slot: number): { all: Dyes; on: Dyes } {
  const list = dyeable(facts, parts);
  const all = list.flatMap((part) => facts.get(part)!.looks!.map((first, k) => ({ part, slot: k, first, look: now.get(part)?.looks?.[k] ?? first })));
  return { all, on: list.length === 1 ? all.filter((one) => one.slot === Math.min(slot, all.length - 1)) : all };
}
export interface Look { color: string | null; rough: number | null; metal: number | null; /** 花纹开着没有；没有花纹可关的没有这一项。 */ pattern?: boolean; /** 一种都换不了色时，为什么。 */ fixed: string | null }
export function lookOf(edit: Edit, on: Dyes): Look | null {
  if (on.length === 0) return null;
  const open = on.filter(({ first }) => edit.fixedOf(first) === null);
  const list = open.length > 0 ? open : on;
  const one = <K extends 'color' | 'rough' | 'metal'>(key: K): ModelLook[K] | null => (list.every(({ look }) => look[key] === list[0]!.look[key]) ? list[0]!.look[key] : null);
  const patterned = open.filter(({ first }) => first.pic && !first.keep);
  return { color: one('color'), rough: one('rough'), metal: one('metal'), fixed: open.length > 0 ? null : edit.fixedOf(on[0]!.first), ...(patterned.length > 0 ? { pattern: patterned.every(({ look }) => Boolean(look.pic)) } : {}) };
}
/** 换一样质感 → 各件该记的。换不了的那几种跳过。 */
export function dyed(edit: Edit, on: Dyes, paint: { color?: string; rough?: number; metal?: number; plain?: boolean }): Record<string, ModelEdits> {
  const out: Record<string, ModelEdits> = {};
  for (const { part, slot, first } of on) {
    if (edit.fixedOf(first) !== null || ('plain' in paint && (!first.pic || first.keep))) continue;
    (out[part] ??= { paint: {} }).paint![slot] = paint;
  }
  return out;
}
