// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 一层东西能拨哪几样、颜色那一排有哪几块：只算，不画。画在 props.tsx 和选中条上。 */
import type { ProposalControl } from '@openartifactsai/runtime';
import type { Values } from './desk.ts';
import { linesOf } from './fonts.ts';
import type { Layer } from './pieces.ts';
import { mendable, type Bounds, type Point } from './sight.ts';

const COLORS = [['#4a2410', '深棕'], ['#1d1d1f', '黑'], ['#ffffff', '白'], ['#fff6e6', '米白'], ['#c8372d', '红'], ['#e08a2c', '橙'], ['#2f6d4f', '绿'], ['#2b5fa8', '蓝']] as const;
/** 两种颜色差这么一点，并排放着也看不出来。 */
const ALIKE = 16;
const channels = (color: string): number[] => [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16));
/** 现在的颜色不在里面，就排在最前；和里面哪一块看不出差别，就由它顶那一块。 */
export function swatches(now: string): { value: string; label: string; css: string }[] {
  const mine = channels(now);
  const alike = COLORS.findIndex(([value]) => Math.hypot(...channels(value).map((one, i) => one - mine[i]!)) < ALIKE);
  const all = COLORS.map(([value, label], i) => (i === alike ? { value: now, label: label as string, css: now } : { value: value as string, label: label as string, css: value as string }));
  return alike >= 0 ? all : [{ value: now, label: '现在的', css: now }, ...all].slice(0, 8);
}

/** 能拨的一样：控件、现在在哪、拨到哪就改哪几处。 */
export interface Knob { control: ProposalControl; set(value: unknown): Values }
/** 六种颜色里的一种。`moved`：动过它。 */
export interface Dye { key: string; label: string; css: string; moved: boolean }
/** 摆在一起的几样，组和组之间画一道线。带 `dyes` 的那组上面先排六个色点，`knobs` 是点中的那一种的。 */
export interface Part { id: 'all' | 'light' | 'color' | 'dyes' | 'area'; knobs: Knob[]; dyes?: Dye[] }
const slider = (id: string, label: string, value: number, min: number, max: number, step = 1, ends?: [string, string], set = (to: number): Values => ({ [id]: to })): Knob =>
  ({ control: { id, label, kind: 'slider', min, max, step, value, ...(ends ? { ends } : {}) }, set: (to) => set(to as number) });
const choice = (id: string, label: string, value: string, options: [string, string][], set = (to: string): Values => ({ [id]: to })): Knob =>
  ({ control: { id, label, kind: 'choice', value, options: options.map(([one, words]) => ({ value: one, label: words })) }, set: (to) => set(to as string) });

/** 助手写得出的别的几种调色，各拨自己有的数。曲线、色阶、黑白、反相没有能在这儿拨的，只有强弱。 */
const DIALS: Record<string, [key: string, label: string, ends?: [string, string], far?: number][]> = {
  'brightness/contrast': [['brightness', '明暗'], ['contrast', '对比']],
  'white balance': [['warm', '冷暖', ['冷', '暖']], ['tint', '偏色', ['绿', '洋红']]],
  'hue/saturation': [['hue', '色相', undefined, 180], ['saturation', '浓淡', ['淡', '浓']], ['lightness', '明暗']],
};
/** 整张照片的调色，一组一组。后加的几样是 0 就不写在文档里，拨回 0 交 `null`。 */
const TONE: Record<'light' | 'color', [key: string, label: string, ends?: [string, string], spare?: true][]> = {
  light: [['light', '明暗'], ['contrast', '对比'], ['shadows', '阴影', undefined, true], ['highlights', '高光', undefined, true]],
  color: [['warm', '冷暖', ['冷', '暖']], ['saturation', '浓淡', ['淡', '浓']], ['vibrance', '鲜艳度', ['素', '鲜'], true]],
};
/** 六种颜色；`toward` 是色相往两边转到谁。 */
const DYES = [
  { key: 'reds', label: '红', css: '#e5484d', toward: ['洋红', '黄'] }, { key: 'yellows', label: '黄', css: '#eab308', toward: ['红', '绿'] }, { key: 'greens', label: '绿', css: '#30a46c', toward: ['黄', '青'] },
  { key: 'cyans', label: '青', css: '#12b5cb', toward: ['绿', '蓝'] }, { key: 'blues', label: '蓝', css: '#3b6cf6', toward: ['青', '洋红'] }, { key: 'magentas', label: '洋红', css: '#d6409f', toward: ['蓝', '红'] },
] as const;
/** 色相给人拨这么远，度；存着的更大，就放宽到它那么大。 */
const TURN = 30;
interface Shade { hue: number; saturation: number; lightness: number }
const shadeOf = (layer: Layer, key: string): Shade => ({ hue: 0, saturation: 0, lightness: 0, ...(layer.adjust as unknown as Record<string, Partial<Shade> | undefined> | undefined)?.[key] });
const level = ({ hue, saturation, lightness }: Shade): boolean => hue === 0 && saturation === 0 && lightness === 0;
/** 头一回看这一层，先点中哪种颜色：动过的头一种，都没动过是红。 */
export const dyeOf = (layer: Layer): string => (DYES.find(({ key }) => !level(shadeOf(layer, key))) ?? DYES[0]).key;
/** 一种颜色的三根。文档里三个数总是写在一起，所以拨一根交一整份，另外两个照 `now` 的：键盘接着拨两根，前一根还没算一步。 */
function shades({ key, toward }: (typeof DYES)[number], layer: Layer, now: Layer): Knob[] {
  const was = shadeOf(layer, key);
  const far = Math.max(TURN, Math.abs(was.hue));
  const one = (name: keyof Shade, label: string, ends: [string, string], most = 100): Knob => slider(`adjust.${key}.${name}`, label, was[name], -most, most, 1, ends, (to) => {
    const next = { ...shadeOf(now, key), [name]: to };
    return { [`adjust.${key}`]: level(next) ? null : next };
  });
  return [one('hue', '色相', [...toward], far), one('saturation', '浓淡', ['淡', '浓']), one('lightness', '明暗', ['暗', '亮'])];
}
/** 小图画出来最大多大（`doc.LIMITS`）。 */
export interface Most { readonly drawn: number; readonly drawnSide: number }
/** `size` 还能放大几倍。已经到头的是 1：再拖、再拨也不会缩回去。 */
export const roomOf = ([w, h]: readonly [number, number], { drawn, drawnSide }: Most): number => Math.max(1, Math.min(drawnSide / Math.max(w, h), Math.sqrt(drawn / (w * h))));
/** `size` 放大 `k` 倍是多大；进位进过了头的，抹掉零头。`k` 不超过 {@link roomOf}，出来的模块就收。 */
export function scaledTo(size: readonly [number, number], k: number, { drawn }: Most): [number, number] {
  const [w, h] = size.map((one) => Math.max(1, Math.round(one * k))) as [number, number];
  return w * h > drawn ? [Math.floor(size[0] * k), Math.floor(size[1] * k)] : [w, h];
}
const FREE: Most = { drawn: Infinity, drawnSide: Infinity };
const strength = (layer: Layer, label: string, least = 5): Knob => slider('opacity', label, Math.round((layer.opacity ?? 1) * 100), least, 100, 1, undefined, (to) => ({ opacity: to / 100 }));

/**
 * 这一层能拨的，分好组：Mac 右边和 iPhone 底下照同一份画。拨杆从哪到哪、现在多少都照 `layer`。
 * `dye`：点中的是哪种颜色。`now`：连正试着的也算上的这一层。`most`：小图最大多大，不给就不拦。
 */
export function partsOf(layer: Layer, box: Bounds | null, wide: number, { dye, now = layer, most = FREE }: { dye?: string; now?: Layer; most?: Most } = {}): Part[] {
  const adjust = layer.kind === 'adjust' ? layer.adjust as unknown as Record<string, unknown> & { type: string } : null;
  if (adjust?.type !== 'tone') return [{ id: 'all', knobs: plainKnobs(layer, box, wide, most) }];
  const on = dye ?? dyeOf(layer);
  const some = (id: 'light' | 'color'): Part => ({ id, knobs: TONE[id].map(([key, label, ends, spare]) => slider(`adjust.${key}`, label, (adjust[key] as number | undefined) ?? 0, -100, 100, 1, ends, (to) => ({ [`adjust.${key}`]: spare && to === 0 ? null : to }))) });
  return [
    some('light'), some('color'),
    { id: 'dyes', dyes: DYES.map(({ key, label, css }) => ({ key, label, css, moved: !level(shadeOf(now, key)) })), knobs: shades(DYES.find(({ key }) => key === on)!, layer, now) },
    ...(layer.area ? [{ id: 'area' as const, knobs: [feather(layer)] }] : []),
  ];
}
/** 不分组的一整串。 */
export const knobsOf = (layer: Layer, box: Bounds | null, wide: number): Knob[] => partsOf(layer, box, wide).flatMap(({ knobs }) => knobs);
const feather = ({ area }: Layer, step = 10): Knob => slider('area.feather', '羽化', area?.feather ?? 0, 0, Math.max(200, area?.feather ?? 0), step);

/** `box` 是它现在占着的一块，`wide` 是画有多宽：大小从正中拉，换对齐时字留在原处。 */
function plainKnobs(layer: Layer, box: Bounds | null, wide: number, most: Most): Knob[] {
  const middle: Point = box ? [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] : layer.at ?? [0, 0];
  if (layer.kind === 'text') {
    const { size, weight, color, align, line } = layer.text!;
    return [
      slider('text.size', '大小', size, 12, Math.max(300, size), 1, undefined, (to) => ({ 'text.size': to, at: layer.at!.map((one, i) => Math.round(middle[i]! + ((one - middle[i]!) * to) / size)) })),
      choice('text.weight', '粗细', String(weight), [['300', '细'], ['500', '中'], ['700', '粗']], (to) => ({ 'text.weight': Number(to) })),
      { control: { id: 'text.color', label: '颜色', kind: 'color', value: color, swatches: swatches(color) }, set: (to) => ({ 'text.color': to }) },
      choice('text.align', '对齐', align, [['left', '左'], ['center', '中'], ['right', '右']], (to) => {
        const share = { left: 0, center: 0.5, right: 1 } as Record<string, number>;
        return { 'text.align': to, at: [Math.round(layer.at![0] + (share[to]! - share[align]!) * linesOf(layer.text!).most), layer.at![1]] };
      }),
      slider('text.line', '行距', line, 1, 2.4, 0.05, undefined, (to) => ({ 'text.line': Math.round(to * 100) / 100 })),
    ];
  }
  if (layer.kind === 'picture') {
    const [w, h] = layer.size!;
    const at = layer.at!;
    const now = Math.round((w / wide) * 100);
    return [
      // 占画宽的百分之几。拨回原处还是原来那么大。
      slider('size', '大小', now, Math.min(3, now), Math.max(now, Math.min(120, Math.floor((w * roomOf([w, h], most) * 100) / wide))), 1, undefined, (to) => {
        if (to === now) return { size: [w, h], at: [...at] };
        const size = scaledTo([w, h], (wide * to) / 100 / w, most);
        return { size, at: [Math.round(at[0] + (w - size[0]) / 2), Math.round(at[1] + (h - size[1]) / 2)] };
      }),
      strength(layer, '不透明度'),
      ...(mendable(layer) ? [feather(layer, 1)] : []),
    ];
  }
  if (layer.kind !== 'adjust') return layer.area ? [feather(layer, 1)] : []; // 抠出来的照片：刚抠好是 1
  const adjust = layer.adjust as unknown as Record<string, unknown> & { type: string };
  const dials = DIALS[adjust.type];
  return [
    ...(dials ? dials.map(([key, label, ends, far = 100]) => slider(`adjust.${key}`, label, (adjust[key] as number | undefined) ?? 0, -far, far, 1, ends)) : [strength(layer, '强弱')]),
    ...(layer.area ? [feather(layer)] : []),
  ];
}
