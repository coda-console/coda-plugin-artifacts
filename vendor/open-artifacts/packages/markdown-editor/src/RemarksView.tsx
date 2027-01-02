// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 批注画出来的部分：正文边上的标记、贴着那段字的气泡、列表，还有「请助手做」的卡片和小条。卡片和列表是 editor-kit 的，和白板同一套。 */
import { ASK_TALL, AskCard, AskCorner, StripsView, watchCover, type Cover, type Strips } from '@openartifactsai/editor-kit/ask/react';
import type { Chrome, Rect } from '@openartifactsai/editor-kit/chrome';
import type { CommentThread } from '@openartifactsai/runtime';
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AllComments, asideStyle, AskMark, Avatar, CommentComposer, CommentPopover, CommentsLayer, GoneCard, NearCard, ThreadCard, TuneMark, commentListRoom, useNearChrome, type CommentPopoverProps } from '@openartifactsai/editor-kit/react';
import { MAYBE, MAYBE_MARK } from '@openartifactsai/editor-kit';
import type { DocAsk } from './ask.ts';
import { followHeight } from './card-height.ts';
import { MARK, WORDS } from './choices.ts';
import type { Pin, Remarks, RemarksLayout } from './remarks.ts';
import type { Box } from './sheet.ts';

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

/** 热区比看得见的标记每边多出多少。 */
const SPARE = (MARK.touch - MARK.size) / 2;

function Mark({ remarks, pin }: { remarks: Remarks; pin: Pin }): ReactNode {
  const { comments } = remarks;
  const { of: id, top, maybe } = pin;
  const thread = comments.store((s) => s.threads.find((one) => one.id === id));
  /** 是一条没发出去的草稿。 */
  const begun = id.startsWith('draft:');
  const open = comments.store((s) => (begun ? s.open !== null && id === `draft:${s.open.id}` : s.active === id));
  const agent = remarks.layout((s) => s.agent);
  const panel = comments.adapter.usePinPanel?.(id) ?? null;
  const first = thread?.messages[0];
  const titles = comments.adapter.useTitles?.();
  const byAgent = first?.author.kind === 'agent';
  /** 助手问人的、还没人答的：标记里画问号。 */
  const asking = thread?.status === 'open' && thread.mark?.choices !== undefined && !thread.messages.some((m) => m.author.kind === 'person');
  const own = !thread;
  const press = (): void => {
    // 开着的气泡先收（标记带 `data-ca-keep`，外框不替它收）：和气泡里那张小卡片一样。
    if (panel && !remarks.adding()) return comments.store.getState().setActive(null), panel.open();
    remarks.press(pin);
  };
  return (
    <button
      type="button"
      data-mark={!begun ? id : open ? 'draft' : 'parked'}
      data-maybe={maybe ? '' : undefined}
      data-ca-keep=""
      data-opens={panel ? 'tune' : undefined}
      aria-label={panel ? `调整 · ${panel.title}` : asking ? `助手想问你 · ${first!.text}` : thread ? `批注 · ${titles?.(thread) ?? thread.label}${thread.status === 'resolved' ? '（已处理）' : ''}` : open ? '新批注' : '批注草稿'}
      aria-expanded={panel ? false : open}
      className={`cds-reset absolute flex items-center justify-center rounded-full rounded-tl-none border-0 p-0 cursor-[var(--cds-cursor-interactive)] outline-none focus-visible:outline-hidden focus-visible:shadow-focus ${maybe ? '' : own ? 'bg-fill-accent' : 'bg-surface-2 shadow-panel-sm'}`}
      style={{ top, right: 'var(--md-mark-right)', width: MARK.size, height: MARK.size, pointerEvents: begun && open ? 'none' : 'auto', opacity: thread?.status === 'resolved' ? 0.6 : 1, ...(maybe ? { background: MAYBE_MARK.background } : {}) }}
      onClick={press}
    >
      {/* 点得到的范围比看到的大。标记离页边近（窄屏）时往左挪，不让页边切掉一截。 */}
      <span aria-hidden style={{ position: 'absolute', top: -SPARE, bottom: -SPARE, right: `calc(-1 * min(${SPARE}px, var(--md-mark-right)))`, left: `calc(min(${SPARE}px, var(--md-mark-right)) - ${2 * SPARE}px)` }} />
      {/* 圈画在里面一层：按钮自己的阴影留给键盘焦点。 */}
      {maybe ? <span aria-hidden style={{ position: 'absolute', inset: 0, borderRadius: 'inherit', boxShadow: MAYBE_MARK.boxShadow }} /> : null}
      <span className="flex rounded-full bg-surface-1" style={maybe ? { visibility: 'hidden' } : undefined}>
        {panel ? <TuneMark fresh={panel.fresh} /> : asking ? <AskMark /> : <Avatar name={byAgent ? agent.name : first?.author.name || comments.viewerName()} variant={byAgent ? 'agent' : 'default'} size="sm" />}
      </span>
    </button>
  );
}

/** 说着几处的，多出来的那几处边上各一个同色的小点，点了开同一条。 */
function Spare({ remarks, pin }: { remarks: Remarks; pin: Pin }): ReactNode {
  const { comments } = remarks;
  const thread = comments.store((s) => s.threads.find((one) => one.id === pin.of));
  const open = comments.store((s) => s.active === pin.of || (s.open !== null && pin.of === `draft:${s.open.id}`));
  return (
    <button
      type="button"
      className="cds-spare-pin"
      data-comment-spare={pin.of}
      data-ca-keep=""
      data-by-agent={thread?.messages[0]?.author.kind === 'agent' ? '' : undefined}
      data-open={open ? '' : undefined}
      aria-label={thread ? '同一条批注说的另一处' : '批注草稿说的另一处'}
      style={{ top: pin.top + MARK.size / 2, right: `calc(var(--md-mark-right) + ${MARK.size / 2 - 6}px)`, margin: '-6px 0 0', opacity: thread?.status === 'resolved' ? 0.6 : 1 }}
      onClick={() => remarks.press(pin)}
    />
  );
}

/** 卡片多高告诉正文（贴底时要让出来）；人在里面打字也说一声。 */
function Measured({ remarks, children }: { remarks: Remarks; children: ReactNode }): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => followHeight(ref.current!, (height) => remarks.sized(height), window), [remarks]);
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

/** 「请助手做」要画的、要问的。 */
export interface Asking {
  ask: DocAsk;
  strips: Strips;
  /** 一条批注说着的几处在页面的哪儿；整份的、滚出去了的是 `null`。 */
  rectOf(thread: CommentThread): Rect | null;
  /** 面板的效果正盖着。 */
  trying(): boolean;
  /** 底边那张卡片要让开的：说着的那一处。 */
  avoid(): readonly Rect[];
}

/** 手机上、窄的时候卡片占着底下：盖住多高告诉正文，正文在它上面接着读。 */
function useCover({ ask }: Asking, remarks: Remarks, chrome: Chrome, page: HTMLElement, touch: boolean): void {
  const open = ask.store((s) => s.full !== null);
  const cover = useRef<Cover>(undefined);
  useEffect(() => {
    if (!open) return;
    const now = watchCover(page, () => remarks.cover(touch || !chrome.layout.get().wide ? now.height() : 0));
    cover.current = now;
    return () => {
      now.stop();
      cover.current = undefined;
    };
  }, [open, chrome, page, remarks, touch]);
  // 卡片是外框搬进去的，画完才找得到。
  useEffect(() => cover.current?.look());
}

function AskLayer({ asking, remarks, chrome, touch, page, away }: { asking: Asking; remarks: Remarks; chrome: Chrome; touch: boolean; page: HTMLElement; away: boolean }): ReactNode {
  const { ask, strips, rectOf, trying, avoid } = asking;
  const { agent, hidden } = remarks.layout();
  remarks.measured();
  useCover(asking, remarks, chrome, page, touch);
  return (
    <>
      <StripsView ask={ask} strips={strips} chrome={chrome} touch={touch} rectOf={rectOf} away={away || trying()} hidden={hidden} />
      <AskCorner ask={ask} chrome={chrome} agent={agent} touch={touch} avoid={avoid} />
    </>
  );
}

function OpenCard({ remarks, asking, touch }: { remarks: Remarks; asking: Asking | null; touch: boolean }): ReactNode {
  const { comments } = remarks;
  const layout = remarks.layout();
  const draft = comments.store((s) => s.draft);
  const words = comments.store((s) => s.open);
  const adding = comments.store((s) => s.adding);
  const thread = comments.store((s) => (s.draft === null && s.active ? s.threads.find((one) => one.id === s.active) : undefined));
  // 整份的批注由列表那边画。
  const writing = draft !== null && draft !== '';
  // 开着的那条在别处删掉了：说一声，写了一半的话还看得见。
  const gone = comments.store((s) => (s.draft === null && s.gone && !comments.isWhole(s.gone) ? s.gone : null));
  const open = writing || gone !== null || Boolean(thread && !comments.isWhole(thread));
  const listOpen = comments.store((s) => s.listOpen);
  const marked = comments.store((s) => s.draftMark !== null);
  const chrome = useNearChrome();
  // 「全部批注」开着时气泡让到它左边（和白板一样）；窄屏放不下两个，列表那边先收起来。
  const room = open ? commentListRoom(layout.width, listOpen, true) : 0;
  const viewport = { width: layout.width, height: layout.height };
  /** 气泡左边还排得下的宽度。 */
  const free = layout.width - room;
  if (!open || adding) return null;
  const { store } = comments;
  const close = (): void => (writing ? store.getState().setDraft(null) : gone ? store.getState().dismissGone() : store.getState().setActive(null));
  /** 「说一句」也是「请助手做」那张，小号的；回助手那一句时还是原来的。 */
  const asks = writing && !marked && chrome !== null && asking?.ask.refusal() === null ? asking.ask : null;
  const key = thread?.id ?? (gone ? gone.id : words!.id);
  const card = (maxHeight: number): ReactNode => (
    <Measured remarks={remarks}>
      {gone ? (
        <GoneCard comments={comments} thread={gone} maxHeight={maxHeight} />
      ) : thread ? (
        <ThreadCard comments={comments} agent={layout.agent} thread={thread} state={remarks.detached(thread) ? 'orphaned' : 'ok'} maxHeight={maxHeight} />
      ) : (
        <>
          {asks ? <AskCard ask={asks} size="small" subject={asks.host.of(words!.anchor, words!.others)} agent={layout.agent} touch={touch} onClose={close} /> : <CommentComposer comments={comments} agent={layout.agent} anchor={draft!} />}
          {remarks.maybe(words!) ? <div className="cds-talk-said" data-comment-note="">{MAYBE}</div> : null}
        </>
      )}
    </Measured>
  );
  // 外框接上以后贴着引文摆归它；没接上时自己画在正文上。
  if (chrome) {
    const quote = layout.quote;
    const at = quote ? { left: quote.left, top: shown(quote, layout.height).top, width: quote.right - quote.left, height: shown(quote, layout.height).bottom - shown(quote, layout.height).top } : null;
    return (
      <NearCard
        key={key}
        chrome={chrome}
        at={at}
        about={`${key} ${layout.place ?? ''}`} // 说着几处的，换了一处要重新看盖没盖住
        {...(writing ? { keep: { of: key, list: [layout.place, ...words!.places.map((one) => one.id)].join() } } : {})}
        onClose={close}
        {...(asks ? { tall: ASK_TALL } : {})}
      >
        {card}
      </NearCard>
    );
  }
  const place: Partial<CommentPopoverProps> = layout.quote ? { pin: near(layout.quote, { ...layout, width: free }) } : { corner: { x: free - EDGE - CARD_WIDTH, y: EDGE } };
  return (
    <CommentPopover key={key} viewport={viewport} onEscape={close} {...place}>
      {card}
    </CommentPopover>
  );
}

export function RemarksView({ remarks, away, asking, touch, page }: { remarks: Remarks; /** 正在看旧版本：标记和气泡说的是现在的字，收起来；列表留着，点一条就回到现在的。 */ away: boolean; asking: Asking | null; touch: boolean; page: HTMLElement }): ReactNode {
  const { comments } = remarks;
  const { rail, pins, checks, frames, hidden, aside, agent, top } = remarks.layout();
  const chrome = useNearChrome();
  /** 交出去的那几条有小条说着，边上不再画标记。 */
  asking?.strips.store();
  const bare = (id: string): boolean => {
    const thread = known.find((one) => one.id === id);
    return thread !== undefined && asking?.strips.bare(thread) === true;
  };
  const known = comments.store((s) => s.threads);
  /** 一处一处加减时，点到标记不算，标记和小点就让开。 */
  const adding = comments.store((s) => s.adding);
  return (
    <>
      {rail && !away
        ? createPortal(
            <CommentsLayer className="md-marks" mark="data-md-marks" onEscape={() => remarks.dismiss()}>
              <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', ...asideStyle(hidden || aside || adding) }}>
                {pins.filter((pin) => !bare(pin.of)).map((pin) => (pin.spare ? <Spare key={`${pin.of} ${pin.id}`} remarks={remarks} pin={pin} /> : <Mark key={pin.of} remarks={remarks} pin={pin} />))}
              </div>
            </CommentsLayer>,
            rail,
          )
        : null}
      {/* 勾画在正文那一层上，不进批注的层：样子归 styles.css。 */}
      {rail && !away && checks.length > 0 ? createPortal(checks.map(({ id, left, top: at }) => <span key={id} className="md-picked-check" aria-hidden="true" data-picked-check="" style={{ left, top: at }} />), rail) : null}
      {rail && !away && frames.length > 0 ? createPortal(frames.map(({ left, top: at, width, height }, n) => <span key={n} className="md-asked" aria-hidden="true" style={{ left, top: at, width, height }} />), rail) : null}
      {away ? null : (
        <CommentsLayer className="md-cards" mark="data-md-cards" onEscape={() => remarks.dismiss()}>
          <OpenCard remarks={remarks} asking={asking} touch={touch} />
        </CommentsLayer>
      )}
      {asking && chrome ? <AskLayer asking={asking} remarks={remarks} chrome={chrome} touch={touch} page={page} away={away} /> : null}
      {/* 列表的每一行要看原文还在不在，跟着线程和位置重画。 */}
      <AllComments key="list" comments={comments} agent={agent} top={top + EDGE} bottom="calc(12px + env(safe-area-inset-bottom, 0px))" words={WORDS} note={known.length > 0 ? remarks.note : undefined} lost={remarks.lost} />
    </>
  );
}
