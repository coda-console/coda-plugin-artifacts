// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 「这一层」：选中谁就是谁的几根拨杆，和调整面板是同一套控件。拨着只在画面上换，松手算一步。 */
import { CommentsLayer, TuneControls } from '@openartifactsai/editor-kit/react';
import type { ProposalControl } from '@openartifactsai/runtime';
import { useCallback, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { withValues, type Desk, type Values } from './desk.ts';
import { widthOf } from './fonts.ts';
import type { Layer } from './pieces.ts';
import type { Bounds, Point } from './sight.ts';
import type { Watched } from './watch.ts';

const COLORS = [['#4a2410', '深棕'], ['#1d1d1f', '黑'], ['#ffffff', '白'], ['#fff6e6', '米白'], ['#c8372d', '红'], ['#e08a2c', '橙'], ['#2f6d4f', '绿'], ['#2b5fa8', '蓝']] as const;
/** 现在的颜色不在里面，就排在最前。 */
export function swatches(now: string): { value: string; label: string; css: string }[] {
  const all = COLORS.map(([value, label]) => ({ value: value as string, label: label as string, css: value as string }));
  return all.some(({ value }) => value === now) ? all : [{ value: now, label: '现在的', css: now }, ...all].slice(0, 8);
}

/** 能拨的一样：控件、现在在哪、拨到哪就改哪几处。 */
interface Knob { control: ProposalControl; set(value: unknown): Values }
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
        return { 'text.align': to, at: [Math.round(layer.at![0] + (share[to]! - share[align]!) * widthOf(layer.text!)), layer.at![1]] };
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
      strength(layer, '透明度'),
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

const TIGHT = `.cds-tune-block-scroll{gap:7px;overflow:visible;padding:2px 14px 10px}.cds-tune-block{flex:none}
.cds-tune-field:not(:has(.cds-tune-swatches)){display:grid;grid-template-columns:76px minmax(0,1fr);align-items:center;column-gap:6px;min-height:28px}
.cds-tune-field:not(:has(.cds-tune-swatches)){position:relative}.cds-tune-field:not(:has(.cds-tune-swatches))>legend.cds-tune-label{position:absolute;inset:0 auto 0 0;width:auto;margin:0;display:flex;align-items:center}
.cds-tune-field>.cds-tune-label{white-space:nowrap}.cds-tune-segments{grid-column:2}.cds-tune-idle{padding-left:82px}
.im-p-head{display:flex;align-items:baseline;gap:6px;min-width:0;font-weight:600}.im-p-head small{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:400;font-size:var(--cds-font-size-caption);color:var(--cds-text-muted)}
.im-p-none{margin:0;color:var(--cds-text-muted)}
.im-p-go{align-self:flex-start;min-height:30px;padding:0 12px;border:0;border-radius:8px;background:var(--cds-fill-control);color:inherit;font:inherit;font-weight:500;cursor:pointer}.im-p-go:focus-visible{outline:2px solid var(--cds-fill-accent);outline-offset:1px}
[data-ios] .im-p-go{min-height:44px;font-size:15px}[data-ios] .cds-tune-block-scroll{padding:4px 16px 12px;gap:6px}`;

export interface PropsHost {
  desk: Desk;
  frames: Watched<{ n: number }>;
  /** 和图层列表摆在一起（上面有列表，自己写标题）。 */
  below(): boolean;
  /** 给照片调颜色。 */
  tone(): void;
  /** 手按着一根拨杆：外框让开。 */
  pressing(on: boolean): void;
}

/** 画进 `host`，回答收掉它的函数。 */
export function mountProps(host: HTMLElement, props: PropsHost): () => void {
  const root = createRoot(host);
  root.render(<CommentsLayer mark="data-props-layer" onEscape={() => {
    if (!props.desk.hand.get().picked) return false;
    props.desk.hold({});
    return true;
  }}><Props {...props} /></CommentsLayer>);
  return () => queueMicrotask(() => root.unmount());
}

function Props({ desk, frames, below, tone, pressing }: PropsHost): ReactNode {
  useSyncExternalStore(frames.subscribe, frames.get);
  const { picked } = desk.hand.get();
  const base = desk.mayEdit() && picked ? desk.still(picked.id) : null;
  const trial = desk.trial();
  // 得一直是同一个：换了，按着的那根拨杆就当是松手。
  const onHold = useCallback((on: boolean) => {
    if (on === holding) return;
    if (on) desk.settle();
    holding = on;
    pressing(on);
    if (!on) desk.land();
  }, [desk, pressing]);
  if (!base) return below() ? null : <Frame desk={desk}><p className="im-p-none">先在画面上点一样东西，或在「图层」里选一层。</p></Frame>;
  const title = <div className="im-p-head">{below() ? '这一层' : null}<small>{base.name}</small></div>;
  if (base.kind === 'photo') return <Frame desk={desk}>{title}<p className="im-p-none">照片本身不动。要改颜色，在它上面加一层，随时删得掉。</p><button type="button" className="im-p-go" data-id="tone" onClick={tone}>调颜色</button></Frame>;

  const all = (layer: Layer): Knob[] => knobsOf(layer, desk.sight.box(desk.layers.docs(), base.id), desk.paper()!.w);
  const knobs = all(trial?.id === base.id ? withValues(base, trial.set) : base);
  const single = base.kind === 'text' && !base.text!.t.includes('\n');
  const off = (id: string): boolean => single && (id === 'text.align' || id === 'text.line');
  const knob = (id: string): Knob | undefined => all(desk.still(base.id) ?? base).find(({ control }) => control.id === id);
  return (
    <Frame desk={desk}>
      {title}
      <TuneControls
        key={base.id}
        controls={knobs.map(({ control }) => control)}
        inputs={Object.fromEntries(knobs.map(({ control }) => [control.id, control.value]))}
        isEnabled={(id) => !off(id)}
        idle={(id) => (single && id === 'text.line' ? '有两行字才用得上' : null)}
        onInput={(id, value) => {
          const one = knob(id);
          if (!one) return;
          const held = desk.trial()?.held ?? holding;
          if (one.control.kind === 'slider') {
            if (!desk.attempt(base.id, one.set(value), held)) desk.say('再大就排不下了');
          } else if (value !== one.control.value) void desk.act({ do: 'set', layer: base.id, set: one.set(value) });
        }}
        onHold={onHold}
        onPeek={(values) => {
          const [first] = Object.entries(values ?? {});
          const one = first && knob(first[0]);
          desk.peek(base.id, one ? one.set(first[1]) : null);
        }}
      />
    </Frame>
  );
}
/** 手按着一根拨杆。只有一只手在拨，不用跟着组件走。 */
let holding = false;

function Frame({ desk, children }: { desk: Desk; children: ReactNode }): ReactNode {
  return (
    <section
      className="cds-tune-block" data-tune-panel="" data-ios={desk.touch ? '' : undefined} aria-label="这一层"
      onKeyDown={(event) => {
        if (event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return;
        event.preventDefault();
        if (event.shiftKey) desk.redo();
        else desk.undo();
      }}
    >
      <style>{TIGHT}</style>
      <div className="cds-tune-block-scroll">{children}</div>
    </section>
  );
}
