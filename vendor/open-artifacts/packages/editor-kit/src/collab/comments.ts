// 已修改（Coda Artifacts）：@ 名单不再从 room 取在线的人和成员（多人协作已裁掉），只问宿主看板者是谁。批注总览的「全部发给助手」经宿主的 handout 一次交出（sendAllToAgent、状态里的 handoutReady、适配器的 sendAll）；适配器加 useThreadItems（批注卡片上编辑器自己的项）、openPanel（线程有面板时卡片里放一张指过去的小卡片）。将白板编辑器文案改为中文。适配器加可选的 read（锚点串要结合 location 读）。写到一半的字按「说的是哪一处」各存一份（新批注、每条的回复、改到一半的各是各的），收掉、去看别的、重新打开页面都还在；「搁置」和勾选框去掉。状态里加送达结果、面板清单、发给谁。从列表再点开着的那一条也算点开。适配器多 useSaidNote、useNotes。新批注、回复带编号，回答丢了再点一次不会多出一条。见 vendor/open-artifacts/CHANGES.md。适配器可以给 look：说一句时附上那时那样东西的样子。
/**
 * Comment threads for any editor: the store (threads, comment mode, the
 * open card, the draft, the list), and the thread actions over the
 * `comments` capability.
 *
 * Editor-agnostic: what an anchor is,
 * how it is labelled, where it points the agent and how the editor shows it
 * are the {@link CommentsAdapter}'s. The editor hands the capability to
 * {@link CommentsController.start}.
 */

import {
  useCapability,
  type CommentAsks,
  type CommentCreate,
  type CommentMessage,
  type CommentDelivery,
  type CommentLook,
  type CommentSendOptions,
  type CommentsCapability,
  type CommentThread,
  type JsonRecord,
  type PointedSpot,
  type ProposalsCapability,
  type RecipientsCapability,
  type Recipients,
  type ShelfPanel,
} from '@openartifactsai/runtime';
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { draftedText } from '../agent.ts';
import { AGENT_KEY, MENTION_PEOPLE_LIMIT, mentionLimitText, peopleNamed, type MentionPerson } from './mentions.ts';
import { newCommentOperation } from './operation.ts';
import type { AnchorState } from './pins.ts';
import type { SaidNote } from './said-note.ts';
import { HANDED, LEFT, handedWords } from './talk.ts';

/**
 * Longest comment, in UTF-8 bytes of the trimmed text: claude.ai's comment boxes take as much. The boxes also set it
 * as their `maxLength` (UTF-16 units), so typing and pasting stop there, and a longer text in bytes (CJK, emoji) is
 * refused when it is sent, with the draft kept.
 */
export const COMMENT_TEXT_BYTES = 4096;

/** The stored anchor of a comment on the whole artifact (see {@link CommentsAdapter.wholeArtifact}). */
export const WHOLE_ARTIFACT = '';

/** What the default check says when a comment is over {@link COMMENT_TEXT_BYTES}. */
export const COMMENT_TOO_LONG = '批注过长。';

/** Longest docs comment, in characters: the docs composer counts toward it. */
export const COMMENT_TEXT_MAX = 4000;

const utf8 = new TextEncoder();

/** The UTF-8 size of `text`, as {@link COMMENT_TEXT_BYTES} counts it. */
export function commentTextBytes(text: string): number {
  return utf8.encode(text).length;
}

/** What an editor tells the comments controller. `A` is its anchor type. */
export interface CommentsAdapter<A> {
  /** Shows a short message (a toast); default: nothing. */
  notify?(message: { title: string; description?: string }): void;
  /** Coda Artifacts: a link in a message was clicked; without this the card shows links as text. */
  openLink?(href: string): void;
  /** Reads a stored anchor; anything unreadable should come back as a whole-document anchor. */
  parse(text: string): A;
  /** Coda Artifacts: the draft for a place the host pointed out, when {@link parse} of its anchor is not enough.
   *  `framed`: a dashed frame is already drawn round it, so it is not outlined again. */
  marked?(spot: PointedSpot, framed: boolean): A;
  serialize(anchor: A): string;
  /**
   * Coda Artifacts: the stored string to read a thread's anchor from, when its `location` has a say in it (default: its
   * `anchor`). A dragged pin is still checked against the stored `anchor`.
   */
  read?(thread: Pick<CommentThread, 'anchor'> & Partial<Pick<CommentThread, 'location'>>): string;
  /** A short label of what the anchor names ("Button “Sign up” in Home"). */
  label(anchor: A): string;
  /** Location details stored with the thread for the agent. */
  location?(anchor: A): JsonRecord;
  /** How the anchor resolves now (default `ok`). */
  state?(anchor: A): AnchorState;
  /** What a card says about an anchor that is not where it was made (default: a generic sentence). */
  stateNote?(state: AnchorState): string | null;
  /** Brings a thread's anchor into view (page, camera); the card opens after it. */
  reveal?(anchor: A): void;
  /** The viewer may write comments (commenters and up). */
  canComment(): boolean;
  /** The viewer may hand threads to the agent (usually the owner, with an agent connected). */
  canSendToAgent(): boolean;
  /** The agent's name in toasts. */
  agentName?(): string;
  /** false: the agent is not woken while it idles. Asked only where the host does not say how a hand-over went. */
  agentWakesIdle?(): boolean | undefined;
  /** The viewer's name (the new comment's pin shows their initials; default `You`). */
  viewerName?(): string;
  /** People the editor knows besides those the host lists and the threads name (listed after the host's, before authors). */
  people?(): readonly MentionPerson[];
  /** Comment mode turned on or off (end text editing, pick the select tool…). */
  onModeChange?(on: boolean): void;
  /** What the document is called in messages (default `document`). */
  noun?: string;
  /** Most threads one document keeps (default 500). */
  maxThreads?: number;
  /**
   * Checks a message before it is sent: the text to send, or `undefined` to
   * send nothing (after telling the person why); the draft stays either way
   * until a send succeeds. Default: trimmed, and refused with
   * {@link COMMENT_TOO_LONG} past {@link COMMENT_TEXT_BYTES}.
   */
  checkText?(text: string): string | undefined;
  /** What the agent reads about an anchor, stored with a new thread. */
  detail?(anchor: A): string | undefined;
  /**
   * Coda Artifacts: how the thing a message is about looks now, kept with the message ({@link CommentMessage.look}).
   * `ahead` is called as a composer opens (a new comment, or a thread's card), `take` as the message goes. `take` must
   * answer soon and never reject: the message waits for it, and goes without when it answers `undefined`.
   */
  look?: { ahead(anchor: A): void; take(anchor: A): Promise<CommentLook | undefined> };
  /** Coda Artifacts: the ready words in a message about that kind of thing ({@link CommentMessage.asks}), read again when it is edited. */
  asks?(text: string, on: string): CommentAsks;
  /** The viewer may delete threads (default: anyone who may comment). */
  canRemove?(): boolean;
  /** Told of threads as the host hands them over: the list, every change and every write. */
  heard?(threads: readonly CommentThread[]): void;
  /**
   * Coda Artifacts: wraps each hand-over to the agent (one thread or several), so the editor knows when the person asks
   * it. Resolves or rejects as `send` does.
   */
  handing?<T>(send: () => Promise<T>): Promise<T>;
  /**
   * Coda Artifacts: extra rows for a thread card's ⋯ menu (after Edit, before Delete). Called as a React hook on every
   * render of the card, so it may use hooks.
   */
  useThreadItems?(thread: CommentThread): readonly { label: string; onSelect(): void }[];
  /**
   * Coda Artifacts: the panel of a thread still to be adopted, shown outside the cards: its pin carries the sliders
   * mark and pressing it opens the panel instead of the card (`fresh`: nobody has looked at it). Called as a hook.
   */
  usePinPanel?(threadId: string): { title: string; fresh: boolean; open(): void } | null;
  /**
   * Coda Artifacts: the line a card adds under its head when the words the comment was made on are not what stands
   * there now (see `saidNote`). Called as a hook.
   */
  useSaidNote?(thread: CommentThread): SaidNote | null;
  /** Coda Artifacts: short remarks on a thread, one line each under its card's head. Called as a hook. */
  useNotes?(thread: CommentThread): readonly string[];
  /**
   * Coda Artifacts: a thread's title as it is drawn (card head, pin, list row), where it differs from the stored
   * label: written from the words that stand there now. Called as a hook; answers for any thread.
   */
  useTitles?(): (thread: CommentThread) => string;
  /** Coda Artifacts: whether a card's title may take a second line (it ends in the words it is about). */
  wrapsTitle?(thread: CommentThread): boolean;
  /** A new thread's card opens once it is saved (default: always); `sent`: it went to the agent too. */
  opensCreated?(sent: boolean): boolean;
  /**
   * The anchor of a comment on the whole artifact rather than a spot in it: it has no pin and is written from the
   * "All comments" panel. A thread stored with it, or with the empty string, is on the whole artifact. Without it the
   * panel has no composer.
   */
  wholeArtifact?(): A;
  /**
   * Coda Artifacts: two anchors of new comments name the same place (default: the same stored string): words begun
   * on one are there when the other is picked.
   */
  same?(a: A, b: A): boolean;
  /** Coda Artifacts: where half-written words are kept across page loads (read once, when comments start). */
  draftStore?(): DraftStore | null;
  /**
   * Coda Artifacts: shows one of the agent's panels. With it a thread's card names its panels (a small card each) and
   * opens them here; the card never draws one itself.
   */
  openPanel?(id: string): void;
}

/** The comments store. */
export interface CommentsState<A> {
  available: boolean;
  /** Coda Artifacts: the stored list has arrived. Until then (also when it could not be read) an empty `threads` says nothing. */
  listed: boolean;
  threads: CommentThread[];
  /** Comment mode: presses on the surface start threads. */
  on: boolean;
  /** The thread list is open. */
  listOpen: boolean;
  /** Coda Artifacts: ids of the threads "Send all" would hand over now, when the host hands them over together; `null` when it does not. */
  handoutReady: readonly string[] | null;
  /** The thread shown in a card. */
  active: string | null;
  /**
   * Coda Artifacts: that card opened on an answer from the host (a comment saved, a resolve refused), not because the person asked for it
   * just now: they may have hidden the marks meanwhile, and those stay hidden (see showMarksForComments).
   */
  activeByItself: boolean;
  /** A thread being written (its anchor chosen, no message yet). */
  draft: A | null;
  /** Coda Artifacts: the sentence on the page the comment being written replies to; `null`: a plain comment. */
  draftMark: Mark | null;
  /** Show resolved threads (pins and list). */
  showResolved: boolean;
  /**
   * Coda Artifacts: words of new comments not sent yet, one per place and per {@link Draft.mark}, the one written last
   * at the end. They change only by typing there, and go only when their comment is saved.
   */
  drafts: readonly Draft<A>[];
  /** Each thread's reply box, when it has words. */
  replies: Record<string, string>;
  /** Coda Artifacts: the numbers of the replies already sent once ({@link Draft.operation}), by thread. */
  replyOperations: Record<string, string>;
  /** Changed words of messages being edited, by message, until saved or cancelled. */
  edits: Record<string, Edit>;
  /** The message whose edit box was opened (a message with changed words shows its box anyway). */
  editing: Editing | null;
  /** The thread whose card was open when it was deleted elsewhere, as it last was: the card says so. */
  gone: CommentThread | null;
  /** How each thread's last hand-over to a session went, when the host says. */
  delivery: Readonly<Record<string, CommentDelivery>>;
  /** The agent's panels on open threads, when the host lists them. */
  panels: readonly ShelfPanel[];
  /** Whom threads can go to, when the host offers a choice. */
  recipients: Recipients | null;
  /** Writes on their way to the host, one key each: `new`, `reply:<thread>`, `edit:<message>`, `delete:<thread>`, `send:<thread>`. */
  writing: string[];
  /** The viewer as the host names them (to leave them out of `@`), once known. */
  self: { id: string; name: string } | null;
  /**
   * A resolve or reopen the host has not answered yet. The thread already shows its new status; until the answer
   * comes, no other thread can be resolved or reopened and the thread menus wait.
   */
  statusChange: StatusChange | null;
  setOn(on: boolean): void;
  setListOpen(open: boolean): void;
  setActive(id: string | null): void;
  /** Coda Artifacts: with `mark`, the comment being written replies to that sentence; without, it is a plain one. */
  setDraft(draft: A | null, mark?: Mark | null): void;
  /** Coda Artifacts: opens the words kept at this place (the ones written last), whomever they were for. */
  resumeDraft(anchor: A): void;
  /** Changes the anchor of the comment being written, keeping its words. */
  resizeDraft(anchor: A): void;
  setShowResolved(show: boolean): void;
  /** Keeps the words of the new comment at `anchor`, open or not. */
  writeDraft(anchor: A, text: string): void;
  setReply(id: string, text: string): void;
  /** Opens or closes a message's edit box. */
  setEditing(editing: Editing | null): void;
  /** Keeps a message's changed words; `null` drops them. */
  writeEdit(thread: string, message: string, text: string | null): void;
  /** Closes the card that says its thread is gone. */
  dismissGone(): void;
}

/** A new comment begun and not sent: where it is, and its words. */
export interface Draft<A> {
  anchor: A;
  text: string;
  /**
   * Coda Artifacts: the number these words were first sent under. Sent again with it, the host knows a comment whose
   * answer was lost and does not write it twice. Other words are another draft: they get a number of their own.
   */
  operation?: string;
  /** Coda Artifacts: the sentence on the page these words reply to. None: a plain comment. */
  mark?: Mark;
}

/** Coda Artifacts: a sentence of an agent's on the page: replying to it goes to the session that said it. */
export type Mark = NonNullable<CommentCreate['mark']>;

/** Coda Artifacts: whether two drafts at one place are the same one: both plain, or for the same sentence. */
export const sameMark = (a: Mark | null | undefined, b: Mark | null | undefined): boolean =>
  a && b ? a.id === b.id && a.session === b.session && a.say === b.say : !a && !b;

const isMark = (value: unknown): value is Mark => {
  const mark = value as Partial<Mark> | null;
  return typeof mark?.id === 'string' && typeof mark.session === 'string' && (mark.say === undefined || typeof mark.say === 'string');
};

/** A message whose edit box is open: its thread and itself. */
export interface Editing {
  thread: string;
  message: string;
}

/** A message's changed words. */
export interface Edit {
  thread: string;
  text: string;
}

/** Where half-written words are kept; `write(null)`: there are none. */
export interface DraftStore {
  read(): string | null;
  write(text: string | null): void;
}

/** A draft store in the browser's local storage, filed under `scope`. Storage that is off or full keeps nothing. */
export function localDrafts(scope: string): DraftStore {
  const key = `ca-drafts:${scope}`;
  return {
    read() {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    write(text) {
      try {
        if (text === null) localStorage.removeItem(key);
        else localStorage.setItem(key, text);
      } catch {
        // Kept in the page only, then.
      }
    },
  };
}

/** Most half-written entries of one kind kept across page loads (the oldest go first). */
const KEPT_DRAFTS = 100;

type Kept<A> = Pick<CommentsState<A>, 'drafts' | 'replies' | 'replyOperations' | 'edits'>;

/** What a {@link DraftStore} holds, read back; anything unreadable is left out. */
function readKept<A>(text: string | null): Kept<A> {
  const out: Kept<A> = { drafts: [], replies: {}, replyOperations: {}, edits: {} };
  let found: { drafts?: unknown; replies?: unknown; replyOperations?: unknown; edits?: unknown };
  try {
    found = JSON.parse(text ?? '{}') ?? {};
  } catch {
    return out;
  }
  const words = (value: unknown): value is string => typeof value === 'string' && value !== '';
  const entries = (value: unknown): [string, unknown][] => (value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : []);
  if (Array.isArray(found.drafts)) {
    out.drafts = found.drafts
      .filter((one): one is Draft<A> => Boolean(one) && one.anchor !== undefined && one.anchor !== null && words(one.text))
      // Coda Artifacts: a mark that cannot be read leaves plain words.
      .map(({ mark, ...one }) => (isMark(mark) ? { ...one, mark } : one) as Draft<A>);
  }
  for (const [thread, value] of entries(found.replies)) if (words(value)) out.replies[thread] = value;
  for (const [thread, value] of entries(found.replyOperations)) if (words(value) && thread in out.replies) out.replyOperations[thread] = value;
  for (const [message, value] of entries(found.edits)) {
    const edit = value as Partial<Edit> | null;
    if (edit && typeof edit.thread === 'string' && typeof edit.text === 'string') out.edits[message] = { thread: edit.thread, text: edit.text };
  }
  return out;
}

function writeKept<A>({ drafts, replies, replyOperations, edits }: Kept<A>): string | null {
  const last = <T,>(record: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(record).slice(-KEPT_DRAFTS));
  if (drafts.length === 0 && Object.keys(replies).length === 0 && Object.keys(edits).length === 0) return null;
  // The reply numbers have a key of their own: pages from before them read `replies` as words only.
  const numbers = Object.keys(replyOperations).length > 0 ? { replyOperations } : {};
  return JSON.stringify({ drafts: drafts.slice(-KEPT_DRAFTS), replies: last(replies), ...numbers, edits: last(edits) });
}

/** A thread's status, set before the host has confirmed it. */
export interface StatusChange {
  id: string;
  status: CommentThread['status'];
}

/** The threads as shown: the stored ones, with an unconfirmed status change already applied. */
export function withStatusChange(threads: CommentThread[], change: StatusChange | null): CommentThread[] {
  if (!change) return threads;
  return threads.map((thread) => (thread.id === change.id ? withStatus(thread, change.status) : thread));
}

function withStatus(thread: CommentThread, status: CommentThread['status'], resolvedBy?: CommentThread['resolvedBy']): CommentThread {
  if (thread.status === status && thread.resolvedBy === resolvedBy) return thread;
  const { resolvedBy: _, ...rest } = thread;
  return status === 'resolved' && resolvedBy ? { ...rest, status, resolvedBy } : { ...rest, status };
}

/** One editor's comments. */
export interface CommentsController<A> {
  readonly store: UseBoundStore<StoreApi<CommentsState<A>>>;
  readonly adapter: CommentsAdapter<A>;
  /** Loads the threads and keeps them current; `open` is a thread id to reveal (`?comment=`). */
  start(capability: CommentsCapability | null, open?: string | null): Promise<void>;
  /** Stops following the capability's changes. */
  stop(): void;
  capability(): CommentsCapability | null;
  canComment(): boolean;
  canSendToAgent(): boolean;
  /** The viewer may delete threads. */
  canRemove(): boolean;
  anchorOf(thread: Pick<CommentThread, 'anchor'> & Partial<Pick<CommentThread, 'location'>>): A;
  /** The anchor of a new comment on the whole artifact, when the type has them (the panel's composer). */
  wholeArtifact(): A | null;
  /** The thread is on the whole artifact: no pin, nothing to bring into view. */
  isWhole(thread: Pick<CommentThread, 'anchor'>): boolean;
  /** The anchor is the whole artifact's. */
  isWholeAnchor(anchor: A): boolean;
  /** Opens the composer for a comment on the whole artifact. */
  composeWhole(): void;
  /** Where in `drafts` the first words kept at this place are (-1: there are none), whomever they are for. */
  draftIndex(drafts: readonly Draft<A>[], anchor: A): number;
  /** Coda Artifacts: the sentence a comment written at `anchor` now replies to (`null`: none). */
  markOf(state: Pick<CommentsState<A>, 'draft' | 'draftMark'>, anchor: A): Mark | null;
  /** Coda Artifacts: where in `drafts` the words that box shows are (-1: there are none). */
  wordsIndex(state: Pick<CommentsState<A>, 'draft' | 'draftMark' | 'drafts'>, anchor: A): number;
  /** Sends threads and requests to the session `id` from now on. */
  chooseRecipient(id: string): void;
  labelOf(anchor: A): string;
  stateOf(anchor: A): AnchorState;
  stateNote(state: AnchorState | undefined): string | null;
  /** Starts a thread (`send`: and hands it to the agent; `to`: whom it names); resolves whether it was saved. */
  create(anchor: A, text: string, options?: MessageOptions): Promise<boolean>;
  /**
   * Coda Artifacts: starts a thread that is there only once the agent has it: what did not go is taken back, so the
   * words stay in one place, the box they were written in. Says nothing itself and opens nothing.
   */
  hand(anchor: A, text: string, options?: HandOptions): Promise<Handed>;
  /** Replies to a thread (`send`: and hands it to the agent; a resolved thread reopens); resolves whether it was saved. */
  reply(id: string, text: string, options?: MessageOptions): Promise<boolean>;
  /** Changes the text of one of the viewer's own messages (`send`: and hands the thread to the agent); resolves whether it was saved. */
  edit(id: string, messageId: string, text: string, options?: MessageOptions): Promise<boolean>;
  /** The viewer wrote this and may still change it. */
  canEdit(message: CommentMessage): boolean;
  /** Asks the host who the viewer is, to leave them out of `@` (once; the `@` list asks for it when it first opens). */
  learnViewer(): void;
  /** Whom `@` can name besides the agent, in the order the list shows them (the viewer included: the list leaves them out). */
  mentionPeople(): MentionPerson[];
  /**
   * Resolves or reopens a thread. It shows the new status at once (a resolved card closes); if the host refuses, it
   * goes back and its card reopens. One at a time: ignored while another change is waiting for the host.
   */
  resolve(id: string, resolved: boolean): Promise<void>;
  /** Coda Artifacts: `only`, see `CommentsCapability.remove`; what others added meanwhile stays, the thread is read again. */
  remove(id: string, messageId?: string, options?: { only: string }): Promise<void>;
  /**
   * Re-anchors a thread. `checked` (a pin the person dragged): the host refuses the move when someone else moved,
   * resolved or removed the thread first, or when the viewer neither started it nor owns the artifact; the thread is
   * then read again, so its pin goes back to where it is now.
   */
  move(id: string, anchor: A, options?: { checked?: boolean }): Promise<void>;
  /**
   * Hands a thread to the agent; resolves whether it was sent. `parts`: the person's words in the newest message and
   * what it is on, for an app to show (the host checks them). `operation` (Coda Artifacts): the number of the words
   * just written; the host does not hand them over again when they have reached the agent already.
   */
  prepareSend(): ((id: string, operation?: string) => Promise<boolean>) | null;
  sendToAgent(id: string, parts?: Pick<CommentSendOptions, 'userText' | 'selectionSnapshot'>): Promise<boolean>;
  sendAllToAgent(): Promise<void>;
  /** Whether a thread has something from a person the agent has not been handed (open, a person's message, not sent or answered since). */
  canSendThread(thread: CommentThread): boolean;
  reveal(thread: CommentThread): void;
  /** Shows a thread where it is: comment mode on, its anchor in view, its card open (the "All comments" panel's rows). */
  show(thread: CommentThread): void;
  /** The viewer's name. */
  viewerName(): string;
}

export interface HandOptions {
  to?: readonly string[];
  asks?: CommentAsks;
  wants?: 'panel';
  /** The number a try that got no answer went under: the same words again are the same message. */
  operation?: string;
  /** The thread is written, the agent does not have it yet. */
  written?(thread: string): void;
}

/** How {@link CommentsController.hand} went. */
export type Handed =
  | { ok: true; thread: string }
  /** `reason`: one line for the person. `unsure`: it may have gone (no answer came), or went and was not written down; `thread` is still there then. */
  | { ok: false; reason: string; unsure: boolean; operation: string; thread?: string };

/** How a message is sent: `send` hands its thread to the agent; `to` is whom it names (`agent` for the agent). */
export interface MessageOptions {
  send?: boolean;
  to?: readonly string[];
  /** `false`: the new thread's card is not opened (the box it was written in stays where it is). */
  open?: boolean;
  /** Coda Artifacts: a ready answer pressed (see {@link CommentThread.mark}). */
  choice?: boolean;
  /** Coda Artifacts: {@link CommentMessage.asks} of a new thread's first message. */
  asks?: CommentAsks;
  /** Coda Artifacts: {@link CommentThread.wants} of a new thread. */
  wants?: 'panel';
}

/** Under a thread sent to the agent that has not taken it yet, when the host does not say how it went. */
export function queuedNote(agent: { wakesIdle?: boolean }): string {
  return handedWords(agent.wakesIdle !== false);
}

/** The toast after a thread goes to the agent. `started`: it was set to work at once; else it reads the thread on its next turn. */
export function sentNotice(name: string, started: boolean): { title: string; description?: string } {
  return started ? { title: HANDED } : { title: `已发给${name}`, description: `${LEFT}。` };
}

/** Coda Artifacts: the toast after "send all" when it did not all go to one session: some did not get there, some got no word back (`noEcho`: they may well be there), some got there but could not be written down, or several got one. */
export function splitNotice(name: string, left: number, result: { sent: number; undelivered?: { reason?: string; noEcho?: boolean }[]; unrecorded?: number; sessions?: number }): { title: string; description?: string } | null {
  const { sent, undelivered = [], unrecorded = 0, sessions = 1 } = result;
  const missed = undelivered.filter((one) => !one.noEcho);
  const quiet = undelivered.length - missed.length;
  if (!undelivered.length && !unrecorded && sessions < 2) return null;
  // What did not get there, and where the rest went, are each true on their own: say each.
  const went = [
    ...(sessions > 1 ? [`分给了 ${sessions} 个会话`] : []),
    // `left`: how many of them only had word left.
    ...(left > 0 ? [left < sent ? `其中 ${left} 条${LEFT}` : sessions > 1 ? LEFT.replace('它', '各自') : LEFT] : []),
  ].join('，');
  if (!undelivered.length && !unrecorded) return { title: `已发给${name}`, description: `${went}。` };
  const rest = sent ? `其余 ${sent} 条已发给${name}${went ? `，${went}` : ''}。` : '';
  const unwritten = unrecorded ? `有 ${unrecorded} 条送到了但没记上，再点一次只补记，不会重发。` : '';
  if (!undelivered.length) return { title: `有 ${unrecorded} 条没记上`, description: `${rest}${unwritten}` };
  // Several in one letter: sent together again it is the same letter, one picked out is another.
  const again = quiet > 1 ? '几条一起再交一次不会多出一条，单挑一条再试可能会。' : '';
  if (!missed.length) return { title: `有 ${quiet} 条没听到回音`, description: `${again ? `它可能已经收到了。${again}` : '它可能已经收到了，可以再点一次，不会多出一条。'}${rest}${unwritten}` };
  const why = `原因：${[...new Set(missed.map((one) => one.reason))].join('；')}。`;
  if (!quiet) return { title: `有 ${missed.length} 条没送到`, description: `${why}${rest}没送到的可以再点一次。${unwritten}` };
  return { title: `有 ${missed.length} 条没送到，${quiet} 条没听到回音`, description: `没送到的${why}没听到回音的，它可能已经收到了。${again}${rest}都可以再点一次${again ? '' : '，不会多出一条'}。${unwritten}` };
}

export function openCount(threads: readonly CommentThread[]): number {
  return threads.filter((t) => t.status === 'open').length;
}

export function openMessageCount(threads: readonly CommentThread[]): number {
  return threads.reduce((sum, t) => (t.status === 'open' ? sum + t.messages.length : sum), 0);
}

/** The default note of a card whose anchor moved away. */
function defaultStateNote(state: AnchorState | undefined): string | null {
  if (state === 'detached') return '原内容已移除，批注显示在原容器上。';
  if (state === 'orphaned') return '批注指向的内容已删除。';
  return null;
}

/** Creates an editor's comments controller. */
export function createComments<A>(adapter: CommentsAdapter<A>): CommentsController<A> {
  const maxThreads = adapter.maxThreads ?? 500;
  const noun = adapter.noun ?? 'document';
  const notify = (message: { title: string; description?: string }): void => adapter.notify?.(message);
  const handing = <T>(send: () => Promise<T>): Promise<T> => (adapter.handing ? adapter.handing(send) : send());
  // Coda Artifacts: a request the host could only put in the session's input box says so, not "sent".
  const handedNotice = (thread: CommentThread | undefined): { title: string; description?: string } =>
    thread?.agent?.status === 'delivered' && thread.agent.drafted === true
      ? { title: draftedText(adapter.agentName?.()).sent }
      : sentNotice(adapter.agentName?.() || '助手', wokeFor(thread));
  /** The host says how this one went; one that does not wakes the agent or never does. */
  const wokeFor = (thread: CommentThread | undefined): boolean => (thread?.agent?.how ? thread.agent.how === 'start' : adapter.agentWakesIdle?.() !== false);
  let capability: CommentsCapability | null = null;
  let unfollow: (() => void) | undefined;
  let unhandout: (() => void) | undefined;
  /** What else to stop following. */
  let following: (() => void)[] = [];
  let offered: RecipientsCapability | null = null;
  /** Bumped by {@link CommentsController.stop}: a list arriving after it is dropped. */
  let generation = 0;

  /** The whole artifact's stored anchor, when the type has one. */
  const wholeKey = (): string | null => (adapter.wholeArtifact ? adapter.serialize(adapter.wholeArtifact()) : null);
  /** Whole-artifact threads: only a type that has them reads the empty string (or its own anchor for them) so. */
  const isWholeKey = (key: string): boolean => Boolean(adapter.wholeArtifact) && (key === WHOLE_ARTIFACT || key === wholeKey());
  const isWhole = (thread: Pick<CommentThread, 'anchor'>): boolean => isWholeKey(thread.anchor);
  const isWholeAnchor = (anchor: A): boolean => isWholeKey(adapter.serialize(anchor));
  /** Exactly this anchor first; else one that names the same place. */
  const draftIndex = (drafts: readonly Draft<A>[], anchor: A): number => {
    const key = adapter.serialize(anchor);
    const exact = drafts.findIndex((one) => adapter.serialize(one.anchor) === key);
    return exact >= 0 || !adapter.same ? exact : drafts.findIndex((one) => adapter.same!(one.anchor, anchor));
  };
  /** Coda Artifacts: {@link draftIndex}, among the words for that sentence (or the plain ones) only. */
  const indexOf = (drafts: readonly Draft<A>[], anchor: A, mark: Mark | null): number => {
    const theirs = drafts.filter((one) => sameMark(one.mark, mark));
    const at = draftIndex(theirs, anchor);
    return at < 0 ? -1 : drafts.indexOf(theirs[at]!);
  };
  /** The sentence the words at this anchor are for: the open comment's, when it is this place; else they are plain. */
  const markOf = (state: Pick<CommentsState<A>, 'draft' | 'draftMark'>, anchor: A): Mark | null =>
    state.draft !== null && draftIndex([{ anchor: state.draft, text: '' }], anchor) === 0 ? state.draftMark : null;
  const without = <T,>(record: Record<string, T>, key: string): Record<string, T> => {
    const { [key]: _, ...rest } = record;
    return rest;
  };

  const store = create<CommentsState<A>>()((set, get) => ({
    available: false,
    listed: false,
    threads: [],
    on: false,
    listOpen: false,
    handoutReady: null,
    active: null,
    activeByItself: false,
    draft: null,
    draftMark: null,
    showResolved: false,
    drafts: [],
    replies: {},
    replyOperations: {},
    edits: {},
    editing: null,
    gone: null,
    delivery: {},
    panels: [],
    recipients: null,
    writing: [],
    self: null,
    statusChange: null,
    setOn(on) {
      set({ on, draft: null, draftMark: null });
      adapter.onModeChange?.(on);
    },
    setListOpen(listOpen) {
      // Coda Artifacts: whom to send to is shown under the list: ask for it again as the list opens.
      if (listOpen && !get().listOpen) void offered?.refresh().catch(() => {});
      set({ listOpen });
    },
    setActive(active) {
      const { editing } = get();
      set({ active, activeByItself: false, draft: null, draftMark: null, gone: null, editing: editing && editing.thread === active ? editing : null });
    },
    resizeDraft(anchor) {
      const { draft, draftMark, drafts } = get();
      if (draft === null) return;
      const from = indexOf(drafts, draft, draftMark);
      const to = indexOf(drafts, anchor, draftMark);
      const words = drafts[from]?.text;
      if (words === undefined) return get().setDraft(anchor, draftMark);
      // Keep any separate draft already at the destination, as well as the words being moved.
      const text = to < 0 || to === from ? words : `${drafts[to]!.text}\n${words}`;
      set({ draft: anchor, drafts: [...drafts.filter((_, n) => n !== from && n !== to), { anchor, text, ...(draftMark ? { mark: draftMark } : {}) }] });
    },
    setDraft(draft, mark = null) {
      if (draft === null) return set({ draft, draftMark: null, active: null, editing: null });
      const { drafts } = get();
      // Words already begun at this place (for the same sentence) move with it.
      const at = indexOf(drafts, draft, mark);
      set({ draft, draftMark: mark, active: null, editing: null, gone: null, ...(at < 0 ? {} : { drafts: drafts.map((one, n) => (n === at ? { ...one, anchor: draft } : one)) }) });
    },
    resumeDraft(anchor) {
      const { drafts } = get();
      get().setDraft(anchor, drafts[draftIndex(drafts, anchor)]?.mark ?? null);
    },
    setShowResolved(showResolved) {
      set({ showResolved });
    },
    writeDraft(anchor, text) {
      const { drafts } = get();
      const mark = markOf(get(), anchor);
      const at = indexOf(drafts, anchor, mark);
      const rest = at < 0 ? drafts : drafts.filter((_, n) => n !== at);
      const before = drafts[at];
      const operation = before?.text.trim() === text.trim() ? before.operation : undefined;
      // Coda Artifacts: a type may read several kept drafts as one place. The one being written stays the first of them; the others wait behind it.
      const key = adapter.serialize(anchor);
      const waits = (one: Draft<A>): boolean => adapter.serialize(one.anchor) === key;
      set({ drafts: [...rest.filter((one) => !waits(one)), ...(text === '' ? [] : [{ anchor, text, ...(operation ? { operation } : {}), ...(mark ? { mark } : {}) }]), ...rest.filter(waits)] });
    },
    setReply(id, text) {
      set((state) => ({
        replies: text === '' ? without(state.replies, id) : { ...state.replies, [id]: text },
        ...(id in state.replyOperations && state.replies[id]?.trim() !== text.trim() ? { replyOperations: without(state.replyOperations, id) } : {}),
      }));
    },
    setEditing(editing) {
      set({ editing });
    },
    writeEdit(thread, message, text) {
      set((state) => ({ edits: text === null ? without(state.edits, message) : { ...state.edits, [message]: { thread, text } } }));
    },
    dismissGone() {
      set({ gone: null });
    },
  }));

  /** Marks a write (or several going as one) as on its way to the host until it settles. */
  const writing = async <T>(key: string | string[], work: () => Promise<T>): Promise<T> => {
    const keys = [key].flat();
    store.setState((state) => ({ writing: [...state.writing, ...keys] }));
    try {
      return await work();
    } finally {
      store.setState((state) => {
        const left = [...state.writing];
        for (const one of keys) {
          const at = left.indexOf(one);
          if (at >= 0) left.splice(at, 1);
        }
        return { writing: left };
      });
    }
  };
  const sendingKey = (thread: string): string => `send:${thread}`;

  /** Anchors parsed once per stored string. */
  const parsed = new Map<string, A>();
  const anchorOf = (thread: Pick<CommentThread, 'anchor'> & Partial<Pick<CommentThread, 'location'>>): A => {
    const string = adapter.read?.(thread) ?? thread.anchor;
    let anchor = parsed.get(string);
    if (anchor === undefined) {
      anchor = adapter.parse(string);
      if (parsed.size > 2000) parsed.clear();
      parsed.set(string, anchor);
    }
    return anchor;
  };

  /** The threads as the host last told them, without an unconfirmed status change. */
  let stored: CommentThread[] = [];
  const keep = (threads: CommentThread[], also?: Partial<CommentsState<A>>): void => {
    stored = threads;
    const statusChange = also && 'statusChange' in also ? (also.statusChange ?? null) : store.getState().statusChange;
    // An edit box whose message is gone closes (its words stay, for the card that says so).
    const editing = store.getState().editing;
    const gone = editing !== null && !threads.some((t) => t.id === editing.thread && t.messages.some((m) => m.id === editing.message));
    store.setState({ ...also, threads: withStatusChange(threads, statusChange), ...(gone ? { editing: null } : {}) });
  };

  /** Coda Artifacts: `started`: the generation the write began in. Left for another file since: the host says it, with the name of the file it is about. */
  const failed = (error: unknown, started = generation): void => {
    if (started === generation) notify({ title: '无法保存批注', description: error instanceof Error ? error.message : String(error) });
  };
  /** The number was used for other words: say so, and let the next press write these as new ones. */
  const taken = (error: unknown, started: number): boolean => {
    if ((error as { code?: string } | null)?.code !== 'conflict') return false;
    if (started === generation) notify({ title: '无法保存批注', description: '这句话之前按另一份内容记下过，这次没有写。字还在，再发一次会另记一条。' });
    return true;
  };
  /** The number of the new comment at `anchor`: its draft's, given (and kept with it) the first time it is sent. */
  const draftOperation = (anchor: A, mark: Mark | null, text: string): string => {
    const { drafts } = store.getState();
    const at = indexOf(drafts, anchor, mark);
    const own = drafts[at]?.text.trim() === text.trim() ? drafts[at] : undefined;
    const operation = own?.operation ?? newCommentOperation();
    if (own && !own.operation) store.setState({ drafts: drafts.map((one) => (one === own ? { ...one, operation } : one)) });
    return operation;
  };
  const unnumbered = ({ operation: _, ...draft }: Draft<A>): Draft<A> => draft;
  const replyOperation = (id: string, text: string): string => {
    const { replies, replyOperations } = store.getState();
    const own = replies[id]?.trim() === text.trim();
    const operation = (own ? replyOperations[id] : undefined) ?? newCommentOperation();
    if (own && !replyOperations[id]) store.setState({ replyOperations: { ...replyOperations, [id]: operation } });
    return operation;
  };
  const put = (thread: CommentThread): void => {
    keep(stored.map((t) => (t.id === thread.id ? thread : t)));
    adapter.heard?.([thread]);
  };
  const checkText = (text: string): string | undefined => {
    if (adapter.checkText) return adapter.checkText(text);
    const body = text.trim();
    if (!body) return undefined;
    if (commentTextBytes(body) > COMMENT_TEXT_BYTES) {
      notify({ title: COMMENT_TOO_LONG });
      return undefined;
    }
    return body;
  };
  /** Runs `write` with the look to keep with the message; at once when the editor has none to give. */
  const withLook = <T>(anchor: A | undefined, write: (more: { look?: CommentLook }) => Promise<T>): Promise<T> =>
    adapter.look && anchor !== undefined ? adapter.look.take(anchor).then((look) => write(look ? { look } : {})) : write({});
  /** Writes a new thread. */
  const written = (cap: CommentsCapability, anchor: A, input: Pick<CommentCreate, 'text' | 'operation' | 'to' | 'mark' | 'asks' | 'wants'>): Promise<CommentThread> =>
    withLook(anchor, (look) => {
      const detail = adapter.detail?.(anchor);
      return cap.create({ anchor: adapter.serialize(anchor), label: adapter.label(anchor), ...(detail !== undefined ? { detail } : {}), location: adapter.location?.(anchor) ?? {}, ...input, ...look });
    });
  const canComment = (): boolean => Boolean(capability) && adapter.canComment();
  const canSendToAgent = (): boolean => Boolean(capability) && adapter.canSendToAgent();
  const canRemove = (): boolean => Boolean(capability) && (adapter.canRemove ? adapter.canRemove() : adapter.canComment());
  /** `to` as the host takes it (none when empty), or `undefined` after saying why a message names too many people. */
  const addressed = (options: MessageOptions | undefined, verb: 'post' | 'save'): { to?: string[] } | undefined => {
    const to = [...new Set(options?.to ?? [])];
    if (peopleNamed(to) > MENTION_PEOPLE_LIMIT) {
      notify({ title: mentionLimitText(verb) });
      return undefined;
    }
    return to.length ? { to } : {};
  };
  let learning = false;

  /** Coda Artifacts: the agent may well have it (`noEcho`, `unsure`, see `CommentsCapability.sendToAgent`): the title does not say it was not handed over. */
  const notHandedNotice = (error: unknown): { title: string; description?: string } => {
    const { noEcho, unsure } = (error ?? {}) as { noEcho?: boolean; unsure?: boolean };
    const words = error instanceof Error ? error.message : String(error);
    return unsure ? { title: words } : { title: noEcho ? '没听到回音' : `没有交给${adapter.agentName?.() || '助手'}`, description: words };
  };

  const prepareSend = (parts?: Pick<CommentSendOptions, 'userText' | 'selectionSnapshot'>) => {
    const cap = capability;
    if (!cap || !canSendToAgent()) return null;
    const started = generation;
    const prepared = cap.prepareSend?.();
    const send = prepared?.send ?? ((id: string, options?: CommentSendOptions) => options?.userText || options?.selectionSnapshot || options?.operation ? cap.sendToAgent(id, options) : cap.sendToAgent(id));
    return async (id: string, operation?: string): Promise<boolean> => {
      try {
        const sent = await writing(sendingKey(id), () => handing(() => send(id, operation ? { ...parts, operation } : parts)));
        if (started === generation) {
          put(sent);
          // Coda Artifacts: its own card is open (a new comment being written shows instead of it) and its line says the
          // agent has it: a toast would say the same again, over what the person looks at.
          const { active, draft } = store.getState();
          if (active !== id || draft !== null || sent.agent?.how !== 'start') notify(handedNotice(sent));
        }
        return true;
      } catch (error) {
        if (started === generation) notify(notHandedNotice(error));
        return false;
      }
    };
  };

  const controller: CommentsController<A> = {
    store,
    adapter,
    async start(found, open) {
      if (!found) return;
      capability = found;
      const started = generation;
      const kept = adapter.draftStore?.() ?? null;
      if (kept) {
        store.setState(readKept<A>(kept.read()));
        following.push(
          store.subscribe((state, before) => {
            if (state.drafts !== before.drafts || state.replies !== before.replies || state.replyOperations !== before.replyOperations || state.edits !== before.edits) kept.write(writeKept(state));
          }),
        );
      }
      // Coda Artifacts: 人点了画面上助手那句话（focus/pointed.ts）。回过的开原来那条，没回过的就地起一句。
      if (typeof document !== 'undefined') {
        const reply = (event: Event): void => {
          const { mark, spot } = (event as CustomEvent<{ mark: Mark; spot: PointedSpot }>).detail;
          const { threads, setActive, setDraft } = store.getState();
          const known = threads.find((one) => one.mark?.id === mark.id && one.mark.say === mark.say);
          if (known) return setActive(known.id);
          if (!canComment()) return;
          const anchor = adapter.marked?.(spot, mark.id.startsWith('w-')) ?? adapter.parse(spot.anchor);
          setDraft(anchor, mark);
        };
        document.addEventListener('ca-reply-mark', reply);
        following.push(() => document.removeEventListener('ca-reply-mark', reply));
      }
      const { look } = adapter;
      if (look) {
        following.push(
          store.subscribe((state, before) => {
            const card = state.active !== before.active ? state.threads.find((one) => one.id === state.active) : undefined;
            if (state.draft !== null && state.draft !== before.draft) look.ahead(state.draft);
            else if (card) look.ahead(anchorOf(card));
          }),
        );
      }
      store.setState({ available: true, listed: false });
      /** Follows one of the host's other capabilities, when the page has it. */
      const along = <N extends 'proposals' | 'recipients'>(name: N, follow: (other: N extends 'proposals' ? ProposalsCapability : RecipientsCapability) => () => void): void => {
        void useCapability(name).then(
          (other) => {
            if (other && started === generation) following.push(follow(other as never));
          },
          () => {},
        );
      };
      along('proposals', (proposals) => {
        const sync = (): void => store.setState({ panels: proposals.shelf()?.panels ?? [] });
        sync();
        return proposals.onChange(sync);
      });
      along('recipients', (recipients) => {
        offered = recipients;
        const sync = (): void => store.setState({ recipients: recipients.get() });
        sync();
        void recipients.refresh().catch(() => {});
        return recipients.onChange(sync);
      });
      const delivery = found.delivery;
      if (delivery) {
        const sync = (): void => store.setState({ delivery: delivery.get() });
        following.push(delivery.onChange(sync));
        sync();
      }
      try {
        const threads = await found.list();
        if (started !== generation) return;
        keep(threads, { listed: true });
        adapter.heard?.(threads);
      } catch {
        // The list arrives with the first change.
      }
      if (started !== generation) return;
      unfollow = found.onChange((threads) => {
        const { active, writing: busy, threads: shown } = store.getState();
        const still = active !== null && threads.some((t) => t.id === active);
        // The open card's thread was deleted somewhere else: say so rather than leave nothing.
        const lost = active !== null && !still && !busy.includes(`delete:${active}`) ? shown.find((t) => t.id === active) : undefined;
        keep(threads, { listed: true, active: still ? active : null, ...(lost ? { gone: lost } : {}) });
        adapter.heard?.(threads);
      });
      const handout = found.handout;
      if (handout) {
        const sync = (): void => {
          const ready = handout.ready();
          const shown = store.getState().handoutReady;
          if (shown === null || shown.length !== ready.length || shown.some((id, at) => id !== ready[at])) store.setState({ handoutReady: [...ready] });
        };
        unhandout = handout.onChange(sync);
        sync();
      }
      const thread = open ? store.getState().threads.find((t) => t.id === open) : undefined;
      if (thread) controller.reveal(thread);
    },
    stop() {
      generation += 1;
      unfollow?.();
      unfollow = undefined;
      unhandout?.();
      unhandout = undefined;
      for (const stop of following) stop();
      following = [];
      offered = null;
      learning = false;
    },
    capability: () => capability,
    canComment,
    canSendToAgent,
    canRemove,
    anchorOf,
    wholeArtifact: () => adapter.wholeArtifact?.() ?? null,
    isWhole,
    isWholeAnchor,
    composeWhole() {
      const whole = adapter.wholeArtifact?.();
      if (whole !== null && whole !== undefined) store.getState().setDraft(whole);
    },
    draftIndex,
    markOf,
    wordsIndex: (state, anchor) => indexOf(state.drafts, anchor, markOf(state, anchor)),
    chooseRecipient(id) {
      offered?.choose(id);
    },
    labelOf: (anchor) => adapter.label(anchor),
    stateOf: (anchor) => (isWholeAnchor(anchor) ? 'ok' : (adapter.state?.(anchor) ?? 'ok')),
    stateNote: (state) => (adapter.stateNote ? adapter.stateNote(state ?? 'ok') : defaultStateNote(state)),
    async create(anchor, text, options) {
      if (!capability) return false;
      const body = checkText(text);
      if (!body) return false;
      const named = addressed(options, 'post');
      if (!named) return false;
      const { threads, drafts } = store.getState();
      const mark = markOf(store.getState(), anchor);
      // Sent before: it may be there already, one of those counted.
      if (threads.length >= maxThreads && !drafts[indexOf(drafts, anchor, mark)]?.operation) {
        notify({ title: `批注已达上限（${maxThreads} 条）` });
        return false;
      }
      const cap = capability;
      const started = generation;
      const send = options?.send ? prepareSend() : null;
      const operation = draftOperation(anchor, mark, text);
      const { asks, wants } = options ?? {};
      try {
        const thread = await writing('new', () => written(cap, anchor, { text: body, operation, ...named, ...(mark ? { mark } : {}), ...(asks ? { asks } : {}), ...(wants ? { wants } : {}) }));
        if (started !== generation) {
          await send?.(thread.id, operation);
          return true;
        }
        const sends = send !== null;
        const state = store.getState();
        const at = indexOf(state.drafts, anchor, mark);
        // Only the words that went: others typed there meanwhile (or waiting there all along) stay.
        const sent = at >= 0 && state.drafts[at]!.text.trim() === text.trim();
        const mine = state.draft !== null && draftIndex([{ anchor: state.draft, text: '' }], anchor) === 0 && sameMark(state.draftMark, mark) && (at < 0 || sent);
        const open = mine ? null : state.draft;
        // The new thread's card opens unless something else is in the person's hands.
        const opens = open === null && state.active === null && options?.open !== false && adapter.opensCreated?.(sends) !== false;
        keep(stored.some((t) => t.id === thread.id) ? stored : [...stored, thread], {
          ...(sent ? { drafts: state.drafts.filter((_, n) => n !== at) } : {}),
          draft: open,
          ...(mine ? { draftMark: null } : {}),
          ...(opens ? { active: thread.id, activeByItself: true } : {}),
        });
        adapter.heard?.([thread]);
        await send?.(thread.id, operation);
        return true;
      } catch (error) {
        if (!taken(error, started)) failed(error, started);
        else if (started === generation) store.setState((state) => ({ drafts: state.drafts.map((one) => (one.operation === operation ? unnumbered(one) : one)) }));
        return false;
      }
    },
    async hand(anchor, text, options = {}) {
      // 底里那句话带着这个编号：没听说记下没有页面就换走、没了，回来原样再交，还是那一条。
      const { asks, wants, operation = draftOperation(anchor, null, text) } = options;
      const lost = (reason: string, more?: { unsure?: boolean; thread?: string }): Handed => ({ ok: false, reason, unsure: false, operation, ...more });
      const cap = capability;
      const body = checkText(text);
      const named = addressed(options, 'post');
      if (!cap || !canSendToAgent() || !body || !named) return lost('');
      if (store.getState().threads.length >= maxThreads) return lost(`批注已达上限（${maxThreads} 条）`);
      const started = generation;
      const here = (): boolean => started === generation;
      const send = cap.prepareSend?.().send ?? ((id: string, more?: CommentSendOptions) => cap.sendToAgent(id, more));
      return writing('new', async () => {
        let saved: CommentThread | undefined;
        try {
          const thread = (saved = await written(cap, anchor, { text: body, operation, ...named, ...(asks ? { asks } : {}), ...(wants ? { wants } : {}) }));
          const { id } = thread;
          options.written?.(id);
          if (here()) keep(stored.some((one) => one.id === id) ? stored : [...stored, thread]);
          const sent = await writing(sendingKey(id), () => handing(() => send(id, { operation })));
          if (here()) put(sent);
          return { ok: true, thread: id };
        } catch (error) {
          // 叫了没听到准话的（`noEcho`），它可能已经收到了；送到了没记上的，它一定收到了。和「不知道记下没有」一样，那条留着，原样还能再交。
          const { unsure: asked, noEcho } = (error ?? {}) as { unsure?: boolean; noEcho?: boolean };
          const unsure = asked === true || noEcho === true;
          const words = error instanceof Error ? error.message : String(error);
          const reason = noEcho ? `没听到回音。${words}` : words;
          if (saved === undefined || unsure) return lost(reason, { unsure, ...(saved && { thread: saved.id }) });
          const { id, messages } = saved;
          if (!here()) return lost(reason, { thread: id }); // 人已经换走，卡片没了：话留在那条批注里，回来在气泡里再交
          await cap.remove(id, undefined, { only: messages[0]!.id }).then(() => {
            if (here()) keep(stored.filter((one) => one.id !== id));
          }, () => {}); // 没收回来的留在那儿，是一条还没发的批注：同样的字再交，认得出是它
          return lost(reason);
        }
      });
    },
    async reply(id, text, options) {
      if (!capability) return false;
      const body = checkText(text);
      if (!body) return false;
      const named = addressed(options, 'post');
      if (!named) return false;
      const cap = capability;
      const started = generation;
      const send = options?.send ? prepareSend() : null;
      const operation = replyOperation(id, text);
      try {
        const thread = await writing(`reply:${id}`, async () => {
          const thread = stored.find((one) => one.id === id);
          const posted = await withLook(thread && anchorOf(thread), (look) => cap.reply(id, body, { ...named, ...look, operation, ...(options?.choice ? { choice: true } : {}) }));
          // A reply to a resolved thread reopens it. Coda Artifacts: a ready answer does not (the host takes none there).
          return posted.status === 'resolved' && !options?.choice ? cap.setResolved(id, false) : posted;
        });
        if (started !== generation) {
          await send?.(id, operation);
          return true;
        }
        put(thread);
        store.setState((state) => (state.replies[id]?.trim() === text.trim() ? { replies: without(state.replies, id), replyOperations: without(state.replyOperations, id) } : {}));
        await send?.(id, operation);
        return true;
      } catch (error) {
        // Coda Artifacts: a ready answer is refused when the thread was handled meanwhile: show it as it is now.
        const conflicted = (error as { code?: string } | null)?.code === 'conflict';
        const stale = conflicted && Boolean(options?.choice);
        if (stale || !taken(error, started)) failed(error, started);
        if (conflicted && started === generation) store.setState((state) => (state.replyOperations[id] === operation ? { replyOperations: without(state.replyOperations, id) } : {}));
        const listed = stale ? await cap.list().catch(() => null) : null;
        if (listed && started === generation) keep(listed);
        return false;
      }
    },
    async edit(id, messageId, text, options) {
      if (!capability) return false;
      const body = checkText(text);
      if (!body) return false;
      const named = addressed(options, 'save');
      if (!named) return false;
      const cap = capability;
      const started = generation;
      const send = options?.send ? prepareSend() : null;
      const said = stored.find((one) => one.id === id)?.messages.find((one) => one.id === messageId)?.asks;
      const asks = said && adapter.asks?.(body, said.on);
      try {
        const thread = await writing(`edit:${messageId}`, () => cap.edit(id, messageId, body, { to: named.to ?? [], ...(asks ? { asks } : {}) }));
        if (started !== generation) {
          await send?.(id);
          return true;
        }
        put(thread);
        store.setState((state) => ({
          ...(state.edits[messageId]?.text.trim() === text.trim() ? { edits: without(state.edits, messageId) } : {}),
          ...(state.editing?.message === messageId ? { editing: null } : {}),
        }));
        await send?.(id);
        return true;
      } catch (error) {
        failed(error, started);
        return false;
      }
    },
    // 只有这个人自己写的、还没到助手手里的能改。是不是自己按身份认，不按显示的名字：这份东西只有一个人在写，带了 id 的才和看的人比。
    canEdit: ({ author, sent }) => canComment() && !sent && author.kind === 'person' && (author.id === undefined || author.id === store.getState().self?.id),
    learnViewer() {
      if (learning) return;
      learning = true;
      void useCapability('user')
        .then((user) => user?.me())
        .then(
          (me) => {
            if (me && learning) store.setState({ self: { id: me.id, name: me.name } });
          },
          () => {},
        );
    },
    mentionPeople() {
      const { threads } = store.getState();
      const out: MentionPerson[] = [...(adapter.people?.() ?? [])];
      const named: MentionPerson[] = [];
      for (const thread of threads) {
        for (const message of thread.messages) {
          if (message.author.kind === 'person' && message.author.name) out.push({ key: message.author.name, name: message.author.name });
          for (const key of message.to ?? []) if (key !== AGENT_KEY) named.push({ key, name: key });
        }
      }
      return [...out, ...named];
    },
    async resolve(id, resolved) {
      if (!capability) return;
      const state = store.getState();
      const status = resolved ? 'resolved' : 'open';
      const thread = state.threads.find((t) => t.id === id);
      if (!thread || state.statusChange || thread.status === status) return;
      const closes = resolved && state.active === id && !state.showResolved;
      const started = generation;
      keep(stored, { statusChange: { id, status }, ...(closes ? { active: null } : {}) });
      try {
        const answer = await capability.setResolved(id, resolved);
        // Only the status is taken from the answer: a change heard meanwhile may be newer in everything else.
        keep(
          stored.map((t) => (t.id === id ? withStatus(t, answer.status, answer.resolvedBy) : t)),
          { statusChange: null },
        );
        adapter.heard?.([answer]);
      } catch (error) {
        if (started !== generation) return;
        keep(stored, { statusChange: null });
        notify({
          title: resolved ? '没能标成「已处理」，请再试一次。' : '没能重新打开这条批注，请再试一次。',
          description: error instanceof Error ? error.message : String(error),
        });
        const now = store.getState();
        if (closes && now.active === null && now.draft === null && stored.some((t) => t.id === id)) store.setState({ active: id, activeByItself: true });
      }
    },
    async remove(id, messageId, options) {
      if (!capability || (adapter.canRemove && !adapter.canRemove())) return;
      const cap = capability;
      const started = generation;
      try {
        await writing(`delete:${messageId ?? id}`, () => cap.remove(id, messageId, ...(options ? [options] : [])));
        if (!messageId) {
          // Deleted by the person: its half-written words go with it.
          const state = store.getState();
          keep(stored.filter((t) => t.id !== id), {
            active: state.active === id ? null : state.active,
            gone: state.gone?.id === id ? null : state.gone,
            replies: without(state.replies, id),
            replyOperations: without(state.replyOperations, id),
            edits: Object.fromEntries(Object.entries(state.edits).filter(([, edit]) => edit.thread !== id)),
          });
        }
      } catch (error) {
        if (options === undefined || (error as { code?: string } | null)?.code !== 'conflict') return failed(error, started);
        const listed = await cap.list().catch(() => null);
        if (listed && started === generation) keep(listed);
      }
    },
    async move(id, anchor, options) {
      if (!capability) return;
      const cap = capability;
      const started = generation;
      const from = options?.checked ? stored.find((t) => t.id === id)?.anchor : undefined;
      if (options?.checked && from === undefined) return;
      try {
        put(await cap.move(id, adapter.serialize(anchor), adapter.location?.(anchor), ...(from === undefined ? [] : [{ from }])));
      } catch (error) {
        failed(error, started);
        // Coda Artifacts: the editor may be on another file by now; the old one's list is not its own.
        const listed = from === undefined ? null : await cap.list().catch(() => null);
        if (listed && started === generation) keep(listed);
      }
    },
    prepareSend,
    async sendToAgent(id, parts) {
      return (await prepareSend(parts)?.(id)) ?? false;
    },
    async sendAllToAgent() {
      if (!capability || !canSendToAgent()) return;
      const handout = capability.handout;
      const started = generation; // Coda Artifacts: the editor may be on another file by the time the answer is here
      if (handout) {
        // The host hands the ready threads over as one message.
        const ready = new Set(handout.ready());
        const picked = store.getState().threads.filter((t) => ready.has(t.id));
        if (picked.length === 0) return;
        const send = async () => {
          const result = await handout.send();
          if (started === generation) {
            keep(result.threads);
            adapter.heard?.(result.threads);
          }
          return result;
        };
        try {
          const result = await writing(picked.map((thread) => sendingKey(thread.id)), () => handing(send));
          if (started !== generation) return;
          const left = result.handed.filter(({ thread }) => !wokeFor(result.threads.find((t) => t.id === thread))).length;
          const split = splitNotice(adapter.agentName?.() || '助手', left, result);
          if (split) notify(split);
          else if (result.sent > 0) notify(handedNotice(result.threads.find((t) => t.id === result.handed[0]?.thread)));
        } catch (error) {
          if (started === generation) notify(notHandedNotice(error));
        }
        return;
      }
      const open = store.getState().threads.filter((t) => controller.canSendThread(t));
      if (!open.length) return;
      // All at once: the host merges what reaches it within a short window into one message, so the agent gets
      // every thread in one turn. One after another, each would wait out the window and arrive (or queue) alone.
      const cap = capability;
      const results = await writing(open.map((thread) => sendingKey(thread.id)), () => handing(() => Promise.allSettled(open.map((thread) => cap.sendToAgent(thread.id)))));
      let first: CommentThread | undefined;
      for (const result of results) {
        if (result.status === 'fulfilled') {
          put(result.value);
          first ??= result.value;
        }
      }
      if (first) notify(handedNotice(first));
      const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
      if (failure) failed(failure.reason);
    },
    canSendThread(thread) {
      if (thread.status !== 'open') return false;
      const last = thread.messages.at(-1);
      if (!last || last.author.kind !== 'person') return false;
      // Not sent yet, or the agent answered and a person wrote since.
      return !thread.agent || thread.agent.status === 'replied';
    },
    reveal(thread) {
      if (!isWhole(thread)) adapter.reveal?.(anchorOf(thread));
      store.getState().setActive(thread.id);
    },
    show(thread) {
      // Coda Artifacts: opening a thread does not turn comment mode on: a board in that mode cannot be worked on, and
      // the frame's bottom row has nothing to leave it with.
      if (thread.status === 'resolved' && !store.getState().showResolved) store.getState().setShowResolved(true);
      // Coda Artifacts: asking for the thread that is already open still counts as opening it (hidden marks come back on that, see
      // showMarksForComments).
      if (store.getState().active === thread.id) store.setState({ active: null });
      controller.reveal(thread);
    },
    viewerName: () => adapter.viewerName?.() || '你',
  };
  return controller;
}

/** 助手一共回了几句：外框收着时照它说「助手回了一句」（`chrome.assistant` 的 `comments.replies`）。 */
export const agentReplies = (threads: readonly Pick<CommentThread, 'messages'>[]): number =>
  threads.reduce((total, thread) => total + thread.messages.filter((message) => message.author.kind === 'agent').length, 0);

/** 助手最后回的那一句在哪一条里；一句也没回过就没有。 */
export function latestReplied<T extends Pick<CommentThread, 'messages'>>(threads: readonly T[]): T | undefined {
  let found: T | undefined;
  let last = -Infinity;
  for (const thread of threads) {
    for (const message of thread.messages) {
      const at = Date.parse(message.at);
      if (message.author.kind === 'agent' && at >= last) [found, last] = [thread, at];
    }
  }
  return found;
}
