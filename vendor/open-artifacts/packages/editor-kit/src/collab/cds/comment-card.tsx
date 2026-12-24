// 已修改（Coda Artifacts）：将白板编辑器文案改为中文；给滚动的那一块和每条批注的头一行加了标记，头一行停在顶上（样式在 comments.css）。见 vendor/open-artifacts/CHANGES.md。
/**
 * The open thread's card and its parts: a head that stays, the messages scrolling under it, the reply box at the foot;
 * the edit box and the delete confirmation that take a message's or the reply box's place.
 */
import {
  createContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  Button,
  cn,
  FIELD_CLASS,
  focusedIn,
  panelClass,
  panelVars,
  PlainEditor,
  returnFocus,
  useCdsRoot,
} from './cds.tsx';
import { isComposingKey } from '@openartifactsai/ui';
import { COMMENT_TEXT_BYTES } from '../comments.ts';
import { AGENT_KEY } from '../mentions.ts';
import { MentionMarks, useMentions, type MentionsSpec } from '../mentions/mention-list.tsx';

/** Set inside a ReplyField: the composer there is the card's reply box. */
export const ReplyFieldContext = createContext(false);

const CARD =
  "group/comment-card relative flex flex-col font-sans text-body font-normal text-primary outline-none after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:content-[''] focus-visible:outline-hidden focus-visible:after:shadow-focus";
/** With a `maxHeight`: the box around the comments' scroll region (it draws the region's focus ring)… */
const SCROLL_BOX =
  'relative flex min-h-0 flex-col mt-[calc(var(--cds-pad-lg)-8px)] mb-pad-xs has-[>:focus-visible]:after:pointer-events-none has-[>:focus-visible]:after:absolute has-[>:focus-visible]:after:inset-0 has-[>:focus-visible]:after:shadow-focus has-[>:focus-visible]:after:outline-hidden';
/** …and the region: the comments scroll in it, the reply box stays under it. */
const SCROLL_REGION =
  'flex min-h-0 flex-col gap-sm overflow-y-auto overscroll-contain px-lg pb-[max(8px,var(--cds-pad-md))] outline-none scroll-fade-y scroll-fade-size-4';
export function CommentCard({
  active = false,
  labelledBy,
  head,
  reply,
  maxHeight,
  scrollRegionLabel = '批注对话',
  scrollRef,
  scrollProps,
  className,
  children,
}: {
  active?: boolean;
  labelledBy?: string;
  /** A line that stays over the comments (what the card is about, and what can be done with it). */
  head?: ReactNode;
  /** The ReplyField, drawn under the comments. */
  reply?: ReactNode;
  /** The comments go in a region that scrolls past this height (px or a CSS length); the reply box stays under it. */
  maxHeight?: number | string;
  scrollRegionLabel?: string;
  /** That scroll region, and handlers for it. */
  scrollRef?: RefObject<HTMLDivElement | null>;
  scrollProps?: Pick<HTMLAttributes<HTMLDivElement>, 'onPointerDownCapture' | 'onWheelCapture' | 'onScroll'>;
  className?: string;
  children: ReactNode;
}) {
  const { dark } = useCdsRoot();
  return (
    <article
      data-cds="CommentCard"
      data-active={active || undefined}
      aria-labelledby={labelledBy}
      tabIndex={-1}
      className={cn(CARD, panelClass(true), 'transition-shadow duration-fast [--cds-comment-card-bg:var(--cds-surface-2)]', className)}
      style={panelVars(dark)}
    >
      {head}
      {maxHeight === undefined ? (
        <div className="flex min-h-0 flex-col gap-sm p-lg">{children}</div>
      ) : (
        <div className={SCROLL_BOX}>
          <div {...scrollProps} ref={scrollRef} data-cds-part="conversation" role="group" tabIndex={0} aria-label={scrollRegionLabel} className={cn(SCROLL_REGION, head ? 'pt-[2px]' : 'pt-[8px]')} style={{ maxHeight }}>
            {children}
          </div>
        </div>
      )}
      {reply}
    </article>
  );
}

/**
 * Open menus. Base UI closes a menu on a press outside it by listening on the document, which never hears presses
 * inside the comments layer (shield.ts stops them at the window), so the layer closes them itself.
 */
const openMenus = new Set<() => void>();

/** Closes every open menu; true if one was open. */
export function closeMenus(): boolean {
  const any = openMenus.size > 0;
  for (const close of [...openMenus]) close();
  return any;
}

/** A menu's open state, closed by `closeMenus` (a press elsewhere in the layer or on the page, Escape). */
export function useLayerMenu(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    openMenus.add(close);
    return () => {
      openMenus.delete(close);
    };
  }, [open]);
  return [open, setOpen];
}

const TEXT_ENTRY = 'textarea, [contenteditable="true"], [role="textbox"]';

/**
 * A part that takes focus while it is shown (an edit box, a delete confirmation): focuses `target` when it appears,
 * and when it goes away with focus inside, gives focus back to what had it, else the message's 编辑, else the card.
 */
function useFocusPart(part: RefObject<HTMLElement | null>, target: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const node = part.current;
    if (!node) return;
    const root = node.getRootNode() as Document | ShadowRoot;
    const before = focusedIn(node);
    const restore = before && !node.contains(before) ? before : null;
    const el = target.current;
    if (el) {
      el.focus({ preventScroll: true });
      if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) el.setSelectionRange(el.value.length, el.value.length);
    }
    return () => {
      const active = focusedIn(node);
      if (!active || !node.contains(active)) return;
      returnFocus(root, [restore, node.closest('[data-cds-part="comment"]')?.querySelector('[data-comment-edit]'), node.closest('[data-cds="CommentCard"]')]);
    };
  }, [part, target]);
}

/** Clicks on the bare parts of a field focus its text box. */
const NOWHERE: RefObject<HTMLElement | null> = { current: null };

function focusOnBareClick(event: MouseEvent<HTMLElement>, box: HTMLElement | null) {
  const target = event.target as Element;
  if (event.defaultPrevented || target.closest(`${TEXT_ENTRY}, button, input, [role="checkbox"]`)) return;
  event.preventDefault();
  box?.querySelector<HTMLElement>(TEXT_ENTRY)?.focus();
}

export function EditField({
  value,
  savedValue,
  onChange,
  onSave,
  onCancel,
  focus = true,
  busy = false,
  mentions,
}: {
  /** The words in the box: kept by whoever draws it, so they outlast it. */
  value: string;
  savedValue: string;
  onChange: (value: string) => void;
  /** `send`: hand the thread to the agent (a mention of it); `to`: whom the message names now. */
  onSave: (text: string, how: { send: boolean; to: string[] }) => void;
  /** Drops the changed words and closes the box. */
  onCancel: () => void;
  /** Takes the focus when it appears. */
  focus?: boolean;
  busy?: boolean;
  /** Who `@` can name (with `picked`: whom the saved text already names). */
  mentions?: MentionsSpec;
}) {
  const part = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const field = useMentions(mentions, value, onChange, editor);
  useFocusPart(part, focus ? editor : NOWHERE);
  const changed = value.trim() !== savedValue.trim();
  const save = () => {
    if (busy) return;
    const text = value.trim();
    const send = field.mentionsAgent;
    if (text === '' || !changed) return onCancel();
    const named = field.targets(text);
    onSave(text, { send, to: send && !named.includes(AGENT_KEY) ? [AGENT_KEY, ...named] : named });
  };
  return (
    <div ref={part} data-cds-part="edit-field" className="flex flex-col gap-xs" onMouseDown={event => focusOnBareClick(event, box.current)}>
      <div ref={box} className={FIELD_CLASS}>
        <div className="relative min-w-0">
          <PlainEditor
            ref={editor}
            aria-label="编辑批注"
            maxLength={COMMENT_TEXT_BYTES}
            value={value}
            onChange={onChange}
            onSubmit={save}
            readOnly={busy}
            className="scroll-thin max-h-[8lh]"
            onKeyDown={event => {
              if (field.onKeyDown(event)) return;
              // With changed words Escape is left to the card: closing it keeps them.
              if (event.key === 'Escape' && !changed && !isComposingKey(event.nativeEvent)) {
                event.preventDefault();
                event.stopPropagation();
                if (!busy) onCancel();
              }
            }}
            onKeyUp={field.onKeyUp}
            onClick={field.onCaret}
            onFocus={field.onCaret}
            onBlur={field.onBlur}
            {...(mentions ? field.aria : {})}
          />
          <MentionMarks value={value} names={field.names} field={editor} />
        </div>
        {field.parts}
      </div>
      <div className="flex flex-wrap items-center gap-sm">
        <div className="ms-auto flex items-center gap-sm">
          <Button variant="secondary" aria-disabled={busy || undefined} onClick={busy ? undefined : onCancel}>
            取消
          </Button>
          <Button variant="primary" busy={busy} onClick={save}>
            保存
          </Button>
        </div>
      </div>
    </div>
  );
}

export function DeleteConfirm({ onDelete, onCancel, busy = false, label }: { onDelete: () => void; onCancel: () => void; busy?: boolean; label?: string }) {
  const id = useId();
  const part = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useFocusPart(part, cancel);
  return (
    <div ref={part} role="group" aria-labelledby={id} data-cds-part="delete-confirm" className="flex flex-col gap-sm border-t pt-sm">
      <span id={id} className="text-body font-normal text-primary">
        {label ?? '删除这条批注？'}
      </span>
      <div className="flex justify-end gap-sm">
        <Button ref={cancel} variant="secondary" aria-disabled={busy || undefined} onClick={busy ? undefined : onCancel}>
          取消
        </Button>
        <Button variant="danger" busy={busy} onClick={onDelete}>
          删除
        </Button>
      </div>
    </div>
  );
}

export function ReplyField({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const onMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    box.current?.querySelector<HTMLElement>(TEXT_ENTRY)?.focus();
  };
  return (
    <div
      data-cds-part="reply-field"
      className="px-lg pb-lg group-has-[:is([data-cds-part=edit-field],[data-cds-part=delete-confirm])]/comment-card:hidden"
      onMouseDown={onMouseDown}
    >
      <div ref={box} className={FIELD_CLASS} onMouseDown={onMouseDown}>
        <ReplyFieldContext.Provider value={true}>{children}</ReplyFieldContext.Provider>
      </div>
    </div>
  );
}
