// 已修改（Coda Artifacts）：将白板编辑器文案改为中文。「发给助手」勾选框换成两个办法：发送箭头发给助手，「先记下」只记下；下面一行灰字写发给谁。上面那一行（context）能放一块界面。见 vendor/open-artifacts/CHANGES.md。
/**
 * CommentComposer: the standalone composer (a raised panel) and the reply box
 * inside a card's ReplyField. With `agent`, the arrow (and Enter) hands the
 * words to the agent and "先记下" only keeps them; without it the arrow saves.
 *
 * `context`: the line above a new comment that says what it is about (the anchor's label).
 *
 * With `mentions`, `@` opens a list of whom the comment can name (see ../mentions/mention-list.tsx).
 */
import { useContext, useRef, type KeyboardEvent, type MouseEvent, type ReactNode, type Ref } from 'react';
import { Button, cn, mergeRefs, panelClass, panelVars, PlainEditor, useCdsRoot } from './cds.tsx';
import { COMMENT_TEXT_BYTES } from '../comments.ts';
import { AGENT_KEY } from '../mentions.ts';
import { ReplyFieldContext } from './comment-card.tsx';
import { MentionMarks, useMentions, type MentionsSpec } from '../mentions/mention-list.tsx';

/** The footer shown. */
const FOOTER_SHOWN = 'grid-rows-[1fr] pt-md opacity-100';
/** The footer's buttons tuck into the panel's padding. */
const FOOTER_TUCK = '[--cc-tuck:calc((var(--cds-h-control)_-_var(--cds-checkbox--sm))/2)] -me-[var(--cc-tuck)] -mb-[var(--cc-tuck)]';
const FOOTER_TUCK_REPLY = '-mb-[calc(var(--cc-tuck)_-_var(--cds-pad-md)_+_var(--cds-pad-sm))]';
/** An empty reply box hides its footer until it has focus. */
const FOOTER_IDLE =
  'invisible grid-rows-[0fr] opacity-0 group-focus-within/cc:visible group-focus-within/cc:grid-rows-[1fr] group-focus-within/cc:pt-md group-focus-within/cc:opacity-100';
const HIDDEN = 'invisible opacity-0';
const ENTRY = 'text-body cds-text-entry-floored py-[calc((var(--cds-h-control)_-_1lh)_/_2)]';
const TEXT_ENTRY = 'textarea, [contenteditable="true"], [role="textbox"]';

/**
 * Past these heights the text scrolls inside its box. `--comment-card-room` is the height the card around it may take
 * (set by the popover it opens in), so the box shrinks before the card's own buttons are pushed out of view.
 */
const REPLY_HEIGHT = 'scroll-thin max-h-[min(5lh,var(--comment-card-room,100vh)_-_12rem)]';
const DRAFT_HEIGHT = 'scroll-thin max-h-[min(8lh,max(2lh,var(--comment-card-room,100vh)_-_8rem))]';

export interface CommentComposerProps {
  value: string;
  onChange: (value: string) => void;
  /** Enter or a button. `send`: it goes to the agent; `to`: whom it names. */
  onSubmit: (text: string, how: { send: boolean; to: string[] }) => void;
  /** Escape. */
  onCancel?: () => void;
  placeholder?: string;
  /** Omitted when no agent can take comments: the arrow saves. `line`: what is said beside the buttons (发给 …); `live`: read out when it changes. */
  agent?: { name: string; line?: string; live?: boolean };
  /** Coda Artifacts: the words can only go to the agent (the answer to its question): no 先记下. */
  only?: boolean;
  /** A box that stays put (the list's): its footer shows once it has words or focus, as a reply box's does. */
  quiet?: boolean;
  busy?: boolean;
  form?: 'reply';
  context?: ReactNode;
  label?: string;
  textareaRef?: Ref<HTMLTextAreaElement>;
  /** Who `@` can name; without it `@` is plain text. */
  mentions?: MentionsSpec;
  /** Coda Artifacts: the words cannot go as they are (the arrow and Enter do nothing). */
  blocked?: boolean;
  /** Coda Artifacts: sending does not bring the caret (and a phone's keyboard) in. */
  still?: boolean;
  /** Coda Artifacts: drawn over the words. */
  overlay?: ReactNode;
}

export function CommentComposer({
  value,
  onChange,
  onSubmit: submitWith,
  onCancel,
  placeholder = '说一句',
  agent,
  only = false,
  quiet = false,
  busy = false,
  form,
  context,
  label = '批注',
  textareaRef,
  mentions,
  blocked = false,
  still = false,
  overlay,
}: CommentComposerProps) {
  const { dark } = useCdsRoot();
  const inReplyField = useContext(ReplyFieldContext);
  const reply = inReplyField || form === 'reply';
  const standalone = !inReplyField;
  const editor = useRef<HTMLTextAreaElement | null>(null);
  const field = useMentions(mentions, value, onChange, editor);
  const hasFooter = agent !== undefined;
  /** Sends `text`: handed to the agent when `send` (and then it names the agent), with whom it names. */
  const give = (text: string, send: boolean): void => {
    const named = field.targets(text);
    submitWith(text, { send, to: send && !named.includes(AGENT_KEY) ? [AGENT_KEY, ...named] : named });
  };
  const empty = value.trim() === '';
  const idle = (inReplyField || quiet) && !busy && empty;
  const footerIdle = idle && hasFooter;

  const root = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);

  const submit = (send: boolean) => {
    if (busy || empty || blocked) return;
    give(value.trim(), send);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const native = event.nativeEvent;
    if (native.isComposing || native.keyCode === 229) return;
    if (event.key === 'Escape' && onCancel) {
      if (value !== '') {
        event.preventDefault();
        event.stopPropagation();
      }
      onCancel();
    }
  };

  const onMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as Element;
    const box = root.current;
    if (!box?.contains(target)) return;
    const control = target.closest(`${TEXT_ENTRY}, button, input, [tabindex="0"]`);
    const wrapsSend = Boolean(control?.querySelector('[data-cds-part="send"]'));
    if (control && !wrapsSend && control !== box && box.contains(control)) return;
    event.preventDefault();
    box.querySelector<HTMLElement>(TEXT_ENTRY)?.focus();
  };

  const sendButton = (
    <Button
      variant="ghost"
      iconOnly
      icon="ArrowUp"
      aria-label={agent ? `发给${agent.name}` : '发送'}
      shortcut="enter"
      disabled={(empty || blocked) && !busy}
      busy={busy}
      onMouseDown={event => event.preventDefault()}
      onClick={() => {
        submit(agent !== undefined);
        if (!still) editor.current?.focus({ preventScroll: true });
      }}
      className="shrink-0"
      data-cds-part="send"
    />
  );

  const entry = (
    <div ref={grid} className="relative grid min-w-0">
      <div className="min-w-0 [grid-area:1/1]">
        <PlainEditor
          ref={mergeRefs(editor, textareaRef)}
          value={value}
          onChange={onChange}
          onSubmit={() => submit(agent !== undefined)}
          onKeyDown={(event) => field.onKeyDown(event) || onKeyDown(event)}
          onKeyUp={field.onKeyUp}
          onClick={field.onCaret}
          onFocus={field.onCaret}
          onBlur={field.onBlur}
          {...(mentions ? field.aria : {})}
          placeholder={placeholder}
          aria-label={label}
          maxLength={COMMENT_TEXT_BYTES}
          readOnly={busy}
          aria-disabled={busy || undefined}
          className={cn('min-h-[1lh] placeholder:overflow-hidden placeholder:text-ellipsis placeholder:whitespace-nowrap', inReplyField ? REPLY_HEIGHT : DRAFT_HEIGHT)}
        />
      </div>
      <MentionMarks value={value} names={field.names} field={editor} />
      {overlay}
      {field.parts}
    </div>
  );

  const restingSend =
    inReplyField && !hasFooter ? (
      <span
        data-cds-part="send-rest"
        data-idle={idle || undefined}
        className={cn('flex shrink-0 transition-[opacity,visibility] duration-fast ease-out motion-reduce:transition-none', idle && HIDDEN)}
      >
        {sendButton}
      </span>
    ) : (
      sendButton
    );

  const body = (
    <>
      {standalone && context && <div className={cn('mb-md text-muted', only ? 'break-words' : typeof context === 'string' && 'truncate')}>{context}</div>}
      <div className={cn('flex min-w-0 items-end gap-sm', inReplyField && !hasFooter && '-me-[calc(var(--cds-pad-md)-var(--cds-pad-sm))]')}>
        <div className={cn('min-w-0 flex-1 self-center', ENTRY)}>{entry}</div>
        {hasFooter ? null : restingSend}
      </div>
      {hasFooter && (
        <div
          data-cds-part="footer"
          data-idle={footerIdle || undefined}
          className={cn(
            'grid transition-[grid-template-rows,padding,opacity,visibility] duration-fast ease-out motion-reduce:transition-none',
            footerIdle ? FOOTER_IDLE : FOOTER_SHOWN,
          )}
        >
          <div
            className={cn(
              'flex min-h-0 min-w-0 items-center gap-sm',
              FOOTER_TUCK,
              inReplyField && FOOTER_TUCK_REPLY,
              footerIdle && 'overflow-hidden group-focus-within/cc:overflow-visible',
            )}
          >
            <span data-cds-part="sending-to" role={agent.live ? 'status' : undefined} className="min-w-0 flex-1 truncate text-caption text-muted">
              {agent.line}
            </span>
            {only ? null : (
              <Button variant="ghost" data-cds-part="keep" data-size="sm" disabled={empty || busy || blocked} onMouseDown={event => event.preventDefault()} onClick={() => submit(false)}>
                先记下
              </Button>
            )}
            {sendButton}
          </div>
        </div>
      )}
    </>
  );

  return standalone ? (
    <div
      ref={root}
      data-cds="CommentComposer"
      data-form={reply ? 'reply' : undefined}
      onMouseDown={onMouseDown}
      className={cn(panelClass(true), 'group/cc relative flex min-w-0 flex-col p-lg font-sans text-body font-normal text-primary')}
      style={panelVars(dark)}
    >
      <div className="peer contents">{body}</div>
      <div aria-hidden data-draft-ring="" className="pointer-events-none absolute inset-px rounded-[inherit] peer-focus-within:shadow-focus" />
    </div>
  ) : (
    <div ref={root} data-cds="CommentComposer" data-form={reply ? 'reply' : undefined} onMouseDown={onMouseDown} className="group/cc flex min-w-0 flex-col">
      {body}
    </div>
  );
}
