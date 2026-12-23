// 已修改（Coda Artifacts）：新增文件。批注气泡里的方案面板：八种控件、预设、「采纳」「还原」和一行小字。见 vendor/open-artifacts/CHANGES.md。
/**
 * The panel of an adjustable proposal, drawn under the agent's message in a
 * thread's card. It only draws and reports: what the controls do, and what
 * adopting means, is the editor's ({@link TunePanelProps}).
 *
 * It lives in the comments layer (cds/layer.tsx), styled by the `cds-tune`
 * rules of cds/comments.css. Labels, options and notes come from the agent:
 * untrusted, rendered as text.
 */

import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type HTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { ProposalControl, ProposalInputs } from '@openartifactsai/runtime';
import { Button, cn, Icon } from './cds/cds.tsx';
import { headRoom } from './cds/comment-card.tsx';

/** Opens the card's folded reply box (`null`: it is not folded): the panel then has the button for it beside its own. */
export const PanelAnswer = createContext<(() => void) | null>(null);

/** The panel's drags: whoever listens is told when one starts and ends. */
const Holding = createContext<(on: boolean) => void>(() => {});

type Control<K extends ProposalControl['kind']> = Extract<ProposalControl, { kind: K }>;
interface ControlProps<K extends ProposalControl['kind'], V> {
  control: Control<K>;
  value: V;
  disabled: boolean;
  onChange(value: V): void;
}

export interface TunePanelProps {
  title: string;
  controls: readonly ProposalControl[];
  inputs: ProposalInputs;
  presets?: ReadonlyArray<{ label: string; inputs: ProposalInputs }>;
  /** One quiet line under the controls. */
  note?: { text: string; tone?: 'plain' | 'problem' } | null;
  /** The viewer may only look. */
  readOnly?: boolean;
  /** The adoption is on its way: nothing can be changed meanwhile. */
  busy?: boolean;
  /** Whether a control means anything with the others as they stand (its `when`); greyed out where it does not. */
  isEnabled(id: string): boolean;
  canAdopt: boolean;
  canReset: boolean;
  onInput(id: string, value: unknown): void;
  onPreset(inputs: ProposalInputs): void;
  /** A control is held by the pointer (`false`: let go). */
  onHold?(on: boolean): void;
  onAdopt(): void;
  onReset(): void;
  /** A key pressed in the panel, outside its text fields (the comments layer keeps keys from the editor). */
  onKeyDown?(event: ReactKeyboardEvent): void;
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
        <span className="cds-tune-label">{label}</span>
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
      <div className="cds-tune-head"><span className="cds-tune-label">{label}</span></div>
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
  return (
    <fieldset className="cds-tune-field" disabled={disabled}>
      <legend className="cds-tune-label">{control.label}</legend>
      <div className={cards ? 'cds-tune-cards' : 'cds-tune-segments'} data-pairs={pairs || undefined}>
        {control.options.map((option) => (
          <label key={option.value} className={cards ? 'cds-tune-card' : 'cds-tune-segment'} data-on={option.value === value || undefined}>
            <input type="radio" name={name} value={option.value} checked={option.value === value} onChange={() => onChange(option.value)} />
            <span className="cds-tune-option">{option.label}</span>
            {cards && option.note ? <span className="cds-tune-option-note">{option.note}</span> : null}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Toggle({ control, value, disabled, onChange }: ControlProps<'toggle', boolean>): ReactNode {
  return (
    <label className="cds-tune-field cds-tune-row">
      <span className="cds-tune-label">{control.label}</span>
      <input type="checkbox" role="switch" className="cds-tune-switch" checked={value} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
    </label>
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
      <span className="cds-tune-label">{label}</span>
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
  return (
    <fieldset className="cds-tune-field" disabled={disabled}>
      <legend className="cds-tune-label">{control.label}{picked ? <span className="cds-tune-value">{picked.label}</span> : null}</legend>
      <div className="cds-tune-swatches">
        {control.swatches.map((swatch) => (
          <label key={swatch.value} className="cds-tune-swatch" title={swatch.label} data-on={swatch.value === value || undefined} data-as-is={swatch.asIs || undefined}>
            <input type="radio" name={name} value={swatch.value} aria-label={swatch.label} checked={swatch.value === value} onChange={() => onChange(swatch.value)} />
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
      <span className="cds-tune-label">{control.label}</span>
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
      <span className="cds-tune-label">{control.label}</span>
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
export function TuneControls({ controls, inputs, isEnabled, disabled = false, paint = (value) => value, onInput, onHold }: {
  controls: readonly ProposalControl[];
  inputs: ProposalInputs;
  isEnabled(id: string): boolean;
  /** 全部不能动（只许看，或正在写进去）。 */
  disabled?: boolean;
  paint?(value: string): string;
  onInput(id: string, value: unknown): void;
  onHold?(on: boolean): void;
}): ReactNode {
  return (
    <Holding.Provider value={onHold ?? ignore}>
      {controls.map((control) => {
        const off = !isEnabled(control.id);
        return (
          <div key={control.id} className="cds-tune-control" data-off={off || undefined}>
            <ControlView control={control} value={inputs[control.id] ?? control.value} disabled={disabled || off} paint={paint} onChange={(value) => onInput(control.id, value)} />
          </div>
        );
      })}
    </Holding.Provider>
  );
}

/** The part of the card that scrolls. */
const regionOf = (el: HTMLElement | null): HTMLElement | null => el?.closest<HTMLElement>('[role="group"][tabindex]') ?? null;
/** What is this close to an edge is at it, px. */
const EDGE = 8;
/** Less than this out of sight is not worth scrolling the talk away for, px. */
const LITTLE = 40;

/**
 * The buttons stay along the bottom of the region and would lie over what is just above them. So their height is told
 * to the controls (they stop short of them when scrolled into sight: comments.css), and a control pressed or focused
 * while partly under them is brought up. Never while it is held, so nothing moves under a dragging finger; a press that ends in a click only after
 * the click (WebKit drops a tap when what is under it has moved).
 */
function useClearOfFoot(root: { current: HTMLElement | null }): void {
  useEffect(() => {
    const el = root.current;
    const region = regionOf(el);
    const foot = el?.querySelector<HTMLElement>(':scope > .cds-tune-foot');
    if (!el || !region || !foot) return;
    let held: EventTarget | null = null;
    let frame = 0;
    /** Brings the control `target` is in clear of the buttons; of one taller than what shows, only the part touched. */
    const reveal = (target: EventTarget | null): void => {
      if (held || !(target instanceof Element) || !el.contains(target)) return;
      const control = target.closest('.cds-tune-control');
      if (!control) return;
      const top = region.getBoundingClientRect().top + Math.max(EDGE, headRoom(region));
      const line = foot.getBoundingClientRect().top;
      const piece = control.getBoundingClientRect().height <= line - top ? control : (target.closest('label') ?? target);
      const box = piece.getBoundingClientRect();
      const by = Math.min(box.bottom - line, box.top - top);
      if (by > 0) region.scrollTop += Math.ceil(by);
    };
    const later = (target: EventTarget | null): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => reveal(target));
    };
    const used = (event: Event): void => later(event.target);
    const down = (event: Event): void => {
      held = event.target;
    };
    const up = (): void => {
      // A drag ends in no click.
      const dragged = held instanceof Element && held.closest('.cds-tune-slider, .cds-tune-pad') ? held : null;
      held = null;
      if (dragged) later(dragged);
    };
    el.addEventListener('pointerdown', down, true);
    el.addEventListener('focusin', used);
    el.addEventListener('click', used);
    // The comments layer keeps pointer events to itself (cds/shield.ts), so a release inside is heard here; the window
    // hears the one made outside.
    for (const type of ['pointerup', 'pointercancel'] as const) for (const one of [el, window]) one.addEventListener(type, up, true);
    // The buttons grow when a line of words appears, the region shrinks when the keyboard comes up.
    const size = new ResizeObserver(() => {
      el.style.setProperty('--cds-tune-foot', `${foot.offsetHeight}px`);
      reveal((el.getRootNode() as Document | ShadowRoot).activeElement);
    });
    size.observe(foot);
    size.observe(region);
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      el.style.removeProperty('--cds-tune-foot');
      el.removeEventListener('pointerdown', down, true);
      el.removeEventListener('focusin', used);
      el.removeEventListener('click', used);
      for (const type of ['pointerup', 'pointercancel'] as const) for (const one of [el, window]) one.removeEventListener(type, up, true);
    };
  }, []);
}

/** A proposal's panel (see the module comment). `paint` turns a swatch's value into a CSS color. */
export function TunePanel({ paint = (value) => value, rootRef, ...props }: TunePanelProps & { paint?(value: string): string; rootRef?(node: HTMLElement | null): void }): ReactNode {
  const { title, controls, inputs, presets = [], note, readOnly = false, busy = false, canAdopt, canReset } = props;
  const titleId = useId();
  const root = useRef<HTMLElement>(null);
  const answer = useContext(PanelAnswer);
  useLayoutEffect(() => {
    rootRef?.(root.current);
  });
  // Opened in a card too short for the whole talk: the panel is what one came for, so the talk before it goes first, a
  // whole piece at a time. Where little is missing it all stays put: scrolling would only take away who says what.
  useEffect(() => {
    const el = root.current;
    const region = regionOf(el);
    if (!el || !region) return;
    const view = region.getBoundingClientRect();
    const top = view.top + Math.max(EDGE, headRoom(region));
    const from = (node: Element | null | undefined): number => (node ? node.getBoundingClientRect().top - top : 0);
    const missing = el.getBoundingClientRect().bottom - view.bottom;
    if (missing <= LITTLE) return;
    const [said, own] = [from(el.previousElementSibling), from(el)];
    if (said >= missing) region.scrollTop += said;
    else if (own >= missing || own > view.height / 3) region.scrollTop += own;
  }, []);
  useClearOfFoot(root);
  // Whether controls are left under the buttons, for the line that says so.
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = root.current;
    const region = regionOf(el);
    if (!el || !region) return;
    const look = (): void => {
      const [last, foot] = [el.querySelector('.cds-tune-control:nth-last-child(2)'), el.lastElementChild];
      setMore(!!last && !!foot && last.getBoundingClientRect().bottom > foot.getBoundingClientRect().top + EDGE);
    };
    look();
    region.addEventListener('scroll', look, { passive: true });
    const observer = new ResizeObserver(look);
    for (const node of [el, region]) observer.observe(node);
    return () => {
      region.removeEventListener('scroll', look);
      observer.disconnect();
    };
  }, []);
  const seeMore = (): void => {
    const region = regionOf(root.current);
    region?.scrollBy({ top: region.clientHeight / 2, behavior: 'smooth' });
  };
  // The button pressed goes out as it is done: the focus stays in the panel, so Escape and undo still reach the card and the editor.
  const act = (run: () => void) => (): void => {
    root.current?.focus({ preventScroll: true });
    run();
  };
  return (
    <section ref={root} tabIndex={-1} onKeyDown={(event) => !event.defaultPrevented && !(event.target as HTMLElement).matches('input[type="text"]') && props.onKeyDown?.(event)} className="cds-tune" aria-labelledby={titleId} data-tune-panel="">
      <div className="cds-tune-top">
        <div className="cds-tune-title" id={titleId}>{title}</div>
        {presets.length > 0 ? (
          <div className="cds-tune-presets" role="group" aria-label="预设">
            {presets.map((preset, index) => (
              <Button key={`${index}:${preset.label}`} className="cds-tune-button" disabled={readOnly || busy} onClick={() => props.onPreset(preset.inputs)}>{preset.label}</Button>
            ))}
          </div>
        ) : null}
      </div>
      <TuneControls controls={controls} inputs={inputs} isEnabled={props.isEnabled} disabled={readOnly || busy} paint={paint} onInput={props.onInput} onHold={props.onHold} />
      <div className="cds-tune-foot" data-more={more || undefined}>
        {answer ? <Button variant="ghost" className="cds-tune-button cds-tune-answer" onClick={answer}>回复</Button> : null}
        {more && !note ? <button type="button" className="cds-tune-more" onClick={seeMore}>下面还有<Icon name="CaretDown" size="xs" /></button> : null}
        {/* Always there, so a line appearing is read out; empty, it takes no room. */}
        <div className={cn('cds-tune-note', note?.tone === 'problem' && 'cds-tune-problem')} role="status">{note?.text ?? ''}</div>
        {readOnly ? null : (
          <div className="cds-tune-actions">
            <Button variant="ghost" className="cds-tune-button" disabled={busy || !canReset} onClick={act(props.onReset)}>还原</Button>
            <Button variant="primary" className="cds-tune-button" disabled={!canAdopt} busy={busy} onClick={act(props.onAdopt)}>采纳</Button>
          </div>
        )}
      </div>
    </section>
  );
}
