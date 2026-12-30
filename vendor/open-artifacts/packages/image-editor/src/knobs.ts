// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 一层东西能拨哪几样、颜色那一排有哪几块：只算，不画。画在 props.tsx 和选中条上。 */
import type { ProposalControl } from '@openartifactsai/runtime';
import type { Values } from './desk.ts';
import { linesOf } from './fonts.ts';
import type { Layer } from './pieces.ts';
import type { Bounds, Point } from './sight.ts';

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
const slider = (id: string, label: string, value: number, min: number, max: number, step = 1, ends?: [string, string], set = (to: number): Values => ({ [id]: to })): Knob =>
  ({ control: { id, label, kind: 'slider', min, max, step, value, ...(ends ? { ends } : {}) }, set: (to) => set(to as number) });
const choice = (id: string, label: string, value: string, options: [string, string][], set = (to: string): Values => ({ [id]: to })): Knob =>
  ({ control: { id, label, kind: 'choice', value, options: options.map(([one, words]) => ({ value: one, label: words })) }, set: (to) => set(to as string) });

/** 调色的几种各拨自己有的数。曲线、色阶、黑白、反相没有能在这儿拨的，只有强弱。 */
const DIALS: Record<string, [key: string, label: string, ends?: [string, string], far?: number][]> = {
  tone: [['light', '明暗'], ['contrast', '对比'], ['warm', '冷暖', ['冷', '暖']], ['saturation', '浓淡', ['淡', '浓']]],
  'brightness/contrast': [['brightness', '明暗'], ['contrast', '对比']],
  'white balance': [['warm', '冷暖', ['冷', '暖']], ['tint', '偏色', ['绿', '洋红']]],
  'hue/saturation': [['hue', '色相', undefined, 180], ['saturation', '浓淡', ['淡', '浓']], ['lightness', '明暗']],
};
const strength = (layer: Layer, label: string, least = 5): Knob => slider('opacity', label, Math.round((layer.opacity ?? 1) * 100), least, 100, 1, undefined, (to) => ({ opacity: to / 100 }));

/** `box` 是它现在占着的一块，`wide` 是画有多宽：大小从正中拉，换对齐时字留在原处。 */
export function knobsOf(layer: Layer, box: Bounds | null, wide: number): Knob[] {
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
      slider('size', '大小', now, Math.min(3, now), Math.max(120, now), 1, undefined, (to) => {
        if (to === now) return { size: [w, h], at: [...at] };
        const size = [Math.max(1, Math.round((wide * to) / 100)), Math.max(1, Math.round((wide * to * h) / 100 / w))] as [number, number];
        return { size, at: [Math.round(at[0] + (w - size[0]) / 2), Math.round(at[1] + (h - size[1]) / 2)] };
      }),
      strength(layer, '不透明度'),
    ];
  }
  if (layer.kind !== 'adjust') return [];
  const adjust = layer.adjust as unknown as Record<string, unknown> & { type: string };
  const dials = DIALS[adjust.type];
  const feather = layer.area?.feather ?? 0;
  return [
    ...(dials ? dials.map(([key, label, ends, far = 100]) => slider(`adjust.${key}`, label, (adjust[key] as number | undefined) ?? 0, -far, far, 1, ends)) : [strength(layer, '强弱')]),
    ...(layer.area ? [slider('area.feather', '羽化', feather, 0, Math.max(200, feather), 10)] : []),
  ];
}
