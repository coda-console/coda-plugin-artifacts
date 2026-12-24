// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 批注画出来的部分：正文边上的标记、贴着那段字的气泡、选中字后的「批注」、列表。卡片和列表是 editor-kit 的，和白板同一套。 */
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AllComments, Avatar, CommentComposer, CommentPopover, CommentsLayer, GoneCard, NearCard, ThreadCard, commentListRoom, panelDocked, useChromeRoom, useNearChrome, type CommentPopoverProps } from '@openartifactsai/editor-kit/react';
import type { CommentThread } from '@openartifactsai/runtime';
import { BESIDE, GUTTER, MARK, WORDS } from './choices.ts';
import { draftOf } from './keeper.ts';
import type { Remarks, RemarksLayout } from './remarks.ts';
import type { Box } from './sheet.ts';
import type { Panels } from './tuning.ts';

const CARD_WIDTH = 330;
const EDGE = 8;
/** 气泡上下至少要有这么多地方才放在那一边。 */
const ENOUGH = 280;
/** 引文露着的那一截：太长的只看开头，滚出去的按到头算。 */
function shown(quote: Box, height: number): { top: number; bottom: number } {
  const clamp = (value: number): number => Math.min(Math.max(value, EDGE), height - EDGE);
  return { top: clamp(quote.top), bottom: clamp(quote.bottom - quote.top > height / 2 ? quote.top + 28 : quote.bottom) };
}

/** editor-kit 的气泡是照它自己 36 像素的标记摆的：给一个假想的标记，气泡就落在引文的正下方或正上方。 */
const KIT = { beside: 42, under: 10, over: 46 };

/** 气泡贴着引文：下面放得下就在下面，不然上面。滚出去的按露着的那一头算，太长的只看开头。 */
function near(quote: Box, { width, height }: RemarksLayout): NonNullable<CommentPopoverProps['pin']> {
  const { top, bottom } = shown(quote, height);
  const flip = height - bottom < ENOUGH && top > height - bottom;
  const left = Math.max(EDGE, Math.min(quote.left, width - EDGE - CARD_WIDTH));
  return { left: left - KIT.beside, top: flip ? top - KIT.over : bottom + KIT.under, flip };
}

function Mark({ remarks, id, top }: { remarks: Remarks; id: string; top: number }): ReactNode {
  const { comments } = remarks;
  const thread = comments.store((s) => s.threads.find((one) => one.id === id));
  /** 是一条没发出去的草稿：它的锚。 */
  const begun = draftOf(id);
  const open = comments.store((s) => (begun === null ? s.active === id : s.draft === begun));
  const agent = remarks.layout((s) => s.agent);
  const first = thread?.messages[0];
  const byAgent = first?.author.kind === 'agent';
  const own = !thread;
  const press = (): void => {
    const state = comments.store.getState();
    if (thread) state.setActive(open ? null : id);
    else if (begun !== null && !open) state.setDraft(begun);
  };
  return (
    <button
      type="button"
      data-mark={begun === null ? id : open ? 'draft' : 'parked'}
      data-ca-keep=""
      aria-label={thread ? `批注 · ${thread.label}${thread.status === 'resolved' ? '（已处理）' : ''}` : open ? '新批注' : '批注草稿'}
      aria-expanded={open}
      className={`cds-reset absolute flex items-center justify-center rounded-full rounded-tl-none border-0 p-0 cursor-[var(--cds-cursor-interactive)] outline-none focus-visible:outline-hidden focus-visible:shadow-focus ${own ? 'bg-fill-accent' : 'bg-surface-2 shadow-panel-sm'}`}
      style={{ top, right: 'var(--md-mark-right)', width: MARK.size, height: MARK.size, pointerEvents: begun !== null && open ? 'none' : 'auto', opacity: thread?.status === 'resolved' ? 0.6 : 1 }}
      onClick={press}
    >
      {/* 点得到的范围比看到的大。 */}
      <span aria-hidden style={{ position: 'absolute', inset: `${(MARK.size - MARK.touch) / 2}px` }} />
      <span className="flex rounded-full bg-surface-1">
        <Avatar name={byAgent ? agent.name : first?.author.name || comments.viewerName()} variant={byAgent ? 'agent' : 'default'} size="sm" />
      </span>
    </button>
  );
}

/** 卡片多高告诉正文（贴底时要让出来）；人在里面打字也说一声。 */
/** 告诉正文气泡占了底下多高：`under` 是气泡下面还让出去的那一截（Coda Artifacts）。 */
function Measured({ remarks, under, children }: { remarks: Remarks; under: number; children: ReactNode }): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current!;
    const tell = (): void => remarks.sized(element.offsetHeight + under);
    tell();
    const observer = new ResizeObserver(tell);
    observer.observe(element);
    return () => observer.disconnect();
  }, [remarks, under]);
  useEffect(() => () => remarks.typing(false), [remarks]);
  const inField = (target: EventTarget): boolean => target instanceof HTMLTextAreaElement;
  return (
    <div
      ref={ref}
      style={{ display: 'flex', flexDirection: 'column', flex: '0 1 auto', minHeight: 0 }}
      onFocus={(event) => inField(event.target) && remarks.typing(true)}
      onBlur={(event) => inField(event.target) && remarks.typing(false)}
    >
      {children}
    </div>
  );
}

function OpenCard({ remarks, panels }: { remarks: Remarks; panels: Panels }): ReactNode {
  const { comments } = remarks;
  const layout = remarks.layout();
  const draft = comments.store((s) => s.draft);
  const thread = comments.store((s) => (s.draft === null && s.active ? s.threads.find((one) => one.id === s.active) : undefined));
  const area = panels.usePanelArea(thread?.id ?? null);
  // 整份的批注由列表那边画。
  const writing = draft !== null && draft !== '';
  // 开着的那条在别处删掉了：说一声，写了一半的话还看得见。
  const gone = comments.store((s) => (s.draft === null && s.gone && !comments.isWhole(s.gone) ? s.gone : null));
  const open = writing || gone !== null || Boolean(thread && !comments.isWhole(thread));
  const listOpen = comments.store((s) => s.listOpen);
  const panelled = open && !writing && area !== undefined;
  const chrome = useNearChrome();
  const inset = useChromeRoom(chrome);
  // 「全部批注」开着时气泡让到它左边（和白板一样）；窄屏放不下两个，列表那边先收起来。
  const room = open ? commentListRoom(layout.width, listOpen, true) : 0;
  // 带面板的气泡自己画在正文上：底边浮着工具条，让开它那么高。
  const under = panelled ? inset.bottom : 0;
  const viewport = { width: layout.width, height: layout.height - under };
  const docked = panelDocked(viewport);
  /** 气泡左边还排得下的宽度。 */
  const free = layout.width - room;
  // 只有气泡一列、让开后正文太窄：气泡贴底，和手机上一样。
  const low = panelled && !docked && room === 0 && layout.width - BESIDE.lane - GUTTER.narrow - BESIDE.left < BESIDE.text;
  useLayoutEffect(() => {
    if (!low) return;
    remarks.dock(true);
    return () => remarks.dock(false);
  }, [remarks, low]);
  /** 带面板的气泡放在右边一列，正文让开它；和列表两列一起让不开时正文不动，气泡照普通批注贴着引文。 */
  const beside = panelled && !docked && !low && !panelDocked({ width: free, height: layout.height });
  useLayoutEffect(() => {
    if (!beside) return;
    remarks.makeWay(room);
    return () => remarks.makeWay(null);
  }, [remarks, beside, room]);
  // 气泡要贴着引文时，等引着的字带到眼前再摆：带面板的气泡摆一次就不挪了。
  const waiting = panelled && !beside && room > 0 && layout.brought !== (thread?.id ?? null);
  if (!open) return null;
  const { store } = comments;
  const close = (): void => (writing ? store.getState().setDraft(null) : gone ? store.getState().dismissGone() : store.getState().setActive(null));
  const key = thread?.id ?? (gone ? gone.id : 'draft');
  const card = (maxHeight: number): ReactNode => (
    <Measured remarks={remarks} under={under}>
      {gone ? (
        <GoneCard comments={comments} thread={gone} maxHeight={maxHeight} />
      ) : thread ? (
        <ThreadCard comments={comments} agent={layout.agent} thread={thread} state={remarks.detached(thread) ? 'orphaned' : 'ok'} maxHeight={maxHeight} foldReply={(docked || low) && area !== undefined} />
      ) : (
        <CommentComposer comments={comments} agent={layout.agent} anchor={draft!} />
      )}
    </Measured>
  );
  // 带面板的气泡要让着面板改的那一段，照旧画在正文上；别的交给外框贴着引文摆。
  if (chrome && !panelled) {
    const quote = layout.quote;
    const at = quote ? { left: quote.left, top: shown(quote, layout.height).top, width: quote.right - quote.left, height: shown(quote, layout.height).bottom - shown(quote, layout.height).top } : null;
    return (
      <NearCard key={key} chrome={chrome} at={at} about={key === 'draft' ? draft! : key} onClose={close}>
        {card}
      </NearCard>
    );
  }
  const place: Partial<CommentPopoverProps> = {
    ...(layout.quote && !beside ? { pin: near(layout.quote, { ...layout, width: free }) } : { corner: { x: free - EDGE - CARD_WIDTH, y: EDGE } }),
    // 外框接上以后右上浮着「批注」「调整」，带面板的气泡不摆到它们底下（关掉气泡的叉会被盖住）。
    ...(area !== undefined ? { panel: { area: waiting ? 'pending' : area, top: chrome ? inset.top : undefined, onPlaced: (card: Box) => thread && panels.onPlaced?.(thread.id, card) } } : docked ? { panel: { area: null } } : {}),
  };
  return (
    <CommentPopover key={key} viewport={low ? { ...viewport, docked: true } : viewport} onEscape={close} {...place}>
      {card}
    </CommentPopover>
  );
}

/** 选中了字：宽屏上是正文边上的小图标，和标记同一列；手机上在选区下面，写着「批注」（系统的菜单在选区上面）。 */
function Begin({ remarks }: { remarks: Remarks }): ReactNode {
  const { picked, width, height } = remarks.layout();
  if (!picked || picked.bottom < 0 || picked.top > height) return null;
  const narrow = panelDocked({ width, height });
  // 选区贴着顶上时，系统的菜单会翻到下面来：再往下让一截。
  const below = picked.bottom + (picked.top < 64 ? 64 : 18);
  const style = narrow
    ? { top: Math.min(below, height - MARK.touch - EDGE), left: Math.min(Math.max(EDGE, (picked.left + picked.right) / 2 - 42), width - 92) }
    : { top: Math.max(EDGE, picked.top), right: 'var(--md-mark-right)' };
  return (
    <button
      type="button"
      className={narrow ? 'md-begin' : 'md-begin small'}
      style={style}
      aria-label="批注选中的字"
      title={WORDS.comment}
      // 不抢走选区和焦点。
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => remarks.begin()}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9 9 0 0 1-3.9-.9L3 20.5l1.6-4.6A8.4 8.4 0 1 1 21 11.5Z" /></svg>
      {narrow ? WORDS.comment : null}
    </button>
  );
}

export function RemarksView({ remarks, panels, away }: { remarks: Remarks; panels: Panels; /** 正在看旧版本：都收起来。 */ away: boolean }): ReactNode {
  const { comments } = remarks;
  const { rail, pins, hidden, aside, agent, top } = remarks.layout();
  const known = comments.store((s) => s.threads);
  if (away) return null;
  const note = (thread: CommentThread): string | null => (remarks.detached(thread) ? WORDS.detached : null);
  return (
    <>
      {rail
        ? createPortal(
            <CommentsLayer className="md-marks" mark="data-md-marks" onEscape={() => remarks.dismiss()}>
              <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', opacity: hidden || aside ? 0 : 1, visibility: hidden || aside ? 'hidden' : 'visible', transition: 'opacity 160ms, visibility 160ms' }}>
                {pins.map(({ id, top: at }) => (
                  <Mark key={id} remarks={remarks} id={id} top={at} />
                ))}
              </div>
            </CommentsLayer>,
            rail,
          )
        : null}
      <Begin remarks={remarks} />
      <CommentsLayer className="md-cards" mark="data-md-cards" onEscape={() => remarks.dismiss()}>
        <OpenCard remarks={remarks} panels={panels} />
      </CommentsLayer>
      {/* 列表的每一行要看原文还在不在，跟着线程和位置重画。 */}
      <AllComments key="list" comments={comments} agent={agent} top={top + EDGE} bottom="calc(12px + env(safe-area-inset-bottom, 0px))" words={WORDS} note={known.length > 0 ? note : undefined} lost={remarks.lost} />
    </>
  );
}
