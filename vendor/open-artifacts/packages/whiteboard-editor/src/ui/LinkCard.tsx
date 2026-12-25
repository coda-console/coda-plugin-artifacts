// 已修改（Coda Artifacts）：将白板编辑器文案改为中文；按内容元素摆，不按窗口（右边、下边可能让给了面板）。打开链接的提示改为「在浏览器里打开」。见 vendor/open-artifacts/CHANGES.md。
/**
 * The link card (see `services/link-card.ts`): the link's site and path
 * (for a link to an element of this board, the element's title and kind),
 * Copy link, Edit link (for links in words the viewer may edit) and an
 * open control (Go to, for a link to an element of this board). A link the board does not open says so instead; one
 * with a user name or password shows greyed out.
 */

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { ArrowUpRight, Check, Copy, LocateFixed, Mail, Pencil } from 'lucide-react';
import { describeLink } from '@openartifactsai/protocol';
import { anchorSubtitle, anchorTitle, NOT_ON_THIS_BOARD, otherLink } from '@openartifactsai/whiteboard-core';
import { cn, isComposingKey } from '@openartifactsai/ui';
import { LINK_COPIED_MS, linkAddressParts, linkCardPlace, type LinkCardPlace } from '../lib/link-card.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { useLinkCard, type LinkCardView } from '../state/link-card.ts';
import { copyLinkAddress, editCardLink, hideLinkCard, installLinkCards, openCardLink, returnToLinkText, tabOutOfLinkCard } from '../services/link-card.ts';
import { Card, ToolButton } from './chrome.tsx';

/** Told on a card whose link the board does not open. */
export const LINK_BLOCKED_MESSAGE = "无法在这里打开此链接。";

/** The card on show. */
export function LinkCard() {
  const card = useLinkCard((state) => state.card);
  useEffect(() => installLinkCards(), []);
  return card === null ? null : <LinkCardBody key={card.serial} card={card} />;
}

/** The selection bar's box, which the card keeps clear of. */
function selectionBarBox(): { x: number; y: number; w: number; h: number } | null {
  const bar = document.querySelector('.ca-chrome .cc-pop');
  if (!bar) return null;
  const rect = bar.getBoundingClientRect();
  return rect.width === 0 ? null : { x: rect.left, y: rect.top, w: rect.width, h: rect.height };
}

function LinkCardBody({ card }: { card: LinkCardView }) {
  const root = useRef<HTMLDivElement>(null);
  const address = useRef<HTMLSpanElement>(null);
  const [place, setPlace] = useState<LinkCardPlace | null>(null);
  const [copied, setCopied] = useState(false);
  const [cut, setCut] = useState(false);
  const target = useBoard((state) => (card.element === undefined ? undefined : state.byId.get(card.element)));
  const inBoard = card.element !== undefined;
  const other = inBoard ? undefined : otherLink(card.href);
  const parts = inBoard
    ? { host: target === undefined ? NOT_ON_THIS_BOARD : anchorTitle(target), path: target === undefined ? '' : anchorSubtitle(target), full: '' }
    : other !== undefined
      ? { host: describeLink(other), path: '', full: describeLink(other) }
      : linkAddressParts(card.href);
  const openTip = other?.kind === 'coda' ? '在 Coda 里打开' : other?.kind === 'file' ? '打开这个文件' : other?.kind === 'mail' ? '复制邮箱' : '在浏览器里打开';
  const disabled = card.blocked === 'credentials';

  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    // Placed within the board's own area: the page beside or under it may be a panel's.
    const area = element.closest('.wb-root')?.getBoundingClientRect() ?? new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    const within = <T extends { x: number; y: number }>(box: T): T => ({ ...box, x: box.x - area.x, y: box.y - area.y });
    const bar = selectionBarBox();
    const { bottom } = useCamera.getState().insets;
    const at = linkCardPlace(within(card.anchor), { w: element.offsetWidth, h: element.offsetHeight }, { w: area.width, h: area.height - bottom }, bar && within(bar));
    setPlace({ ...at, x: at.x + area.x, y: at.y + area.y });
    const shown = address.current;
    setCut(shown !== null && [...shown.children].some((part) => part.scrollWidth > part.clientWidth));
  }, [card]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), LINK_COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isComposingKey(event.nativeEvent)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (card.origin === 'editor') returnToLinkText();
      hideLinkCard();
    } else if (event.key === 'Tab' && tabOutOfLinkCard(event.target as Element, event.shiftKey)) {
      event.preventDefault();
    }
  };

  const style: CSSProperties = place === null ? { left: 0, top: 0, visibility: 'hidden' } : { left: place.x, top: place.y };
  return (
    <Card
      ref={root}
      role="group"
      aria-label="链接详情"
      data-wb-link-card=""
      data-ca-keep=""
      data-side={place?.side}
      className="fixed z-[31] flex max-w-[min(420px,calc(100vw-16px))] items-center gap-1 p-1 pl-3"
      style={style}
      onKeyDown={keyDown}
    >
      <span
        ref={address}
        className={cn('flex min-w-0 flex-1 items-baseline gap-1.5 text-[13px] leading-5', disabled ? 'text-chrome-muted line-through' : inBoard && target === undefined ? 'text-chrome-muted' : 'text-chrome-fg')}
        title={cut ? parts.full || `${parts.host} · ${parts.path}` : undefined}
        aria-disabled={disabled ? true : undefined}
        data-wb-link-address=""
      >
        <span className={cn('shrink-0 truncate font-medium', parts.path !== '' ? 'max-w-[70%]' : 'max-w-full')}>{parts.host}</span>
        {parts.path !== '' ? <span className="min-w-[3ch] truncate text-chrome-muted">{parts.path}</span> : null}
      </span>
      {card.blocked !== undefined ? <span className="shrink-0 px-1 text-[12px] text-chrome-muted">{LINK_BLOCKED_MESSAGE}</span> : null}
      <ToolButton
        size="lg"
        label={copied ? '已复制链接' : '复制链接'}
        tipSide="bottom"
        icon={copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        onClick={() => {
          void copyLinkAddress().then((done) => {
            if (done) setCopied(true);
          });
        }}
      />
      {card.editable ? <ToolButton size="lg" label="编辑链接" tipSide="bottom" icon={<Pencil aria-hidden="true" />} onClick={() => editCardLink()} /> : null}
      {inBoard ? (
        target !== undefined ? <ToolButton size="lg" label="前往" tip="在白板上显示" tipSide="bottom" icon={<LocateFixed aria-hidden="true" />} onClick={() => openCardLink()} /> : null
      ) : card.target !== undefined ? (
        <ToolButton
          size="lg"
          label={other?.kind === 'mail' ? '复制邮箱' : '打开链接'}
          tip={openTip}
          tipSide="bottom"
          aria-description={openTip}
          icon={other?.kind === 'mail' ? <Mail aria-hidden="true" /> : <ArrowUpRight aria-hidden="true" />}
          onClick={() => openCardLink()}
        />
      ) : null}
    </Card>
  );
}
