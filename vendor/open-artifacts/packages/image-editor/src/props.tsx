// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 「这一层」：选中谁就是谁的几根拨杆，和调整面板是同一套控件。拨着只在画面上换，松手算一步。 */
import { CommentsLayer, TuneControls } from '@openartifactsai/editor-kit/react';
import type { ProposalInputs } from '@openartifactsai/runtime';
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { withValues, type Desk } from './desk.ts';
import { createDials, createFingers, escaped, type Fingers } from './dials.ts';
import { dyeOf, partsOf, type Dye, type Knob, type Part } from './knobs.ts';
import type { Layer } from './pieces.ts';
import { tied } from './sight.ts';
import type { Watched } from './watch.ts';

/** 标签那一列放得下最长的「不透明度 100」。 */
const NAMES = 88;
const TIGHT = `.cds-tune-block-scroll{gap:7px;overflow:visible;padding:2px 14px 10px}.cds-tune-block{flex:none}
.cds-tune-field:not(:has(.cds-tune-swatches)){display:grid;grid-template-columns:${NAMES}px minmax(0,1fr);align-items:center;column-gap:6px;min-height:28px}
.cds-tune-field:not(:has(.cds-tune-swatches)){position:relative}.cds-tune-field:not(:has(.cds-tune-swatches))>legend.cds-tune-label{position:absolute;inset:0 auto 0 0;width:auto;margin:0;display:flex;align-items:center}
.cds-tune-field>.cds-tune-label{white-space:nowrap}.cds-tune-segments{grid-column:2}.cds-tune-idle{padding-left:${NAMES + 6}px}
.im-p-head{display:flex;align-items:baseline;gap:6px;min-width:0;font-weight:600}.im-p-head small{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:400;font-size:var(--cds-font-size-caption);color:var(--cds-text-muted)}
.cds-tune-field:not(:has(.cds-tune-swatches)):has(>.cds-tune-ends){grid-template:"name track" auto ". ends" auto/${NAMES}px minmax(0,1fr);row-gap:0;align-items:center}.cds-tune-field:has(>.cds-tune-ends)>.cds-tune-head{grid-area:name}.cds-tune-field:has(>.cds-tune-ends)>.cds-tune-slider{grid-area:track}
.cds-tune-field>.cds-tune-ends{grid-area:ends;display:flex;width:100%;justify-content:space-between;margin:-5px 0 1px;pointer-events:none}.cds-tune-field>.cds-tune-ends>:first-child::after{content:none}
.im-p-part{display:flex;flex-direction:column;gap:7px;margin-top:3px;padding-top:9px;border-top:.5px solid var(--cds-border-muted,rgba(127,127,127,.26))}
.im-p-dyes{display:flex;align-items:center;justify-content:space-between;gap:4px;min-height:28px}.im-p-dye{position:relative;display:flex;align-items:center;justify-content:center;flex:1 1 0;max-width:40px;height:28px;padding:0;border:0;border-radius:8px;background:none;cursor:pointer}
.im-p-dye i{width:18px;height:18px;border-radius:50%;box-shadow:inset 0 0 0 .5px rgba(0,0,0,.25)}.im-p-dye[aria-checked=true] i{box-shadow:0 0 0 2px var(--cds-surface-raised,Canvas),0 0 0 4px var(--cds-fill-accent)}
.im-p-dye[data-moved]::after{content:'';position:absolute;bottom:-3px;width:4px;height:4px;border-radius:50%;background:var(--cds-text-muted)}.im-p-dye:focus-visible{outline:2px solid var(--cds-fill-accent);outline-offset:-1px}
[data-ios] .im-p-part{gap:6px}[data-ios] .im-p-dye{height:44px;max-width:52px}[data-ios] .im-p-dye i{width:26px;height:26px}[data-ios] .im-p-dye[data-moved]::after{bottom:1px}
.im-p-top{display:flex;align-items:center;gap:8px;min-height:24px}.im-p-top>.im-p-head{flex:1}
.im-p-flip{flex:none;min-height:24px;padding:0 9px;border:0;border-radius:7px;background:var(--cds-fill-control);color:inherit;font:inherit;font-weight:500;cursor:pointer}.im-p-flip[aria-pressed=true]{background:var(--cds-fill-accent);color:var(--cds-on-accent)}.im-p-flip:focus-visible{outline:2px solid var(--cds-fill-accent);outline-offset:1px}
[data-ios] .im-p-flip{min-height:34px;padding:0 13px;font-size:15px}.im-p-row{display:flex;gap:6px;flex-wrap:wrap}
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
  /** 抠过的照片露全。 */
  whole(): void;
  /** 正改着这一层的圈的，手上那一圈反着没有、把它反过来；没改着是 `null`。 */
  mending(layer: string): { on: boolean; flip(): void } | null;
  /** 手按着一根拨杆：外框让开。 */
  pressing(on: boolean): void;
}

/** 画进 `host`，回答收掉它的函数。 */
export function mountProps(host: HTMLElement, props: PropsHost): () => void {
  const root = createRoot(host);
  root.render(<CommentsLayer mark="data-props-layer" onEscape={() => escaped(props.desk)}><Props {...props} /></CommentsLayer>);
  return () => queueMicrotask(() => root.unmount());
}

function Props({ desk, frames, below, tone, whole, mending, pressing }: PropsHost): ReactNode {
  useSyncExternalStore(frames.subscribe, frames.get);
  const [fingers] = useState(() => createFingers(desk, pressing));
  const { picked } = desk.hand.get();
  const base = desk.mayEdit() && picked ? desk.still(picked.id) : null;
  if (!base) return below() ? null : <Frame desk={desk} fingers={fingers}><p className="im-p-none">先在画面上点一样东西，或在「图层」里选一层。</p></Frame>;
  const title = <div className="im-p-head">{below() ? '这一层' : null}<small>{base.name}</small></div>;
  if (base.kind === 'photo') {
    const flat = desk.paper()?.kind === 'jpeg';
    return (
      <Frame desk={desk} fingers={fingers}>
        {title}
        <p className="im-p-none">{!base.area ? '照片本身不动。要改颜色，在它上面加一层，随时删得掉。' : flat ? '抠过了，外面是白的。要透明就另存成 PNG。' : '抠过了，外面是透明的。'}</p>
        <div className="im-p-row">
          {base.area ? <button type="button" className="im-p-go" data-id="whole" onClick={whole}>回到整张</button> : null}
          <button type="button" className="im-p-go" data-id="tone" onClick={tone}>调颜色</button>
        </div>
        {base.area ? <Parts key={base.id} desk={desk} base={base} pressing={fingers.pressing} /> : null}
      </Frame>
    );
  }
  const area = tied(base); // 换的背景反过来就把主体盖住了，不给
  const mend = area ? mending(base.id) : null;
  const on = mend?.on ?? area?.invert ?? false;
  const flip = mend?.flip ?? ((): void => void desk.act({ do: 'set', layer: base.id, set: { 'area.invert': !on } }));
  const top = area ? <div className="im-p-top">{title}<button type="button" className="im-p-flip" data-id="flip" aria-pressed={on} onClick={flip}>反过来</button></div> : title;
  return <Frame desk={desk} fingers={fingers}>{top}<Parts key={base.id} desk={desk} base={base} pressing={fingers.pressing} /></Frame>;
}

/** 一层的几组拨杆，照 {@link partsOf} 的单子画。 */
function Parts({ desk, base, pressing }: { desk: Desk; base: Layer; pressing(on: boolean): void }): ReactNode {
  const { id } = base;
  const [dye, setDye] = useState(() => dyeOf(base));
  const tried = (layer: Layer): Layer => {
    const trial = desk.trial();
    return trial?.id === id ? withValues(layer, trial.set) : layer;
  };
  // 从哪到哪照没在试的，停在多少照试着的：拨着的时候两头不动。
  const all = (layer: Layer, now?: Layer): Part[] => partsOf(layer, desk.sight.boxOnPaper(desk.layers.docs(), id), desk.plane()!.w, { dye, most: desk.layers.code.doc.LIMITS, ...(now ? { now } : {}) });
  const now = tried(base);
  const values = Object.fromEntries(all(now).flatMap(({ knobs }) => knobs).map(({ control }) => [control.id, control.value]));
  const knob = (one: string): Knob | undefined => {
    const layer = desk.still(id) ?? base;
    return all(layer, tried(layer)).flatMap(({ knobs }) => knobs).find(({ control }) => control.id === one);
  };
  const single = base.kind === 'text' && !base.text!.t.includes('\n');
  const pick = (key: string): void => {
    desk.settle(); // 另一只手正拨着的、键盘刚拨的，是上一种颜色的
    setDye(key);
  };
  return all(base, now).map(({ id: part, knobs, dyes }) => {
    const group = <Group key={dyes ? dye : part} {...{ desk, id, knobs, values, knob, single, pressing }} />;
    if (part === 'all') return group;
    return (
      <div key={part} className="im-p-part" data-part={part}>
        {dyes ? <Dyes dyes={dyes} on={dye} pick={pick} /> : null}
        {group}
      </div>
    );
  });
}

interface GroupProps {
  desk: Desk;
  id: string;
  knobs: Knob[];
  values: ProposalInputs;
  /** 此刻的那一根。 */
  knob(id: string): Knob | undefined;
  /** 只有一行字。 */
  single: boolean;
  pressing(on: boolean): void;
}
function Group({ desk, id, knobs, values, knob, single, pressing }: GroupProps): ReactNode {
  const [dials] = useState(() => createDials({ desk, id, pressing }));
  return (
    <TuneControls
      controls={knobs.map(({ control }) => control)}
      inputs={Object.fromEntries(knobs.map(({ control }) => [control.id, values[control.id]!]))}
      isEnabled={(one) => !(single && (one === 'text.align' || one === 'text.line'))}
      idle={(one) => (single && one === 'text.line' ? '有两行字才用得上' : null)}
      onInput={(one, value) => {
        const found = knob(one);
        if (found) dials.input(found, value);
      }}
      onHold={dials.hold}
      onPeek={(peeked) => {
        const [first] = Object.entries(peeked ?? {});
        const found = first && knob(first[0]);
        desk.peek(id, found ? found.set(first[1]) : null);
      }}
    />
  );
}

/** 六个色点：点一个，底下三根换成它的；方向键换。 */
function Dyes({ dyes, on, pick }: { dyes: Dye[]; on: string; pick(key: string): void }): ReactNode {
  return (
    <div
      className="im-p-dyes" role="radiogroup" aria-label="按颜色"
      onKeyDown={(event) => {
        const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
        if (by === undefined || event.metaKey || event.ctrlKey || event.altKey) return;
        event.preventDefault();
        const { key } = dyes[(dyes.findIndex((one) => one.key === on) + by + dyes.length) % dyes.length]!;
        pick(key);
        event.currentTarget.querySelector<HTMLElement>(`[data-dye="${key}"]`)?.focus();
      }}
    >
      {dyes.map(({ key, label, css, moved }) => (
        <button
          key={key} type="button" className="im-p-dye" role="radio" data-dye={key} data-moved={moved ? '' : undefined}
          aria-checked={key === on} tabIndex={key === on ? 0 : -1} aria-label={moved ? `${label}，动过` : label} title={label} onClick={() => pick(key)}
        >
          <i style={{ background: css }} />
        </button>
      ))}
    </div>
  );
}

function Frame({ desk, fingers, children }: { desk: Desk; fingers: Fingers; children: ReactNode }): ReactNode {
  return (
    <section
      className="cds-tune-block" data-tune-panel="" data-ios={desk.touch ? '' : undefined} aria-label="这一层"
      onPointerDownCapture={fingers.seen} onPointerMoveCapture={fingers.seen} onPointerUpCapture={fingers.seen} onPointerCancelCapture={fingers.lost}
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
