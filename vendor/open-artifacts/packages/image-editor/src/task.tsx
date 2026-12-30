// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 「一件事的面板」：进了裁剪这种要专心做一会儿的事，右边那一栏整个换成它。这里是通用的几样小件，不认裁剪。间距照「图层」「这一层」。 */
import { CommentsLayer } from '@openartifactsai/editor-kit/react';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Desk } from './desk.ts';
import { createDrag } from './drag.ts';
import type { Watched } from './watch.ts';

const CSS = `
.tk { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; display: flex; flex-direction: column; gap: 9px; padding: 2px 14px 12px; color: var(--cds-text-primary, inherit); font-size: var(--cds-font-size-body); line-height: var(--cds-leading-body); }
.tk > * { flex: none; }
.tk-title { flex: none; display: flex; align-items: center; min-height: 40px; padding: 4px 8px 0 14px; font-size: var(--cds-font-size-body); font-weight: 600; }
.tk-title > span { flex: 1; }
.cds-tune-block button { font: inherit; color: inherit; cursor: pointer; }
.cds-tune-block button:disabled { cursor: default; opacity: .4; }
.cds-tune-block :focus-visible { outline: 2px solid var(--cds-fill-accent); outline-offset: 1px; }
.tk-part { display: flex; flex-direction: column; gap: 5px; min-width: 0; transition: opacity .15s; }
.tk-part[data-off] { opacity: .35; pointer-events: none; }
.tk-head { display: flex; align-items: center; gap: 6px; min-height: 20px; font-weight: 600; }
.tk-head > span:first-child { flex: 1; min-width: 0; }
.tk-line { display: grid; grid-template-columns: 76px minmax(0, 1fr); align-items: center; column-gap: 6px; min-height: 28px; }
.tk-line > b { font-weight: 600; }
.tk-row { display: flex; align-items: center; gap: 5px; min-width: 0; }
.tk-row > * { flex: 1 1 0; min-width: 0; }
.tk-row > .tk-pin { flex: none; }
.cds-tune-block .tk-go { display: flex; align-items: center; justify-content: center; gap: 5px; min-height: 28px; padding: 0 8px; border: 0; border-radius: 7px; background: var(--cds-fill-control); font-weight: 500; white-space: nowrap; }
.cds-tune-block .tk-go[data-on] { background: var(--cds-fill-accent); color: var(--cds-on-accent); }
.tk-go svg, .tk-tile svg { flex: none; width: 17px; height: 17px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
.cds-tune-block .tk-link { min-height: 20px; padding: 0 2px; border: 0; border-radius: 5px; background: none; color: var(--cds-text-accent, var(--cds-fill-accent)); font-weight: 400; white-space: nowrap; }
.cds-tune-block .tk-pin { display: flex; align-items: center; justify-content: center; width: 22px; height: 22px; padding: 0; border: 0; border-radius: 6px; background: none; color: var(--cds-text-muted); }
.cds-tune-block .tk-pin[aria-pressed=true] { color: var(--cds-text-accent, var(--cds-fill-accent)); background: color-mix(in srgb, var(--cds-fill-accent) 13%, transparent); }
.cds-tune-block .tk-pin.tk-shut { width: 28px; height: 28px; }
.tk-pin svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.tk-num { position: relative; display: flex; align-items: center; height: 28px; border-radius: 7px; background: var(--cds-fill-control); font-weight: 400; font-size: 12px; }
.tk-num:focus-within { box-shadow: 0 0 0 1.5px var(--cds-fill-accent); }
.tk-num > span { flex: none; display: flex; align-items: center; align-self: stretch; padding: 0 0 0 6px; color: var(--cds-text-muted); -webkit-user-select: none; user-select: none; }
.tk-num > [data-drag] { cursor: ew-resize; touch-action: none; }
.tk-num > input { flex: 1; width: 0; min-width: 0; height: 100%; padding: 0 6px 0 1px; border: 0; background: none; color: inherit; font: inherit; font-variant-numeric: tabular-nums; text-align: right; -webkit-user-select: text; user-select: text; }
.cds-tune-block .tk-num > input { outline: 0; }
.tk-num > i { flex: none; padding-right: 6px; font-style: normal; color: var(--cds-text-muted); }
.tk-note { margin: 0; font-weight: 400; font-size: var(--cds-font-size-footnote); line-height: 16px; color: var(--cds-text-muted); }
@media (hover: hover) {
  .cds-tune-block .tk-go:hover:not(:disabled):not([data-on]), .cds-tune-block .tk-tile:hover:not(:disabled):not([data-on]) { background: var(--cds-fill-secondary-hover); }
  .cds-tune-block .tk-pin:hover:not([aria-pressed=true]) { background: var(--cds-fill-ghost-hover); }
  .cds-tune-block .tk-link:hover:not(:disabled) { text-decoration: underline; }
}`;
const CHAIN = '<path d="M9 17H7A5 5 0 0 1 7 7h2M15 7h2a5 5 0 1 1 0 10h-2M8 12h8"/>';
const CUT = '<path d="M9 17H7A5 5 0 0 1 7 7h2M15 7h2a5 5 0 0 1 0 10h-2"/>';
const CLOSE = '<path d="m7 7 10 10M17 7 7 17"/>';

type Press = ButtonHTMLAttributes<HTMLButtonElement> & { 'data-id': string };
interface PartProps { id: string; title: string; off?: boolean; right?: ReactNode; children: ReactNode }

/** 一段：标题一行，右边能放一两颗小的。 */
export const Part = ({ id, title, off, right, children }: PartProps): ReactNode => (
  <section className="tk-part" data-part={id} data-off={off || undefined} inert={off || undefined}>
    {title || right ? <div className="tk-head"><span>{title}</span>{right}</div> : null}
    {children}
  </section>
);
/** 一行：名字在左边。 */
export const Line = ({ id, title, off, children }: PartProps): ReactNode => (
  <section className="tk-part" data-part={id} data-off={off || undefined} inert={off || undefined}><div className="tk-line"><b>{title}</b>{children}</div></section>
);
/** `of` 是 24×24 描边 SVG 的内部，代码里写死的。 */
export const Icon = ({ of }: { of: string }): ReactNode => <svg viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: of }} />;
export const Go = ({ on, icon, children, ...more }: Press & { on?: boolean; icon?: string }): ReactNode => (
  <button type="button" className="tk-go" data-on={on || undefined} {...(on === undefined ? {} : { 'aria-pressed': on })} {...more}>{icon ? <Icon of={icon} /> : null}{children}</button>
);
export const Link = (more: Press): ReactNode => <button type="button" className="tk-link" {...more} />;
/** 「一起变」那颗小锁链。 */
export const Pin = ({ on, label, ...more }: Press & { on: boolean; label: string }): ReactNode => (
  <button type="button" className="tk-pin" aria-pressed={on} aria-label={label} title={label} {...more}><Icon of={on ? CHAIN : CUT} /></button>
);

export interface NumProps {
  id: string;
  label: string;
  /** 念给读屏的全名。 */
  name?: string;
  value: number | null;
  digits?: number;
  unit?: string;
  step?: number;
  title?: string;
  /** 先照着看。`held`：手还按着。 */
  live(value: number, held: boolean): void;
  /** 算一步。 */
  done(): void;
  /** 按住名字左右拖的那一下（{@link Desk.grab}）。不给就不能拖：改一下就是一步的，拖一趟会记成好多步。 */
  grab?: Desk['grab'];
}
const thousandth = (v: number): number => Math.round(v * 1000) / 1000;
const read = (text: string): number | null => {
  const plain = text.replace(/[^\d.\-−–]/g, '').replace(/[−–]/g, '-');
  const n = Number(plain);
  return /\d/.test(plain) && Number.isFinite(n) ? n : null;
};
const say = (value: number | null, digits: number): string => (value === null ? '' : value.toFixed(digits)).replace('-', '−');

/** 一个数：能打字；上下键加减，按住 Shift 十倍；给了 `grab` 的按住名字左右拖。打着的回车、点别处才算，Esc 不要了。 */
export function Num({ id, label, name = label, value, digits = 0, unit, step = 1, title, live, done, grab }: NumProps): ReactNode {
  const [text, setText] = useState<string | null>(null);
  // 同一下里先失焦又松手：认刚写进来的，不等重画。
  const typed = useRef<string | null>(null);
  const slid = useRef(false);
  const latest = useRef({ value, step, live });
  latest.current = { value, step, live };
  const [drag] = useState(() => grab && createDrag({
    grab, from: () => latest.current.value ?? 1,
    to(from, dx, { shiftKey }) {
      slid.current = true;
      latest.current.live(thousandth(from + dx * latest.current.step * (shiftKey ? 10 : 1)), true);
    },
  }));
  useLayoutEffect(() => drag?.stop, [drag]);
  /** 这一下是点进来的。 */
  const entering = useRef(false);
  const box = useRef<HTMLInputElement>(null);
  const write = (next: string | null): void => {
    typed.current = next;
    setText(next);
  };
  const take = (): void => {
    const now = typed.current;
    if (now === null) return;
    write(null);
    const n = read(now);
    if (n === null || n === value) return;
    live(n, true);
    done();
  };
  useEffect(() => {
    const { current } = box;
    if (text === null && current && (current.getRootNode() as Document | ShadowRoot).activeElement === current) current.select();
  }, [value, text]);
  return (
    <label className="tk-num" title={title}>
      <span
        {...(drag && {
          'data-drag': '',
          onPointerDown(event: ReactPointerEvent) {
            if (event.button !== 0) return;
            event.preventDefault();
            slid.current = false;
            drag.down(event);
          },
          onPointerMove: drag.move, onPointerUp: drag.up, onPointerCancel: drag.cancel,
          onClick(event: ReactMouseEvent) {
            if (slid.current) event.preventDefault(); // 拖完松手，别把光标放进框里
          },
        })}
      >{label}</span>
      <input
        ref={box} data-id={id} aria-label={name} inputMode="decimal" autoComplete="off" spellCheck={false} value={text ?? say(value, digits)}
        onFocus={(event) => event.target.select()}
        onPointerDown={(event) => {
          const { currentTarget: node } = event;
          entering.current = (node.getRootNode() as Document | ShadowRoot).activeElement !== node;
        }}
        onMouseUp={(event) => {
          // WebKit 松手以后会把光标放到点的那儿，选中的就没了。拖着选过几个字的照人选的。
          const { selectionStart: from, selectionEnd: to, value: all } = event.currentTarget;
          if (entering.current && (from === to || to! - from! === all.length)) {
            event.preventDefault();
            event.currentTarget.select();
          }
          entering.current = false;
        }}
        onChange={(event) => write(event.target.value)} onBlur={take}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          const by = ({ ArrowUp: 1, ArrowDown: -1 } as Record<string, number>)[event.key];
          if (by !== undefined) {
            const from = (typed.current === null ? value : read(typed.current) ?? value) ?? 0;
            write(null);
            live(thousandth(from + by * step * (event.shiftKey ? 10 : 1)), false);
          } else if (event.key === 'Enter') {
            take();
            done();
          } else if (event.key === 'Escape') {
            write(null);
            if (!drag?.drop()) done();
            event.currentTarget.blur();
          } else {
            if (!event.metaKey && !event.ctrlKey) event.stopPropagation();
            return;
          }
          event.preventDefault();
          event.stopPropagation();
        }}
      />
      {unit ? <i>{unit}</i> : null}
    </label>
  );
}

export interface TaskHost {
  title: string;
  /** 这一块的记号，写在根上。 */
  mark: `data-${string}`;
  css: string;
  frames: Watched<{ n: number }>;
  view(): ReactNode;
  /** 标题右边那颗 ×。 */
  shut(): void;
  /** 不在打字时按的键。 */
  typed(event: KeyboardEvent): void;
  /** 焦点还给画面。 */
  back(): void;
}

const TYPED = 'input:not([type=radio]):not([type=checkbox])';
/** 整块面板。点里面的按钮不抢画面的焦点，方向键、撤销照样管用；有字正打着的先收下。 */
export const mountTask = (task: TaskHost) => (host: HTMLElement): (() => void) => {
  const root = createRoot(host);
  root.render(<CommentsLayer mark={task.mark}><Panel {...task} /></CommentsLayer>);
  return () => queueMicrotask(() => root.unmount());
};
function Panel({ title, css, frames, view, shut, typed, back }: TaskHost): ReactNode {
  useSyncExternalStore(frames.subscribe, frames.get);
  return (
    <section
      className="cds-tune-block" data-task="" aria-label={title}
      // 正打着的先收下，要在按下的这一刻、里面那一件拿住手上的一下之前：等失焦再收，会把刚拿的收掉。
      onPointerDownCapture={(event) => {
        const target = event.target as HTMLElement;
        if (target.closest(TYPED)) return;
        const on = (target.getRootNode() as Document | ShadowRoot).activeElement as HTMLElement | null;
        const number = target.closest('.tk-num');
        if (number) {
          if (on && !number.contains(on)) on.blur();
        } else if (on?.matches('input')) {
          on.blur();
          back();
        }
      }}
      onMouseDown={(event) => {
        const target = event.target as HTMLElement;
        if (!target.closest(`${TYPED}, .tk-num, [role=slider]`)) event.preventDefault();
      }}
      onKeyDown={(event) => {
        if (!event.defaultPrevented) typed(event.nativeEvent);
      }}
    >
      <style>{CSS + css}</style>
      <div className="tk-title"><span>{title}</span><button type="button" className="tk-pin tk-shut" data-id="shut" aria-label="收起这一栏" title="收起这一栏" onClick={shut}><Icon of={CLOSE} /></button></div>
      {view()}
    </section>
  );
}
