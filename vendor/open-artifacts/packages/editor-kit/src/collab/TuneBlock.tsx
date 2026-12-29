// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 调整面板那一块里头的内容（`docs/design.md`「调整」）。名字和那排页签、收起、弹成小窗是外框画的；这里只画里面：
 * 控件、「来自批注」、还原和采纳、内容变过、还没有面板时的输入框。显示什么由 `tune/body.ts` 算。
 *
 * 画在批注层里（`cds/layer.tsx`）：样式在那里，按键和按下也不会漏给编辑器。高度听装它的地方的：放不下先收紧排法，
 * 还放不下中间滚。
 */
import { isComposingKey } from '@openartifactsai/ui';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import type { ProposalInputs } from '@openartifactsai/runtime';
import type { PanelBody, TuneBody } from '../tune/body.ts';
import { watchFit } from '../tune/fit.ts';
import { Button, cn, Icon } from './cds/cds.tsx';
import { CommentsLayer } from './cds/layer.tsx';
import { handedWords } from './talk.ts';
import { TuneControls, usePicks, type Looking } from './TunePanel.tsx';

export interface TuneBlockActions extends Looking {
  onInput(id: string, value: unknown): void;
  onPreset(inputs: ProposalInputs): void;
  onHold?(on: boolean): void;
  onAdopt(): void;
  onReset(): void;
  /** 去看这样拨出的毛病在哪。不给就只写那一句。 */
  onSeek?(): void;
  /** 退掉刚才的采纳。给了，「还原」那颗的位置就是「撤销」（浮窗里没有底边那颗撤销）。 */
  onUndo?(): void;
  /** 请助手照现在的重做。 */
  onRedo(): void;
  /** 去那条批注。不给就不写「来自批注」（浮窗里没有批注可去）。 */
  onThread?(thread: string): void;
  /** 还没有面板时发出去一句话；没发成回 `false`，字留着。 */
  onWish(text: string): Promise<boolean>;
  onWishText(text: string): void;
  /** 那句话写下了但没送到，再送一次。 */
  onResend(thread: string): void;
  /** 焦点在控件上时按的键（撤销键要退内容的）。 */
  onKeyDown?(event: ReactKeyboardEvent): void;
}

export interface TuneBlockProps extends TuneBlockActions {
  body: TuneBody;
  /** 色板的值变成 CSS 颜色。 */
  paint?(value: string): string;
  /** 这几个控件描出来，头一个滚进看得见的地方。 */
  lit?: ReadonlySet<string>;
  /** 这里打不打得了字（iPhone 的浮窗不行）。 */
  typing?: boolean;
  /** 这块面板的内容挂上页面了（高已经是它的）；拿掉、换成别的时说 `null`。这一层分几拍才挂好，外面看不出是哪一拍。 */
  onDrawn?(id: string | null): void;
}

/** 下面还有没露出来的控件。 */
function useMore(of: string | null): { ref: { current: HTMLDivElement | null }; more: boolean } {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const region = ref.current;
    if (!region) return;
    const look = (): void => setMore(region.scrollHeight - region.scrollTop - region.clientHeight > 4);
    const size = new ResizeObserver(look);
    size.observe(region);
    for (const child of region.children) size.observe(child);
    region.addEventListener('scroll', look, { passive: true });
    look();
    return () => {
      size.disconnect();
      region.removeEventListener('scroll', look);
    };
  }, [of]);
  return { ref, more };
}

function Stale({ stale: { redo, started }, readOnly, onRedo }: { stale: NonNullable<PanelBody['stale']>; readOnly: boolean; onRedo(): void }): ReactNode {
  return (
    <div className="cds-tune-stale" role="status">
      <span>内容变过了，这块是照旧样子做的</span>
      {redo === 'sent' ? (
        <span className="cds-tune-told">{handedWords(started)}</span>
      ) : (
        <>
          {redo === 'failed' || redo === 'unheard' ? <span className="cds-tune-problem">{redo === 'failed' ? '没送到，再点一次' : '没听到回音，可以再点一次'}</span> : null}
          {readOnly ? null : <Button className="cds-tune-button" busy={redo === 'sending'} disabled={redo === 'sending'} onClick={onRedo}>请助手照现在的重做</Button>}
        </>
      )}
    </div>
  );
}

function Panel({ body, paint, lit, typing, ...actions }: TuneBlockActions & { body: PanelBody } & Pick<TuneBlockProps, 'paint' | 'lit' | 'typing'>): ReactNode {
  const { ref, more } = useMore(body.id);
  useEffect(() => {
    if (lit?.size) ref.current?.querySelector('[data-lit]')?.scrollIntoView({ block: 'nearest' });
  }, [lit]);
  const locked = body.readOnly || body.busy;
  const picks = usePicks(actions, locked);
  const done = <span className="cds-tune-done"><Icon name="Check" size="xs" />已采纳</span>;
  return (
    <>
      <div ref={ref} className="cds-tune-block-scroll">
        {body.stale ? <Stale stale={body.stale} readOnly={body.readOnly} onRedo={actions.onRedo} /> : null}
        {body.presets?.length ? (
          <div className="cds-tune-presets" role="group" aria-label="预设">
            {body.presets.map((preset, index) => (
              <Button key={`${index}:${preset.label}`} className="cds-tune-button" disabled={locked} {...picks.on(preset.inputs)} onClick={() => { picks.picking(); actions.onPreset(preset.inputs); }}>{preset.label}</Button>
            ))}
          </div>
        ) : null}
        <TuneControls controls={body.controls} inputs={body.inputs} isEnabled={body.enabled} idle={body.idle} disabled={locked} paint={paint} lit={lit} typing={typing} onInput={actions.onInput} onHold={actions.onHold} onPeek={actions.onPeek} onName={actions.onName} onTapped={actions.onTapped} />
      </div>
      <div className="cds-tune-block-foot" data-more={more || undefined}>
        <div className="cds-tune-trouble" role="status" data-hidden={body.trouble?.hidden || undefined}>
          {body.trouble ? <span title={body.trouble.text}>{body.trouble.text}</span> : null}
          {body.trouble?.go && actions.onSeek ? <button type="button" className="cds-tune-link" data-goto="" onClick={actions.onSeek}>看看</button> : null}
        </div>
        {/* Always there, so a line appearing is read out; empty, it takes no room. */}
        <div className={cn('cds-tune-block-note', body.note?.tone === 'problem' && 'cds-tune-problem', !body.note && 'cds-tune-words')} role="status">
          {body.note?.text ?? body.adopted ?? ''}
        </div>
        <div className="cds-tune-block-row">
          {actions.onThread ? (
            <button type="button" className="cds-tune-from" data-goto="" title={body.from} onClick={() => actions.onThread?.(body.thread)}>
              {body.from ? `来自批注：${body.from}` : '看那条批注'}
            </button>
          ) : <span className="cds-tune-from" />}
          {body.adopted !== null && !actions.onUndo ? done : body.readOnly ? null : (
            <span className="cds-tune-actions">
              {actions.onUndo ? <Button variant="ghost" className="cds-tune-button" onClick={actions.onUndo}>撤销</Button>
                : <Button variant="ghost" className="cds-tune-button" disabled={!body.canReset} onClick={actions.onReset}>还原</Button>}
              {body.adopted !== null ? done : <Button variant="primary" className="cds-tune-button" disabled={!body.canAdopt} busy={body.busy} onClick={actions.onAdopt}>采纳</Button>}
            </span>
          )}
        </div>
      </div>
    </>
  );
}

function Empty({ wish, readOnly, text, failed, onWishText, onWish, onResend, onThread }:
  Extract<TuneBody, { kind: 'empty' }> & Pick<TuneBlockActions, 'onWishText' | 'onWish' | 'onResend' | 'onThread'>): ReactNode {
  const busy = wish?.state === 'sending';
  const send = (): void => {
    if (text.trim() && !busy) void onWish(text);
  };
  return (
    <div className="cds-tune-block-scroll">
      <p className="cds-tune-none">还没有能调的</p>
      {readOnly ? null : (
        <div className="cds-tune-ask">
          <textarea
            className="cds-tune-wish cds-text-entry-floored"
            aria-label="想怎么调"
            placeholder="想怎么调？比如卡片疏一点还是密一点"
            rows={2}
            value={text}
            onChange={(event) => onWishText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.shiftKey || isComposingKey(event.nativeEvent)) return;
              event.preventDefault();
              void send();
            }}
          />
          <Button variant="primary" className="cds-tune-button" disabled={!text.trim() || busy} busy={busy} onClick={() => void send()}>发送</Button>
        </div>
      )}
      <div className="cds-tune-told" role="status">
        {failed ? <span className="cds-tune-problem">没发出去，再试一次</span> : wish?.state === 'sent' ? handedWords(wish.started === true) : wish?.state === 'sending' ? '正在发…' : null}
        {!failed && wish?.state === 'unsent' && wish.thread ? (
          <>
            <span className="cds-tune-problem">{wish.why ?? '写下了，还没送到'}</span>
            <button type="button" className="cds-tune-link" onClick={() => onResend(wish.thread!)}>再发一次</button>
          </>
        ) : null}
        {!failed && wish?.state === 'replied' && wish.thread ? (
          <>
            <span>助手回了话</span>
            <button type="button" className="cds-tune-link" data-goto="" onClick={() => onThread?.(wish.thread!)}>去看看</button>
          </>
        ) : null}
      </div>
    </div>
  );
}

export function TuneBlockContent({ body, paint, lit, typing, onDrawn, ...actions }: TuneBlockProps): ReactNode {
  const ref = useRef<HTMLElement>(null);
  // 每次画完重看：里头有什么变了。
  useLayoutEffect(() => (ref.current ? watchFit(ref.current) : undefined));
  // 排法收紧过以后才说。
  const panel = body.kind === 'panel' ? body.id : null;
  useLayoutEffect(() => {
    if (panel === null) return;
    onDrawn?.(panel);
    return () => onDrawn?.(null);
  }, [panel, onDrawn]);
  // 按过的按钮做完就灰掉或换掉：焦点留在这一块上，Esc、撤销键还到得了。
  const stay = <A extends unknown[]>(run: (...args: A) => void) => (...args: A): void => {
    ref.current?.focus({ preventScroll: true });
    run(...args);
  };
  return (
    <section
      ref={ref}
      tabIndex={-1}
      className="cds-tune-block"
      data-tune-panel=""
      data-state={body.kind}
      aria-label="调整"
      onKeyDown={(event) => !event.defaultPrevented && !isComposingKey(event.nativeEvent) && !(event.target as HTMLElement).matches('input[type="text"], textarea') && actions.onKeyDown?.(event)}
    >
      {body.kind === 'panel' ? (
        <Panel key={body.id} body={body} paint={paint} lit={lit} typing={typing} {...actions} onPreset={stay(actions.onPreset)} onAdopt={stay(actions.onAdopt)} onReset={stay(actions.onReset)} {...(actions.onUndo ? { onUndo: stay(actions.onUndo) } : {})} onRedo={stay(actions.onRedo)} />
      ) : body.kind === 'empty' ? (
        <Empty {...body} onWishText={actions.onWishText} onWish={actions.onWish} onResend={actions.onResend} onThread={actions.onThread} />
      ) : null}
    </section>
  );
}

/** 挂进外框给的格子里用这一个：自带批注层。`onEscape`：焦点在里面时按 Esc（层外听不到）。 */
export function TuneBlock({ onEscape, ...props }: TuneBlockProps & { onEscape?(): boolean }): ReactNode {
  return (
    <CommentsLayer style={{ display: 'flex', flex: '1 1 auto', flexDirection: 'column', minHeight: 0 }} onEscape={onEscape} mark="data-tune-layer">
      <TuneBlockContent {...props} />
    </CommentsLayer>
  );
}
