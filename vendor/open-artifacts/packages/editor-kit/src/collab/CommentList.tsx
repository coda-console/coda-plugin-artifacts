// 已修改（Coda Artifacts）：适配窄屏批注布局，统一中文提示；列表可以给底栏留位置（bottom），长列表不再盖住底栏；「全部发给助手」按宿主给的可交集合算条数、条数写在按钮上（没有可交的不可点）。放着面板的整块白板批注卡片用面板的尺寸。整份内容叫什么、空的时候说什么、一条旁边另加一句由编辑器给（words、note），不给就是白板的话。批注界面换新：顶上常开一个「对整块说一句」，清单一条一行，已处理的收在最下面，「全部发给助手」有还没发的才出，最下面一排单选选发给谁；行上的菜单和筛选菜单去掉（做法都在线程卡片上）；列表可以画进界面外框给的地方。见 vendor/open-artifacts/CHANGES.md。

/**
 * "All comments": on top a box that is always there for a word on the whole artifact; one row per thread, newest
 * first, with the resolved ones folded under them; "全部发给助手" while something waits to be handed over; at the
 * foot, whom it goes to. A row shows the thread where it is (its anchor in view, its card open); what can be done
 * with a thread is on its card.
 *
 * What a type supplies is only its threads and anchors (the controller) and its words; the panel is the same
 * everywhere. A card for a thread on the whole artifact (it has no pin) opens beside the panel.
 */

import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { isComposingKey } from '@openartifactsai/ui';
import type { CommentThread } from '@openartifactsai/runtime';
import { Button, cn, Icon, panelClass, panelVars, useCdsRoot } from './cds/cds.tsx';
import { RIGHT_WIDTH } from '../chrome/place.ts';
import { CommentsLayer } from './cds/layer.tsx';
import { NearCard } from './NearCard.tsx';
import type { CommentsController, Draft } from './comments.ts';
import { CommentComposer, CommentPopover, GoneCard, ThreadCard, type AgentBadge } from './CommentViews.tsx';
import { CARD_WIDTH, PANEL_GAP, PANEL_WIDTH, commentListRoom } from './comment-layout.ts';
import { useChromeRoom, useCommentListHost, useNearChrome } from './list-host.ts';
import { listRows, recipientRows, unsentThreads, type ListRow } from './talk.ts';

/** What the panel calls the artifact. */
export interface CommentListWords {
  /** A comment on all of it, not on a spot. */
  whole: string;
  /** The box on top. */
  say: string;
}
const BOARD_WORDS: CommentListWords = { whole: '整块白板', say: '对整块白板说一句' };

export interface AllCommentsProps<A> {
  comments: CommentsController<A>;
  agent: AgentBadge;
  /** Where the panel starts, px from the window's top (default 12: under a Shell's bar, the frame's top). */
  top?: number;
  /** Room kept free at the window's bottom (a CSS length, default the 12px gap): a tool bar there stays reachable under a long list. */
  bottom?: string;
  /** Run the window's full height (down to the same gap from the bottom) rather than fit the threads. */
  fill?: boolean;
  /** The editor's words (default: the whiteboard's). */
  words?: CommentListWords;
  /** A short remark on a thread's row, after what it is on ("原文已改动"). */
  note?(thread: CommentThread): string | null;
  /** Words begun at a place that can no longer be shown: they get a row of their own, so they can still be reached. */
  lost?(anchor: A): boolean;
}

/**
 * The "All comments" panel, while the comments store says it is open; and the card of a thread on the whole artifact,
 * which has no pin to open by.
 */
export function AllComments<A>({ comments, agent, top = PANEL_GAP, bottom = `${PANEL_GAP}px`, fill = false, words = BOARD_WORDS, note, lost }: AllCommentsProps<A>): ReactNode {
  const available = comments.store((s) => s.available);
  const open = comments.store((s) => s.listOpen);
  const viewport = useWindowSize();
  const card = comments.store((s) => !!s.active || (s.draft !== null && !comments.isWholeAnchor(s.draft)));
  const room = commentListRoom(viewport.width, open, card);
  const thread = comments.store((s) => (s.active ? s.threads.find((t) => t.id === s.active && t.messages.length > 0 && comments.isWhole(t)) : undefined));
  const gone = comments.store((s) => (s.gone && comments.isWhole(s.gone) ? s.gone : null));
  const hosting = useCommentListHost();
  const chrome = useNearChrome();
  // 整份那条没有图钉：交给外框时它停在右上。带面板的照旧画气泡。
  const holdsPanel = comments.adapter.usePanelArea?.(thread?.id ?? null) !== undefined;
  const nearThread = chrome && thread && !holdsPanel ? thread : undefined;
  const inset = useChromeRoom(chrome);
  // 列表停在右边一列时，提示条让到它左边：不然正好盖住列表底下的「全部发给助手」（没送到时提示还叫人再点一次）。
  const beside = open && inset.beside && Boolean(hosting.host);
  useEffect(() => {
    if (!beside) return;
    const root = document.documentElement.style;
    root.setProperty('--toast-side', `${RIGHT_WIDTH}px`);
    return () => void root.removeProperty('--toast-side');
  }, [beside]);
  if (!available || (!open && !thread && !gone)) return null;
  const panel = { comments, agent, top, bottom, fill, words, note, lost };
  // 整份那条的卡片没有图钉：停在右上，列表浮在右边时让到它左边。
  const corner = { x: viewport.width - (room || PANEL_GAP) - CARD_WIDTH, y: top };
  return (
    <>
      {open && hosting.host
        ? createPortal(
            <CommentsLayer mark="data-comments-panel-layer" style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 }}>
              <Panel {...panel} embedded />
            </CommentsLayer>,
            hosting.host,
          )
        : null}
      {chrome && nearThread ? (
        <CommentsLayer mark="data-comments-whole-layer">
          <NearCard key={nearThread.id} chrome={chrome} at={null} about={nearThread.id} onClose={() => comments.store.getState().setActive(null)}>
            {(maxHeight) => <ThreadCard comments={comments} agent={agent} thread={nearThread} state="ok" maxHeight={maxHeight} />}
          </NearCard>
        </CommentsLayer>
      ) : null}
      {chrome && gone ? (
        <CommentsLayer mark="data-comments-whole-layer">
          <NearCard key={`gone:${gone.id}`} chrome={chrome} at={null} about={gone.id} onClose={() => comments.store.getState().dismissGone()}>
            {(maxHeight) => <GoneCard comments={comments} thread={gone} maxHeight={maxHeight} />}
          </NearCard>
        </CommentsLayer>
      ) : null}
      {!hosting.hosted || (thread && !nearThread) || (gone && !chrome) ? (
        <CommentsLayer mark={hosting.hosted ? 'data-comments-card-layer' : 'data-comments-panel-layer'}>
          {!hosting.hosted && room ? <Panel {...panel} /> : null}
          {thread && !nearThread ? <WholeCard comments={comments} agent={agent} thread={thread} corner={corner} viewport={viewport} /> : null}
          {gone && !chrome ? (
            <div data-comments-whole-card="" style={{ position: 'fixed', inset: 0, pointerEvents: 'none', zIndex: 40 }}>
              <CommentPopover corner={corner} width={Math.min(CARD_WIDTH, viewport.width - PANEL_GAP * 2)} viewport={viewport} onEscape={() => comments.store.getState().dismissGone()}>
                {(maxHeight) => <GoneCard comments={comments} thread={gone} maxHeight={maxHeight} />}
              </CommentPopover>
            </div>
          ) : null}
        </CommentsLayer>
      ) : null}
    </>
  );
}

function Panel<A>({ comments, agent, top, bottom, fill, words, note, lost, embedded = false }: AllCommentsProps<A> & { top: number; bottom: string; fill: boolean; words: CommentListWords; embedded?: boolean }): ReactNode {
  const { dark } = useCdsRoot();
  const threads = comments.store((s) => s.threads);
  const drafts = comments.store((s) => s.drafts);
  const showResolved = comments.store((s) => s.showResolved);
  const ready = comments.store((s) => s.handoutReady);
  const active = comments.store((s) => s.active);
  const close = (): void => comments.store.getState().setListOpen(false);
  const wholeKey = comments.wholeArtifact() === null ? null : comments.adapter.serialize(comments.wholeArtifact()!);
  // One object for as long as it says the same: the box is not told apart from itself on every draw.
  const whole = useMemo(() => comments.wholeArtifact(), [comments, wholeKey]);
  const unsent = unsentThreads(threads, ready, comments.canSendThread);
  const rows = listRows(threads, { unsent, whole: words.whole, isWhole: comments.isWhole, note });
  const stranded = lost ? drafts.filter((one) => !comments.isWholeAnchor(one.anchor) && lost(one.anchor)) : [];
  const row = (one: ListRow): ReactNode => (
    <Row
      key={one.thread.id}
      row={one}
      // The current row is the thread whose card is showing.
      current={active === one.thread.id}
      onClick={() => comments.show(one.thread)}
    />
  );

  return (
    <section
      aria-label="全部批注"
      data-comments-panel=""
      className={embedded ? 'cds-talk-list flex min-h-0 flex-1 flex-col text-body text-primary' : cn(panelClass(true), 'cds-talk-list fixed flex flex-col text-body text-primary')}
      // 画进外框给的格子里时：标题和关闭是那一格的。
      style={embedded ? { ...panelVars(dark) } : {
        top,
        right: PANEL_GAP,
        width: PANEL_WIDTH,
        maxWidth: `calc(100vw - ${PANEL_GAP * 2}px)`,
        [fill ? 'height' : 'maxHeight']: `calc(100dvh - ${top}px - ${bottom})`,
        zIndex: 40,
        // Over a host that lets the pointer through (a frame's comments layer), the panel still takes it.
        pointerEvents: 'auto',
        ...panelVars(dark),
      }}
      // Coda Artifacts：开着气泡时，焦点在列表里哪一处，Esc 都先收气泡，列表留着。赶在写字框前面问，框自己的 Esc 会收掉列表。
      onKeyDownCapture={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || isComposingKey(event.nativeEvent)) return;
        const target = event.target as Element;
        // 菜单、点名的下拉开着时归它们。
        if (target.closest('[data-cds=Menu], [aria-autocomplete][aria-expanded="true"]')) return;
        const view = target.ownerDocument.defaultView;
        if (view && !view.dispatchEvent(new view.CustomEvent('ca-escape', { cancelable: true }))) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onKeyDown={(event) => {
        // A menu's Escape (its popup is a portal, so React bubbles its keys here) closes only the menu.
        const inMenu = event.target instanceof Element && event.target.closest('[data-cds=Menu]');
        if (event.key === 'Escape' && !event.defaultPrevented && !inMenu && !isComposingKey(event.nativeEvent)) {
          event.preventDefault();
          close();
        }
      }}
    >
      {embedded ? null : (
        <div className="flex shrink-0 items-center gap-xs" style={{ padding: '10px 10px 6px 16px' }}>
          <span className="min-w-0 flex-1 truncate font-medium">全部批注</span>
          <Button variant="ghost" iconOnly aria-label="关闭" icon={<Icon name="X" size="sm" />} onClick={close} />
        </div>
      )}
      {whole !== null && comments.canComment() ? (
        <div data-comments-composer="" className="shrink-0" style={{ padding: '0 12px 8px' }}>
          <CommentComposer
            comments={comments}
            agent={agent}
            anchor={whole}
            placeholder={words.say}
            standing
            onCancel={() => (comments.store.getState().draft !== null && comments.isWholeAnchor(comments.store.getState().draft!) ? comments.store.getState().setDraft(null) : close())}
          />
        </div>
      ) : null}
      {/* 矮的地方（手机上半屏、键盘上来）：列表至少露两行，挤不下的整块一起滚。 */}
      <div className={cn('flex min-h-0 flex-col overflow-y-auto', embedded ? 'flex-auto' : fill && 'flex-1')} style={{ padding: '0 8px 8px', ...(rows.open.length + stranded.length > 0 ? { minHeight: rows.open.length + stranded.length > 1 ? 96 : 52 } : {}) }}>
        {stranded.map((one) => (
          <StrandedRow key={comments.adapter.serialize(one.anchor)} comments={comments} draft={one} />
        ))}
        {rows.open.map(row)}
        {rows.open.length === 0 && stranded.length === 0 ? (
          <span data-comments-empty="" className="px-lg text-center text-caption text-muted" style={{ paddingBlock: 'var(--cds-pad-lg)' }}>
            {rows.resolved.length > 0 ? '没有待处理的批注。' : comments.canComment() ? '暂无批注' : '需要批注权限才能添加。'}
          </span>
        ) : null}
        {rows.resolved.length > 0 ? (
          <>
            <button type="button" className="cds-talk-resolved" data-comments-resolved="" aria-expanded={showResolved} onClick={() => comments.store.getState().setShowResolved(!showResolved)}>
              已处理 {rows.resolved.length}
              <Icon name="CaretDown" size="xs" />
            </button>
            {showResolved ? rows.resolved.map(row) : null}
          </>
        ) : null}
      </div>
      <SendAll comments={comments} agent={agent} count={unsent.length} />
      <Recipients comments={comments} agent={agent} />
    </section>
  );
}

function Row({ row, current, onClick }: { row: ListRow; current: boolean; onClick(): void }): ReactNode {
  return (
    <button type="button" className="cds-talk-row" data-comment-row={row.thread.id} data-goto="" data-ca-keep="" aria-current={current || undefined} onClick={onClick}>
      <span className="cds-talk-row-where">{row.where}</span>
      <span className="cds-talk-row-text">{row.text}</span>
      {row.unsent ? <span role="img" aria-label="还没发给助手" className="cds-talk-row-dot" /> : null}
    </button>
  );
}

function StrandedRow<A>({ comments, draft }: { comments: CommentsController<A>; draft: Draft<A> }): ReactNode {
  return (
    <button type="button" className="cds-talk-row" data-comment-draft="" data-goto="" data-ca-keep="" onClick={() => comments.store.getState().setDraft(draft.anchor)}>
      <span className="cds-talk-row-where">草稿 · {comments.labelOf(draft.anchor)}</span>
      <span className="cds-talk-row-text">{draft.text}</span>
    </button>
  );
}

function useWindowSize(): { width: number; height: number } {
  const [size, setSize] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  useEffect(() => {
    const resize = (): void => setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  return size;
}

/** The open card of a thread on the whole artifact: at the top, just left of the open panel, or at the right edge. */
function WholeCard<A>({ comments, agent, thread, corner, viewport }: { comments: CommentsController<A>; agent: AgentBadge; thread: CommentThread; corner: { x: number; y: number }; viewport: ReturnType<typeof useWindowSize> }): ReactNode {
  const close = (): void => comments.store.getState().setActive(null);
  const holdsPanel = comments.adapter.usePanelArea?.(thread.id) !== undefined;
  // Coda Artifacts：外框接上以后，右边停着一块时内容让出它那么宽，上下还浮着按钮和工具条。气泡摆在剩下的里面。
  const chrome = useNearChrome();
  const inset = useChromeRoom(chrome);
  const width = viewport.width - (inset.beside ? RIGHT_WIDTH : 0);
  return (
    <div data-comments-whole-card="" style={{ position: 'fixed', inset: 0, pointerEvents: 'none', zIndex: 40 }}>
      <CommentPopover
        key={thread.id}
        corner={chrome ? { x: width - PANEL_GAP - CARD_WIDTH, y: corner.y } : corner}
        width={Math.min(CARD_WIDTH, width - PANEL_GAP * 2)}
        viewport={{ width, height: viewport.height - inset.bottom }}
        {...(holdsPanel ? { panel: { area: null, ...(chrome ? { top: inset.top } : {}) } } : {})}
        onEscape={close}
      >
        {(maxHeight) => <ThreadCard comments={comments} agent={agent} thread={thread} state="ok" maxHeight={maxHeight} />}
      </CommentPopover>
    </div>
  );
}

/** "全部发给助手": there while something waits to be handed over. */
function SendAll<A>({ comments, agent, count }: { comments: CommentsController<A>; agent: AgentBadge; count: number }): ReactNode {
  const [sending, setSending] = useState(false);
  if (!comments.canSendToAgent() || !agent.available || (count === 0 && !sending)) return null;
  return (
    <div className="flex shrink-0" style={{ padding: '0 12px 8px' }}>
      <Button
        data-comments-send-all=""
        data-count={count}
        data-size="sm"
        variant="secondary"
        busy={sending}
        onClick={() => {
          if (sending) return;
          setSending(true);
          void comments.sendAllToAgent().finally(() => setSending(false));
        }}
      >
        {`全部发给${agent.name}（${count}）`}
      </Button>
    </div>
  );
}

/** "发给": one of the sessions, the chosen one in effect until changed. */
function Recipients<A>({ comments, agent }: { comments: CommentsController<A>; agent: AgentBadge }): ReactNode {
  const recipients = comments.store((s) => s.recipients);
  const group = useId();
  const { options, reason } = recipientRows(recipients);
  if (!comments.canSendToAgent() || !agent.available || options.length === 0) return null;
  return (
    <div role="radiogroup" aria-label="发给" data-comment-to="" className="cds-talk-to shrink-0">
      <span className="cds-talk-to-title">发给</span>
      {options.map((one) => (
        <label key={one.id}>
          <input type="radio" name={group} value={one.id} checked={one.chosen} onChange={() => comments.chooseRecipient(one.id)} />
          <span>{one.label}</span>
        </label>
      ))}
      {reason ? <span role="status" className="cds-talk-to-reason">{reason}</span> : null}
    </div>
  );
}
