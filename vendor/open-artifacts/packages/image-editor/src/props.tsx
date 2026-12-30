// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 「这一层」：选中谁就是谁的几根拨杆，和调整面板是同一套控件。拨着只在画面上换，松手算一步。 */
import { CommentsLayer, TuneControls } from '@openartifactsai/editor-kit/react';
import { useCallback, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { withValues, type Desk } from './desk.ts';
import { knobsOf, type Knob } from './knobs.ts';
import type { Layer } from './pieces.ts';
import type { Watched } from './watch.ts';

/** 标签那一列放得下最长的「不透明度 100」。 */
const NAMES = 88;
const TIGHT = `.cds-tune-block-scroll{gap:7px;overflow:visible;padding:2px 14px 10px}.cds-tune-block{flex:none}
.cds-tune-field:not(:has(.cds-tune-swatches)){display:grid;grid-template-columns:${NAMES}px minmax(0,1fr);align-items:center;column-gap:6px;min-height:28px}
.cds-tune-field:not(:has(.cds-tune-swatches)){position:relative}.cds-tune-field:not(:has(.cds-tune-swatches))>legend.cds-tune-label{position:absolute;inset:0 auto 0 0;width:auto;margin:0;display:flex;align-items:center}
.cds-tune-field>.cds-tune-label{white-space:nowrap}.cds-tune-segments,.cds-tune-ends{grid-column:2}.cds-tune-idle{padding-left:${NAMES + 6}px}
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

  const all = (layer: Layer): Knob[] => knobsOf(layer, desk.sight.boxOnPaper(desk.layers.docs(), base.id), desk.plane()!.w);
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
