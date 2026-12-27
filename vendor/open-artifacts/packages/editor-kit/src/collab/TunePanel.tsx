// 已修改（Coda Artifacts）：新增文件。方案面板的控件：八种。见 vendor/open-artifacts/CHANGES.md。
/**
 * The controls of an adjustable proposal ({@link TuneControls}), drawn in the
 * Adjust block (TuneBlock.tsx). They only draw and report: what they do, and
 * what adopting means, is the editor's.
 *
 * Styled by the `cds-tune` rules of cds/comments.css. Labels, options and notes
 * come from the agent: untrusted, rendered as text.
 */

import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type HTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { ProposalControl, ProposalInputs } from '@openartifactsai/runtime';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { Button } from './cds/cds.tsx';

/** The panel's drags: whoever listens is told when one starts and ends. */
const Holding = createContext<(on: boolean) => void>(() => {});
/** 指针停在一块面板的哪儿。 */
export interface Looking {
  /** 停在一个选项上，换成它先看看；`null`：离开了。 */
  onPeek?(inputs: ProposalInputs | null): void;
  /** 停在一个控件的名字上，看它管着哪几样；`null`：离开了。`tap`：手指点的，没有离开这回事。 */
  onName?(control: string | null, tap?: boolean): void;
  /** 接着这一下取值变化是手指点出来的。 */
  onTapped?(): void;
}
const Pointing = createContext<Looking>({});

/**
 * 鼠标停上来、离开。手指点下去也会带来一次进入，不算。用 over、out 自己判：这一块是单独挂的一棵树，指针从别的树挪进来时
 * React 的 enter 不会来。
 */
const hovers = (run: (on: boolean) => void): Pick<HTMLAttributes<HTMLElement>, 'onPointerOver' | 'onPointerOut'> => {
  const crossed = (event: ReactPointerEvent, on: boolean): void => {
    if (event.pointerType === 'mouse' && !event.currentTarget.contains(event.relatedTarget as Node | null)) run(on);
  };
  return { onPointerOver: (event) => crossed(event, true), onPointerOut: (event) => crossed(event, false) };
};
/**
 * 点得出一档的地方（选项、开关、颜色、预设）用的：鼠标停上去先看它。手指没有先看，点下去才变，所以变之前说一声是手指点的：
 * 按下时先清掉，抬起记上，紧跟着的那次变化里用掉；点的是已经选着的那一档时没有变化，记下的由下一次按下清掉。
 */
export function usePicks({ onPeek, onTapped }: Looking, disabled: boolean) {
  const finger = useRef(false);
  return {
    on: (inputs: ProposalInputs) => ({
      ...hovers((on) => onPeek?.(on && !disabled ? inputs : null)),
      onPointerDown: () => { finger.current = false; },
      onPointerUp: (event: ReactPointerEvent) => { finger.current = event.pointerType !== 'mouse'; },
    }),
    /** 取值要变了：先叫它。 */
    picking(): void {
      if (finger.current) onTapped?.();
      finger.current = false;
    },
  };
}

/** 一个控件的名字：停上去描出它管着哪几样；手指点一下亮一下。 */
function Name({ control }: { control: ProposalControl }): ReactNode {
  const { onName } = useContext(Pointing);
  return (
    <span className="cds-tune-name" {...hovers((on) => onName?.(on ? control.id : null))} onPointerUp={(event) => { if (event.pointerType !== 'mouse') onName?.(control.id, true); }}>
      {control.label}
    </span>
  );
}

type Control<K extends ProposalControl['kind']> = Extract<ProposalControl, { kind: K }>;
interface ControlProps<K extends ProposalControl['kind'], V> {
  control: Control<K>;
  value: V;
  disabled: boolean;
  onChange(value: V): void;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
/** A number as the panel writes it: no float dust. */
const plain = (value: number): string => String(Math.round(value * 1000) / 1000);
const percent = (value: number): string => `${Math.round(clamp(value, 0, 1) * 100)}%`;

/**
 * Dragging over an element, told as the part of its width and height the pointer is at (0 to 1, from the top left).
 * The element captures the pointer: the comments layer keeps its pointer events to itself, so nothing above it hears
 * the drag.
 */
function useDragOver(disabled: boolean, onAt: (x: number, y: number) => void, scrolls = false): HTMLAttributes<HTMLDivElement> {
  const pointer = useRef<number | null>(null);
  // A finger on something the panel scrolls past: where it landed, until it has gone far enough to tell which way.
  const landed = useRef<{ x: number; y: number } | null>(null);
  const hold = useContext(Holding);
  useLayoutEffect(() => () => {
    if (pointer.current !== null && landed.current === null) hold(false);
    pointer.current = null;
    landed.current = null;
  }, [disabled, hold]);
  const take = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const box = event.currentTarget.getBoundingClientRect();
    onAt(clamp((event.clientX - box.left) / box.width, 0, 1), clamp((event.clientY - box.top) / box.height, 0, 1));
  };
  const grab = (event: ReactPointerEvent<HTMLDivElement>): void => {
    landed.current = null;
    hold(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic events carry no capturable pointer, and a lifted one none either.
    }
    event.currentTarget.querySelector<HTMLElement>('[role="slider"]')?.focus({ preventScroll: true });
    take(event);
  };
  const end = (event: ReactPointerEvent): void => {
    if (pointer.current !== event.pointerId) return;
    pointer.current = null;
    if (landed.current === null) hold(false);
    landed.current = null;
  };
  return {
    onPointerDown(event) {
      if (disabled || event.button !== 0 || pointer.current !== null) return;
      pointer.current = event.pointerId;
      if (scrolls && event.pointerType === 'touch') {
        landed.current = { x: event.clientX, y: event.clientY };
        return;
      }
      event.preventDefault();
      grab(event);
    },
    onPointerMove(event) {
      if (pointer.current !== event.pointerId) return;
      const from = landed.current;
      if (from === null) return take(event);
      const [along, across] = [Math.abs(event.clientX - from.x), Math.abs(event.clientY - from.y)];
      if (Math.max(along, across) < 6) return;
      if (across > along) end(event);
      else grab(event);
    },
    onPointerUp(event) {
      // A tap takes the value where it landed.
      if (pointer.current === event.pointerId && landed.current !== null) grab(event);
      end(event);
    },
    onPointerCancel: end,
    // A finger's own capture moving from the thumb to the track is not the end of the drag.
    onLostPointerCapture: (event) => {
      if (event.target === event.currentTarget) end(event);
    },
    onContextMenu: (event) => event.preventDefault(),
  };
}

function Slider({ control, value, disabled, onChange }: ControlProps<'slider', number>): ReactNode {
  const { ends, unit, min, max, step, label } = control;
  const to = (next: number): void => {
    const held = clamp(Math.round((min + Math.round((next - min) / step) * step) * 1e6) / 1e6, min, max);
    if (held !== value) onChange(held);
  };
  const drag = useDragOver(disabled, (x) => to(min + x * (max - min)), true);
  // Fine steps are for dragging: an arrow key moves at least a hundredth of the range.
  const keyStep = Math.max(1, Math.round((max - min) / 100 / step)) * step;
  const key = (event: ReactKeyboardEvent): void => {
    if (isComposingKey(event.nativeEvent)) return;
    const by = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 }[event.key];
    const next = by !== undefined ? value + by * keyStep * (event.shiftKey ? 10 : 1) : { Home: min, End: max }[event.key];
    if (next === undefined || disabled) return;
    event.preventDefault();
    to(next);
  };
  const part = max > min ? percent((value - min) / (max - min)) : '0%';
  return (
    <div className="cds-tune-field">
      <div className="cds-tune-head">
        <span className="cds-tune-label"><Name control={control} /></span>
        {ends ? null : <span className="cds-tune-value">{plain(value)}{unit ? ` ${unit}` : ''}</span>}
      </div>
      <div className="cds-tune-slider" data-disabled={disabled || undefined} {...drag}>
        <span className="cds-tune-slider-track"><span className="cds-tune-slider-fill" style={{ width: part }} /></span>
        <span
          role="slider"
          tabIndex={disabled ? -1 : 0}
          className="cds-tune-slider-thumb"
          style={{ left: part }}
          aria-label={ends ? `${label}，从${ends[0]}到${ends[1]}` : label}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={value}
          aria-valuetext={ends ? part : `${plain(value)}${unit ? ` ${unit}` : ''}`}
          aria-disabled={disabled || undefined}
          onKeyDown={key}
        />
      </div>
      {ends ? <div className="cds-tune-ends" aria-hidden="true"><span>{ends[0]}</span><span>{ends[1]}</span></div> : null}
    </div>
  );
}

/** A square to drag in: two feelings at once. Each direction is a slider for the keyboard and assistive technology. */
function Pad({ control, value, disabled, onChange }: ControlProps<'pad', { x: number; y: number }>): ReactNode {
  const { x, y, label } = control;
  const round = (part: number): number => Math.round(clamp(part, 0, 1) * 100) / 100;
  // Up is more: `y` runs from the bottom end to the top end.
  const drag = useDragOver(disabled, (left, top) => onChange({ x: round(left), y: round(1 - top) }));
  const key = (axis: 'x' | 'y') => (event: ReactKeyboardEvent): void => {
    if (isComposingKey(event.nativeEvent)) return;
    const by = event.shiftKey || event.key.startsWith('Page') ? 0.1 : 0.02;
    const horizontal = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    const vertical = { ArrowDown: -1, ArrowUp: 1, PageDown: -1, PageUp: 1 }[event.key];
    const toEnd = { Home: 0, End: 1 }[event.key];
    if (horizontal === undefined && vertical === undefined && toEnd === undefined) return;
    event.preventDefault();
    const moved = event.key.startsWith('Arrow') ? (horizontal === undefined ? 'y' : 'x') : axis;
    onChange({ ...value, [moved]: round(toEnd ?? value[moved] + (horizontal ?? vertical)! * by) });
  };
  const thumb = (axis: 'x' | 'y', ends: readonly [string, string]): ReactNode => (
    <span
      role="slider"
      tabIndex={disabled ? -1 : 0}
      className="cds-tune-pad-axis"
      aria-label={`${label}，从${ends[0]}到${ends[1]}`}
      aria-orientation={axis === 'x' ? 'horizontal' : 'vertical'}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value[axis] * 100)}
      aria-valuetext={percent(value[axis])}
      aria-disabled={disabled || undefined}
      onKeyDown={disabled ? undefined : key(axis)}
    />
  );
  return (
    <div className="cds-tune-field">
      <div className="cds-tune-head"><span className="cds-tune-label"><Name control={control} /></span></div>
      <div className="cds-tune-pad" data-disabled={disabled || undefined}>
        <span className="cds-tune-pad-end" aria-hidden="true">{y.ends[1]}</span>
        <div className="cds-tune-pad-box">
          {/* The part that is dragged over lies inside the box, so the dot never crosses its edge. */}
          <div className="cds-tune-pad-area" data-tune-pad="" {...drag}>
            <span className="cds-tune-pad-dot" style={{ left: percent(value.x), top: percent(1 - value.y) }}>
              {thumb('x', x.ends)}
              {thumb('y', y.ends)}
            </span>
          </div>
        </div>
        <div className="cds-tune-ends" aria-hidden="true"><span>{x.ends[0]}</span><span>{y.ends[0]}</span><span>{x.ends[1]}</span></div>
      </div>
    </div>
  );
}

/** Roughly how wide a label is, in Chinese characters. */
const widthOf = (text: string): number => [...text].reduce((sum, char) => sum + (char.charCodeAt(0) < 0x2e80 ? 0.55 : 1), 0);
/** Labels up to this wide fit in half the panel. */
const HALF = 9;

function Choice({ control, value, disabled, onChange }: ControlProps<'choice', string>): ReactNode {
  const name = useId();
  const cards = control.look === 'cards';
  // Nothing under the labels, and all of them short: two to a row.
  const pairs = cards && control.options.every((option) => !option.note && widthOf(option.label) <= HALF);
  const picks = usePicks(useContext(Pointing), disabled);
  return (
    <fieldset className="cds-tune-field" disabled={disabled}>
      <legend className="cds-tune-label"><Name control={control} /></legend>
      <div className={cards ? 'cds-tune-cards' : 'cds-tune-segments'} data-pairs={pairs || undefined}>
        {control.options.map((option) => (
          <label key={option.value} className={cards ? 'cds-tune-card' : 'cds-tune-segment'} data-on={option.value === value || undefined} {...picks.on({ [control.id]: option.value })}>
            <input type="radio" name={name} value={option.value} checked={option.value === value} onChange={() => { picks.picking(); onChange(option.value); }} />
            <span className="cds-tune-option">{option.label}</span>
            {cards && option.note ? <span className="cds-tune-option-note">{option.note}</span> : null}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** 名字和拨的地方分开：停在开关上先看拨过去的样子，停在名字上另有意思。 */
function Toggle({ control, value, disabled, onChange }: ControlProps<'toggle', boolean>): ReactNode {
  const picks = usePicks(useContext(Pointing), disabled);
  return (
    <div className="cds-tune-field cds-tune-row">
      <span className="cds-tune-label"><Name control={control} /></span>
      <label className="cds-tune-flip" {...picks.on({ [control.id]: !value })}>
        <input type="checkbox" role="switch" aria-label={control.label} className="cds-tune-switch" checked={value} disabled={disabled} onChange={(event) => { picks.picking(); onChange(event.target.checked); }} />
      </label>
    </div>
  );
}

function Stepper({ control, value, disabled, onChange }: ControlProps<'stepper', number>): ReactNode {
  const { min, max, step = 1, label } = control;
  const to = (next: number): void => {
    const held = clamp(next, min, max);
    if (held !== value) onChange(held);
  };
  return (
    <div className="cds-tune-field cds-tune-row">
      <span className="cds-tune-label"><Name control={control} /></span>
      <span className="cds-tune-stepper">
        <button type="button" className="cds-tune-step" tabIndex={-1} aria-label={`${label}减少`} disabled={disabled || value <= min} onClick={() => to(value - step)}>−</button>
        <span
          role="spinbutton"
          tabIndex={disabled ? -1 : 0}
          className="cds-tune-count"
          aria-label={label}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={value}
          onKeyDown={(event) => {
            if (isComposingKey(event.nativeEvent)) return;
            const by = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step }[event.key];
            const next = by !== undefined ? value + by : event.key === 'Home' ? min : event.key === 'End' ? max : undefined;
            if (next === undefined || disabled) return;
            event.preventDefault();
            to(next);
          }}
        >
          {plain(value)}
        </span>
        <button type="button" className="cds-tune-step" tabIndex={-1} aria-label={`${label}增加`} disabled={disabled || value >= max} onClick={() => to(value + step)}>+</button>
      </span>
    </div>
  );
}

/** A swatch paints only what is plainly a color (names of the board's own colors are resolved by the editor). */
function Colors({ control, value, disabled, onChange, paint }: ControlProps<'color', string> & { paint(value: string): string }): ReactNode {
  const name = useId();
  const picked = control.swatches.find((swatch) => swatch.value === value);
  const picks = usePicks(useContext(Pointing), disabled);
  return (
    <fieldset className="cds-tune-field" disabled={disabled}>
      <legend className="cds-tune-label"><Name control={control} />{picked ? <span className="cds-tune-value">{picked.label}</span> : null}</legend>
      <div className="cds-tune-swatches">
        {control.swatches.map((swatch) => (
          <label key={swatch.value} className="cds-tune-swatch" title={swatch.label} data-on={swatch.value === value || undefined} data-as-is={swatch.asIs || undefined} {...picks.on({ [control.id]: swatch.value })}>
            <input type="radio" name={name} value={swatch.value} aria-label={swatch.label} checked={swatch.value === value} onChange={() => { picks.picking(); onChange(swatch.value); }} />
            {swatch.asIs ? <span aria-hidden="true">原样</span> : <span aria-hidden="true" style={{ backgroundColor: paint(swatch.value) }} />}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** What an input method is still composing shows in the field but counts for nothing until it is done. */
function Words({ control, value, disabled, onChange }: ControlProps<'text', string>): ReactNode {
  const [composing, setComposing] = useState<string | null>(null);
  const take = (text: string): void => {
    if (text !== value) onChange(text);
  };
  return (
    <label className="cds-tune-field">
      <span className="cds-tune-label"><Name control={control} /></span>
      <input
        type="text"
        className="cds-tune-text cds-text-entry-floored"
        value={composing ?? value}
        maxLength={control.maxLength}
        placeholder={control.placeholder}
        disabled={disabled}
        onCompositionStart={(event) => setComposing(event.currentTarget.value)}
        onCompositionEnd={(event) => {
          setComposing(null);
          take(event.currentTarget.value);
        }}
        onChange={(event) => (composing === null ? take : setComposing)(event.target.value)}
      />
    </label>
  );
}

/** 打不了字的地方（iPhone 的浮窗拿不到键盘）：只写着值。 */
function ReadWords({ label, value }: { label: string; value: string }): ReactNode {
  return (
    <div className="cds-tune-field cds-tune-row cds-tune-read">
      <span className="cds-tune-label">{label}</span>
      <span className="cds-tune-read-value">{value || '空着'}<small>在参数页里改</small></span>
    </div>
  );
}

/** Another version each time; one step back while there is one, for a press too many. */
function Seed({ control, value, disabled, onChange }: ControlProps<'seed', number>): ReactNode {
  const next = useRef<HTMLSpanElement>(null);
  const back = (): void => {
    // The way back goes away at the first version: the focus moves on before it does.
    if (value - 1 <= control.value) next.current?.querySelector<HTMLElement>('button:last-child')?.focus({ preventScroll: true });
    onChange(value - 1);
  };
  return (
    <div className="cds-tune-field cds-tune-row">
      <span className="cds-tune-label"><Name control={control} /></span>
      <span ref={next} className="cds-tune-seed">
        {value > control.value ? <Button variant="ghost" className="cds-tune-button" disabled={disabled} aria-label={`${control.label}：退回上一版`} onClick={back}>上一版</Button> : null}
        <Button className="cds-tune-button" disabled={disabled} aria-label={`${control.label}：换一版`} onClick={() => onChange(value + 1)}>换一版</Button>
      </span>
    </div>
  );
}

function ControlView({ control, value, disabled, onChange, paint }: { control: ProposalControl; value: unknown; disabled: boolean; onChange(value: unknown): void; paint(value: string): string }): ReactNode {
  switch (control.kind) {
    case 'slider':
      return <Slider control={control} value={value as number} disabled={disabled} onChange={onChange} />;
    case 'pad':
      return <Pad control={control} value={value as { x: number; y: number }} disabled={disabled} onChange={onChange} />;
    case 'choice':
      return <Choice control={control} value={value as string} disabled={disabled} onChange={onChange} />;
    case 'toggle':
      return <Toggle control={control} value={value as boolean} disabled={disabled} onChange={onChange} />;
    case 'stepper':
      return <Stepper control={control} value={value as number} disabled={disabled} onChange={onChange} />;
    case 'color':
      return <Colors control={control} value={value as string} disabled={disabled} onChange={onChange} paint={paint} />;
    case 'text':
      return <Words control={control} value={value as string} disabled={disabled} onChange={onChange} />;
    case 'seed':
      return <Seed control={control} value={value as number} disabled={disabled} onChange={onChange} />;
    default:
      // A kind this version does not know: left out.
      return null;
  }
}

const ignore = (): void => {};

/** 一块面板的那几个控件（批注气泡里和调整面板里画的是同一组）。 */
export function TuneControls({ controls, inputs, isEnabled, idle, disabled = false, paint = (value) => value, lit, typing = true, onInput, onHold, ...looking }: Looking & {
  controls: readonly ProposalControl[];
  inputs: ProposalInputs;
  isEnabled(id: string): boolean;
  /** 拨了却不起作用的，底下写这一句。 */
  idle?(id: string): string | null;
  /** 全部不能动（只许看，或正在写进去）。 */
  disabled?: boolean;
  paint?(value: string): string;
  /** 这几个描出来（在画面里点到的归它们管）。 */
  lit?: ReadonlySet<string>;
  /** 这里打不打得了字；打不了的，要打字的控件只写着值。 */
  typing?: boolean;
  onInput(id: string, value: unknown): void;
  onHold?(on: boolean): void;
}): ReactNode {
  return (
    <Holding.Provider value={onHold ?? ignore}>
    <Pointing.Provider value={looking}>
      {controls.map((control) => {
        const off = !isEnabled(control.id);
        const words = idle?.(control.id);
        return (
          <div key={control.id} className="cds-tune-control" data-off={off || undefined} data-lit={lit?.has(control.id) || undefined}>
            {control.kind === 'text' && !typing ? <ReadWords label={control.label} value={(inputs[control.id] ?? control.value) as string} /> : <ControlView control={control} value={inputs[control.id] ?? control.value} disabled={disabled || off} paint={paint} onChange={(value) => onInput(control.id, value)} />}
            {words ? <div className="cds-tune-idle" role="status">{words}</div> : null}
          </div>
        );
      })}
    </Pointing.Provider>
    </Holding.Provider>
  );
}
