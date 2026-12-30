// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 裁剪面板：常用的一眼看全，不折叠、不一层层点进去。数都从 `crop.look()` 现取。 */
import { TuneControls } from '@openartifactsai/editor-kit/react';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { CHECK, fillsOf, ICONS, sizeNote } from './crop-bar.ts';
import { GUIDES, USES, type Crop, type Guide } from './crop.ts';
import type { Desk } from './desk.ts';
import { Go, Icon, Line, Link, mountTask, Num, Part, Pin } from './task.tsx';
import type { Watched } from './watch.ts';

const of = (name: keyof typeof ICONS): string => (ICONS[name] as { svg: string }).svg;
const SVG = {
  swap: '<rect x="3" y="9" width="12" height="12" rx="2"/><path d="M10 5.5V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-.5"/>',
  level: '<path d="M3 12h4M17 12h4"/><circle cx="12" cy="12" r="5"/><path d="M12 12h.01"/>',
  line: '<path d="M4.5 17.5 19.5 8"/><circle cx="4.5" cy="17.5" r="1.8"/><circle cx="19.5" cy="8" r="1.8"/>',
  quad: '<path d="M7 5 18 7l3 12-18-1.5z"/>',
  helper: '<rect x="4.2" y="8" width="15.6" height="11.8" rx="3.6"/><path d="M12 8V4.9M1.9 12.6v2.6M22.1 12.6v2.6M9.2 12.8v1.9M14.8 12.8v1.9"/><circle cx="12" cy="3.7" r="1.2"/>',
};
const RAINBOW = 'conic-gradient(#f55, #fc3, #5c5, #3cc, #55f, #c4c, #f55)';
const CSS = `
.cr-tiles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; }
.cds-tune-block .tk-tile { display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 3px; height: 42px; padding: 0 0 3px; border: 0; border-radius: 7px; background: var(--cds-fill-control); font-size: var(--cds-font-size-footnote); line-height: 15px; white-space: nowrap; }
.cds-tune-block .tk-tile[data-on] { background: var(--cds-fill-accent); color: var(--cds-on-accent); }
.tk-tile i { box-sizing: border-box; border: 1.5px solid currentColor; border-radius: 2px; opacity: .75; }
.tk-tile[data-id=free] i { border-style: dashed; }
.cr-shape { display: flex; align-items: center; justify-content: center; height: 19px; }
.cr-uses { display: flex; flex-wrap: wrap; }
.cds-tune-block .cr-uses .tk-tile { flex: 1 1 auto; height: 27px; justify-content: center; padding: 0 5px; }
.cr-own { display: grid; grid-template-columns: auto 1fr auto 1fr; align-items: center; gap: 6px; }
.cr-own > span { color: var(--cds-text-muted); }
.im-rule-top[hidden] { display: none; }
.im-rule-dial { position: relative; height: 32px; overflow: hidden; border-radius: 7px; background: var(--cds-fill-control); touch-action: none; cursor: ew-resize; }
.im-rule-dial svg { position: absolute; left: 50%; top: 3px; pointer-events: none; }
.im-rule-dial line { stroke: currentColor; stroke-width: 1; opacity: .34; }
.im-rule-dial line.big { opacity: .75; }
.im-rule-dial circle { fill: currentColor; }
.im-rule-dial > i { position: absolute; left: 50%; top: 3px; width: 2px; height: 26px; margin-left: -1px; border-radius: 1px; background: var(--cds-fill-accent); }
.cr-sw { display: flex; gap: 7px; align-items: center; min-height: 26px; }
.cds-tune-block .cr-sw > * { position: relative; flex: none; box-sizing: border-box; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 50%; box-shadow: inset 0 0 0 1px rgb(127 127 127 / .5); }
.cds-tune-block .cr-sw > [data-on] { box-shadow: inset 0 0 0 1px rgb(127 127 127 / .5), 0 0 0 2px var(--cds-page-bg), 0 0 0 4px var(--cds-fill-accent); }
.cr-sw input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.cr-sw > label:focus-within { outline: 2px solid var(--cds-fill-accent); outline-offset: 5px; }
.cds-tune-block .cr-sw > .tk-go { width: auto; margin-left: auto; padding: 0 10px; min-height: 26px; border-radius: 13px; box-shadow: none; }
.cr-tune .cds-tune-field:not(:has(.cds-tune-swatches)) { position: relative; display: grid; grid-template-columns: 76px minmax(0, 1fr); align-items: center; column-gap: 6px; min-height: 28px; }
.cr-tune .cds-tune-label { white-space: nowrap; font-weight: 600; color: inherit; }
.cr-tune .cds-tune-field > legend.cds-tune-label { position: absolute; inset: 0 auto 0 0; width: auto; margin: 0; display: flex; align-items: center; }
.cr-tune .cds-tune-segments { grid-column: 2; }
.cr-tune[data-lines] .cds-tune-field:not(:has(.cds-tune-swatches)) { grid-template-columns: 44px minmax(0, 1fr); }
.cr-tune .cds-tune-segment { padding-left: 0; padding-right: 0; }`;
const HOW = '打字，或按住名字左右拖；上下键一次 1，按住 Shift 一次 10';

export interface CropPanelHost {
  crop: Crop;
  desk: Desk;
  frames: Watched<{ n: number }>;
  /** 照片边上的颜色。 */
  tone(): string;
  ruler(host: HTMLElement): () => void;
  /** 请助手裁几个给我挑；词表里还没有是 `null`，不摆。 */
  helper: { label: string; run(): void };
  /** 手按着一根拨杆：外框让开。 */
  pressing(on: boolean): void;
  shut(): void;
  /** 不在打字时按的键。 */
  typed(event: KeyboardEvent): void;
  back(): void;
}

export const cropPanel = (host: CropPanelHost): ((box: HTMLElement) => () => void) => mountTask({ title: '裁剪', mark: 'data-crop-layer', css: CSS, frames: host.frames, shut: host.shut, typed: host.typed, back: host.back, view: () => <View {...host} /> });

function Shape({ ratio }: { ratio: number }): ReactNode {
  const h = ratio > 19 / 16 ? 19 / ratio : 16;
  return <span className="cr-shape"><i style={{ width: Math.max(6, h * ratio), height: Math.max(5, h) }} /></span>;
}
function Dial({ ruler }: Pick<CropPanelHost, 'ruler'>): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => ruler(box.current!), [ruler]);
  return <div ref={box} />;
}
const none = (): void => {};
const no = (): null => null;
const yes = (): boolean => true;

function View({ crop, desk, tone, ruler, helper, pressing }: CropPanelHost): ReactNode {
  const { on, tool, sides, sizes, guide, use, leveling } = crop.state.get();
  // 得一直是同一个：换了，按着的那根拨杆就当是松手。
  const held = useRef(false);
  const onHold = useRef((down: boolean) => {
    if (down === held.current) return;
    held.current = down;
    pressing(down);
    if (!down) crop.done();
  }).current;
  if (!on || !desk.paper()) return null;
  const look = crop.look();
  const busy = tool === 'quad';
  const own = (i: 0 | 1, label: string): ReactNode => <Num id={i ? 'own-b' : 'own-a'} label={label} value={look.own[i]} digits={(look.own[i] ?? 0) % 1 ? 2 : 0} live={(v) => crop.own(i, v)} done={crop.done} />;
  const place = (what: 'left' | 'top' | 'width' | 'height', label: string, value: number, name = label): ReactNode => <Num id={what} label={label} name={name} value={value} title={HOW} live={(v, down) => crop.number(what, v, down)} done={crop.done} />;
  const { fill } = look;
  const fills = fillsOf(['jpeg', 'cmyk'].includes(desk.paper()!.kind), tone());
  const mine = fill !== 'blur' && !fills.some(({ id }) => id === fill);
  const note = sizeNote(look);
  return (
    <div className="tk" data-crop-panel="">
      <Part id="ratio" title="比例" off={busy}>
        <div className="cr-tiles">
          {look.ratios.map(({ id, label, ratio, tip }) => <button type="button" key={id} className="tk-tile" data-id={id} data-on={look.ratio === id || undefined} aria-pressed={look.ratio === id} title={tip} onClick={() => crop.ratio(id)}><Shape ratio={ratio} />{label}</button>)}
          <button type="button" className="tk-tile" data-id="swap" title="横的换成竖的，竖的换成横的" disabled={!look.swappable} onClick={crop.swap}><span className="cr-shape"><Icon of={SVG.swap} /></span>换横竖</button>
        </div>
        <div className="cr-own"><span>自己填</span>{own(0, '宽')}<span>:</span>{own(1, '高')}</div>
      </Part>
      <Part id="use" title="用在哪儿" off={busy}>
        <div className="cr-tiles cr-uses">{USES.map(({ id, label, tip }) => <button type="button" key={id} className="tk-tile" data-id={id} data-on={use?.id === id || undefined} aria-pressed={use?.id === id} title={tip} onClick={() => crop.use(id)}>{label}</button>)}</div>
      </Part>
      <Part id="rect" title="位置和大小" off={busy} right={<Link data-id="whole" disabled={look.full} title="框拉回和整张一样大" onClick={crop.all}>用回整张</Link>}>
        <div className="tk-row">{place('left', '左', look.rect[0], '离左边')}{place('top', '上', look.rect[1], '离上边')}{place('width', '宽', look.rect[2])}{place('height', '高', look.rect[3])}</div>
      </Part>
      <Part id="tilt" title="角度" off={busy} right={<><Link data-id="zero" disabled={look.tilt === 0} onClick={crop.zero}>归零</Link><div style={{ width: 78 }}><Num id="tilt" label="转" name="角度" value={look.tilt} digits={1} unit="°" step={0.1} live={crop.tilt} done={crop.done} /></div></>}>
        <Dial ruler={ruler} />
        <div className="tk-row">
          <Go icon={SVG.level} data-id="level" disabled={leveling} title="从照片里找地平线、桌边这样的长线，照它摆平" onClick={() => void crop.level()}>{leveling ? '正在找…' : '自动摆平'}</Go>
          <Go icon={SVG.line} on={tool === 'line'} data-id="line" title="在照片上照着该平或该直的地方画一条线" onClick={crop.line}>照着画一条线</Go>
        </div>
      </Part>
      <Line id="pose" title="方向" off={busy}>
        <div className="tk-row">{([['left', '左转'], ['right', '右转'], ['mirror', '左右翻'], ['flip', '上下翻']] as const).map(([way, label]) => <Go key={way} icon={of(way)} data-id={`turn-${way}`} aria-label={label} title={label} onClick={() => crop.turn(way)} />)}</div>
      </Line>
      <Line id="quad" title="四角拉正">
        <div className="tk-row">{busy ? <>
          <Go on data-id="quad-go" disabled={!look.ready} title="四个角围着的那一块摊成正的（回车）" onClick={crop.square}>拉正</Go>
          <Go data-id="quad-stop" title="不拉了（Esc）" onClick={crop.put}>不拉了</Go>
        </> : <>
          <Go {...(look.squared ? {} : { icon: SVG.quad })} data-id="quad" title="斜着拍的纸、海报、门窗：把四个点拖到它的四个角上" onClick={crop.quad}>{look.squared ? '再拖一下' : '拖四个角'}</Go>
          {look.squared ? <Go data-id="quad-off" title="回到没拉正的照片" onClick={crop.unsquare}>不要了</Go> : null}
        </>}</div>
      </Line>
      <Part id="pad" title="扩边" off={busy} right={<><Link data-id="square" disabled={look.square} title="短的那两边补上边，补成一样长" onClick={crop.even}>补成正方形</Link><Pin on={sides} data-id="pad-lock" label={sides ? '四边一样宽' : '四边各是各的'} onClick={() => crop.set({ sides: !sides })} /></>}>
        <div className="tk-row">{['上', '右', '下', '左'].map((label, i) => <Num key={label} id={`pad-${i}`} label={label} name={`${label}边扩多少`} value={look.pad[i]!} live={(v, down) => crop.pad(i, v, down)} done={crop.done} />)}</div>
        <div className="cr-sw" role="group" aria-label="边上填什么">
          {fills.map(({ id, label, css }) => <button type="button" key={label} data-id={`fill-${id}`} data-on={fill === id || undefined} aria-pressed={fill === id} aria-label={label} title={label} style={{ background: id === 'none' ? CHECK : css }} onClick={() => crop.fill(id)} />)}
          <label data-id="fill-own" data-on={mine || undefined} title="自己挑颜色" style={{ background: mine ? fill : RAINBOW }}><input type="color" aria-label="自己挑颜色" value={/^#[0-9a-f]{6}$/i.test(fill) ? fill : '#ffffff'} onChange={(event) => crop.fill(event.target.value, true)} onBlur={crop.done} /></label>
          <Go on={fill === 'blur'} data-id="fill-blur" title="照片自己放大、变模糊，垫在边上" onClick={() => crop.fill('blur')}>照片模糊</Go>
        </div>
      </Part>
      <div className="cr-tune tk-part" data-part="round" data-off={busy || undefined} inert={busy || undefined}>
        <TuneControls controls={[{ id: 'round', label: '圆角', kind: 'slider', min: 0, max: 100, step: 1, value: 0 }]} inputs={{ round: look.round }} isEnabled={yes} idle={no} onInput={(_, value) => crop.round(Number(value), held.current)} onHold={onHold} onPeek={none} />
      </div>
      <Line id="size" title="成品多大" off={busy}>
        <div className="tk-row">
          <Num id="out-w" label="宽" name="成品多宽" value={look.out.w} live={(v, down) => crop.size(0, v, down)} done={crop.done} />
          <Num id="out-h" label="高" name="成品多高" value={look.out.h} live={(v, down) => crop.size(1, v, down)} done={crop.done} />
          <Pin on={sizes} data-id="size-lock" label={sizes ? '宽和高一起变' : '宽和高各改各的（框跟着换比例，照片不压扁）'} onClick={() => crop.set({ sizes: !sizes })} />
        </div>
      </Line>
      {note ? <div className="tk-head" style={{ marginTop: -8 }}><span className="tk-note" data-id="size-note">{note}</span><Link data-id="real" onClick={crop.real}>照框里的</Link></div> : null}
      <div className="cr-tune tk-part" data-lines="" data-part="guide" data-off={busy || undefined} inert={busy || undefined}>
        <TuneControls controls={[{ id: 'guide', label: '参考线', kind: 'choice', value: 'third', options: GUIDES.map(([value, label]) => ({ value, label })) }]} inputs={{ guide }} isEnabled={yes} idle={no} onInput={(_, value) => crop.guide(value as Guide)} onHold={none} onPeek={none} />
      </div>
      <Part id="helper" title="" off={tool !== null}><Go icon={SVG.helper} data-id="helper" onClick={helper.run}>{helper.label}</Go></Part>
      <Part id="end" title="" off={busy}>
        <div className="tk-row"><Go data-id="blank" title="四周一样颜色的边去掉" onClick={crop.blank}>去掉四周的空白</Go><Go data-id="reset" disabled={look.plain} title="裁的、转的、扩的、拉正的都不要了（能撤销）" onClick={crop.reset}>恢复成没裁过</Go></div>
      </Part>
    </div>
  );
}
