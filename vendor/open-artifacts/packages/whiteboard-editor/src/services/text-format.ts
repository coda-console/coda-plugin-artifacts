// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 正在打的那一格文字：现在是什么样（粗不粗、在不在列表里、有没有链接），和改它的几件事。
 * 不带界面：选中条上的按钮、⌘K、链接卡的「编辑链接」用的是同一份。
 *
 * 贴链接要先「抓」：输入框一拿到焦点，浏览器就把字上的选区丢了。抓的时候记下选区和要连的字、把它们标亮，办的时候放回去再改。
 */

import { MAX_TEXT_CHARS, anchorTitle, elementAnchorId } from '@openartifactsai/whiteboard-core';
import {
  BULLETS_PRESS_EVENT, captureLinkTarget, editableRootOfRange, linkEditCostInRange, linkSelectionTo, needsWholeBulletToggle, readSelectionFormat, relinkLink, toggleInlineStyle, unlinkLink,
  type LinkTarget, type MarkLocks,
} from '../elements/rich-dom.ts';
import { INVALID_LINK_MESSAGE, LINK_TOO_LONG_MESSAGE, normalizeTextLinkUrl, serializeEditorText, visibleLinkHref } from '../elements/rich-text.ts';
import type { TextMark } from '../elements/mark-across.ts';
import { useBoard } from '../state/board.ts';
import { LINK_EDIT_MESSAGES, announce } from './announce.ts';

/** 选区落在哪一格可以打字的地方；不在打字是 null。 */
export function typingRoot(): HTMLElement | null {
  const selection = typeof document === 'undefined' ? null : document.getSelection();
  return selection && selection.rangeCount > 0 ? editableRootOfRange(selection.getRangeAt(0)) : null;
}

const locksOf = (root: HTMLElement): MarkLocks => {
  const off = root.dataset.marks !== 'on';
  return { bold: off || root.hasAttribute('data-bold-off'), italic: off };
};

export interface TypedFormat { bold: boolean; italic: boolean; list: boolean; link: boolean; canBold: boolean; canMark: boolean; canList: boolean }

export function typedFormat(): TypedFormat | null {
  const root = typingRoot();
  if (root === null) return null;
  const locks = locksOf(root);
  const { allBold, allItalic, ul } = readSelectionFormat(document, locks);
  // 表格里的一格整段改不了列表（`TextEditor` 的 `bullets`）。
  const cell = root.closest('[data-wb-row]') !== null;
  return {
    bold: allBold, italic: allItalic, list: ul, link: (captureLinkTarget(document)?.chips.length ?? 0) > 0,
    canBold: !locks.bold, canMark: !locks.italic, canList: root.hasAttribute('data-lists') && !(cell && needsWholeBulletToggle(root)),
  };
}

export function toggleTypedMark(mark: TextMark): void {
  const root = typingRoot();
  if (root !== null) toggleInlineStyle(mark, locksOf(root));
}

export function toggleTypedList(): void {
  typingRoot()?.dispatchEvent(new CustomEvent(BULLETS_PRESS_EVENT));
}

/* ---- 链接 ---- */

/** 没有字可连时写上去的字：连到白板上的另一样时是它的标题，不然就是地址。 */
export function linkLabel(href: string): string {
  const id = elementAnchorId(href);
  const target = id === undefined ? undefined : useBoard.getState().byId.get(id);
  return target === undefined ? href : anchorTitle(target);
}

export interface LinkGrab {
  /** 现在连到哪（给人看的样子）；没有是空的。 */
  readonly href: string;
  /** 换成这个地址，`null` 是去掉。回答出了什么问题，好了是空的（选区回到字上）。 */
  set(href: string | null): string;
  /** 不改了：`back` 把选区和焦点放回字上。 */
  drop(back: boolean): void;
}

const LINKING = 'wb-linking';

/** 抓住选区要连的字；不在打字、这一格不能有链接时是 null。 */
export function grabLink(): LinkGrab | null {
  const found = typingRoot()?.dataset.marks === 'on' ? captureLinkTarget(document) : null;
  if (found === null) return null;
  let target: LinkTarget | null = found;
  const href = visibleLinkHref(target.chips[0]?.dataset.href ?? '');
  if (typeof Highlight === 'function' && CSS.highlights) {
    const around = (node: Node): Range => {
      const range = document.createRange();
      range.selectNode(node);
      return range;
    };
    CSS.highlights.set(LINKING, new Highlight(...(target.chips.length > 0 ? target.chips.map(around) : [target.words])));
  }
  const release = (): LinkTarget | null => {
    const held = target;
    target = null;
    if (held !== null && typeof CSS !== 'undefined') CSS.highlights?.delete(LINKING);
    return held;
  };
  const rootOf = (held: LinkTarget): HTMLElement | null => (held.chips.every((chip) => chip.isConnected) ? editableRootOfRange(held.range) : null);
  const select = (range: Range): void => {
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  };
  return {
    href,
    set(next) {
      if (target === null) return '';
      const root = rootOf(target);
      if (root === null) {
        release();
        return '';
      }
      const { chips, words } = target;
      const old = chips[0]?.dataset.href ?? '';
      const to = next === null ? null : normalizeTextLinkUrl(next);
      if (next !== null) {
        if (to === null) return INVALID_LINK_MESSAGE;
        const growth = chips.length > 0 ? chips.length * (to.length - old.length) : linkEditCostInRange(root, words, to);
        if ([...serializeEditorText(root)].length + growth > (Number(root.dataset.cap) || MAX_TEXT_CHARS)) return LINK_TOO_LONG_MESSAGE;
      }
      release();
      root.focus({ preventScroll: true });
      if (to === null ? chips.length === 0 : to === old) {
        select(found.range);
        return '';
      }
      select(words);
      if (to === null) for (const chip of chips) unlinkLink(chip);
      else if (!(chips.length > 0 ? chips.map((chip) => relinkLink(chip, to)).some(Boolean) : linkSelectionTo(to, document, linkLabel(to)))) {
        announce(LINK_EDIT_MESSAGES.kept);
        return '';
      }
      root.dispatchEvent(new Event('input', { bubbles: true }));
      announce(to === null ? LINK_EDIT_MESSAGES.removed : chips.length > 0 ? LINK_EDIT_MESSAGES.changed : LINK_EDIT_MESSAGES.added);
      return '';
    },
    drop(back) {
      const held = release();
      const root = held && rootOf(held);
      if (!back || !held || !root) return;
      root.focus({ preventScroll: true });
      select(held.range);
    },
  };
}
