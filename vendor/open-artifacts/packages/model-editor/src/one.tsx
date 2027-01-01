// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 「这一件」：选着的几件的颜色、粗糙、金属、大小、位置、转动。写的都是眼前的数；拨着、挑着的只在画面上变，松手算一步。几件不一样的写「不一样」。 */
import { CommentsLayer, TuneControls } from '@openartifactsai/editor-kit/react';
import type { ProposalControl } from '@openartifactsai/runtime';
import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { numberIn, type Look, type Numbers, type Typed } from './numbers.ts';
import type { Watched } from '@openartifactsai/editor-kit/watched';

const COLORS = [['#2f62b5', '蓝'], ['#c8372d', '红'], ['#d9a441', '黄'], ['#2f7d57', '绿'], ['#d97b3a', '橙'], ['#f1ede4', '米白'], ['#2a2a2d', '黑'], ['#b98352', '原木']] as const;
const MANY = '不一样';
/** 现在的颜色不在里头时摆在头一个，一共还是八个。 */
export function swatches(now: string | null): { value: string; label: string; css: string }[] {
  const all = COLORS.map(([value, label]) => ({ value: value as string, label: label as string, css: value as string }));
  return now === null || all.some(({ value }) => value === now) ? all : [{ value: now, label: '现在的', css: now }, ...all].slice(0, 8);
}

/** 眼前选着的该写什么；一件都没选是 `null`。 */
export interface OneNow extends Numbers {
  /** 换了一件就是新的一串：正打着的字不带过去。 */
  key: string;
  /** 正好一件、有几种料时，一种一个色块。 */
  kinds: string[];
  kind: number;
  /** 没有自己的料可换的是 `null`。 */
  look: Look | null;
  /** 也用着这种料的另外几件。 */
  shared: number;
  many: boolean;
  /** 大的模型照米写，小的照厘米。 */
  metres: boolean;
}
export interface OneHost {
  touch: boolean;
  now(): OneNow | null;
  changes: Watched<{ n: number }>;
  pickKind(k: number): void;
  paint(one: { color: string } | { rough: number } | { metal: number } | { plain: boolean }): void;
  type(to: Typed): void;
  /** 手按着一根拨杆；松开算一步。 */
  hold(on: boolean): void;
  escape(): boolean;
}

/** 画进 `into`，回答收掉它的函数。 */
export function mountOne(into: HTMLElement, host: OneHost): () => void {
  const root = createRoot(into);
  root.render(<CommentsLayer mark="data-one-layer" onEscape={host.escape}><One {...host} /></CommentsLayer>);
  return () => queueMicrotask(() => root.unmount());
}

function One(host: OneHost): ReactNode {
  const { touch, changes, pickKind, paint, type, hold } = host;
  useSyncExternalStore(changes.subscribe, changes.get);
  const now = host.now();
  if (!now) return <Frame touch={touch}><p className="td-none">先点一样东西，或在清单里选一件。</p></Frame>;
  const { look, kinds, kind, place, spin, size, metres, key } = now;
  const slider = (id: string, label: string, value: number | null, more: object = {}): ProposalControl => ({ id, label, kind: 'slider', min: 0, max: 100, step: 1, value: value === null ? 50 : Math.round(value * 100), ...more }) as ProposalControl;
  const open = look !== null && look.fixed === null;
  const controls = [
    ...(open ? [
      { id: 'color', label: '颜色', kind: 'color', value: look.color ?? '', swatches: swatches(look.color) } as ProposalControl,
      slider('rough', '粗糙', look.rough), slider('metal', '金属', look.metal),
      ...(look.pattern === undefined ? [] : [{ id: 'pattern', label: '花纹', kind: 'toggle', value: look.pattern } as ProposalControl]),
    ] : []),
    slider('size', '大小', size, { min: 20, max: Math.max(200, Math.round((size ?? 1) * 100)), unit: '%', ...(size === null ? { value: 100 } : {}) }),
  ];
  const mixed: Record<string, boolean> = { color: look?.color === null, rough: look?.rough === null, metal: look?.metal === null, size: size === null };
  const input = (id: string, value: unknown): void => {
    if (id === 'color') paint({ color: value as string });
    else if (id === 'pattern') paint({ plain: !(value as boolean) });
    else if (id === 'size') type({ size: (value as number) / 100 });
    else paint({ [id]: (value as number) / 100 } as { rough: number });
  };
  const by = metres ? 1 : 100;
  const three = (k: number, v: number): [number | null, number | null, number | null] => [0, 1, 2].map((n) => (n === k ? v : null)) as [number | null, number | null, number | null];
  return (
    <Frame touch={touch}>
      {kinds.length > 1 ? (
        <div className="td-kinds" role="radiogroup" aria-label="材质">
          <span>材质</span>
          {kinds.map((css, k) => <button key={k} type="button" role="radio" aria-checked={k === kind} aria-label={`第 ${k + 1} 种`} onClick={() => pickKind(k)}><i style={{ background: css }} /></button>)}
        </div>
      ) : null}
      {look?.fixed ? <p className="td-note">{look.fixed}</p> : null}
      <TuneControls
        key={`${key} ${kind}`} controls={controls} inputs={Object.fromEntries(controls.map((one) => [one.id, (one as unknown as { value: never }).value]))}
        isEnabled={() => true} idle={(id) => (mixed[id] ? MANY : null)} onInput={input} onHold={hold}
      />
      {open && now.shared > 0 ? <p className="td-note">{`另外 ${now.shared} 件也是这种材质，改${now.many ? '这几件' : '这一件'}不影响它们`}</p> : null}
      <Nums {...{ touch, label: '位置', unit: metres ? '米' : '厘米', step: metres ? 0.1 : 1, names: ['左右', '高', '前后'] }} id={key} values={place.map((v) => (v === null ? null : v * by))} set={(k, v) => type({ place: three(k, v / by) })} />
      <Nums {...{ touch, label: '转动', unit: '度', step: 5, names: ['仰俯', '左右', '歪斜'] }} id={key} values={spin} set={(k, v) => type({ spin: three(k, v) })} />
    </Frame>
  );
}

function Nums({ label, unit, names, values, step, touch, set, id }: { label: string; unit: string; names: readonly string[]; values: readonly (number | null)[]; step: number; touch: boolean; id: string; set(k: number, v: number): void }): ReactNode {
  return (
    <div className="td-nums">
      <span className="td-nums-label">{label}<small>{unit}</small></span>
      <div>{names.map((name, k) => <Num key={`${id} ${name}`} {...{ name, unit, step, touch }} label={`${label}${name}（${unit}）`} value={values[k] ?? null} set={(v) => set(k, v)} />)}</div>
    </div>
  );
}
/** 打字、回车或离开就算，读不成一个数的不改、回到原来的数；手机上两边有 − ＋。 */
function Num({ name, label, unit, value, step, touch, set }: { name: string; label: string; unit: string; value: number | null; step: number; touch: boolean; set(v: number): void }): ReactNode {
  const [text, write] = useState<string | null>(null);
  /** 这一下是点进来的：系统 WebKit 抬手时会把刚选中的字放掉，抬手再选一次，打的字才是换掉原来的。 */
  const entering = useRef(false);
  const shown = value === null ? null : Math.round(value * 10) / 10 + 0;
  const take = (said: string): void => {
    write(null);
    const n = numberIn(said, unit);
    // 和眼前写着的一样就不算改；填 0 除外：写着 0、其实差一点的，要落到正好。
    if (n !== null && (n !== shown || (n === 0 && value !== 0))) set(n);
  };
  const nudge = (way: number): void => take(String(Math.round(((shown ?? 0) + way * step) * 10) / 10));
  const side = (way: number): ReactNode => (touch ? <button type="button" disabled={shown === null} aria-label={`${label}${way < 0 ? '减' : '加'}一点`} onClick={(event) => { event.preventDefault(); nudge(way); }}>{way < 0 ? '−' : '＋'}</button> : null);
  return (
    <label className="td-num">
      <span>{name}</span>
      {side(-1)}
      <input
        inputMode="decimal" aria-label={label} placeholder={MANY} value={text ?? (shown === null ? '' : String(shown))}
        onChange={(event) => write(event.target.value)} onFocus={(event) => event.target.select()}
        onPointerDown={(event) => { entering.current = !event.currentTarget.matches(':focus'); }}
        onMouseUp={(event) => {
          if (!entering.current) return;
          entering.current = false;
          event.preventDefault();
          event.currentTarget.select();
        }} onBlur={() => text !== null && take(text)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') take(event.currentTarget.value);
          else if (shown !== null && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
            event.preventDefault();
            nudge(event.key === 'ArrowUp' ? 1 : -1);
          }
        }}
      />
      {side(1)}
    </label>
  );
}
const Frame = ({ touch, children }: { touch: boolean; children: ReactNode }): ReactNode => (
  <section className="cds-tune-block" data-tune-panel="" data-ios={touch ? '' : undefined} aria-label="这一件">
    <style>{STYLE}</style>
    <div className="cds-tune-block-scroll">{children}</div>
  </section>
);

const STYLE = `.cds-tune-block{flex:none}.cds-tune-block-scroll{gap:7px;overflow:visible;padding:2px 14px 10px}
.cds-tune-field:not(:has(.cds-tune-swatches)){display:grid;grid-template-columns:78px minmax(0,1fr);align-items:center;column-gap:6px;min-height:28px;white-space:nowrap}
.cds-tune-field>.cds-tune-label{white-space:nowrap}
.cds-tune-control:has(.cds-tune-idle){position:relative}.cds-tune-control:has(.cds-tune-idle) .cds-tune-value{visibility:hidden}.cds-tune-control .cds-tune-idle{position:absolute;top:0;left:34px;margin:0;padding:0;line-height:28px;font-size:12px}
.cds-tune-control:has(.cds-tune-swatches) .cds-tune-idle{left:auto;right:0;line-height:20px}
.td-none,.td-note{margin:0;color:var(--cds-text-muted);font-size:12px;line-height:16px}
.td-kinds{display:flex;align-items:center;gap:2px;flex-wrap:wrap}.td-kinds span{margin-right:6px}.td-kinds button{display:flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:6px;background:none;cursor:pointer}.td-kinds i{width:15px;height:15px;border-radius:4px;box-shadow:inset 0 0 0 .5px rgba(0,0,0,.3)}.td-kinds button[aria-checked=true] i{box-shadow:0 0 0 1.5px var(--cds-surface-raised,Canvas),0 0 0 3px var(--cds-fill-accent)}
.td-nums{display:grid;grid-template-columns:52px minmax(0,1fr);column-gap:6px;align-items:end}.td-nums-label{padding-bottom:5px;white-space:nowrap}.td-nums-label small{margin-left:3px;font-size:11px;color:var(--cds-text-muted)}.td-nums>div{display:flex;gap:5px}
.td-num{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:1px}.td-num span{font-size:11px;line-height:14px;color:var(--cds-text-muted)}.td-num input{box-sizing:border-box;width:100%;min-width:0;height:26px;padding:0 6px;border:0;border-radius:7px;background:var(--cds-fill-control);color:inherit;font:inherit;font-variant-numeric:tabular-nums}.td-num input::placeholder{color:var(--cds-text-muted);font-size:12px}
.td-num :is(input,button):focus-visible,.td-kinds button:focus-visible{outline:2px solid var(--cds-fill-accent);outline-offset:1px}
[data-ios] .cds-tune-block-scroll{padding:4px 16px 12px;gap:8px}[data-ios] .cds-tune-field:not(:has(.cds-tune-swatches)){grid-template-columns:96px minmax(0,1fr)}
@media (max-width:389px){[data-ios] .cds-tune-swatches{display:grid;grid-template-columns:repeat(4,max-content);justify-content:space-between}}
[data-ios] .td-nums{display:block}[data-ios] .td-nums-label{display:block;padding:4px 0 2px}[data-ios] .td-nums>div{flex-direction:column;gap:6px}[data-ios] .td-num{flex-direction:row;align-items:center;gap:6px}[data-ios] .td-num span{flex:0 0 46px;font-size:15px;line-height:20px;color:inherit}[data-ios] .td-num input{height:44px;font-size:16px;text-align:center}[data-ios] .td-num button{flex:none;width:52px;height:44px;border:0;border-radius:9px;background:var(--cds-fill-control);color:inherit;font-size:19px}[data-ios] .td-num button:disabled{opacity:.4}
[data-ios] .td-kinds button{width:44px;height:44px}[data-ios] .td-kinds i{width:24px;height:24px}[data-ios] .td-note{font-size:13px;line-height:18px}[data-ios] .cds-tune-control .cds-tune-idle{left:42px;line-height:44px}`;
