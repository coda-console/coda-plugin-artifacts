// 已修改（Coda Artifacts）：适配窄屏批注布局，统一中文提示；列表可以给底栏留位置（bottom），长列表不再盖住底栏；「全部发给助手」按宿主给的可交集合算条数、条数写在按钮上（没有可交的不可点）。放着面板的整块白板批注卡片用面板的尺寸。整份内容叫什么、空的时候说什么、一条旁边另加一句由编辑器给（words、note），不给就是白板的话；列表可以画进界面外框给的地方。见 vendor/open-artifacts/CHANGES.md。
/**
 * fixed under the bar the comments button is in, at the right edge; every thread newest first, open ones unless
 * "Show resolved" is ticked in its filter menu; "Send all to {agent}" for whoever may send; a click on a row shows the
 * thread where it is (comment mode on, its anchor in view, its card open). Each row is a flat comment card whose
 * Resolve and ⋯ menu (Reopen, Delete thread) show while it is hovered or current.
 *
 * A type whose controller has whole-artifact anchors also gets "Add comment" under the header: a composer in the panel
 * for a comment on the artifact as a whole (no pin, no spot), with the `@` list and "Send to {agent}". Such a thread's
 * row says "Whole artifact", and its card opens beside the panel, or at the top right while the panel is closed.
 *
 * What a type supplies is only its threads and anchors (the controller); the panel is the same everywhere.
 */

import { Menu as BaseMenu } from '@base-ui/react/menu';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useCommentListHost } from './list-host.ts';
import { isComposingKey } from '@openartifactsai/ui';
import type { CommentThread } from '@openartifactsai/runtime';
import { Button, CheckboxMark, cn, Icon, MENU_ITEM, Menu, MenuPopup, panelClass, panelVars, RobotGlyph, Tooltip, useCdsRoot, type MenuItemSpec } from './cds/cds.tsx';
import { Actions, Comment, CommentCard, DeleteConfirm, MoreMenu, ResolveAction, useLayerMenu } from './cds/comment-card.tsx';
import { CommentsLayer } from './cds/layer.tsx';
import { commentMarkdown } from './cds/markdown.tsx';
import { sentMentionNames } from './mentions.ts';
import { commentAgo } from './cds/time.ts';
import { WAIT_FOR_STATUS_CHANGE, type ComposeRefusal, type CommentsController } from './comments.ts';
import { CommentComposer, CommentPopover, ThreadCard, type AgentBadge } from './CommentViews.tsx';
import { CARD_WIDTH, PANEL_GAP, PANEL_WIDTH, commentListRoom } from './comment-layout.ts';

/** Why "Add comment" did not open the composer, said under it while the reason holds. */
const COMPOSE_REFUSED: Record<ComposeRefusal, string> = {
  posting: '请等待批注发送完成。',
  writing: '请先发送或放弃正在撰写的批注。',
  editing: '请先保存或放弃正在编辑的批注。',
};
/** What the panel calls the artifact, and what it says while there is nothing in it. */
export interface CommentListWords {
  /** A comment on all of it, not on a spot. */
  whole: string;
  /** The empty panel's line when it has a composer. */
  empty: string;
}
const BOARD_WORDS: CommentListWords = { whole: '整块白板', empty: '可批注整块白板，也可以点按批注按钮后选择具体位置。' };

export interface AllCommentsProps<A> {
  comments: CommentsController<A>;
  agent: AgentBadge;
  /** Where the panel starts, px from the window's top (default 12: under a Shell's bar, the frame's top). */
  top?: number;
  /** Room kept free at the window's bottom (a CSS length, default the 12px gap): a tool bar there stays reachable under a long list. */
  bottom?: string;
  /** What the empty panel says to someone who can comment. */
  hint?: string;
  /** Run the window's full height (down to the same gap from the bottom) rather than fit the threads. */
  fill?: boolean;
  /** Coda Artifacts: the editor's words (default: the whiteboard's). */
  words?: CommentListWords;
  /** Coda Artifacts: a short remark on a thread's row, after its time ("原文已改动"). */
  note?(thread: CommentThread): string | null;
}

const NO_NOTE = (): null => null;

/**
 * The "All comments" panel, while the comments store says it is open; and the open card of a thread on the whole
 * artifact, which has no pin to open by.
 */
export function AllComments<A>({ comments, agent, top = PANEL_GAP, bottom = `${PANEL_GAP}px`, hint, fill = false, words = BOARD_WORDS, note = NO_NOTE }: AllCommentsProps<A>): ReactNode {
  const available = comments.store((s) => s.available);
  const open = comments.store((s) => s.listOpen);
  const viewport = useWindowSize();
  const card = comments.store((s) => !!s.active || (s.draft !== null && !comments.isWholeAnchor(s.draft)));
  const room = commentListRoom(viewport.width, open, card);
  const thread = comments.store((s) => (s.active ? s.threads.find((t) => t.id === s.active && t.messages.length > 0 && comments.isWhole(t)) : undefined));
  const hosting = useCommentListHost();
  if (!available || (!open && !thread)) return null;
  const panel = { comments, agent, top, bottom, hint, fill, words, note };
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
      {!hosting.hosted || thread ? (
        <CommentsLayer mark={hosting.hosted ? 'data-comments-card-layer' : 'data-comments-panel-layer'}>
          {room ? <Panel {...panel} /> : null}
          {thread ? <WholeCard comments={comments} agent={agent} thread={thread} top={top} room={room} viewport={viewport} /> : null}
        </CommentsLayer>
      ) : null}
    </>
  );
}

const firstAt = (thread: CommentThread): string => thread.messages[0]?.at ?? '';

function Panel<A>({ comments, agent, top, bottom, hint, fill, words, note, embedded = false }: Required<Omit<AllCommentsProps<A>, 'hint'>> & { hint?: string; embedded?: boolean }): ReactNode {
  const { dark } = useCdsRoot();
  const threads = comments.store((s) => s.threads);
  const showResolved = comments.store((s) => s.showResolved);
  const on = comments.store((s) => s.on);
  const active = comments.store((s) => s.active);
  const draft = comments.store((s) => s.draft);
  const [refused, setRefused] = useState(false);
  const refusal = comments.store(() => comments.composeRefusal());
  const close = (): void => comments.store.getState().setListOpen(false);
  const all = threads.filter((t) => t.messages.length > 0);
  const whole = comments.wholeArtifact();
  const compose = whole !== null && comments.canComment();
  const composing = compose && draft !== null && comments.isWholeAnchor(draft);
  // The reason is said until it no longer holds.
  if (refused && refusal === null) setRefused(false);
  const startComposing = (): void => setRefused(comments.composeWhole() !== null);
  const shown = all.filter((t) => showResolved || t.status === 'open').sort((a, b) => firstAt(b).localeCompare(firstAt(a)));
  const resolved = all.filter((t) => t.status === 'resolved').length;

  return (
    <section
      aria-label="全部批注"
      data-comments-panel=""
      className={embedded ? 'flex min-h-0 flex-1 flex-col text-body text-primary' : cn(panelClass(true), 'fixed flex flex-col text-body text-primary')}
      // 画进外框给的格子里时：标题和关闭是那一格的，这里只剩筛选。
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
      onKeyDown={(event) => {
        // A menu's Escape (its popup is a portal, so React bubbles its keys here) closes only the menu.
        const inMenu = event.target instanceof Element && event.target.closest('[data-cds=Menu]');
        if (event.key === 'Escape' && !event.defaultPrevented && !inMenu) {
          event.preventDefault();
          close();
        }
      }}
    >
      <div className="flex shrink-0 items-center gap-xs" style={{ padding: embedded ? '0 10px 4px 16px' : '10px 10px 6px 16px' }}>
        <span className="min-w-0 flex-1 truncate font-medium">{embedded ? null : '全部批注'}</span>
        <FilterMenu showResolved={showResolved} onShowResolved={(next) => comments.store.getState().setShowResolved(next)} />
        {embedded ? null : <Button variant="ghost" iconOnly aria-label="关闭" icon={<Icon name="X" size="sm" />} onClick={close} />}
      </div>
      {compose ? (
        composing ? (
          <div
            data-comments-composer=""
            style={{ padding: '0 12px 8px' }}
            onKeyDown={(event) => {
              // Escape closes the composer, not the panel.
              if (event.key !== 'Escape' || event.defaultPrevented || isComposingKey(event.nativeEvent)) return;
              event.preventDefault();
              comments.store.getState().setDraft(null);
            }}
          >
            <CommentComposer comments={comments} agent={agent} anchor={draft} />
          </div>
        ) : (
          <div className="flex shrink-0 flex-col items-start gap-xs" style={{ padding: '0 12px 8px' }}>
            <Button data-comments-compose="" data-size="sm" variant="secondary" onClick={startComposing}>
              添加批注
            </Button>
            {refused && refusal ? (
              <span role="status" data-comments-compose-refused="" className="text-caption text-secondary">
                {COMPOSE_REFUSED[refusal]}
              </span>
            ) : null}
          </div>
        )
      ) : null}
      <SendAll comments={comments} agent={agent} threads={all} />
      <div className={cn('flex min-h-0 flex-col gap-xs overflow-y-auto [--cds-comment-card-bg:var(--cds-surface-2)]', fill && 'flex-1')} style={{ padding: '0 12px 12px' }}>
        {all.length === 0 ? (
          <div data-comments-empty="" className="flex flex-1 flex-col items-center justify-center gap-xs px-lg text-center" style={{ paddingBlock: 'var(--cds-pad-xl)' }}>
            <span className="text-body font-medium text-secondary">暂无批注</span>
            <span className="text-caption text-muted">
              {compose ? words.empty : comments.canComment() ? (hint ?? '点按批注按钮，再点按白板添加批注。') : '需要批注权限才能添加。'}
            </span>
          </div>
        ) : shown.length === 0 ? (
          <span data-comments-filtered-empty="" className="px-lg text-center text-caption text-muted" style={{ paddingBlock: 'var(--cds-pad-xl)' }}>
            没有待处理的批注。
            {resolved > 0 ? (
              <>
                {' '}
                <button type="button" className="cds-text-link cds-text-link-underline inline text-inherit" onClick={() => comments.store.getState().setShowResolved(true)}>
                  {`显示 ${resolved} 条已处理批注`}
                </button>
              </>
            ) : null}
          </span>
        ) : null}
        {shown.map((thread) => (
          // The current row is the thread whose card is showing (out of comment mode no card shows, but for one on the whole artifact).
          <PanelThread key={thread.id} comments={comments} agent={agent} thread={thread} current={(on || comments.isWhole(thread)) && active === thread.id} whole={words.whole} note={note(thread)} />
        ))}
      </div>
    </section>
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
function WholeCard<A>({ comments, agent, thread, top, room, viewport }: { comments: CommentsController<A>; agent: AgentBadge; thread: CommentThread; top: number; room: number; viewport: ReturnType<typeof useWindowSize> }): ReactNode {
  const close = (): void => comments.store.getState().setActive(null);
  const holdsPanel = comments.adapter.usePanelArea?.(thread.id) !== undefined;
  return (
    <div data-comments-whole-card="" style={{ position: 'fixed', inset: 0, pointerEvents: 'none', zIndex: 40 }}>
      <CommentPopover
        key={thread.id}
        corner={{ x: viewport.width - (room || PANEL_GAP) - CARD_WIDTH, y: top }}
        width={Math.min(CARD_WIDTH, viewport.width - PANEL_GAP * 2)}
        viewport={viewport}
        {...(holdsPanel ? { panel: { area: null } } : {})}
        onEscape={close}
      >
        {(maxHeight) => <ThreadCard comments={comments} agent={agent} thread={thread} state="ok" maxHeight={maxHeight} />}
      </CommentPopover>
    </div>
  );
}

function FilterGlyph(): ReactNode {
  return (
    <svg data-cds="Icon" aria-hidden width="1em" height="1em" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.2} strokeLinecap="round" style={{ fontSize: 'calc(1rem * var(--cds-rem-scale,1))' }}>
      <path d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3" />
    </svg>
  );
}

function FilterMenu({ showResolved, onShowResolved }: { showResolved: boolean; onShowResolved(on: boolean): void }): ReactNode {
  const [open, setOpen] = useLayerMenu();
  return (
    <Menu.Root open={open} onOpenChange={setOpen} modal={false}>
      <Tooltip content="筛选" disabled={open}>
        <Menu.Trigger render={<Button variant="ghost" iconOnly tooltip={false} aria-label="筛选" icon={<FilterGlyph />} />} />
      </Tooltip>
      <MenuPopup align="end">
        <BaseMenu.CheckboxItem
          checked={showResolved}
          onCheckedChange={onShowResolved}
          closeOnClick={false}
          className={cn(MENU_ITEM, 'group/cb text-primary data-[highlighted]:bg-fill-ghost-hover')}
        >
          <CheckboxMark />
          <span className="min-w-0 flex-1 truncate">显示已处理</span>
        </BaseMenu.CheckboxItem>
      </MenuPopup>
    </Menu.Root>
  );
}

/** Whether something of a person's in this thread was handed to the agent. A thread the agent opened itself was not, until a person answered and sent that. */
function wentToAgent({ agent, messages }: CommentThread): boolean {
  if (!agent) return false;
  if (messages[0]?.author.kind !== 'agent' || agent.status !== 'replied') return true;
  const person = messages.findIndex((message) => message.author.kind === 'person');
  return person >= 0 && messages.slice(person).some((message) => message.author.kind === 'agent');
}

/**
 * "Send all to {agent}": every open thread with something from a person the agent hasn't been handed.
 * Shown to whoever may send once an open thread has a person's comment; right after a send, with nothing new since, it
 * says so instead of sending again.
 */
function SendAll<A>({ comments, agent, threads }: { comments: CommentsController<A>; agent: AgentBadge; threads: readonly CommentThread[] }): ReactNode {
  const [sending, setSending] = useState(false);
  const [justSent, setJustSent] = useState(false);
  // The host says which threads are still to hand over (when it hands them over together); otherwise the card's own rule.
  const ready = comments.store((s) => s.handoutReady);
  const open = threads.filter((t) => t.status === 'open' && t.messages.some((m) => m.author.kind === 'person'));
  if (!comments.canSendToAgent() || !agent.available || open.length === 0) return null;
  const count = ready === null ? open.filter((t) => comments.canSendThread(t)).length : open.filter((t) => ready.includes(t.id)).length;
  const nothingNew = count === 0;
  const reason = nothingNew ? (justSent ? `这些批注刚刚发给了${agent.name}。` : `已向${agent.name}发送全部批注。`) : undefined;
  return (
    <div className="flex shrink-0 flex-col items-end gap-sm" style={{ padding: '0 12px 8px' }}>
      <Tooltip content={reason} side="bottom">
        <Button
          data-comments-send-all=""
          data-count={count}
          data-size="sm"
          variant="secondary"
          busy={sending}
          aria-disabled={reason !== undefined || sending || undefined}
          className="aria-disabled:opacity-disabled"
          onClick={() => {
            if (reason !== undefined || sending) return;
            setSending(true);
            void comments
              .sendAllToAgent()
              .then(() => setJustSent(true))
              .finally(() => setSending(false));
          }}
        >
          {count > 0 ? `全部发给${agent.name}（${count}）` : `全部发给${agent.name}`}
        </Button>
      </Tooltip>
    </div>
  );
}

/**
 * A thread in the panel: a flat comment card. Its resolve button and ⋯ menu (Reopen, Delete thread) show while the row
 * is hovered or current; the delete confirmation opens in the row. A click elsewhere on it, the replies line included,
 * shows the thread where it is.
 */
function PanelThread<A>({ comments, agent, thread, current, whole, note }: { comments: CommentsController<A>; agent: AgentBadge; thread: CommentThread; current: boolean; whole: string; note: string | null }): ReactNode {
  const [confirming, setConfirming] = useState(false);
  const deleting = comments.store((s) => s.writing.includes(`delete:${thread.id}`));
  const change = comments.store((s) => s.statusChange);
  const nameId = useId();
  const first = thread.messages[0]!;
  const replies = thread.messages.length - 1;
  const resolved = thread.status === 'resolved';
  const commenting = comments.canComment();
  const author = first.author.kind === 'agent' ? (first.author.name === 'Agent' ? agent.name : first.author.name || agent.name) : first.author.name || '其他人';
  const items: MenuItemSpec[] = [
    ...(resolved && commenting ? [{ label: '重新打开', icon: 'Comment' as const, onSelect: () => void comments.resolve(thread.id, false) }] : []),
    ...(comments.canRemove() ? [{ label: '删除整条批注', icon: 'Trash' as const, variant: 'danger' as const, onSelect: () => setConfirming(true) }] : []),
  ];

  return (
    <CommentCard variant="flat" expanded={false} active={current} labelledBy={nameId} onExpand={() => comments.show(thread)} className="rounded">
      <Comment
        nameId={nameId}
        authorName={author}
        agent={first.author.kind === 'agent'}
        timestamp={
          <>
            {commentAgo(first.at)}
            {resolved && ' · 已处理'}
            {comments.isWhole(thread) ? <span data-comment-whole-artifact=""> · {whole}</span> : null}
            {note ? <span data-comment-note=""> · {note}</span> : null}
            {wentToAgent(thread) ? (
              <span
                role="img"
                aria-label={`已发给${agent.name}`}
                className="inline-flex"
                style={{ width: 18, height: 18, marginInlineStart: 4, verticalAlign: 'middle', color: 'var(--cds-fill-brand)' }}
              >
                <RobotGlyph />
              </span>
            ) : null}
          </>
        }
        confirm={
          confirming ? (
            <DeleteConfirm
              busy={deleting}
              onCancel={() => setConfirming(false)}
              onDelete={() => void comments.remove(thread.id)}
            />
          ) : undefined
        }
        actions={
          <Actions placement={current ? 'pinned' : undefined}>
            {commenting ? (
              <ResolveAction resolved={resolved} disabled={change !== null} onResolve={() => void comments.resolve(thread.id, true)} />
            ) : null}
            <MoreMenu
              items={items}
              disabled={change !== null && change.id !== thread.id}
              waitReason={change?.id === thread.id ? WAIT_FOR_STATUS_CHANGE : undefined}
            />
          </Actions>
        }
      >
        <span className="line-clamp-3">{commentMarkdown(first.text, { flat: true, mentions: sentMentionNames(first.to, agent.name) })}</span>
      </Comment>
      {replies > 0 && !confirming ? (
        <button type="button" data-cds-part="replies-toggle" className="self-start text-body font-normal text-accent hover:underline">
          {`${replies} 条回复`}
        </button>
      ) : null}
    </CommentCard>
  );
}
