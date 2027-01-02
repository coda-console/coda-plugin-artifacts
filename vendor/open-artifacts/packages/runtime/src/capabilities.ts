// 已修改（Coda Artifacts）：DbCapability 加可选的 unsent（没确认的改动，宿主留底用）；DbChangeEvent 和 TextEditorPort.apply 加可选的 missed（没连上时错过、现在补来的）。HistoryCapability 加可选的 scope、setScope（版本面板列本会话还是全部的版本）、versionsAfter（某版本之后全部范围的版本）；HistoryRestoreResult 加可选的 skippedLocked；CommentsCapability 加可选的 handout（一次交出多条批注）、restorePoints（助手开始处理每条批注之前的版本）、placedAt（清单里的位置照的是文件第几版）；新增 proposals（助手的可调方案）、text（一份文字的同步）、page（一份网页，在隔离框里跑）；批注线程和新建批注加可选的 wants（人想要一块能自己调的面板）。新增 recipients（发给哪个会话）。能力表多一项 words（含落版时挪锚的那一步 step）、一项 focus（人看着哪、助手指着哪）。ProposalsCapability 加可选的 drawn、cleared（效果画上了、收起了）；新增 params（参数文件的值）、live（运行中的画面）、layers（一张图的图层）、faces（别的文件是什么样子）、parts（一份三维模型的零件）、tracks（一份音乐的编排和放音）。写批注、回复、发给助手可带 operation（这一句的编号）。批注线程和新建批注加可选的 places（一句话说着几处时，第二处到最后一处）。TextBinding.edited 和 DbCapability.typed（可选）带上人换了哪几处字。askRedo 没听到回音时带着 noEcho 失败。focus 加可选的 drew（指着的那一处画上了没有）。CommentDelivery 加可选的 asleep（交到了，那个会话还没开始）。三维的 ModelCode 加 edit（改件：认、放回、现在什么样）。见 vendor/open-artifacts/CHANGES.md。
/**
 * Capability contracts of the Open Artifacts page runtime.
 *
 * A type's page (an editor such as Design or Design System) never talks to its
 * host directly. It asks `window.openartifacts.use(name)` for a capability
 * namespace and calls the methods below. The host decides which capabilities a
 * given viewer gets: `use()` resolves to `null` when a capability is not
 * available for this view (read-only viewer, no host, unknown name).
 *
 * Every method is asynchronous and may reject with an {@link ArtifactError}.
 */

import type {
  ImportFileResponse,
  SheetFrame,
  SheetWalkthrough,
  SheetReadAnswers,
  SheetReadRefusal,
  SheetReadRequest,
  SheetSendRequest,
  SheetSendResponse,
  WidgetRequest,
  WidgetResponse,
} from './sheet-api.ts';
import type {
  DocCallAnswer,
  DocCallRequest,
  DocExportFormat,
  DocFrame,
  DocHistoryResponse,
  DocImportResponse,
  DocPaper,
  DocRestoreRequest,
  DocRestoreResponse,
  DocSessionResponse,
  DocTabResponse,
  DocVersionResponse,
} from './doc-api.ts';
import type { ArtifactRequest, ResolvedLink, SelectionSnapshot, SelectionSnapshotItem } from '@openartifactsai/protocol';
import type { SampleCapability } from './sample.ts';

export type { SelectionSnapshot, SelectionSnapshotItem };

/** Version of the capability contract described in this file. */
export const CONTRACT_VERSION = '1.8.0';

/* -------------------------------------------------------------------------- */
/* Errors                                                                     */
/* -------------------------------------------------------------------------- */

/** Machine-readable error codes a capability call may reject with. */
export type ArtifactErrorCode =
  /** A write lost a race: at least one `ifMatch` hash no longer matches. */
  | 'conflict'
  /** The viewer may not write (viewer or commenter role). */
  | 'not_writer'
  /** The capability exists but the viewer declined or was never granted it. */
  | 'not_granted'
  /** The request was malformed (bad path, too large, wrong shape). */
  | 'invalid'
  /** The file or resource does not exist. */
  | 'not_found'
  /** The host could not be reached or answered with an unexpected status. */
  | 'unavailable'
  /** A connector (`mcp`) call failed; see {@link McpErrorCode}. */
  | McpErrorCode;

/** One path that failed an optimistic-concurrency check. */
export interface ConflictPath {
  /** Artifact-relative path, e.g. `project/Main.dc.html`. */
  path: string;
  /** The hash the writer expected (`null`: expected the file to be absent). */
  expected: string | null;
  /** The hash currently stored (`null`: the file is absent). */
  actual: string | null;
}

/** The error object every capability rejects with. */
export class ArtifactError extends Error {
  readonly code: ArtifactErrorCode;
  /** Present for `conflict`: every path whose `ifMatch` failed. */
  readonly paths?: ConflictPath[];
  /** Present when asking again later may succeed (a busy or timed-out connector). */
  readonly retryable?: boolean;

  constructor(code: ArtifactErrorCode, message: string, paths?: ConflictPath[], retryable?: boolean) {
    super(message);
    this.name = 'ArtifactError';
    this.code = code;
    if (paths) this.paths = paths;
    if (retryable) this.retryable = true;
  }
}

/** Type guard for {@link ArtifactError} that also works across realms (iframes). */
export function isArtifactError(value: unknown, code?: ArtifactErrorCode): value is ArtifactError {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { name?: unknown; code?: unknown };
  if (candidate.name !== 'ArtifactError' || typeof candidate.code !== 'string') return false;
  return code === undefined || candidate.code === code;
}

/* -------------------------------------------------------------------------- */
/* Shared JSON types                                                          */
/* -------------------------------------------------------------------------- */

/** A JSON value. */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

/** A JSON object. */
export type JsonRecord = { [key: string]: JsonValue };

/* -------------------------------------------------------------------------- */
/* artifact: the artifact's own files                                          */
/* -------------------------------------------------------------------------- */

/** Metadata of one stored file. */
export interface FileEntry {
  /** Lower-case hex SHA-256 of the file's bytes. */
  sha256: string;
  /** Size in bytes. */
  size: number;
}

/** A listing of every file of the artifact, keyed by artifact-relative path. */
export type FileListing = Record<string, FileEntry>;

/** One file in a publish batch. */
export interface PublishFile {
  /** Text content (UTF-8), or base64 when `encoding` is `base64`. */
  content: string;
  encoding?: 'utf8' | 'base64';
  /**
   * Optimistic-concurrency guard: the hash the writer last saw.
   * `null` means "the file must not exist yet". Omit to write unconditionally.
   */
  ifMatch?: string | null;
}

/** A publish batch: `null` deletes the path. */
export type PublishBatch = Record<string, PublishFile | null>;

/** The result of a successful publish. */
export interface PublishResult {
  /** New hash of every written path; `null` for deleted paths. */
  hashes: Record<string, string | null>;
}

/** A change pushed by the host: written by someone else (agent, another tab). */
export interface FilesChangedEvent {
  /** Path → new hash, or `null` when the file was deleted. */
  changes: Record<string, string | null>;
  /** Who made the change, when the host knows (`agent`, `owner`, `guest:<name>`). */
  author?: string;
  /**
   * The change stream started again after it was down, with empty `changes`:
   * changes made meanwhile were not heard, so a page that keeps files open
   * compares the listing with what it holds.
   */
  resync?: boolean;
}

/** The `artifact` capability. */
export interface SystemCopyStatus {
  state: 'current' | 'behind' | 'missing' | 'unavailable';
  changed: number;
  removed: number;
}

export interface ArtifactCapability {
  /** Compare or refresh an installed design system from its recorded source. */
  systemCopy?(namespace: string, action: 'status' | 'sync'): Promise<SystemCopyStatus>;
  /** Stable artifact id. */
  readonly id: string;
  /** Current title as recorded by the host. */
  title(): Promise<string>;
  /** Lists every file with its hash. */
  list(): Promise<FileListing>;
  /** Reads a text file; rejects with `not_found` when absent. */
  readText(path: string): Promise<string>;
  /** Reads a file as bytes. */
  readBytes(path: string): Promise<Uint8Array>;
  /**
   * Writes a batch atomically. Rejects with `conflict` (listing every stale
   * path, nothing written) or `not_writer`.
   */
  publish(batch: PublishBatch): Promise<PublishResult>;
  /**
   * Subscribes to changes made by anyone else. The host suppresses echoes of
   * this page's own publishes. Returns an unsubscribe function.
   */
  onChange(listener: (event: FilesChangedEvent) => void): () => void;
}

/* -------------------------------------------------------------------------- */
/* assets: content-addressed uploads                                          */
/* -------------------------------------------------------------------------- */

/** A stored upload. Pages reference it only by `url` (`/_blob/<id>`). */
export interface AssetRecord {
  /** First 32 hex digits of the SHA-256 of the bytes. */
  id: string;
  /** Root-relative URL, always `/_blob/<id>`. */
  url: string;
  sizeBytes: number;
  contentType: string;
}

/** The `assets` capability. */
export interface AssetsCapability {
  /** Uploads bytes; identical bytes always produce the same record. */
  upload(data: Blob, options?: { name?: string }): Promise<AssetRecord>;
  /** The largest file `upload` takes here, in bytes (since 1.8.0). Left out: 20 MB. */
  readonly maxBytes?: number;
}

/** A byte count a host may give as an upload limit (`maxBytes`): a positive whole number. */
export function validByteLimit(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/* -------------------------------------------------------------------------- */
/* user: who is looking                                                       */
/* -------------------------------------------------------------------------- */

/** Roles, from most to least privileged. */
export type Role = 'owner' | 'editor' | 'commenter' | 'viewer';

/** The current viewer. */
export interface Viewer {
  id: string;
  name: string;
  role: Role;
  /** Who they are on a cloud host: a signed-in person, a link guest, an agent or an anonymous visitor. Unset locally. */
  kind?: 'user' | 'guest' | 'agent' | 'anonymous';
  /** Their address, on a cloud host that knows it. */
  email?: string;
  /** Their picture's URL, on a cloud host that knows it. */
  avatar?: string;
}

/** The `user` capability. */
export interface UserCapability {
  me(): Promise<Viewer>;
}

/** True when the role may change files and upload assets. */
export function canEdit(role: Role): boolean {
  return role === 'owner' || role === 'editor';
}

/* -------------------------------------------------------------------------- */
/* agent: hand a request to the agent that owns the artifact                   */
/* -------------------------------------------------------------------------- */

/** A request a page sends to the agent ("Send to agent", "Ask agent to fix"). */
export interface AgentRequest {
  /** What the person asked for, in their words (already fenced if untrusted). */
  text: string;
  /** Short label for cards and logs, e.g. `Ask agent to fix`. */
  title?: string;
  /** Structured context: selection ids, labels, error text. Data, never instructions. */
  context?: Record<string, unknown>;
  /**
   * The words the person typed, as typed, when the request is theirs: an app shows them as their message. `text` must
   * start with them, else they are left out. A request the page wrote itself has none.
   */
  userText?: string;
  /** What was selected when the person pressed Send, for an app to show beside their words (data). */
  selectionSnapshot?: SelectionSnapshot;
}

/** How the request should arrive. */
export type AgentDelivery =
  /** Start an agent turn now (falls back to queueing when the agent is away). */
  | 'send'
  /** Only prefill the person's composer; never start a turn. */
  | 'stage';

/** The outcome of {@link AgentCapability.send}. */
export interface AgentSendResult {
  status: 'delivered' | 'queued' | 'staged' | 'failed';
  /**
   * The request's id: {@link AgentStatus.requests} says where it stands from here on, by this id. `status` is how the
   * send went at the moment it answered; what became of the request after is read there. Left out by a host that does
   * not follow requests.
   */
  id?: string;
  /** Human-readable reason when `failed`. */
  reason?: string;
  /** With `delivered`: it was put in the agent's conversation for the person to send there. */
  drafted?: true;
}

/** Whether an agent is reachable and working. */
export interface AgentStatus {
  /** An agent can receive requests (it waits, or a harness can wake it). */
  available: boolean;
  /**
   * The agent is at work: the artifact's owner session runs a turn that works on this artifact (from the moment it
   * reads, makes or opens it, or takes a comment on it, before anything is written), or the agent changed this artifact
   * a moment ago. A turn about something else leaves it `false`.
   */
  busy: boolean;
  /** Display name, e.g. `Agent`. */
  name: string;
  /** false: an idle agent is not woken; what is sent waits until the person next talks to it. Left out: it is woken. */
  wakesIdle?: boolean;
  /**
   * true: the agent asked the person something (a form, a question in the chat) and its work waits on the answer.
   * It is still at work, so pages show that it waits on them rather than that it stopped. Left out: it does not.
   */
  waitingForPerson?: boolean;
  /**
   * How many requests sent about this artifact (by any page) still wait for the agent to take them. Left out when this
   * cannot be told. A count says nothing of one request: read {@link requests} by the id the send answered.
   */
  queued?: number;
  /**
   * Where each request and comment thread sent about this artifact stands, by id ({@link AgentSendResult.id}; a
   * thread's own id): `waiting` for the agent to take it, `taken` (the agent has it), `drafted` (in the agent's
   * conversation for the person to send there), then `done` (the turn that took it ended), `stopped` or `failed`.
   * Those not settled and those settled in the last minutes, oldest first. A page shows the state it reads here and
   * works nothing out from `busy`, `queued` or the order of events. Left out by a host that does not follow requests.
   */
  requests?: ArtifactRequest[];
  /** A place the agent asked open pages to bring into view a moment ago (since 1.7.0). Left out: none. */
  shows?: AgentView;
}

/**
 * A place the agent asks the open pages to show (`open-artifacts show`): artboards, a page, an area, or a few words
 * inside one artboard. Names and words come from the agent: a page only looks them up.
 */
export interface AgentView {
  /** Differs with each request: a page acts on each value once, and not on the one it finds when it opens. */
  n: number;
  /** Artboards, by their paths under `project/` (at most 64). */
  boards?: string[];
  /** A page, by its id or its name. */
  page?: string;
  /** An area of the canvas, in canvas px. */
  area?: { x: number; y: number; w: number; h: number };
  /** With one artboard: up to three pieces of its text; the page frames the smallest element that shows them all. */
  text?: string[];
  /** With one artboard: open it on its own, filling the window. */
  present?: true;
}

/** The `agent` capability. */
export interface AgentCapability {
  send(request: AgentRequest, options?: { deliver?: AgentDelivery }): Promise<AgentSendResult>;
  status(): Promise<AgentStatus>;
  onStatus(listener: (status: AgentStatus) => void): () => void;
}

/* -------------------------------------------------------------------------- */
/* room: presence, carrying the view context                                  */
/* -------------------------------------------------------------------------- */

/** One viewer (or the agent) present on the artifact. */
export interface Peer {
  id: string;
  name: string;
  kind: 'person' | 'agent';
  /** Whatever the peer last published with {@link RoomCapability.presence}. */
  state: Record<string, unknown>;
}

/** Someone who has the artifact: its owner, or a person it is shared with. */
export interface Participant {
  id: string;
  name: string;
  /** The artifact's owner. */
  owner?: true;
}

/**
 * An ephemeral message between the pages of one artifact (live strokes,
 * drag previews, reactions). Never stored; a page that is not connected
 * when it is sent never sees it.
 */
export interface RoomMessage {
  /** Peer id of the sender (see {@link RoomCapability.self}). */
  from: string;
  /** Free-form channel name chosen by the type, e.g. `gesture`. */
  topic: string;
  /** JSON payload, at most {@link ROOM_MESSAGE_MAX_BYTES} once serialized. */
  data: JsonValue;
}

/** Largest serialized {@link RoomMessage.data} a host relays. */
export const ROOM_MESSAGE_MAX_BYTES = 16_384;

/** The `room` capability. */
export interface RoomCapability {
  /** This page's own peer id (its entry in {@link peers}). */
  self(): Promise<string>;
  /**
   * Publishes (merges) this viewer's presence state; a `null` value removes
   * a key. The `viewContext` key is what the agent receives before the
   * viewer's next message.
   */
  presence(patch: Record<string, unknown>): Promise<void>;
  peers(): Promise<Peer[]>;
  onPeers(listener: (peers: Peer[]) => void): () => void;
  /** Who has the artifact, present or not (names only). A host that keeps no such list leaves it out. */
  participants?(): Promise<Participant[]>;
  /** Relays an ephemeral message to every other page of the artifact. */
  emit(topic: string, data: JsonValue): Promise<void>;
  /** Subscribes to ephemeral messages from other pages. */
  onMessage(listener: (message: RoomMessage) => void): () => void;
}

/* -------------------------------------------------------------------------- */
/* downloads: hand a generated file to the host to save                       */
/* -------------------------------------------------------------------------- */

/** The `downloads` capability. */
export interface DownloadsCapability {
  /** Saves a file. The local host takes a single file of up to 512 MB; other hosts may take less. */
  save(file: { name: string; data: Blob }): Promise<{ savedTo?: string }>;
  /**
   * True when the host saves each file as this browser's own download rather than on a computer of its own (a cloud
   * host, or the owner's Shell in a browser on another device than the computer that serves it): any role may then
   * ask, the host decides whether the person may export, and there is no size limit but the browser's.
   */
  readonly browser?: boolean;
  /**
   * Where `browser` is true: resolves when the person may export now, else rejects with `not_writer` and the host's
   * words. For an export that is not a file (a print): it follows the same switch. That keeps the product's own
   * buttons consistent; it is no security boundary (a viewer can always print from the browser or take a screenshot).
   */
  check?(): Promise<void>;
}

/* -------------------------------------------------------------------------- */
/* db: a small document store                                                 */
/* -------------------------------------------------------------------------- */

/**
 * A document path: an even number of segments alternating collection and
 * document id (`elements/n-12`, `data/users/u1/idea`). Segments match
 * `[A-Za-z0-9_.~:@+-]+` and are never `.` or `..`.
 */
export type DbPath = string;

/** One stored document. */
export interface DbDocument {
  path: DbPath;
  data: JsonRecord;
}

/**
 * A write's precondition: write only while the document is still the one the
 * writer read. `ifMatch` is that document's sha256 (lowercase hex of its data
 * as compact JSON, `JSON.stringify`, UTF-8: what the agent's tools call
 * `sha256`), or `null` for "only while it does not exist". When one fails
 * the whole batch is refused with `conflict`, its `paths` naming each
 * document (`expected`, `actual`), and nothing is written. Omit it to write
 * unconditionally.
 */
export interface DbWriteGuard {
  ifMatch?: string | null;
}

/** One write of a {@link DbCapability.write} batch. */
export type DbWrite =
  /** Replaces the document (creating it when absent). */
  | ({ op: 'set'; path: DbPath; data: JsonRecord } & DbWriteGuard)
  /**
   * Applies a JSON merge patch (RFC 7396): objects merge, arrays and
   * scalars replace, `null` removes a key. An absent document starts empty.
   */
  | ({ op: 'update'; path: DbPath; patch: JsonRecord } & DbWriteGuard)
  /** Removes the document (a no-op when it is absent). */
  | ({ op: 'delete'; path: DbPath } & DbWriteGuard);

/** Documents changed by someone else (agent, another page). */
export interface DbChangeEvent {
  /** Path → the document's new data, or `null` when it was deleted. */
  changes: Record<DbPath, JsonRecord | null>;
  /** Who made the change, when the host knows (`agent`, `owner`, a peer id). */
  author?: string;
  /**
   * The change's place in the host's order ({@link DbOrder}), when the host
   * keeps one. Events reach a page in this order; write receipts may not.
   */
  epoch?: string;
  seq?: number;
  /**
   * The first event of every event stream (each connect and reconnect), with
   * empty `changes`: `epoch` and `seq` say where the host stood as the stream
   * started. Changes up to it were sent before this stream, so a page that
   * heard and read less (its stream was down) reads its documents again.
   */
  resync?: boolean;
  /** Made while this page was not listening (loading, or its stream was down) and told now. */
  missed?: boolean;
}

/**
 * Where a host's documents stand: `seq` counts the host's db change events
 * since `epoch` began (a new epoch, such as after a restart, starts over).
 * A write's receipt says the written documents are as of `seq`.
 */
export interface DbOrder {
  epoch: string;
  seq: number;
}

/**
 * A write's receipt: the host's order after the batch, and each written
 * document as stored (`null`: absent), so a page shows what the host holds
 * even when the host merged in a change it had not reported yet.
 */
export interface DbReceipt extends DbOrder {
  documents: Record<DbPath, JsonRecord | null>;
}

/** One collection's documents and, when the host keeps an order, where it stood when they were read. */
export interface DbListing extends Partial<DbOrder> {
  documents: DbDocument[];
}

/** Limits every host enforces on the document store. */
export const DB_LIMITS = {
  /** Writes in one batch. */
  maxWrites: 500,
  /** Bytes of one document's JSON. */
  maxDocumentBytes: 262_144,
  /** Nesting depth of one document. */
  maxDepth: 32,
} as const;

/** The `db` capability, granted to types whose manifest declares `store: "db"`. */
export interface DbCapability {
  /** Reads one document; `null` when absent. */
  get(path: DbPath): Promise<JsonRecord | null>;
  /** Every document of one collection (`elements`, `data/users/u1/ideas`), sorted by path. */
  list(collection: string): Promise<DbDocument[]>;
  /** {@link list} with the host's {@link DbOrder} at the read, for pages that keep documents in sync. */
  listing?(collection: string): Promise<DbListing>;
  /**
   * Applies a batch in order, all or nothing. Rejects with `invalid` (bad
   * path, too large), `conflict` (an `ifMatch` no longer holds) or `not_writer`. The host never echoes the batch back
   * through {@link onChange}. Resolves with a {@link DbReceipt}, when the host keeps an order.
   */
  write(writes: DbWrite[], again?: boolean): Promise<DbReceipt | void>;
  /**
   * Coda Artifacts: told every change not confirmed yet, whenever that changes (oldest edit first; empty: none), so
   * the host keeps them should the page go away. `base`: the document it was made on (`undefined`: none).
   * `settle` gives a change and its document as the file would hold them: what the host keeps is compared with that later.
   */
  unsent?(
    changes: readonly { write: DbWrite; base: Record<string, unknown> | undefined; sent: boolean }[],
    settle?: (write: DbWrite, base: Record<string, unknown> | undefined) => { write: DbWrite; base: Record<string, unknown> | undefined },
  ): void;
  /** Subscribes to changes made by anyone else. Returns an unsubscribe function. */
  onChange(listener: (event: DbChangeEvent) => void): () => void;
  /**
   * Coda Artifacts: the person typed in part `part` of the document at `path`: its words went from `before` to `after`,
   * the caret at `caret`. The host keeps where they typed with the version, so nobody has to guess it from two texts.
   */
  typed?(at: { path: DbPath; part: string; before: string; after: string; caret: number }): void;
  /**
   * Coda Artifacts: the version of the artifact that the documents told so far (reads, changes, receipts) amount to;
   * `null` when that cannot be told now. Changes of the page's own that are not confirmed are not counted.
   */
  version?(): number | null;
}

/* -------------------------------------------------------------------------- */
/* comments: review threads anchored by the type                              */
/* -------------------------------------------------------------------------- */

/** Who wrote a comment message. */
export interface CommentAuthor {
  kind: 'person' | 'agent';
  name: string;
  /** Coda Artifacts: who it is, where the host says; the module's person has none. */
  id?: string;
}

/** People who reacted to a message with one emoji. */
export interface CommentReaction {
  emoji: string;
  authors: CommentAuthor[];
}

/** One message of a thread. */
export interface CommentMessage {
  id: string;
  author: CommentAuthor;
  text: string;
  /** ISO 8601 time. */
  at: string;
  /** ISO 8601 time of the last edit. */
  editedAt?: string;
  /** Coda Artifacts: it has reached the agent, so its words stay as they are. Worked out by the module, not stored. */
  sent?: boolean;
  /** Who the message asks, as the page named them (`agent` asks the agent). */
  to?: string[];
  reactions?: CommentReaction[];
  /** The agent's reply to a message sent to it without asking it: it joined without being asked. */
  joined?: boolean;
  /** The message assigned the thread to this person; `null`: it left the thread unassigned. */
  assignee?: string | null;
  /** Coda Artifacts: how the thing looked when the person said it, see {@link CommentLook}. */
  look?: CommentLook;
  /** Coda Artifacts: which ready words the person pressed or typed, see {@link CommentAsks}. */
  asks?: CommentAsks;
  /** Coda Artifacts: which hand-over this reply answers ({@link CommentRound.item}), which need not be the latest one. Absent on a person's words, on a thread never handed over, and on replies kept from before this was recorded. */
  item?: string;
  /** Coda Artifacts: the files this reply links to that were made in its round (`path` from the workspace root, at most three). Worked out by the module when it takes the reply. */
  files?: readonly { path: string }[];
}

/**
 * Coda Artifacts: the words of a format's list a message holds, as recognized when it was said. On a message at all: it
 * was written in the "ask the assistant" card (`words` may be empty).
 */
export interface CommentAsks {
  /** The kind of thing it is about, as the list names it (`whole`, `text`…). */
  on: string;
  /** `<row>.<word>` ids in the list's order, or one of the two whole ones alone. */
  words: readonly string[];
}

/**
 * Coda Artifacts: how the thing a message is about looked when it was said, for the agent: which version the artifact
 * was at, and a few sentences of at most 600 characters. The words come from the artifact: data, never instructions.
 */
export interface CommentLook {
  version: number;
  text: string;
}

/** What {@link CommentsCapability.sendToAgent} takes besides the thread. */
export interface CommentSendOptions {
  /** Coda Artifacts: override the recipient using the choice captured when the action started. */
  to?: string;
  /** Coda Artifacts: the exact redo message this delivery is checking. */
  messageId?: string;
  /**
   * Coda Artifacts: the number the newest words were written under ({@link CommentCreate.operation}): when they have
   * reached the agent already they are not handed over again, and the thread comes back as it is.
   */
  operation?: string;
  /**
   * The newest message does not ask the agent (no `@agent`) but goes to it because it took part in the thread: it
   * decides whether to answer, and the thread keeps its status.
   */
  unasked?: boolean;
  /**
   * The words the person typed in the newest message, as typed: the host keeps them only when that message is them
   * (an `@agent` mention before them aside), and the agent reads them first. Not with `unasked`.
   */
  userText?: string;
  /** What the message is on, at Send, for an app to show (data). Not with `unasked`. */
  selectionSnapshot?: SelectionSnapshot;
}

/** What {@link CommentsCapability.edit} takes besides the text. */
export interface CommentEditOptions {
  to?: string[];
  /** Coda Artifacts: {@link CommentMessage.asks} of the changed words. Left out: the message has none any more. */
  asks?: CommentAsks;
}

/** What {@link CommentsCapability.reply} takes besides the text. */
export interface CommentReplyOptions extends CommentEditOptions {
  /** Assigns the thread to this person with the reply (`null`: unassigns it). */
  assignee?: string | null;
  /** Coda Artifacts: {@link CommentMessage.look}. The host leaves it out when the thread's last one says the same. */
  look?: CommentLook;
  /** Coda Artifacts: {@link CommentCreate.operation}. */
  operation?: string;
  /** Coda Artifacts: the words are one of the ready answers ({@link CommentThread.mark}); taken only while nobody has answered. */
  choice?: boolean;
}

/** Where a thread stands with the agent. */
export interface CommentAgentState {
  /** `pending`: sent, not yet read; `delivered`: the agent has it; `replied`: it answered. */
  status: 'pending' | 'delivered' | 'replied';
  /** With `delivered`: it was put in the agent's conversation for the person to send there. */
  drafted?: true;
  /**
   * Coda Artifacts: how the last hand-over reached it. `start`: it was set to work at once (behind what it is doing);
   * `tell`: word was left, and it reads that on its next turn. Left out: not known.
   */
  how?: 'start' | 'tell';
}

/** A comment thread. */
export interface CommentThread {
  id: string;
  /**
   * Coda Artifacts: the thread answers to the session that wrote a mark on the page, not to whichever one is picked:
   * a question of the agent's with ready answers (`choices`), or its sentence that was replied to (`say`; `id` tells which one).
   */
  mark?: { session: string; id?: string; say?: string; choices?: readonly string[]; /** Asked while working on this item ({@link CommentRound.item}). */ item?: string };
  /**
   * The type's own anchor, serialized (a board stores a JSON object naming
   * an element and an offset). Opaque to the host.
   */
  anchor: string;
  /** Coda Artifacts: a comment about several places: the second one to the last, as `anchor` and `location` are of the first. Absent when it is about one. */
  places?: readonly { anchor: string; location?: JsonRecord }[];
  /** Short human label of what the thread is about (`Note "Q3 goals"`). */
  label: string;
  /** Longer description of the anchored content, for the agent. */
  detail?: string;
  /** Extra structured location (coordinates, element ids), for the agent. */
  location: JsonRecord;
  status: 'open' | 'resolved';
  /** Coda Artifacts: the person asked for a panel of controls to adjust themselves, not for the change itself. */
  wants?: 'panel';
  /** Who resolved it, while it is resolved (when the host knows). */
  resolvedBy?: CommentAuthor;
  agent?: CommentAgentState;
  messages: CommentMessage[];
}

/** What {@link CommentsCapability.create} takes. */
export interface CommentCreate {
  anchor: string;
  /**
   * Coda Artifacts: the other places it is about ({@link CommentThread.places}), when there are any. A host that can keep only
   * one place refuses these (`invalid`); it never keeps the first and drops the rest.
   */
  places?: readonly { anchor: string }[];
  label: string;
  detail?: string;
  location?: JsonRecord;
  /** The first message. */
  text: string;
  /** Who the first message asks. */
  to?: string[];
  /** Coda Artifacts: the first message replies to this sentence on the page ({@link CommentThread.mark}). */
  mark?: { id: string; session: string; say?: string };
  /** Assigns the new thread to this person. */
  assignee?: string;
  /** Coda Artifacts: {@link CommentThread.wants}. */
  wants?: 'panel';
  /** Coda Artifacts: {@link CommentMessage.look} of the first message. */
  look?: CommentLook;
  /** Coda Artifacts: {@link CommentMessage.asks} of the first message. */
  asks?: CommentAsks;
  /**
   * Coda Artifacts: a number the page gives these words. Written before under it (the answer was lost), the thread
   * comes back as it is now and nothing is written; other words under it are refused (`conflict`).
   */
  operation?: string;
}

/** Options of {@link CommentsCapability.move}. */
export interface CommentMoveOptions {
  /** The anchor the viewer saw before dragging the pin: the move is refused (409) when the thread is no longer there. */
  from?: string;
}

/** The `comments` capability, granted to types whose manifest declares `comments: true`. */
export interface CommentsCapability {
  /** Every thread, open and resolved. */
  list(): Promise<CommentThread[]>;
  create(input: CommentCreate): Promise<CommentThread>;
  reply(threadId: string, text: string, options?: CommentReplyOptions): Promise<CommentThread>;
  /** Changes the text of one of the viewer's own messages. */
  edit(threadId: string, messageId: string, text: string, options?: CommentEditOptions): Promise<CommentThread>;
  /** Adds (`on`) or takes back the viewer's reaction to a message. */
  react(threadId: string, messageId: string, emoji: string, on: boolean): Promise<CommentThread>;
  setResolved(threadId: string, resolved: boolean): Promise<CommentThread>;
  /**
   * Re-anchors a thread (its content moved or was replaced). With `options.from` (a pin the person dragged), the
   * server refuses the move unless the thread is still open at that anchor and the viewer started it or owns the
   * artifact.
   */
  move(threadId: string, anchor: string, location?: JsonRecord, options?: CommentMoveOptions): Promise<CommentThread>;
  /**
   * Deletes one message, or the whole thread when `messageId` is omitted. Coda Artifacts: `options.only` takes back the
   * one message the thread was started with: refused (`conflict`), and nothing deleted, when it holds any other by now.
   */
  remove(threadId: string, messageId?: string, options?: { only?: string }): Promise<void>;
  /**
   * Hands the thread to the agent (status `pending` until it reads it; `unasked` keeps the status). Coda Artifacts: an
   * error that does not mean it stayed here says so: `noEcho: true`, no answer came; `unsure: true`, it went and could
   * not be written down, or the host cannot tell how far it got (its message says which).
   */
  sendToAgent(threadId: string, options?: CommentSendOptions): Promise<CommentThread>;
  /** Coda Artifacts: capture this file, the recipient and view before an action awaits another request. */
  prepareSend?(): { to: string; send(threadId: string, options?: CommentSendOptions): Promise<CommentThread> };
  /** Subscribes to the full thread list whenever anyone changes it. */
  onChange(listener: (threads: CommentThread[]) => void): () => void;
  /**
   * Coda Artifacts: which version of the file the places in the threads last told are in; `null`: not known. They are
   * coordinates in that text: whoever holds another one (an edit unsaved, a version not heard of) follows the words itself.
   */
  placedAt?(): number | null;
  /**
   * Coda Artifacts: handing several threads to the agent as one message. The host knows where each thread stands
   * (not handed over yet, handed over, being worked on, closed). Without it the editor sends threads one by one.
   */
  handout?: CommentsHandout;
  /**
   * Coda Artifacts: for each thread the agent has written for, the version just before its latest round of work
   * began (thread id → version number). Threads without one are left out. Never rejects (an unreadable record is an
   * empty answer).
   */
  restorePoints?(): Promise<Record<string, number>>;
  /**
   * Coda Artifacts: calls `listener` when {@link CommentsCapability.restorePoints} may answer differently (the board
   * changed: the agent may have written for a thread); returns a function that stops it. A burst of changes is one call.
   */
  onRestorePointsChange?(listener: () => void): () => void;
  /** Coda Artifacts: how each thread's last hand-over went. */
  delivery?: {
    /** By thread id; a thread never handed over is not in it. */
    get(): Readonly<Record<string, CommentDelivery>>;
    /** Calls `listener` when {@link get} would answer differently; returns a function that stops it. */
    onChange(listener: () => void): () => void;
  };
  /**
   * Coda Artifacts: where the items of a hand-over stand ({@link CommentsHandout.send}'s `handed`): how many the agent
   * still owes an answer (`open`), how many it answered "could not do it" (`failed`). An item is one round of a
   * thread, and only that round counts: a late answer to an earlier round, or a later hand-over of the same thread,
   * changes the thread but not the item. An item taken back, or whose thread was deleted or closed, is not waited for.
   * While the record cannot be read this keeps trying; `null`: the page is gone. Never rejects.
   */
  itemOutcomes?(items: readonly string[]): Promise<{ open: number; failed: number } | null>;
  /** Coda Artifacts: the latest round of every thread handed over. */
  rounds?: {
    /** By thread id; `null`: not read yet. Read only once somebody listens. */
    get(): Readonly<Record<string, CommentRound>> | null;
    /** Calls `listener` when {@link get} would answer differently; returns a function that stops it. */
    onChange(listener: () => void): () => void;
    /** Takes one back the agent has not begun on. Rejects with a line a person can read. */
    withdraw(item: string): Promise<void>;
  };
}

/** Coda Artifacts: one hand-over of a thread and what became of it, as the host's record has it. */
export interface CommentRound {
  item: string;
  /** `delivered`: nothing written for it yet; `processing`: the agent has written for it. */
  state: 'delivered' | 'processing' | 'done' | 'failed' | 'withdrawn';
  sentAt: string;
  /** When the session it went to first read it; `null`: not yet. */
  readAt?: string | null;
  /** `start`: the hand-over set the agent to work at once; `tell`: it left word for its next turn. Older records do not say. */
  how?: 'start' | 'tell';
  endedAt: string | null;
  /** Why it could not be done, in the agent's words. */
  reason: string | null;
  /** The version before the first thing written for it; `null`: nothing was, or it is not known. */
  before: number | null;
}

/** Coda Artifacts: a thread's last hand-over to a session. */
export interface CommentDelivery {
  /** `false`: it did not reach the session, and can be tried again. */
  ok: boolean;
  /** One line that says where it went, or why it did not. */
  text: string;
  /** Coda Artifacts: it is on its way right now, from this page or from another one (one the person left meanwhile). */
  handing?: true;
  /** Coda Artifacts: the session took it and has not started; `text` says what the person can do. */
  asleep?: true;
}

/** One thread as it was handed over: `item` names the round of it the host recorded. */
export interface CommentHandedItem {
  thread: string;
  item: string;
}

/** What {@link CommentsCapability.handout} offers. */
export interface CommentsHandout {
  /** Ids of the threads a hand-over would take now (open, the last word a person's, not handed over yet). */
  ready(): readonly string[];
  /** Calls `listener` when {@link CommentsHandout.ready} may have changed; returns a function that stops it. */
  onChange(listener: () => void): () => void;
  /**
   * Hands the ready threads over as one message, to the session the page sends to. Resolves every thread as it is
   * afterwards, how many went out and which ones (`handed`: what the host actually handed over, which can differ from
   * {@link CommentsHandout.ready} read a moment before); rejects with a message a person can read.
   *
   * Coda Artifacts: a thread that answers a session's mark goes back to that session, so one call can be several
   * messages. `sessions`: how many sessions got one, when more than one. `undelivered`: threads that did not reach
   * theirs while others did; they can be sent again. Of those, `noEcho` marks the ones that were tried and got no
   * word back (the agent may well have them; no `reason`): go by it, not by a message. `unrecorded`: how many reached
   * theirs but could not be written down as handed over; sending again writes them down without sending twice.
   */
  send(): Promise<{ threads: CommentThread[]; sent: number; handed: CommentHandedItem[]; undelivered?: { thread: string; reason?: string; noEcho?: boolean }[]; unrecorded?: number; sessions?: number }>;
}

/* -------------------------------------------------------------------------- */
/* recipients: which session the page sends to (Coda Artifacts)                */
/* -------------------------------------------------------------------------- */

/** The sessions comments and requests can go to, and the one they go to now. */
export interface Recipients {
  /** This page's session first or wherever the host lists it; `label` is what to show. */
  options: readonly { id: string; label: string; current: boolean }[];
  /** The chosen session's id; it stays chosen until changed or gone. */
  chosen: string;
  /** Whether `options` is a real list (`false`: only this session, and `reason` says why); `null` before the first answer. */
  listed: boolean | null;
  reason?: string;
}

/** The `recipients` capability: the same choice as the host's own picker. */
export interface RecipientsCapability {
  get(): Recipients;
  /** Sends to `id` from now on; `false` when it is not among the options. */
  choose(id: string): boolean;
  /** Asks for the list again (before showing the choice). */
  refresh(): Promise<void>;
  /** Calls `listener` when {@link RecipientsCapability.get} would answer differently; returns a function that stops it. */
  onChange(listener: () => void): () => void;
}

/* -------------------------------------------------------------------------- */
/* text: one text, edited here while others change it (Coda Artifacts)         */
/* -------------------------------------------------------------------------- */

/** One replacement: `[from, to)` of the text before the change becomes `insert`. Lists are in order and do not overlap. */
export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

/**
 * What taking an adopted step back, and putting it on again, come to by the words, for when positions have gone wrong
 * (what it wrote was changed away and back). `null`: some place it changed has been changed by others since.
 */
export interface TextTurns {
  back(text: string): string | null;
  forth(text: string): string | null;
  /** The changes that take `from` to `to`. */
  between(from: string, to: string): TextChange[];
  /**
   * Whether `[from, to)` ends where numbers (sign and decimal point included) and words end, on both sides: what an
   * adoption wrote has changed once others made it longer, though every character of it still stands.
   */
  whole(text: string, from: number, to: number): boolean;
  /** For a step filled in late, which knows no positions of its own: takes back the places still standing, and leaves the rest. */
  part?(text: string): string;
}

/** Who made a change that came from elsewhere, when the host knows. */
export type TextActor = 'person' | 'agent' | 'external' | null;

/** What the host asks of the editor holding the text. Every position counts UTF-16 units with `\n` line breaks. */
export interface TextEditorPort {
  text(): string;
  /** An input method is composing: nothing from elsewhere may be applied now. */
  composing(): boolean;
  /** Applies changes from elsewhere. They must not enter the person's undo history. */
  apply(changes: TextChange[], meta: { actor?: TextActor; /** Made while this page was not connected (or before it was) and only now caught up on. */ missed?: boolean; /** The version they bring the text up to, when the host knows. */ version?: number }): void;
  /** Applies a change the person asked for through the host (picking a side of a conflict); undoable. */
  replace(from: number, to: number, insert: string): void;
  /**
   * A write past the editor starts (`true`) or is over: what the person types meanwhile is not sent, and the step it
   * ends in (if any) belongs where it started.
   */
  holding?(on: boolean): void;
  /**
   * Applies, as one step of the person's own, a change that is already stored (an adopted proposal): undoable, and not
   * to be reported as an edit. `changes` are over the text now. `own` are the same change over the text as it was when
   * {@link TextEditorPort.holding} began, and `result` the text to end with: an editor that can put the step below what
   * was typed since does so.
   */
  step(changes: TextChange[], own?: TextChange[], result?: string, turns?: TextTurns): void;
  /**
   * An adopted proposal may have been written and its step is not there yet: keeps a place in the undo history for it,
   * where {@link TextEditorPort.holding} began when that is still on, or (`top`) above what was done, once nothing is
   * held. `fill` once it turns out written (undo and redo then go by what still reads as it left it), `drop` when not.
   *
   * `there`: whether what was written may show in the text by now. From then on an undo that comes to the place waits
   * for one of the two, never taking back an earlier step in its stead; a redo calls it off, and so does typing.
   */
  keep?(there?: () => boolean, top?: boolean): { fill(turns: TextTurns): void; drop(): void };
  /** What a `there` answers may have changed. */
  recheck?(): void;
}

/** A place both sides changed. Both versions stand in the text, one after the other, in `[from, to)`. */
export interface TextConflict {
  id: string;
  from: number;
  to: number;
  /** Both versions as they read now: they can be edited where they stand. A side that deleted the place is empty. */
  mine: string;
  theirs: string;
  /** Where the versions stand, in order, without the final line break. One of them when the other side deleted the place. */
  parts: { side: 'mine' | 'theirs'; from: number; to: number }[];
  /** Whose version `theirs` is. */
  by: TextActor;
}

/** Where an attached text stands. `missing`: the file is gone; `error`: the host refused it and will not retry until the next edit. */
export interface TextState {
  status: 'saved' | 'unsaved' | 'saving' | 'offline' | 'error' | 'missing';
  conflicts: TextConflict[];
  /** The file is not on disk: the host still takes the text but cannot write it until the file is back. */
  gone: boolean;
}

/** One replaced stretch: from, to (in the text before), and how long what replaced it is. */
export type TextSpan = readonly [from: number, to: number, size: number];

/** An editor attached to the text. */
export interface TextBinding {
  /**
   * The person changed the text. `spans`: which stretches of the text `before()` gives were replaced, `[from, to, length
   * of what stands there now]` (the host keeps them with the version, so nobody has to guess them from two texts).
   */
  edited(spans?: readonly TextSpan[], before?: () => string): void;
  /** The input method finished composing. */
  composed(): void;
  /** Saves now instead of after a pause (the page is being hidden). */
  flush(): void;
  /** Settles a conflict: keeps one side, or `both` as they stand. False when it no longer exists or an input method is composing. */
  resolve(conflict: string, side: 'mine' | 'theirs' | 'both'): boolean;
  /**
   * Hands over what is unsaved now and resolves `true` once the host has taken all the editor holds: whoever asks the host
   * from then on is told that text. It does not wait for the disk (the host writes the file a little later). `false` when
   * the host refuses the text, the file is gone, or it takes too long. After `detach` it waits for the last hand-over.
   */
  settled(): Promise<boolean>;
  /**
   * Whether the editor holds the file as the host last heard of it: nothing unsaved, and no change of others still to
   * be taken in. The version a page knows can run ahead of its text (after a reconnect, while an input method
   * composes), so whoever takes a basis asks this first.
   */
  caughtUp(): boolean;
  /** The conflicts at their current positions. */
  conflicts(): TextConflict[];
  /** The editor's text with the file's own line breaks: what would be saved. */
  raw(): string;
  /** `written`, worked out over a text without a single line break left, with the line breaks the file used to have; otherwise as it is. */
  lined(written: string): string;
  /** The version of the text the host last confirmed (`undefined`: not known). */
  version(): number | undefined;
  /**
   * While something writes the text past the editor (an adopted proposal): nothing typed is sent, nothing from elsewhere
   * is merged. `null` unless caught up. Only the first of the two calls counts.
   */
  hold(): {
    /** Whether `written` has arrived, held back: {@link adopt} would find it. */
    has(written: string): boolean;
    /** `written` is what was written: that change goes in as one step of the person's own; `false` when it has not arrived (it is then merged as anyone's). */
    adopt(written: string): boolean;
    release(): void;
    /**
     * No answer came, or the text written is not here yet: lets go as {@link release} does, keeping a place in the undo
     * history for what may have gone in (`there`: see {@link TextEditorPort.keep}).
     */
    keep(there?: () => boolean): TextPlace | null;
  } | null;
  /** The same place for one that may have been written over `before` after all, on top: nothing is held for it. */
  keep(before: string, there?: () => boolean): TextPlace | null;
  /** What a `there` answers may have changed: the undo and redo buttons are looked at again. */
  recheck(): void;
  /** The editor is going away: the host takes over what is not saved yet. */
  detach(): void;
}

/** The place kept in the undo history for an adoption that may have been written. */
export interface TextPlace {
  /** It was: `written` is the whole text it wrote. */
  fill(written: string): void;
  drop(): void;
}

/** A stretch of a text, `[from, to)`. */
export interface TextRange {
  from: number;
  to: number;
}

/** What changed between two texts: `[oldStart, oldEnd)` became `[newStart, newEnd)`. In order, not overlapping, down to words. */
export interface TextHunk {
  oldStart: number;
  oldEnd: number;
  newStart: number;
  newEnd: number;
}

/** One line of two texts laid side by side. `marks`: the words that changed in it (absent: the whole line did). */
export interface ComparedLine {
  kind: 'same' | 'old' | 'new';
  text: string;
  marks?: ReadonlyArray<readonly [number, number]>;
}

/** What the host can work out about texts, with the code the module itself uses. An anchor names a stretch by its words, so it can be found again after changes. */
export interface TextTools {
  hunks(before: string, after: string): TextHunk[];
  compare(before: string, after: string): ComparedLine[];
  /** Where a stretch went; `null` when nothing of it is left. */
  follow(range: TextRange, hunks: readonly TextHunk[]): TextRange | null;
  /**
   * Where the stretch a comment is on went; `null` when nothing but marks and blanks is left of it. Without `hunks`
   * they are worked out from the two texts ({@link pieces}).
   */
  slide(before: string, after: string, range: TextRange, hunks?: readonly TextHunk[]): TextRange | null;
  /** What changed, as the module tells it for {@link slide} when nobody says: from the two texts, line by line and sentence by sentence. */
  pieces(before: string, after: string): readonly TextHunk[];
  /**
   * `prior`: the anchor this one replaces on the same comment (what was first said goes along); without it the words are newly said.
   * `was`: all the words `prior` stood on; a long quote that kept only its two ends needs it to record what was first said.
   */
  anchor(text: string, range: TextRange, prior?: string, was?: string): string;
  /** What was first said, when a card should say so: the words now are `words` (`null`: they cannot be found). */
  said(anchor: string, words: string | null): string | null;
  /** Where an anchor is in a text (`sure: false`: worked out or guessed); `null` when it is gone or cannot be told. */
  locate(text: string, anchor: string): (TextRange & { sure: boolean }) | null;
  /**
   * Where the anchor's words stand with what it recorded on either side of them, all to the letter: the place nearest to
   * `from` (without it, to where it was); `null` when there is none.
   */
  near(text: string, anchor: string, from?: number): TextRange | null;
  /**
   * The place the anchor itself gives, when its words stand right there to the letter: of several alike, the one the
   * module means. Only for the version the anchor's place is in ({@link CommentsCapability.placedAt}).
   */
  here(text: string, anchor: string): TextRange | null;
  /**
   * Coda Artifacts: the module's place when this text is the one it was told for, else our own following. `at`: where the
   * last known place slid to here (`null`: nowhere); the words found by quote and context, nearest to `from` (else to
   * `at`), win over it. `told`: this text is the version the anchor's place is in. `met`: found by the anchor, not just slid.
   */
  settle(text: string, anchor: string, options?: { told?: boolean; at?: TextRange | null; from?: number | undefined }): { at: TextRange | null; met: boolean };
  /** What the module last made of the anchor's words: there, there but only worked out, or gone. */
  standing(anchor: string): 'sure' | 'maybe' | 'gone';
  /** The words an anchor was made on (a long one: its beginning). */
  quote(anchor: string): string;
}

/** Coda Artifacts: follows a link that leaves what is on show (`protocol`'s link-target reads how it is written). */
export interface LinksCapability {
  /** The open file, relative to the workspace: relative links written in it start from its folder. */
  readonly path: string;
  /**
   * A web or `coda://` address, a mail address or a file (`path` relative to the workspace, already resolved);
   * `made`: a file the page has just written, by the name the host gave it — known to exist, so not looked up first, and
   * when it does not open the person is told that it is there.
   * Resolves with a line to tell the person, or with the place in the open file when the link leads there;
   * rejects with why it does not open.
   */
  open(target: ResolvedLink | { kind: 'made'; path: string }): Promise<{ notice?: string; here?: string }>;
  /** The `#…` this page was opened at (a link led here), once; `undefined` otherwise. */
  arrival(): string | undefined;
  /** The open file was pointed at a place again (`#…`), from outside the page. Resolves nothing; returns a function that stops. */
  onArrival?(listener: (fragment: string) => void): () => void;
}

/** Which look of a file is asked for. `path`: as resolved from the open file's folder; `at`: the `#…` of the link, as written. */
export interface FaceAsk {
  path: string;
  at?: string;
  /** Screen pixels; the longer side is 256, 512, 1024 or 2048. Only formats that hand over pixels go by it, and by `dark`. */
  width: number;
  height: number;
  dark: boolean;
  /** The `rev` of the look at hand: the same one is not sent again. */
  have?: string;
  signal: AbortSignal;
}

/** Leave to run a file: `key` tells its contents, `ticket` is what running it is asked with. */
export interface FaceRun {
  key: string;
  ticket: string;
}

interface FaceKnown {
  rev: string;
  format: string;
  name: string;
  /** There is more in the file than this. */
  cut: boolean;
}

/** How a file looks. `none`: it cannot be seen, and why, said to the person. */
export type Face =
  | (FaceKnown & { kind: 'drawn'; data: unknown; run?: FaceRun })
  | (FaceKnown & { kind: 'pixels'; url: string; width: number; height: number })
  | { kind: 'same'; rev: string; run?: FaceRun; url?: string }
  | { kind: 'none'; problem: { code: string; message: string } };

/** How the files beside the open one look, without opening them. */
export interface FacesCapability {
  /** Whether files called this can be looked into (by extension). */
  sees(path: string): boolean;
  /** The icon of the format files called this are (by extension): one stroked SVG path on a 24×24 box, the home page's. */
  icon?(path: string): string | undefined;
  /** Which format files called this are, by name (`html`, `markdown`, …); `undefined` for one nobody here knows. */
  formatOf(path: string): string | undefined;
  /** Rejects with a `code`: `unavailable`, `no_workspace` pass; `not_found` is that nobody answers this here. */
  ask(ask: FaceAsk): Promise<Face>;
  /** Told that looks got old: the paths as they were asked for, or `null` for all of them. Returns a function that stops. */
  onStale(run: (paths: readonly string[] | null) => void): () => void;
}

/** One of the places the agent points at, in the shape of a comment thread's own fields. */
export interface PointedSpot {
  anchor: string;
  label: string;
  location: JsonRecord;
}

/** What the person has in front of them, in the editor's own terms (the module's format adapter reads it). */
export interface Sight {
  /**
   * The version of the content on screen, the one the places below are places in: what the editor really shows, not the
   * newest it heard of. `null` when it cannot be told, while something of this person's is not saved yet, or while a
   * panel's effect is on screen.
   */
  at: number | null;
  /** The part of the artifact in view. */
  seeing: JsonRecord | null;
  /** What is selected, shaped as a comment's `location`. */
  selected: JsonRecord | null;
  /** An old version is looked at (`at` says which). */
  old?: true;
  /** The title of the panel whose effect is on screen now (not one that is merely open); `at` is `null` then. */
  trying?: string;
  /** Nothing can be pointed at here now, and why, in a few words for the agent. */
  blank?: string;
}

/** Coda Artifacts: what the person looks at, told to the agent when it asks; and the places the agent points at. */
/**
 * Coda Artifacts: one piece of the file an agent says it is working on. `from`: which session, when more than one is at it.
 * `spots`: the places named; on a board `ids` are the elements that belong to it and `area` the blank ground circled.
 */
export interface WorkMark {
  id: string;
  /** Who is working on it. */
  session: string;
  /** Where a reply to it lands, when that is not its first spot. */
  anchor?: PointedSpot;
  say: string | null;
  from: string | null;
  spots: readonly PointedSpot[];
  area?: { x: number; y: number; w: number; h: number };
  ids?: readonly string[];
}

export interface FocusCapability {
  /** `look` tells what is in view now (`null`: nothing yet). Call `moved` whenever it may have changed, as often as every frame.
   *  The host also asks it at the moment something is handed to the agent, and sends the answer along.
   *  `pressed`: the person pressed inside a frame, where the host does not hear it. Call it before the `moved` for what the press changed.
   *  `stay`: where to come back to and how it is looked at (an old version, reading or editing), in the editor's own terms and never
   *  in pixels; `null` while it cannot be told. Asked when things come to rest and as the file closes. The host keeps it with this pane and does not read it. */
  watch(look: () => Sight | null, stay?: () => JsonRecord | null): { moved(): void; pressed(): void; stop(): void };
  /** What `stay` last said of this file in this pane, once; `undefined` when nothing is kept, or the file was opened at a place of its own. */
  stayed?(): JsonRecord | undefined;
  /** The places pointed at now. `say`: a short line, plain text. `from`: which session, when that needs saying. */
  point(): { id: string; session: string; say: string | null; from: string | null; spots: readonly PointedSpot[] } | null;
  /** Whether the person came to this file for the pointing `id` (its dot was on): take them to it. True once. */
  brought?(id: string): boolean;
  /** Coda Artifacts: what agents are working on now; `onChange` also says when this changes. */
  work?(): readonly WorkMark[];
  onChange(listener: () => void): () => void;
  /** The person put the pointing `id` away; it goes in every page. */
  clear(id: string): void;
  /** What is drawn on screen now: the pointing `id`, or `null` when it is taken off. Only the editor knows, and the host takes nothing else for
   *  "the person saw it". A place that cannot be found counts as drawn (there is no more to draw); one still being looked for does not,
   *  nor one on screen for only a moment.
   *  Said by `createPointed` (editor-kit's `focus`), not by each editor. */
  drew?(id: string | null): void;
}

/** Coda Artifacts: how the page of an HTML artifact stands (`docs/module-api.md`, section 9). */
export interface PageState {
  how: 'starting' | 'running' | 'held' | 'update' | 'no' | 'offline' | 'unsaved' | 'empty' | 'stopped';
  /** Why it is `stopped`. */
  reason?: 'asked' | 'navigated' | 'flooded' | 'silent' | 'keyboard';
  /** A running page is in sight. */
  running: boolean;
  /** What is in sight is not what should be yet. */
  behind: boolean;
  silent: boolean;
  /** How many files it asked for and did not get. */
  missing: number;
  trial: 'none' | 'on' | 'cannot';
}

/** Coda Artifacts: which text is in sight. `version`: an old one is looked at; `trial`: it is only tried. */
export interface PageShown {
  text: string;
  version?: number;
  trial: boolean;
}

/** Coda Artifacts: what is said to the hand inside the page and by it (editor-kit's `frame/inside-talk.ts`, passed on as it is). */
export interface PageMessage {
  kind: string;
}

/** Coda Artifacts: the answer of {@link PageView.why}. */
export interface PageWhy {
  /** The version of the file it is about; none while the host does not say which one is shown. */
  version?: number;
  /** A few sentences for the agent, one line of at most 600 characters; may be empty. */
  words: string;
  /** One for each property asked (`plugin/lib/html/why.mjs`, `explain`). */
  facts: readonly JsonRecord[];
  /** Style sheets that could not be read. */
  unread: readonly string[];
}

/** {@link PageView.flaws}. */
export interface PageFlaws {
  view: number;
  over: number;
  wide: readonly number[];
  cut: readonly number[];
}

export interface PageListeners {
  title?: string;
  changed?(state: PageState): void;
  shown?(shown: PageShown): void;
  heard?(message: PageMessage, shown: PageShown): void;
  /** A link was pressed that is no web address (a file beside this one, `mailto:`), as it is written. */
  linked?(href: string): void;
  failed?(error: Error): void;
}

export interface PageView {
  state(): PageState;
  /** `null` while no page runs. */
  shown(): PageShown | null;
  again(): void;
  stop(): void;
  /** Tries a whole text; `null` stops trying. */
  trial(text: string | null): void;
  /** Whether the running picture can be turned into `text` as it is, without starting over. Only looks. */
  fits(text: string): boolean;
  /** Looks at a version, `null` at the present one. Resolves whether it got there. */
  look(version: number | null): Promise<boolean>;
  /** The old version being looked at (what is in sight may still be on its way there). */
  old(): { text: string; version: number } | null;
  /**
   * What decides how one thing in the page looks now. `at` says where it is in a page drawn from `text` (`null`: it
   * cannot be told). It is worked out again when the page changes underneath, so the answer is about `version`.
   * `null`: no page is running, the thing is not there, or it took too long. Never rejects.
   */
  why(at: (text: string) => object | null, props?: readonly string[]): Promise<PageWhy | null>;
  /**
   * The elements in sight that going from the text `from` to any of `to` touches, as numbers in `from`. Asked once the
   * picture is the one it should be; `null`: it cannot be told. Never rejects.
   */
  touched(from: string, to: readonly string[]): Promise<readonly number[] | null>;
  /**
   * What is wrong with the page while `text` is in sight: how wide the window is, by how much the page is wider, the
   * elements that stick out, and those with words cut off (as numbers). Asked once `text` is in sight; `null`: it cannot
   * be told, or it did not come in time. Never rejects.
   */
  flaws(text: string): Promise<PageFlaws | null>;
  hand: {
    /** Something that holds until it is said otherwise, repeated to every page that starts. One saying per name. */
    set(name: string, message: PageMessage | ((shown: PageShown) => PageMessage) | null): void;
    /** Once, to the page in sight; `false`: there is none. */
    say(message: PageMessage): boolean;
  };
  detach(): void;
}

/** Coda Artifacts: what an old page has otherwise than the present one. */
export interface PageDifferences {
  /** What can be shown in the old page: numbers of elements, in order. */
  parts: number[];
  /** How many things only the present one has. */
  added: number;
  /** How many places differ in what is not itself in sight. */
  styles: number;
  scripts: number;
  others: number;
}

/** Coda Artifacts: the arithmetic of pointing into an HTML text. An anchor is one string, the empty one the whole page. */
export interface PageTools {
  /** What 「请助手做」 asks of the page's source (Coda Artifacts). `anchors`: the places it is about, none for the whole page. */
  ask: {
    /** Which kind of the word list they are; `mixed` when they differ. */
    kindOf(anchors: readonly string[], text: string): string;
    /** What the card calls them. */
    nameOf(anchors: readonly string[], text: string): string;
    /** The anchor of what holds `anchor`'s place; '' for the whole page, `null` when nothing holds it. */
    outer(anchor: string, text: string): string | null;
    /** Whether a word can be asked for now. */
    useful(id: string, anchors: readonly string[], text: string): boolean;
  };
  /** The anchor of what the hand pointed at; `null` when that was drawn from another text. */
  anchor(text: string, at: object): string | null;
  /**
   * The anchor of words selected in `at` (what the hand says: the words and some of what stands on either side); `null` as in
   * {@link anchor}, and when the source does not say which words those are (a script drew them).
   */
  words(text: string, at: object, picked: { text: string; before: string; after: string }): string | null;
  /** Two anchors stand on the same place in `text`. */
  same(text: string, a: string, b: string): boolean;
  /**
   * How the thing at `a` stands to the thing at `b`, by where they are written in `text`: the same element, around it, inside
   * it, or apart — before or after it in the file. Words count as the element they are in; `html` and `body` are around
   * nothing; of something a script drew only what it is inside can be told. `null` when it cannot be told.
   */
  relation(text: string, a: string, b: string): 'same' | 'around' | 'inside' | 'before' | 'after' | null;
  /** The anchor stands for the whole page: the file, `html` or `body` — not something a script drew inside them. */
  wholePage(text: string, anchor: string): boolean;
  /** Where the anchor stands in a page drawn from `text`; `at` is what the hand takes, `null` when it cannot be told. */
  target(text: string, anchor: string): { sure: 'exact' | 'likely' | 'guess' | 'gone'; at: object | null };
  /** Where the element with this `id` is; `null` when the text has none. */
  named(text: string, id: string): object | null;
  /** An old text laid beside the present one. */
  compare(old: string, now: string): PageDifferences;
  /** The one of `parts` that the element numbered `n` is in, or `n` itself. */
  partAt(old: string, n: number, parts: readonly number[]): number;
  /** The present text with the element numbered `n` of the old one put back; `was` is what it takes the place of. */
  putBack(old: string, now: string, n: number): { how: 'write'; text: string; was: string } | { how: 'same' | 'whole' | 'gone' | 'unsure' | 'tangled' };
  /** The anchor of the element numbered `n` (where a page was left); `null` when the text has no such element. */
  mark(text: string, n: number): string | null;
  /** The lines of `text` these elements (by the number of their start tag) are written on; `null` when none is there. */
  lines(text: string, numbers: readonly number[]): { from: number; to: number } | null;
  /** What it is called, in a few words. */
  label(text: string, anchor: string): string;
  /**
   * What a comment's card has to say of what was there, `null` when nothing. For words: the original ones, and whether they
   * are gone (the element they were in may remain). For a whole element that is gone: the line the agent is told too.
   * `quoted`: how {@link label} writes those words when it carries them.
   */
  was(text: string, anchor: string): { gone: boolean; words?: string; line?: string; quoted: string } | null;
  /** The anchor after the text changed. */
  follow(anchor: string, before: string, after: string): string;
  /** What the host makes of a stored anchor when the text changes (the same string: it keeps the one it has). `stored`: the one the host gave; it is taken as it is when its words stand right where it says. */
  kept(anchor: string, before: string, after: string, stored?: string): string;
}

/** Coda Artifacts: the artifact is a web page, run in the client's own frame. */
export interface PageCapability {
  attach(place: HTMLElement, listeners?: PageListeners): PageView;
  /** The file as it stands, whether a page runs or not. */
  file(): { text: string; version?: number } | null;
  onFile(listener: (file: { text: string; version?: number }) => void): () => void;
  /**
   * Writes the whole text once. `edit` is given the present text and answers the new one, `null` for not writing; it is
   * asked again when somebody else wrote first. Resolves whether it was written, rejects when it could not be.
   */
  rewrite(edit: (now: string) => string | null): Promise<boolean>;
  readonly tools: PageTools;
}

/** Coda Artifacts: the artifact is one text. The host saves it, merges what others write and reports the save state. */
export interface TextCapability {
  readonly tools: TextTools;
  /** The text now, with `\n` line breaks. Build the editor from it and attach in the same task. */
  current(): string;
  /** Attaches the one editor of the text. `onChange`: the state, or what {@link TextBinding.caughtUp} answers, changed. */
  attach(editor: TextEditorPort, onChange?: (state: TextState) => void): TextBinding;
}

/* -------------------------------------------------------------------------- */
/* proposals: adjustable suggestions (Coda Artifacts)                          */
/* -------------------------------------------------------------------------- */

/** What the controls are set to, by control id. */
export type ProposalInputs = Record<string, unknown>;

/** One control of a proposal's panel. Its `value` is how the artifact stands now. */
export type ProposalControl = {
  id: string;
  label: string;
  /** Only means something while another control (a `choice` or a `toggle`) stands at one of these: else it is greyed out where it is, its value kept. */
  when?: { id: string; is: readonly unknown[] };
} & (
  | { kind: 'slider'; min: number; max: number; step: number; unit?: string; ends?: readonly [string, string]; value: number }
  | { kind: 'pad'; x: { ends: readonly [string, string] }; y: { ends: readonly [string, string] }; value: { x: number; y: number } }
  | { kind: 'choice'; options: ReadonlyArray<{ value: string; label: string; note?: string; writes?: readonly unknown[] }>; look?: 'cards'; value: string }
  | { kind: 'toggle'; value: boolean }
  | { kind: 'stepper'; min: number; max: number; step?: number; value: number }
  | { kind: 'color'; swatches: ReadonlyArray<{ value: string; label: string; /** Leaves the color as it is: no color of its own to show. */ asIs?: boolean }>; value: string }
  | { kind: 'text'; maxLength: number; placeholder?: string; value: string }
  | { kind: 'seed'; value: number }
);

/** One time a proposal was adopted. */
export interface ProposalAdoption {
  operation: string;
  version: number;
  at: string;
  /** Empty when they are not on record any more. */
  inputs: ProposalInputs;
}

/** A proposal the agent left on a comment thread: a panel of controls, and what they do to the artifact. */
export interface Proposal {
  id: string;
  thread: string;
  /** Coda Artifacts: the hand-over it was given for ({@link CommentRound.item}); `null`: none on record. */
  item?: string | null;
  at: string;
  /** The artifact's version when it was given. Absent on the ones kept from before this was recorded. */
  givenVersion?: number;
  title: string;
  /** What it was made from, for formats whose ids only hold within one original: replaced since, the panel has ended. */
  base?: string;
  controls: readonly ProposalControl[];
  compute?: string;
  /** Tells where each control stands by the artifact as it is ({@link ProposalsCapability.measure} runs it). */
  start?: string;
  presets?: ReadonlyArray<{ label: string; inputs: ProposalInputs }>;
  adopted: readonly ProposalAdoption[];
  /** `false` while nobody has looked at it (on any device). Absent on the ones kept from before this was recorded. */
  seen?: boolean;
}

/** One panel on an artifact's shelf: a proposal whose thread is open, with what that thread is about. */
export interface ShelfPanel {
  id: string;
  thread: string;
  title: string;
  at: string;
  adopted: boolean;
  seen: boolean;
  /** The thread's own {@link CommentThread.anchor}, {@link CommentThread.label} and {@link CommentThread.location}. */
  anchor: string;
  label: string;
  location: JsonRecord;
}

/**
 * Every panel of an artifact in the order to show them: the ones not adopted yet first, then the adopted ones, the
 * newest first in each. A resolved thread's panel is left out until the thread is reopened.
 */
export interface PanelShelf {
  panels: readonly ShelfPanel[];
  /** How many have not been adopted. */
  pending: number;
  /** How many nobody has looked at. */
  unseen: number;
}

/**
 * What a proposal computes from: every document by path, and the measured box of each element by its id. Coda Artifacts: what
 * a box is made of is the format's (`x`, `y`, `w`, `h` on a board and a picture).
 */
export interface ProposalArtifact {
  docs: Readonly<Record<string, JsonRecord>>;
  boxes: Readonly<Record<string, object>>;
  /**
   * Where things were drawn before and after the person dragged some of them in the preview, by element id. Absent when
   * nothing was dragged. Pass it only while what was dragged still sits where it was dropped.
   */
  arranged?: {
    before: Readonly<Record<string, { x: number; y: number; w: number; h: number }>>;
    after: Readonly<Record<string, { x: number; y: number; w: number; h: number }>>;
  };
}

/** Documents by path as they would be (`null`: taken away); only the ones that differ. */
export type ProposalChanges = Readonly<Record<string, JsonRecord | null>>;

/**
 * Changes over `docs` as they would be stored, and the ones that cannot be. `landed`: not as a proposal handed them in, but
 * already laid over what was adopted before, which they may alter or take away.
 */
export type ProposalSettle = (
  docs: ReadonlyMap<string, JsonRecord>,
  changes: ReadonlyMap<string, JsonRecord | null>,
  landed?: boolean,
) => { changes: ReadonlyMap<string, JsonRecord | null>; unreadable: ReadonlyArray<{ path: string; what: string; reason?: string }> };

/** What a proposal would do. */
export interface ProposalEffect {
  changes: ProposalChanges;
  /** How many changes were left out because what they touch is locked. */
  skippedLocked: number;
}

/** Which version of the artifact a commit was worked out on. */
export interface ProposalBasis {
  kind: 'artifact';
  version: number;
}

/** A commit that went in. */
export interface ProposalReceipt {
  operation: string;
  version: number;
  at: string;
  /** The paths it changed. */
  changed: readonly string[];
}

/** Changes, and the documents they were worked out over. */
export interface ProposalWrite {
  docs: ProposalArtifact['docs'];
  changes: ProposalChanges;
}

/** What the proposal comes to at `inputs`, as changes over the same documents every time; rejects when it cannot be worked out. */
export type ProposalAsk = (inputs: ProposalInputs, options: { quiet: boolean }) => Promise<ProposalChanges>;
/** Where the controls are, and where they rest. */
export interface ProposalStand { inputs: ProposalInputs; rest: ProposalInputs }

/**
 * Coda Artifacts: a proposal's controls tried at other settings ({@link ProposalsCapability.tries}), each time through
 * `ask`. A rejection with code `superseded` or `closed` gives the whole round up; any other is a setting that does not work.
 */
export interface ProposalTries {
  /**
   * What tells the reach of the controls `moved`, for {@link ProposalsCapability.only}: all of them put back (`still`;
   * `null`: they are where they rest), and each alone at up to two others (`by`); `probes` is all of it. `untold`: one
   * of those could not be worked out.
   */
  reaching(at: ProposalStand & { moved: readonly string[] }, ask: ProposalAsk): Promise<{ still: ProposalChanges | null; by: Array<[string, ProposalChanges[]]>; untold: boolean; probes: ProposalChanges[] }>;
  /** What it comes to with `control` elsewhere, only where that differs; none: it does nothing as the others are. */
  governs(control: string, at: ProposalStand, ask: ProposalAsk): Promise<ProposalChanges[]>;
  /** The controls away from rest that do nothing as the others are, each with the one that keeps it from it (`null`: no single one). */
  overruled(at: ProposalStand, ask: ProposalAsk): Promise<Readonly<Record<string, string | null>>>;
}

/**
 * Coda Artifacts: the agent's adjustable proposals. The page draws the controls and the effect; the host keeps the
 * proposals, runs what they compute (away from the page) and writes what the person adopts.
 */
export interface ProposalsCapability {
  /** Every proposal of the artifact, oldest first (empty while the host keeps none, or has not read them yet). */
  list(): readonly Proposal[];
  /**
   * The panels to show and how many wait ({@link PanelShelf}); `null` until the host has read both the proposals and
   * the comment threads. {@link ProposalsCapability.onChange} also tells when this changes.
   */
  shelf(): PanelShelf | null;
  /** The person has looked at proposal `id`: every device stops marking it as new. Never rejects. */
  see(id: string): Promise<void>;
  /**
   * Asks the agent to make the panel of proposal `id` again from how the artifact stands now: says so on its thread and
   * sends the thread to the agent. Resolves `true` once it is delivered (calls meanwhile are the same request),
   * `false` when it could not be. Rejects with `noEcho: true` on the error when no word came back: it may well be there.
   */
  askRedo(id: string): Promise<boolean>;
  /**
   * The version the page's documents are as of (`undefined`: not known): where it is an adoption's own `version`, the
   * artifact is as that adoption left it.
   */
  version(): number | undefined;
  /**
   * Whether the artifact is known to have gone past `version`: from anything the page was told, so never later than what
   * came after it shows on the page, and possibly before {@link ProposalsCapability.version} says so.
   */
  isPast(version: number): boolean;
  /** Calls `listener` when {@link ProposalsCapability.list}, {@link ProposalsCapability.version} or {@link ProposalsCapability.isPast} changed; returns a function that stops it. */
  onChange(listener: () => void): () => void;
  /**
   * What proposal `id` would do to `artifact` with the controls at `inputs`. Writes nothing. Pass the same `artifact`
   * object while the artifact has not changed: the host sends it to the sandbox once. Rejects with a message a person
   * can read when it cannot be worked out. `settle` turns the changes into what would be stored (so what is shown is what
   * goes in) and tells which of them the artifact cannot hold: those make it fail, named by `what`. `quiet`: a
   * failure here is not the panel's to report (a setting tried on the side).
   */
  compute(id: string, inputs: ProposalInputs, artifact: ProposalArtifact, options?: { settle?: ProposalSettle; quiet?: boolean }): Promise<ProposalEffect>;
  /**
   * Where the controls of proposal `id` stand by `artifact` (its `start`): only the ones it answers for, each as its
   * control allows. `{}` when there is nothing to go by (no `start`, or it does not work); `null` when given up, for a
   * newer artifact or with the panel. Never rejects for what the `start` does.
   */
  measure(id: string, artifact: ProposalArtifact): Promise<ProposalInputs | null>;
  /** Tells what each control of proposal `id` has a say in, by trying it at other settings: the one place that is worked out. */
  tries(id: string): Promise<ProposalTries>;
  /**
   * Of `changes` over `docs`, only what comes out otherwise in one of `others` (the same controls worked out at other
   * settings): key by key, and in a text passage by passage. `left`: whether any of `changes` is left out.
   */
  only(
    docs: ProposalArtifact['docs'],
    changes: ProposalChanges,
    others: readonly ProposalChanges[],
    pulled?: { still: ProposalChanges; by: ReadonlyArray<readonly [string, readonly ProposalChanges[]]> },
  ): Promise<{ changes: ProposalChanges; left: boolean; missed?: string[] }>;
  /**
   * Whether what an adoption is about to write (`next`) still is what the person saw when they asked for it (`seen`),
   * each as changes over the documents they were worked out over: the same places come out the same and, where others
   * changed the artifact meanwhile (`others`), were the same before. Key by key; in a text line by line, on a page
   * declaration by declaration. What changed anywhere else does not count. With `settle`, what it makes of the others'
   * changes by itself (a sticker going along with its note) is no change of theirs to that place.
   */
  asSeen(seen: ProposalWrite, next: ProposalWrite, others: boolean, settle?: ProposalSettle): Promise<boolean>;
  /**
   * What is wrong with `artifact` with `changes` over it that is not without them, worst first: `kind` and `at` are the
   * artifact's own (a board: `over`, the two that overlap; `out`, an element and the section it left). `drawn`: the sizes
   * measured with the changes on screen. Empty where the host looks for nothing.
   */
  troubles(artifact: ProposalArtifact, changes: ProposalChanges, drawn: ProposalArtifact['boxes']): Promise<ReadonlyArray<{ kind: string; at: readonly string[]; by: number }>>;
  /**
   * Whether the adoptions of proposal `id` are all taken back: each by the step it is, where the record of steps tells
   * ({@link adoptionsOf}); those it cannot tell of, by every place they changed being back in `docs` as it was before
   * them. Then the panel shelf counts it as never adopted. `tidy` puts recorded documents the way `docs` hold them. `null`: asked again
   * meanwhile, the later answer counts.
   */
  reverted(id: string, docs: ProposalArtifact['docs'], tidy?: (stored: ProposalArtifact['docs']) => ProposalArtifact['docs']): Promise<boolean | null>;
  /** Whether control `control` of proposal `id` means anything with the controls at `inputs` (its `when`, and that of the one it names). */
  isEnabled(id: string, control: string, inputs: ProposalInputs): boolean;
  /** Stops whatever still runs for `id` (its panel closed). */
  release(id: string): void;
  /**
   * The version the page's documents are as of. Resolves once every change the page made and the host confirmed has
   * come round in the event stream, so call it after flushing the page's own edits and read the documents right after.
   */
  basis(): Promise<ProposalBasis>;
  /**
   * Every adoption of a proposal that changed something, oldest first ({@link Proposal.adopted} holds the latest only).
   * `stands`: whether the step it is stands now (not undone, or redone since); left out where the record of steps cannot
   * tell (a format that keeps none, a file changed from outside). Rejects while that cannot be read; asking again later
   * may work.
   */
  adoptionsOf(id: string): Promise<ReadonlyArray<Pick<ProposalAdoption, 'operation' | 'version'> & { stands?: boolean }>>;
  /**
   * Every stored document just before and just after an adoption (its `operation`), by path, and its inputs; `null` when
   * there is no such record (any more). Rejects while it cannot be read; asking again later may work.
   */
  statesOf(operation: string): Promise<{ before: ProposalArtifact['docs']; after: ProposalArtifact['docs']; inputs?: ProposalInputs } | null>;
  /**
   * Writes `changes` (over `docs`, the documents at `basis`) as one version made by the person, and resolves once the
   * change has reached the page through `db`. Rejects with code `stale` when the artifact changed since `basis`
   * (nothing is written), and with code `unsure` and the `operation` when no answer came: it may have gone in, so ask
   * {@link ProposalsCapability.outcomeOf}. Else with a message a person can read: nothing was written.
   */
  commit(id: string, input: { basis: ProposalBasis; inputs: ProposalInputs; docs: ProposalArtifact['docs']; changes: ProposalChanges }): Promise<ProposalReceipt>;
  /**
   * What became of a commit that ended `unsure`: its receipt, as {@link ProposalsCapability.commit} would have given it,
   * or `null` when it has not gone in so far (one still on its way may, as the version right after its `basis` or never). Only asks, never sends it again, for as long as it takes; rejects when the page stops.
   */
  outcomeOf(operation: string): Promise<ProposalReceipt | null>;
  /** For a text artifact: what the host knows about texts that the panel needs. Absent for the board. */
  text?: TextProposals;
  /**
   * The editor shows the effect of proposal `id` now (again whenever that changes): `changes` over `docs`, which are
   * version `version` (`null`: not known). A host that runs the artifact somewhere else shows it there too.
   */
  drawn?(id: string, effect: { docs: ProposalArtifact['docs']; changes: ProposalChanges; version: number | null }): void;
  /** The effect was put away: adopted, put back, or its panel closed. */
  cleared?(): void;
}

/* -------------------------------------------------------------------------- */
/* params, live: a parameter file and the picture it drives (Coda Artifacts)   */
/* -------------------------------------------------------------------------- */

export type ParamValue = number | string | boolean;

/** A place kept in the undo history for something written past {@link ParamsCapability.set} (an adopted proposal). */
export interface ParamsPlace {
  /** What was written: from `before` to `after`. */
  fill(before: ProposalArtifact['docs'], after: ProposalArtifact['docs']): void;
  drop(): void;
}

/** One step of the undo history on its way between pages. Times are this device's. */
export interface ParamsStep {
  id: string;
  /** When it was made; when it was last undone or redone. */
  at: number;
  moved: number;
  undone: boolean;
  by?: string;
  /** `null`: there was no such parameter. */
  pairs: [name: string, before: ParamValue | null, after: ParamValue | null][];
}

/** The values of a parameter file, and the person's own changes to them. */
export interface ParamsCapability {
  /** Whether the file has been read. */
  ready(): boolean;
  /** Every value by path (`keys/<name>` → `{ value }`), this page's own changes included; the same object while nothing changed. */
  docs(): ProposalArtifact['docs'];
  /** The same in the order of the file. */
  entries(): [name: string, value: ParamValue][];
  /** The version the values are as of, own changes that are still on their way aside. */
  version(): number | null;
  /** None of this page's changes is on its way. */
  caughtUp(): boolean;
  /** Goes up each time something changed that this page did not write itself. */
  theirs(): number;
  /** Resolves `true` once that is so, `false` when it takes too long or the page stops. */
  settled(): Promise<boolean>;
  /** Writes the person's change as one step; `false` when nothing differs. Throws, with words for the person, on a value the file cannot hold. */
  set(values: Record<string, ParamValue>): boolean;
  /** `waiting`: the latest step is an adoption of which it is not known yet whether it went in. */
  canUndo(): boolean | 'waiting';
  canRedo(): boolean | 'waiting';
  undo(): boolean | 'waiting';
  redo(): boolean | 'waiting';
  /** Keeps the place of a step to come; `by` names whose it is. */
  place(by?: string): ParamsPlace;
  /** Whose place the step has that {@link undo} takes back next, a redone one too; `null`: the person's own, one still open, or none. */
  undoes(): string | null;
  /** The steps to take along to another page on the same file, the latest first, as far as they fit; an adoption not known yet is waited for a moment. */
  steps(): Promise<ParamsStep[]>;
  /** Takes in another page's steps: in the order they were made, each as whichever page moved it last left it. */
  merge(steps: readonly ParamsStep[]): void;
  /** Why the file cannot hold `data` at `path`; `undefined` when it can. */
  fits(path: string, data: unknown): string | undefined;
  /** Where the controls of a panel named like a parameter stand by `docs`, as near as each can show the value; the others are left out. */
  stops(proposal: Proposal, docs: ProposalArtifact['docs']): ProposalInputs;
  /** `mine`: this page's person just changed something. `said`: words for the person (a change was refused). */
  onChange(listener: (event: { mine?: boolean; said?: string }) => void): () => void;
  /** What the panel says about a parameter file (the text's {@link TextProposals.words}, where they apply). */
  words: Record<string, string>;
}

/* Coda Artifacts: a picture kept as layers (docs/module-api.md, sections 21 and 22). Coordinates are the upright picture's pixels, whole numbers. */

/** The picture's own paper: its size, what the file was when it came in, and whose colours its numbers are. */
export interface PictureCanvas {
  v: 1;
  w: number;
  h: number;
  /** The original file's content, by its number. */
  src: string;
  kind: 'jpeg' | 'png' | 'webp' | 'cmyk' | 'heic';
  space: 'srgb' | 'p3' | 'other';
}

/**
 * An area somebody drew round, in the picture's coordinates as they were when it was drawn; what it goes with since, {@link LayersCode.frame} `followed` tells.
 * `polygon`: a ring of points. `pixels`: a mask, kept like a picture (`px`, an 8-bit grey PNG): each of its cells is `box`'s width by `of`'s, the same whole number of pixels both ways, counted from the picture's corner.
 */
export type PictureArea = {
  feather: number;
  /** Everything but it. */
  invert?: true;
  about: { layer: string; was: number[]; saw: Record<string, unknown> }[];
} & (
  | { type: 'polygon'; points: [number, number][] }
  /** `of`: how many cells, filled in by the plugin from `px`. `box`: `[x, y, w, h]`. */
  | { type: 'pixels'; px: string; of: [number, number]; box: [x: number, y: number, w: number, h: number] }
);

/** One layer, bottom to top by `place.ord`. `photo` is the original and always lowest. */
export interface PictureLayer {
  kind: 'photo' | 'picture' | 'text' | 'adjust';
  name: string;
  by: 'file' | 'agent' | 'person';
  place: { in: null; ord: string };
  hidden?: true;
  locked?: true;
  opacity?: number;
  blend?: string;
  /** `photo`, `picture`: the pixels' number. */
  px?: string;
  /** `picture`: how large they are; how large it is drawn. */
  of?: [number, number];
  size?: [number, number];
  /** `picture`: its top left; `text`: where the first line starts, by `align`. */
  at?: [number, number];
  text?: { t: string; size: number; weight: number; color: string; align: 'left' | 'center' | 'right'; line: number };
  glow?: { color: string; blur: number; opacity: number; dx: number; dy: number };
  adjust?: { type: string } & Record<string, unknown>;
  /** `adjust`: only this part is adjusted. `photo`, `picture`: only this part of it is there, always; a picture's goes round the photo, or round itself. Not taken on `text`. */
  area?: PictureArea;
}

/** `frame`, how the picture is cropped. Each part counts on its own; none of them and no document are the same thing. All but `pose` are written as before the picture was mirrored and turned. */
export interface PictureFrame {
  /** What is kept, about its own middle turned clockwise by `tilt`. `quad`: four corners of the original pulled straight first; then the rest is about that. */
  box?: { at: [number, number]; size: [number, number]; tilt: number; quad?: [number, number][] };
  /** Mirrored left to right, then turned clockwise by quarters. */
  pose?: { turn: 0 | 1 | 2 | 3; mirror?: true };
  /** Borders: top, right, bottom, left. */
  pad?: [number, number, number, number];
  round?: number;
  size?: { w: number } | { h: number };
  /** `#rrggbb`, or `blur`: the picture itself, out of focus. */
  fill?: string;
}

/** The picture as it is seen, borders included: `map` takes a point of the original there and `back` one back (nine numbers, by rows), `shot` is the box less its borders, where the photo is drawn (the box may reach outside it), `key` how its pixels are taken (`null`: as they are). */
export interface PicturePlane {
  w: number;
  h: number;
  map: number[];
  back: number[];
  shot: [x: number, y: number, w: number, h: number];
  key: string | null;
}

/** `canvas`, `layers/<id>` and, once it is cropped, `frame`. */
export type PictureDocs = ReadonlyMap<string, PictureCanvas | PictureLayer | PictureFrame>;

/** What a person does to the layers. Each is one step to undo. */
export type LayerAction =
  | { do: 'move'; layer: string; to: [number, number] }
  /** Just above `after`. */
  | { do: 'order'; layer: string; after: string }
  | { do: 'hide'; layer: string; hidden: boolean }
  /** `offset`: added to where the layer is by then. */
  | { do: 'set'; layer: string; set: Record<string, unknown>; offset?: [number, number] }
  /** `null` takes one away. */
  | { do: 'frame'; set: { [Item in keyof PictureFrame]?: PictureFrame[Item] | null } }
  /** `src`: the base picture `data` was worked out on; not given, the one drawn when this is handed over. */
  | { do: 'add'; src?: string; layer: string; data: Record<string, unknown>; after?: string }
  | { do: 'remove'; layer: string }
  | { do: 'undo' | 'redo' };

/** What {@link LayersCapability.act} came to. `undone`: of an undo or redo, whether anything went back, and what could not. */
export interface LayerReceipt {
  version: number;
  /** Which step this became, as {@link LayersCapability.steps} names it; none when nothing changed. */
  step?: string;
  /** `of`: the step that was turned back; none when there was nothing to. */
  undone?: { done: boolean; of?: string; say: string | null; skipped: { layer: string; item: string | null; by: string | null; why: string; /** Of a whole layer: what others changed on it since. */ touched?: string[] }[] };
}

/** A block of pixels as it is composed: four bytes each, transparency not multiplied in. */
export interface PixelBlock {
  w: number;
  h: number;
  /** From the layer's own `at` (of a slice of the original: from the picture's corner), in scaled pixels. */
  at: [number, number];
  data: Uint8Array | Uint8ClampedArray;
  /** The colour of the light round it in the picture's own numbers; without it the layer's `#rrggbb` is taken as it is. */
  glow?: [number, number, number];
}

/** Pixels the plugin works out: the original in slices, words, a picture at its drawn size. `n`: 1, 2, 4… up to 512 times smaller. */
/**
 * `src`: the picture it goes on or is cut from (its key), whose colours count. `screen`: what turns that picture's numbers into those of a screen;
 * `color`: `#rrggbb` as that picture's own numbers. `tiles` with `box` or `pose` (as `frame` has them): slices of what is kept, counted from its own top left, borders left out.
 * `level`: how far what is kept, cropped so, leans.
 */
export type MadeAsk = ({ n: number; slot: string; src: string } & (
  | { do: 'tiles'; tiles: [number, number][]; box?: PictureFrame['box']; pose?: PictureFrame['pose'] }
  | { do: 'text'; text: NonNullable<PictureLayer['text']>; glow: PictureLayer['glow'] | null }
  | { do: 'scale'; px: string; size: [number, number] }
)) | { do: 'screen'; src: string; to: 'srgb' | 'display-p3' } | { do: 'color'; src: string; color: string } | { do: 'level'; src: string; box?: PictureFrame['box']; pose?: PictureFrame['pose'] } | PickAsk;
/**
 * What is at a place: `on`, `not` and `box` in pixels of the picture `src`, uncropped; without any of them the picture is only looked at, so that the first place asked about is quicker. `every`: all the sizes it could be, the likeliest first.
 * Refused with `need_model` when what it takes has not been downloaded.
 */
export interface PickAsk { do: 'pick'; src: string; on?: (readonly [number, number])[]; not?: (readonly [number, number])[]; box?: [number, number, number, number]; every?: true }
/** `percent`: how much of the picture it is. */
export interface PictureFound { area: Extract<PictureArea, { type: 'pixels' }>; picked: { box: [number, number, number, number]; percent: number } }
/** Number to light for each channel, nine numbers between the lights, and light back to number, laid out by its square root. */
export interface ScreenTables { light: number[][]; m: number[]; back: number[] }
/** `glow`: words asked for with one, its colour as the picture's own numbers. `size`: of words, how large they are at `n` 1, whatever was asked for. */
export interface MadeOne { key: string; as: 'png' | 'rgba-deflate'; w: number; h: number; at?: [number, number]; missing?: string[]; size?: { at: [number, number]; w: number; h: number }; glow?: [number, number, number] }
/**
 * `tilt`: what `box.tilt` is to be, not how far there is to go; `frame.tilted` says what becomes of the box. `along`: the line it went by, two points of the original; `vertical`: by many upright edges, none of them to be shown.
 * Worked out, not known: it can be wrong.
 */
export interface PictureLevel { tilt: number; along: [[number, number], [number, number]] | 'vertical' }
/** `tables`: `null` when the picture's colour profile could not be read. `level`: `null` when it could not tell. */
export type MadeAnswer = MadeOne | { tables: ScreenTables | null } | { level: PictureLevel | null } | { color: [number, number, number] } | PictureFound | { area: null } | { areas: PictureFound[] } | { tiles: (MadeOne & { tile: [number, number] })[] };

export interface SmallPicture { w: number; h: number; data: Uint8ClampedArray }

/** Where an area is on the canvas; `px` is another one whenever anything about it is: its shape, its mask, feather, `invert`. */
export interface PictureSceneMask { at: [number, number]; w: number; h: number; px: string }

/** What `scene` hands to `render`, without pixels: to be compared with an earlier one to see where to draw again. */
export interface PictureScene {
  w: number;
  h: number;
  layers: ({ id: string; opacity?: number } & (
    /** `color`: only the shape of the pixels, all in that colour (the white paper under a JPEG that is hidden or shows only an area). `mask`: only that much of it, the photo's own area. */
    | { kind: 'pixel'; color?: number[]; at: [number, number]; w: number; h: number; px: string; blend: string; mask?: PictureSceneMask; shadow?: { color: number[]; blur: number; opacity: number; dx: number; dy: number } }
    /** `base`: only where shadows or highlights are turned; `px` is another one whenever the base is. */
    | { kind: 'adjust'; adjust: Record<string, unknown>; mask?: PictureSceneMask; base?: { px: string; map: number[] } }
    | { kind: 'fill'; color: number[] }
  ))[];
  /** Of a cropped one: what `finish` does once it is composed. */
  end?: { fill: string | null; round: number; flat: boolean };
  /** Layers whose base was not there: drawn as if their shadows and highlights were 0. What is composed is not all there yet. */
  lacks?: string[];
}

/** How light it is round each place under one layer, for its shadows and highlights: made by `basesOf` only, handed to `scene`. The same object as long as nothing under the layer looks different. */
export interface PictureBase { w: number; h: number; a: Float32Array; b: Float32Array; key: string }

/** `[left, top, right, bottom]`, counted in cells. */
export type PictureRoom = readonly [left: number, top: number, right: number, bottom: number];
/** A mask as cells: a byte each, row by row. */
export interface PictureMask { w: number; h: number; data: Uint8Array }
export interface PictureMips { of: [number, number]; level(want: number): PictureMask }
export interface PicturePixelSource { mips: PictureMips; map: readonly number[]; ring: readonly (readonly [number, number])[]; level: number }

/** See {@link LayersCode.frame} `followed`. `to` and `from` do not round; `null`: it cannot be taken across. */
export interface PictureFollowed {
  ok: boolean;
  /** Why the area is off, when it is not `ok`. */
  why?: string;
  /** Six numbers: from where it was drawn to the original as it is now. */
  map: number[];
  /** The one layer, words or a picture, it goes with; `null`: with the photo. */
  rider: string | null;
  /** How far the rider is moved on the plane, for `area.gridMap`; `null`: goes with the photo, not cropped, or not known yet. */
  by: [number, number] | null;
  to(point: readonly [number, number]): [number, number] | null;
  from(point: readonly [number, number]): [number, number] | null;
  /** A whole ring, cut where it cannot be taken across; `grow`: what its feather is multiplied by. */
  ring(points: readonly (readonly [number, number])[]): { points: [number, number][]; grow: number } | null;
}

/** The arithmetic of layers, the same the plugin writes the file with (`lib/image/`): fetched when a picture is opened. */
export interface LayersCode {
  doc: {
    layersOf(docs: PictureDocs): (PictureLayer & { id: string })[];
    /** Whether this version can draw a document whole, and what is wrong with one. */
    known(path: string, data: unknown): boolean;
    problemOf(path: string, data: unknown): string | undefined;
    /** What a document that is not there stands for: a crop with nothing in it. `undefined` for the others: not there is not there. */
    blankOf(path: string): Readonly<Record<string, unknown>> | undefined;
    /** The crop with some of its items changed, `null` taking one away; `null` when none is left. What the plugin takes is worked out by the same one; whether it is taken, {@link problemOf} says. */
    framed(now: PictureFrame | undefined, set: Readonly<Record<string, unknown>>): PictureFrame | null;
    /**
     * An adjustment as it is kept, from one with everything already merged in: of what `tone` got later, what is 0 is left out and a colour has all three of its numbers.
     * What the plugin takes goes through the same one, so what is shown ahead does too; it answers the same object when there was nothing to do. Whether it is taken, {@link problemOf} says.
     */
    plainAdjust<T>(adjust: T): T;
    /** Six numbers `a b c d e f`: `[x, y]` goes to `[a*x + c*y + e, b*x + d*y + f]`. From the layer's own coordinates to the picture's. */
    matrixOf(layer: PictureLayer): number[];
    apply(map: readonly number[], point: readonly [number, number]): [number, number];
    inverse(map: readonly number[]): number[];
    /** Of an adjustment's only it can say no: the part of itself a photo or a picture shows is never off. */
    aim(docs: PictureDocs, layer: PictureLayer): { ok: true; map: number[] } | { ok: false; why: string };
    /** Whether it is drawn at all: not hidden, and its area not off ({@link aim}). */
    shown(docs: PictureDocs, layer: PictureLayer): boolean;
    /** The ring of an area, where it was drawn: its points, or the four corners of its box. */
    ringOf(area: PictureArea): [number, number][];
    /** Whether two areas are the same shape: what they go round, feather and `invert` do not count. */
    sameRing(a: PictureArea, b: PictureArea): boolean;
    /**
     * An area a person drew with `about` filled in as the plugin does; `old`: the one it takes the place of; `own`: the layer it is on, as it will be in `docs`.
     * A new one goes round the photo, unless `about` is `[{ layer: own }]`. A sentence when it cannot go round that.
     */
    circled(docs: PictureDocs, area: Omit<PictureArea, 'about'> & { about?: unknown }, old?: PictureArea, own?: string): PictureArea | string;
    /** How large a picture may be: `drawnSide` on one side, `drawn` in all, as it is drawn. */
    LIMITS: { readonly drawn: number; readonly drawnSide: number };
    /** How large `made` gives a picture drawn at `size`, at one `n`-th. */
    sizeAt(size: readonly [number, number], n: number): [number, number];
    /** Whether `made` gives a picture drawn at `size` on its own at one `n`-th: no when that is still over 24 million pixels. Draw from the next coarser one then, a tile at a time. */
    sizeGiven(size: readonly [number, number], n: number): boolean;
    boxOf(docs: PictureDocs, id: string, sizeOf: (layer: PictureLayer) => { w: number; h: number; at: [number, number] } | null): [x: number, y: number, w: number, h: number] | null;
  };
  core: {
    CELL: number;
    /** What `render` of the same place would first have to work out for the areas; `render` does it itself when it was not. */
    ready(scene: PictureScene, get: unknown, x: number, y: number, w: number, h: number, step?: number): void;
    render(scene: PictureScene, get: unknown, x: number, y: number, w: number, h: number, step?: number): Uint8ClampedArray;
    /**
     * What is left to do to a composed block of a cropped picture, in place, before its numbers become a screen's: the ground under it, then the round corners.
     * `under`: a colour in the picture's own numbers, what {@link soft} answered, or `null` (white under a JPEG, else nothing).
     */
    finish(pixels: Uint8ClampedArray, view: { x: number; y: number; w: number; h: number; step?: number }, scene: PictureScene, under: readonly number[] | SmallPicture | null): Uint8ClampedArray;
    /** The composed part inside the borders, small and out of focus, for the `blur` ground; `null`: nothing was drawn there. */
    soft(pixels: Uint8ClampedArray, w: number, h: number): SmallPicture | null;
    /** A ring of points filled, 0 to 255 by how much of each pixel it covers, one byte a pixel. `part`: only that `[left, top, right, bottom]` of the canvas. */
    polygon(points: [number, number][], feather: number, w: number, h: number, part?: [number, number, number, number]): { at: [number, number]; w: number; h: number; px: Uint8Array };
  };
  scene: {
    /** Opaque: only for `render`. */
    scene(docs: PictureDocs, how: {
      /** With `framed` any number, not only whole ones. */
      n: number;
      /** With `framed` the original's are taken by `warp` for {@link shotAt}, `at` from its corner; asked for a hidden one as well when it is slanted. */
      pieceOf(layer: PictureLayer & { id: string }): PixelBlock | PixelBlock[] | null;
      /** The mask of an area kept as pixels, a byte a cell; another `data` whenever it is another mask. `null`, or left out: not come yet, the layer is not drawn. */
      maskOf?(layer: PictureLayer & { id: string }): PictureMask | null;
      only?(layer: PictureLayer & { id: string }): boolean;
      /** As `frame` in the documents has it cropped. */
      framed?: boolean;
      /** How large the canvas is; left out, the plane by `n`, rounded up. */
      size?: [w: number, h: number];
      /** Words as measured at `n` 1 (`MadeOne.size`); `null`: not known yet, they are left out. */
      sizeOf?(layer: PictureLayer): { w: number; h: number; at: [number, number] } | null;
      /** By layer, from `basesOf`. One that is wanted and not in it: see {@link PictureScene.lacks}. */
      bases?: ReadonlyMap<string, PictureBase>;
    }): [scene: PictureScene, get: unknown];
    /**
     * Whether a layer's area lets a point of the plane show: what is drawn, asked for one point. The area only (`true` when there is none); whether the layer has a pixel there is another matter.
     * Half covered counts as shown; off the plane, or an adjustment whose area is off, `false`. `null`: cannot tell yet, `maskOf` or `sizeOf` (as {@link scene} has them) said `null`.
     */
    showsAt(docs: PictureDocs, layer: PictureLayer & { id: string }, point: readonly [number, number], how?: {
      maskOf?(layer: PictureLayer & { id: string }): PictureMask | null;
      sizeOf?(layer: PictureLayer): { w: number; h: number; at: [number, number] } | null;
    }): boolean | null;
    /** Where the photo goes on that canvas. */
    shotAt(plane: PicturePlane, n: number, size?: [w: number, h: number]): [x: number, y: number, w: number, h: number];
    /** Lets go of every block of an area's mask that none of these scenes uses; one asked for again is worked out again. */
    keepMasks(scenes: readonly PictureScene[]): void;
  };
  /** Where things are once the picture is cropped (`frame.mjs`): the only place that is worked out. What cannot be taken across answers `null`. Boxes are `[x, y, w, h]`. */
  frame: {
    planeOf(canvas: Pick<PictureCanvas, 'w' | 'h'>, frame?: PictureFrame): PicturePlane;
    /** The plane and how large the file comes out; `held`: not as large as asked for, and why. */
    frameOf(docs: PictureDocs): PicturePlane & { out: { w: number; h: number; held: 'times' | 'pixels' | 'side' | 'room' | null }; n: number; way: 'same' | 'pose' | 'full' };
    /** A point of the original on the plane, and back. Not rounded. */
    toPlane(plane: PicturePlane, point: readonly [number, number]): [number, number] | null;
    toPaper(plane: PicturePlane, point: readonly [number, number]): [number, number] | null;
    /** The nine numbers of a plane (`map`, `back`) on a point. Not rounded, as `toPaper` does. */
    through(map: readonly number[], point: readonly [number, number]): [number, number] | null;
    /** Words and pictures stay upright and go with the picture under their middle: how far a box of the original moves to where it is seen. */
    offsetOnPlane(plane: PicturePlane, box: readonly number[]): [dx: number, dy: number] | null;
    /** How far it has yet to move in the original for its top left to be seen at `spot`. */
    offsetOnPaper(plane: PicturePlane, box: readonly number[], spot: readonly [number, number]): [dx: number, dy: number] | null;
    /** A ring of the original on the plane; `about`: what it is round (a remark's: nothing); `grow`: what its feather is multiplied by. */
    ringOnPlane(docs: PictureDocs, plane: PicturePlane, about: readonly { layer: string }[], points: readonly (readonly [number, number])[], boxOf: (id: string) => readonly number[] | null): { points: [number, number][]; grow: number } | null;
    /**
     * Where a layer's area is now and what it goes with: from where it was drawn (`area.points`, `area.box`) to the plane and back. The only place that is told; ask it, not `about`.
     * One whose area is off (`why`) still goes across, as if drawn round the photo: its ring is shown. `plane` `null`: not cropped.
     */
    followed(docs: PictureDocs, plane: PicturePlane | null, layer: PictureLayer & { id: string }, boxOf: (id: string) => readonly number[] | null): PictureFollowed;
    /** The part of the photo a ring on the plane is round, in whole pixels of the original; more points than given, sometimes. */
    ringOnPaper(canvas: Pick<PictureCanvas, 'w' | 'h'>, plane: PicturePlane, points: readonly (readonly [number, number])[]): [number, number][] | null;
    /** What `pose` becomes when it is turned or mirrored as it is seen now; `null`: back as it was. */
    posed(pose: PictureFrame['pose'], button: 'right' | 'left' | 'mirror' | 'flip'): NonNullable<PictureFrame['pose']> | null;
    /** Where the photo is on the plane: a ring, convex, not cut to the plane; empty when none of it can be seen. */
    outlineOf(canvas: Pick<PictureCanvas, 'w' | 'h'>, plane: PicturePlane): [number, number][];
    /** The part of the photo that shows: a ring on the plane, convex; not the borders added, nor what of the box lies outside the photo. The corners of `shot` when it is all photo; empty when none shows, which no crop that was taken is. */
    visibleOf(canvas: Pick<PictureCanvas, 'w' | 'h'>, plane: PicturePlane): [number, number][];
    KIT: {
      /** Two of nine numbers made one: `b` first. */
      times(a: readonly number[], b: readonly number[]): number[];
      /** A ring on the plane, only what of it lies on the photo; a convex one stays convex. */
      onPhoto(canvas: Pick<PictureCanvas, 'w' | 'h'>, plane: PicturePlane, points: readonly (readonly [number, number])[]): [number, number][];
    };
    /** How much photo shows in a box, as large as it is on the plane. */
    overlapOf(canvas: Pick<PictureCanvas, 'w' | 'h'>, box: NonNullable<PictureFrame['box']>): number;
    /** Whether enough photo shows in a box: 64 pixels, 8 by 8. Whether a crop is taken is {@link frameProblem}'s to say. */
    enough(canvas: Pick<PictureCanvas, 'w' | 'h'>, box: NonNullable<PictureFrame['box']>): boolean;
    /** Why the crop in `docs` is not taken, coming from `before`; `undefined`: it is. The only place that is decided; the shape of it is `doc.problemOf`'s. */
    frameProblem(docs: PictureDocs, before: PictureDocs): string | undefined;
    /** Four corners pulled straight: how large that part comes out, and nine numbers from the picture to it and back. */
    flatOf(canvas: Pick<PictureCanvas, 'w' | 'h'>, quad: NonNullable<NonNullable<PictureFrame['box']>['quad']>): { w: number; h: number; map: number[]; back: number[] };
    /** A box as it is kept: one with only its four corners is all of the part pulled straight. Always spelled here, so that the same box is the same to the letter. */
    spelled(canvas: Pick<PictureCanvas, 'w' | 'h'>, box: Partial<NonNullable<PictureFrame['box']>>): Partial<NonNullable<PictureFrame['box']>>;
    /** How much of a box has no photo in it, 0 to 1; less than one pixel along its longer side counts as 0. */
    bareOf(canvas: Pick<PictureCanvas, 'w' | 'h'>, box: NonNullable<PictureFrame['box']>): number;
    /** The box made smaller about its own middle, as wide to tall as it was, until it is all photo; `null` when it cannot be. As it is when it already was. */
    insideOf(canvas: Pick<PictureCanvas, 'w' | 'h'>, box: NonNullable<PictureFrame['box']>): NonNullable<PictureFrame['box']> | null;
    /** The box of a crop (none: the whole picture) turned to `tilt`. One that was all photo stays so; one that reached outside, or with borders added, only turns. Always from the box the drag began with. */
    tilted(canvas: Pick<PictureCanvas, 'w' | 'h'>, frame: Pick<PictureFrame, 'box' | 'pad'> | undefined, tilt: number): NonNullable<PictureFrame['box']> | null;
  };
  /** What shadows and highlights look at (`base.mjs`): all that is under a layer, eight times smaller, never cropped. */
  base: {
    BASE_N: number;
    /** The layers whose base has to be there to draw those `only` takes (all, left out), bottom first; those under them that they are made with included. */
    needing(docs: PictureDocs, only?: (layer: PictureLayer & { id: string }) => boolean): (PictureLayer & { id: string })[];
    /**
     * `pieceOf`: at {@link BASE_N}, of the picture not cropped, and only the very ones: `null` for what has not come, never a stand-in. The original may come in slices.
     * `maskOf`: as `scene` has it.
     * A layer with something under it that has not come is not in the answer, nor is any above it. `was`: the last answer; what is still right is taken over from it.
     */
    basesOf(docs: PictureDocs, how: { pieceOf(layer: PictureLayer & { id: string }): PixelBlock | PixelBlock[] | null; maskOf?(layer: PictureLayer & { id: string }): PictureMask | null; only?(layer: PictureLayer & { id: string }): boolean; was?: ReadonlyMap<string, PictureBase> }): Map<string, PictureBase>;
  };
  /** A document in the parts it is undone by (`items.mjs`), the way the plugin has them. */
  items: {
    /** A colour (`adjust.greens`) is one part, all three numbers; `''`: whether it is there at all. */
    itemsOf(path: string, data: unknown): Map<string, unknown>;
    /** Another copy with one part changed; `undefined` takes it away. Never `null`: that would be kept as it is. */
    putItem<T>(path: string, data: T, item: string, value: unknown): T;
  };
  /** An area kept as pixels (`area.mjs`). Cells are `cell × cell` pixels of the original, counted from its corner; a {@link PictureRoom} counts cells. */
  area: {
    /** How large a cell is: by how large the photo is, whatever is kept of it. Settled when the area first becomes pixels, the same ever after (`box[2] / of[0]`). */
    cellOf(w: number, h: number): number;
    /** As far as an area can go: round `points` of the original, whole cells. `about`: the middle of the area, for when a side would have over 4896. */
    roomOf(points: readonly (readonly [number, number])[], cell: number, about?: readonly [number, number]): PictureRoom;
    /** With what the area already took up; `room` whole, a side never over 4896. */
    roomWith(room: PictureRoom, box: PictureRoom | null): PictureRoom;
    /** A point less than a cell from the edge of the photo that shows (`shown`, a convex ring), two cells further out. `cell`: how large one is where the points are. */
    pushedOut(point: readonly [number, number], shown: readonly (readonly [number, number])[], cell: number): [number, number];
    /** What is kept: `taken`, what has anything in it, and two empty cells round it, none beyond `room`. */
    boxIn(room: PictureRoom, taken: PictureRoom): PictureRoom;
    /** Nine numbers: from the cells of a canvas to those of a mask. `by`: how far the one layer it goes with is moved on the plane, instead of `back`; `aim`: `followed`'s `map`. */
    gridMap(how: { back?: readonly number[]; across?: number; down?: number; by?: readonly [number, number] | null; aim?: readonly number[] | null; box: readonly number[]; of: readonly [number, number] }): number[];
    /** A mask and its halves, made when first asked for. */
    mipsOf(mask: PictureMask): PictureMips;
    /** `ring`: the corners of the box on the canvas. */
    pixelSource(mips: PictureMips, map: readonly number[], ring: readonly (readonly [number, number])[]): PicturePixelSource;
    pixelBounds(source: PicturePixelSource, feather: number, invert: boolean, w: number, h: number): { at: [number, number]; w: number; h: number };
    /** An area of points turned inside out: `one` as `core.polygon` gives it, within `[left, top, right, bottom]`. */
    reversed(one: { at: [number, number]; w: number; h: number; px: Uint8Array }, part: readonly [number, number, number, number]): { at: [number, number]; w: number; h: number; px: Uint8Array };
    /** What of a `w × h` canvas is in the area, a byte each; `part`: only this `[left, top, right, bottom]` of it. The same whatever it is cut into. */
    pixels(source: PicturePixelSource, feather: number, invert: boolean, w: number, h: number, part?: readonly [number, number, number, number]): { at: [number, number]; w: number; h: number; px: Uint8Array };
  };
  /** The photo as it is kept (`warp.mjs`), the way the plugin takes it. */
  warp: {
    /** All of what is kept comes out `W × H`; `part`: only this `[x, y, w, h]` of it. `photo` may be a smaller one of the whole original; of `frame` only `box` and `pose` count. */
    photoOn(canvas: Pick<PictureCanvas, 'w' | 'h'>, frame: PictureFrame | undefined, photo: SmallPicture, size: readonly [W: number, H: number], part?: readonly [x: number, y: number, w: number, h: number]): SmallPicture;
  };
}

/**
 * Something too large to come with the plugin, fetched when a person asks for it. `got` of `size` bytes are here; `got` may go down (an address that starts over).
 * `files`: what it is made of; `url`: where a person can fetch one themselves. `why`: of `failed`, in words for the person.
 */
export interface ModelState {
  name: string;
  title: string;
  state: 'absent' | 'loading' | 'ready' | 'failed';
  got: number;
  size: number;
  files: { name: string; size: number; done: boolean; url: string }[];
  why?: { code: string; message: string };
}
export interface ModelDownload {
  /** `null`: not heard yet, which is not `absent`. */
  now(): ModelState | null;
  /** Starts, or goes on from the part that is here. What comes of it is heard by {@link onChange}; rejects with why it could not be asked. */
  start(): Promise<void>;
  /** For every page. What has come so far stays. */
  stop(): Promise<void>;
  /** Hands over one of `files` a person fetched themselves. Rejects with `code` `invalid` or `too_large` when it is none of them. */
  file(blob: Blob): Promise<{ accepted: string }>;
  onChange(listener: () => void): () => void;
}

export interface LayersCapability {
  /** Whether the picture has been read. */
  ready(): boolean;
  /** Every document, this page's own steps on their way included; the same object while nothing changed. */
  docs(): PictureDocs;
  version(): number | null;
  /** Why it can only be looked at. `saveAs`: a copy that can be changed can be made. */
  readOnly(): { message: string; saveAs: boolean } | null;
  /** What undo and redo would take on next, in words; `null`: nothing. */
  steps(): { undo: { id?: string; say: string } | null; redo: { id?: string; say: string } | null };
  /** Shows at once, in the order asked; `null` when it was not done ({@link onChange} has said why). */
  act(action: LayerAction): Promise<LayerReceipt | null>;
  /**
   * What the person has in hand and has not finished, read whenever the host keeps a copy against the page going away:
   * `steps`, what it would be if they stopped now; `coming`, the names of pictures still on their way up.
   * Answers a function to call whenever that changed.
   */
  inHand(look: () => { steps: readonly LayerAction[]; coming: readonly string[] }): () => void;
  made(ask: MadeAsk, options?: { signal?: AbortSignal }): Promise<MadeAnswer>;
  /** The bytes of a block {@link made} named. */
  bytes(key: string, options?: { signal?: AbortSignal }): Promise<Uint8Array>;
  /** Everything done here has gone in and come round. */
  caughtUp(): boolean;
  /** Resolves `true` once {@link caughtUp}, `false` when it cannot come to that (only to be looked at, closed) or takes too long. */
  settled(): Promise<boolean>;
  saveAs(): Promise<{ path: string; w: number; h: number }>;
  /** Hands over a picture's bytes; `key` goes into a layer's `px`. `as: 'mask'`: into an area's; what is not an 8-bit grey PNG of at most 4896 cells a side is refused and not kept. */
  upload(blob: Blob, options?: { as?: 'mask' }): Promise<{ key: string; size: number }>;
  /** A file of the typeface words are drawn with: `index.css`, `files/<name>.woff2`. */
  font(path: string): Promise<Uint8Array>;
  /** `said`: words for the person (a step was refused). `agent`: the paths an agent just changed. */
  onChange(listener: (event: { said?: string; agent?: string[] }) => void): () => void;
  /** What telling the thing under a click needs. */
  pick: ModelDownload;
  /** Names this page: whatever is asked for under a `slot` starts with it. */
  page: string;
  /** What a panel says about a picture (the text's {@link TextProposals.words}, where they apply). */
  words: Record<string, string>;
  code: LayersCode;
}

/** The running picture a parameter file drives (docs/module-api.md, section 16). */
export interface LiveState {
  listening: boolean;
  problem: { code: string; message: string } | null;
  current: number | null;
  elsewhere: boolean;
  pending: number[];
  allowed: number[];
  pages: number;
  /** Somebody is trying values out on the picture; `tryingBy` says which view ({@link LiveCapability.view}). */
  trying: boolean;
  tryingBy: string | null;
  /** The view whose person is about to point at something in the picture. */
  pickingBy: string | null;
  /** The pages connected now, in the order they came. */
  screens: LiveScreen[];
  /** Parameters no page knows; empty while no page can say. */
  unread: string[];
}

/** What one page showing the picture says about itself. */
export interface LiveScreen {
  /** Values were sent and it has not used them for a while. */
  late: boolean;
  /** What went wrong using them. */
  failed: string | null;
  parts: LivePart[];
}

/** A thing in the picture its page has named, with the parameters it says decide it. */
export interface LivePart {
  name: string;
  keys: string[];
}

/** What goes along when a panel moves between the page and its floating window: which one, the values the person moved and is trying (`null`: at rest; a control not in it sits where the document has it), and what can be undone. */
export interface CarriedPanel {
  proposal: string | null;
  inputs: ProposalInputs | null;
  steps?: ParamsStep[];
}

export interface LiveCapability {
  /** `null` until the host has said. */
  state(): LiveState | null;
  onChange(listener: () => void): () => void;
  /** Only ever on the person's own tap. */
  allow(port: number): Promise<void>;
  deny(port: number): Promise<void>;
  /** Loads the picture again; resolves how many pages were told. */
  reload(): Promise<number>;
  /** This view, as {@link LiveState.tryingBy} and `pickingBy` name it. */
  view: string;
  /** Asks the person to tap a thing in the picture; the state's `pickingBy` is this view until they do. */
  pick(): Promise<void>;
  unpick(): Promise<void>;
  /** What was tapped, topmost first; empty when nothing there was named. */
  onPicked(listener: (parts: LivePart[]) => void): () => void;
  /** Opens the panel as a window of its own over everything; rejects when the client cannot. Left out where there is none. */
  float?(carried: CarriedPanel): Promise<void>;
  /** The window this page opened: put away (`keep`), to be shown here again (`panel`), or its comment asked for (`thread`). */
  onHome?(listener: (message: CarriedPanel & { act: 'keep' | 'panel' | 'thread' }) => void): () => void;
}

/** What a page needs besides {@link ProposalsCapability} to run a proposal's panel on a text. Texts carry their own line breaks. */
export interface TextProposals {
  /** What an adoption changed, from the text it stood on to the text with it written (`earlier`: the one it stood on). */
  adoptionOf<A extends { version: number; inputs: ProposalInputs }>(own: A, before: string, after: string, earlier?: { before: string; after: string }): A & { before: string; after: string };
  /** Whether every place the adoption changed is still as it left it in `text`. */
  stands(adoption: { before: string; after: string }, text: string): boolean;
  /** `text` with those places put back to before it. */
  startOf(adoption: { before: string; after: string }, text: string): string;
  /** How to draw `after` over `before`. */
  effect(before: string, after: string): ProposalEffectView;
  /** What the panel says. */
  words: { recomputed: string; stale: string; unread: string; unsaved: string; lagging: string; typed: string; unsure: string; landed: string; lost: string; lostAtRest: string };
}

/** Where the places an effect changed are, in the effect's text. */
export interface EffectMarks {
  added: ReadonlyArray<readonly [number, number]>;
  /** Lines gave way to fewer others just above the line at this position (at the text's length: below the last line). */
  gaps: readonly number[];
  /** Coda Artifacts: text was taken out of a line here and nothing put in its place. */
  cuts: readonly number[];
  /** Coda Artifacts: whole lines taken out with nothing put in their place, above the line at `at`: how many, and the words of the first. */
  gone: ReadonlyArray<{ at: number; lines: number; title: string }>;
  /** Removed text to draw struck through: `block` on lines of its own, else within a line. */
  struck: ReadonlyArray<{ at: number; text: string; block: boolean }>;
  /** The changed line ranges, from the text now (`as`, `ae`) to the effect (`bs`, `be`). */
  hunks: ReadonlyArray<{ as: number; ae: number; bs: number; be: number }>;
}

export interface ProposalEffectView {
  /** The text the effect would leave, with `\n` line breaks. */
  text: string;
  marks(deleted: 'gap' | 'struck'): EffectMarks;
}

/* -------------------------------------------------------------------------- */
/* history: versions of the artifact                                          */
/* -------------------------------------------------------------------------- */

/** Who made a version: a person on the page, the agent (any change on disk), or the system (the first version). */
export interface HistoryAuthor {
  kind: 'person' | 'agent' | 'system';
  id: string;
  name: string;
}

/** One path a version changed. Paths are `project/…` files or `db/<collection>/<doc>` documents. */
export interface HistoryFileChange {
  path: string;
  op: 'added' | 'edited' | 'deleted';
}

/**
 * One version: an author's burst of changes (it ends after a 30 s pause or
 * 5 min), or a restore.
 */
export interface HistoryVersion {
  /** Numbers the versions from 1, never reused. */
  n: number;
  /** First and last change in it (ISO 8601). */
  first: string;
  at: string;
  author: HistoryAuthor;
  /** What it changed, sorted by path. */
  files: HistoryFileChange[];
  /** A restore: the version it brought back. */
  restoredFrom?: number;
  /** The newest version: what the files hold now. */
  current?: true;
  /** Changes made moments before by someone else that this version undid, at least in part. */
  overwrote?: { path: string; n: number; author: HistoryAuthor }[];
  /** What someone who can edit wrote about this version (never empty). A version with a note takes no later changes. */
  note?: string;
}

/**
 * A notice to the viewer: someone else's version `n` undid part of their
 * change to `path` (version `lost.n`). Bring it back with
 * `restore(lost.n, [path])`; it goes away by itself then.
 */
export interface HistoryNotice {
  id: string;
  at: string;
  path: string;
  n: number;
  author: HistoryAuthor;
  lost: { n: number; author: HistoryAuthor; deleted?: true };
}

/** What {@link HistoryCapability.list} answers. */
export interface HistoryListing {
  /** Coda Artifacts: head from the same snapshot as versions. */
  current?: number;
  /** Newest first. */
  versions: HistoryVersion[];
  /** The viewer's notices, newest first. */
  notices: HistoryNotice[];
  /** The viewer may restore (owner or editor). */
  canRestore: boolean;
}

/**
 * One path before and after a version, for a diff. `null`: the file did
 * not exist on that side. Contents are left out (`null`) when `binary` or
 * `tooLarge`.
 */
export interface HistoryFileDiff {
  path: string;
  n: number;
  op: HistoryFileChange['op'];
  before: string | null;
  after: string | null;
  binary?: true;
  tooLarge?: true;
}

/** What {@link HistoryCapability.restore} answers. */
export interface HistoryRestoreResult {
  /** The version the restore made (`null`: everything already matched). */
  version: number | null;
  /** The paths it wrote or deleted. */
  changed: string[];
  /** Coda Artifacts: ids of locked elements the restore left alone; absent when none were skipped. */
  skippedLocked?: string[];
}

/** The history changed: `n` is the newest version (it may be one that grew). */
export interface HistoryChangeEvent {
  n: number | null;
}

/**
 * The `history` capability: the artifact's versions, read-only previews of
 * them, and restores. A restore writes through the host's normal write path
 * (every open page hears of it) and is a version of its own.
 */
export interface HistoryCapability {
  /** Every kept version (newest first) and the viewer's notices. */
  list(options?: { scope?: 'all' | 'session' }): Promise<HistoryListing>;
  /** Every path as it was right after version `n`, with its hash and size. */
  files(n: number): Promise<FileListing>;
  /** A text file (or a document's JSON) as it was right after version `n`; rejects `not_found`. */
  read(n: number, path: string): Promise<string>;
  /** The same as bytes. */
  readBytes(n: number, path: string): Promise<Uint8Array>;
  /** One path right before and right after version `n` (a path version `n` changed). */
  diff(n: number, path: string): Promise<HistoryFileDiff>;
  /**
   * Brings version `n` back: every path (default) or only `paths`. Rejects
   * `not_writer` for readers, `not_found` for a version no longer kept.
   */
  restore(n: number, paths?: string[], current?: number): Promise<HistoryRestoreResult>;
  /**
   * Coda Artifacts: the versions after `n` from everyone (the list's scope does not narrow it), newest first, so a
   * preview can say who made the changes a restore of `n` would undo.
   */
  versionsAfter?(n: number): Promise<HistoryVersion[]>;
  /** Dismisses one of the viewer's notices. */
  dismissNotice(id: string): Promise<void>;
  /**
   * Sets the note on version `n` (`""` removes it; since 1.6.0). Rejects
   * `not_writer` for readers, `not_found` for a version no longer kept.
   */
  note(n: number, text: string): Promise<void>;
  /** Subscribes to new versions. Returns an unsubscribe function. */
  onChange(listener: (event: HistoryChangeEvent) => void): () => void;
  /**
   * (Coda Artifacts) Which versions {@link HistoryCapability.list} returns:
   * `session` (the viewer's conversation only) or `all`. Optional: a host
   * without it always lists every version and the panel shows no switch.
   */
  scope?(): HistoryScope;
  /** (Coda Artifacts) Switches {@link HistoryCapability.scope}; the host then notifies `onChange`. */
  setScope?(scope: HistoryScope): void;
}

/** (Coda Artifacts) What {@link HistoryCapability.list} covers. */
export type HistoryScope = 'session' | 'all';

/* -------------------------------------------------------------------------- */
/* doc: a doc of tabs whose blocks and characters carry ids                   */
/* -------------------------------------------------------------------------- */

/** What {@link DocCapability.exportFile} asks for. */
export interface DocExportQuery {
  format: DocExportFormat;
  /** One tab (default: every tab). */
  tab?: string;
  paper?: DocPaper;
}

/** An exported file. */
export interface DocExportedFile {
  name: string;
  mime: string;
  bytes: Uint8Array;
  /** What the file could not carry over. */
  notes: { code: string; message: string; count?: number }[];
}

/**
 * The `doc` capability, granted to types whose manifest declares `store: "doc"`. A page takes a writing session,
 * reads tabs and sends its edits as ops on the revision it holds; every write anyone else makes arrives as a frame.
 * A write is refused in the answer (`verdict: "deny"`), not by a rejection.
 */
export interface DocCapability {
  /** This page's writing session (`sess` is `null` for a reader) and the doc. */
  session(): Promise<DocSessionResponse>;
  /** A tab as the host holds it. */
  read(tab: string): Promise<DocTabResponse>;
  /** One member or a batch, on the session's behalf; `opId` makes it safe to send again. */
  call(request: DocCallRequest): Promise<DocCallAnswer>;
  /** A tab's kept versions, newest first. */
  history(tab: string): Promise<DocHistoryResponse>;
  /** A tab as it stood at a kept rev. */
  version(tab: string, rev: number): Promise<DocVersionResponse>;
  /** Brings a tab back as it was at `rev`, as a new write. */
  restore(request: DocRestoreRequest): Promise<DocRestoreResponse>;
  /** A .md, .docx or .pdf file as a new tab (`tabName`: its name). */
  importFile(name: string, bytes: Uint8Array, tabName?: string): Promise<DocImportResponse>;
  /** The doc, or one tab, as a file. */
  exportFile(query: DocExportQuery): Promise<DocExportedFile>;
  /** Subscribes to every write, tab and list change. Returns an unsubscribe function. */
  onFrame(listener: (frame: DocFrame) => void): () => void;
}

/* -------------------------------------------------------------------------- */
/* mcp: tools of the connectors (MCP servers) the owner set up                */
/* -------------------------------------------------------------------------- */

/**
 * Codes a connector call rejects with (on an {@link ArtifactError}, whose
 * `retryable` says when asking again later may work):
 *
 * - `server_not_connected`: no connector by that name, or it could not be
 *   started or reached;
 * - `needs_reauth`: the connector refused its credentials (HTTP 401/403);
 * - `not_granted`: this viewer may not use connectors (only the owner may);
 * - `rate_limited`: the connector is busy (HTTP 429);
 * - `upstream_error`: the connector answered with a protocol error, failed,
 *   or did not answer in time;
 * - `tool_error`, `consent_required`, `selection_required`, `not_in_manifest`,
 *   `not_declared`, `capability_disabled`, `capability_removed`,
 *   `server_unavailable`, `response_too_large`: reserved for hosts that
 *   mediate connectors further; pages handle them.
 *
 * A tool that ran and failed is not an error: it resolves with `isError`.
 */
export type McpErrorCode =
  | 'server_not_connected'
  | 'needs_reauth'
  | 'not_granted'
  | 'not_declared'
  | 'not_in_manifest'
  | 'consent_required'
  | 'selection_required'
  | 'rate_limited'
  | 'upstream_error'
  | 'tool_error'
  | 'capability_disabled'
  | 'capability_removed'
  | 'server_unavailable'
  | 'response_too_large';

/** Every {@link McpErrorCode}. */
export const MCP_ERROR_CODES: readonly McpErrorCode[] = [
  'server_not_connected',
  'needs_reauth',
  'not_granted',
  'not_declared',
  'not_in_manifest',
  'consent_required',
  'selection_required',
  'rate_limited',
  'upstream_error',
  'tool_error',
  'capability_disabled',
  'capability_removed',
  'server_unavailable',
  'response_too_large',
];

/** One content item of a tool result (MCP `CallToolResult.content`). */
export type McpContent =
  | { type: 'text'; text: string; annotations?: JsonRecord; _meta?: JsonRecord }
  | { type: 'image'; data: string; mimeType: string; annotations?: JsonRecord; _meta?: JsonRecord }
  | { type: 'audio'; data: string; mimeType: string; annotations?: JsonRecord; _meta?: JsonRecord }
  | {
      type: 'resource';
      resource: { uri: string; mimeType?: string; text?: string; blob?: string; _meta?: JsonRecord };
      annotations?: JsonRecord;
      _meta?: JsonRecord;
    }
  | { type: 'resource_link'; uri: string; name: string; title?: string; description?: string; mimeType?: string; annotations?: JsonRecord; _meta?: JsonRecord };

/** What a tool answered: the MCP `CallToolResult`, as the connector sent it. */
export interface McpToolResult {
  content: McpContent[];
  structuredContent?: JsonRecord;
  /** The tool ran and failed; `content` says why. */
  isError?: boolean;
  _meta?: JsonRecord;
}

/** One tool of a connector (MCP `Tool`, the fields pages use). */
export interface McpToolInfo {
  name: string;
  title?: string;
  description?: string;
  /** JSON Schema of the tool's arguments. */
  inputSchema?: JsonRecord;
}

/**
 * Where a connector stands: `connected` (it answered, `tools` lists its
 * tools), `needs_auth` (it refused its credentials), `error` (it could not
 * be started or reached), `disconnected` (turned off in the configuration).
 */
export type McpAuthStatus = 'connected' | 'needs_auth' | 'error' | 'disconnected';

/** One connector, as {@link McpCapability.listTools} lists it. */
export interface McpServerEntry {
  /** Its name in the configuration, what {@link McpCapability.callTool} takes. */
  server: string;
  kind: 'connector';
  authStatus: McpAuthStatus;
  /** Present when `connected`. */
  tools?: McpToolInfo[];
  /** Why it is not connected. */
  error?: string;
}

/** Options of {@link McpCapability.callTool}. */
export interface McpCallOptions {
  /** Cancels the call (it rejects with the signal's reason). */
  signal?: AbortSignal;
  /** Milliseconds before the call fails with a retryable `upstream_error`. Default 120 000, at most 600 000. */
  timeoutMs?: number;
}

/** Default and largest {@link McpCallOptions.timeoutMs}. */
export const MCP_CALL_TIMEOUT = { defaultMs: 120_000, maxMs: 600_000 } as const;

/**
 * The `mcp` capability: calls tools of the connectors (MCP servers) the
 * owner configured on their computer. Only the owner gets it.
 */
export interface McpCapability {
  /** Calls `tool` of connector `server`; rejects with an {@link McpErrorCode} (see there). */
  callTool(server: string, tool: string, args: Record<string, unknown>, options?: McpCallOptions): Promise<McpToolResult>;
  /** Every connector (or only `server`) and, for those connected, their tools. */
  listTools(server?: string): Promise<{ servers: McpServerEntry[] }>;
}

/* -------------------------------------------------------------------------- */
/* sheet: a workbook kept as an edit log                                       */
/* -------------------------------------------------------------------------- */

/**
 * The `sheet` capability, granted to types whose manifest declares
 * `store: "workbook"`. The page runs its own workbook engine and keeps it in
 * step with the server's edit log: it loads the log with `read`, hears every
 * later edit with `onFrame`, and saves its own with `send`.
 */
export interface SheetCapability {
  read<K extends SheetReadRequest['kind']>(request: Extract<SheetReadRequest, { kind: K }>): Promise<SheetReadAnswers[K] | SheetReadRefusal>;
  send(request: SheetSendRequest): Promise<SheetSendResponse>;
  widget(request: WidgetRequest): Promise<WidgetResponse>;
  /** Keeps a file for the agent to bring in (Import from Excel) and asks it to. */
  importFile(file: Blob, name: string): Promise<ImportFileResponse>;
  /** Subscribes to the stream's frames: a snapshot first on every (re)connect, then edits, clocks and widgets. */
  onFrame(listener: (frame: SheetFrame) => void): () => void;
  /**
   * Subscribes to the walkthroughs the agent sends the person. Only one page of the owner's hears each, the one
   * they used last; guests hear none. A walkthrough sent while no listener is attached is not kept here.
   */
  onWalkthrough(listener: (walkthrough: SheetWalkthrough) => void): () => void;
}

/* -------------------------------------------------------------------------- */
/* Coda Artifacts: a 3D model (`.glb`), looked at, pointed at and changed     */
/* -------------------------------------------------------------------------- */

/** What a person or the assistant changed on a part: `move` along the model's axes, `rotate` in degrees (Ry·Rx·Rz), `paint` by the part's k-th material. */
export interface ModelEdits { move?: [number, number, number]; rotate?: [number, number, number]; scale?: number; paint?: Record<string, { color?: string; rough?: number; metal?: number; plain?: boolean }> }
/** One material a part is made of; `pic` says there is a pattern picture or vertex colours, `fixed` why its colour cannot be changed, `keep` that the pattern cannot be removed. */
export interface ModelLook { color: string; rough: number; metal: number; pic?: string | true; fixed?: 'old' | 'variants' | 'driven'; keep?: boolean }
export interface PartData extends ModelEdits { name: string; up: number | null; at: number; nodes: number[]; box: { center: [number, number, number]; size: [number, number, number] }; tris: number; bone: boolean; count: number; lacks: string[]; looks?: ModelLook[]; skinned?: boolean; carrier?: number | null; shared?: number }
/** One animation: how it moves (`curves`) and what it moves (`moves` the parts, `rest` everything else); absent when not known. */
export interface ModelClip { name: string; long: number; curves?: string; moves?: number[][]; rest?: string[] }
export interface ModelData extends ModelEdits { looks?: ModelLook[]; skinned?: boolean; shared?: number; src: string; form?: string; by: string; name: string; clips: ModelClip[]; tris: number; lacks: string[]; parts: number; over?: boolean; moreClips?: number }
/** Document path → data: one `model`, and one `parts/<node number>` for each part. */
export type ModelTable = ReadonlyMap<string, PartData | ModelData>;
/** Where the model is looked at from; `dist` and `target` are in the model's coordinates. */
export interface ModelTurn { yaw: number; pitch: number; dist: number; target: [number, number, number] }
export interface ModelInsets { top: number; right: number; bottom: number; left: number }

/** What a comment or a selection says about the model; the fields the editor itself writes are its own. */
export interface ModelPlace { part: string; src?: string; point?: number[]; clip?: string; time?: number; hidden?: string[]; solo?: string[]; sure?: 'likely' | 'guess' }
/** What is hidden (`hidden`, only the topmost parts) and what is the only thing looked at (`solo`); both empty shows everything. */
export interface ModelShown { hidden: readonly string[]; solo: readonly string[] }
/** Which of the parts of `before` are which in `after`; `to: null` when that cannot be told. `into`: no longer a part of its own, `to` is the one it now belongs to. */
export type ModelMatch = ReadonlyMap<string, { to: string | null; sure?: boolean; into?: boolean }>;

/** The plugin's own `lib/three-d/` files and how it follows a comment's place, as they are: the plugin reads and draws the file with the same ones. */
export interface ModelCode {
  glb: { readGlb(bytes: Uint8Array): { json: unknown; bin: unknown } | { problem: string } };
  parts: {
    tableOf(json: unknown, about: { src: string; bin?: unknown }): ModelTable;
    partOfNode(table: ModelTable, node: number): string | null;
    labelsOf(table: ModelTable): Map<string, { label: string; path: string }>;
    matchParts(before: ModelTable, after: ModelTable): ModelMatch;
  };
  /** Changing parts (`edit.mjs`). A table holds what was recognised in the original and the edits; whoever shows it goes through `nowOf`. */
  edit: {
    factsOf(json: unknown, about: { src: string; form?: string; bin?: unknown; hash?: (bytes: Uint8Array) => string }): ModelTable;
    nowOf(table: ModelTable): ModelTable;
    /** A part item by item, as undo and {@link ModelAction} name them; `''` is what was recognised. */
    itemsOf(data: PartData | ModelData): Map<string, unknown>;
    /** One item written, the others as they are; `undefined` puts it back. Not tidied. */
    setItem<D extends PartData | ModelData>(data: D, item: string, value: unknown): D;
    /** The same, tidied; `''` swaps what was recognised and keeps the edits. */
    putItem<D extends PartData | ModelData>(data: D, item: string, value: unknown): D;
    /** What a panel divides a part into: the items a person can change, without what was recognised. */
    dialItems: { itemsOf(path: string, data: unknown): Map<string, unknown>; putItem(path: string, data: unknown, item: string, value: unknown): unknown; onto(path: string, item: string, step: { from: unknown; to: unknown; now: unknown }): unknown };
    /** What is wrong with a document's edits, in words. */
    checkEdits(path: string, data: unknown): string | undefined;
    /** Where the centre of these parts is, each standing where `since` puts it (none: where the table says). */
    middleOf(table: ModelTable, parts: readonly string[], since?: (part: string) => readonly number[] | null): number[];
    /** The parts in the original's description, by document path; {@link slotsOf} gives the materials of one in the order `paint` counts them (-1: none written). */
    unitsIn(json: unknown): Map<string, { unit: unknown }>;
    slotsOf(unit: unknown): number[];
    /** The original's description with the edits put back; throws with `why` and `path` on what cannot be written. */
    put(json: unknown, table: ModelTable): unknown;
    /** The matrix to put around node `at` (`null`: around the whole scene); `null` when the part was not moved. */
    placeIn(json: unknown, table: ModelTable, part: string): { at: number | null; matrix: number[] } | null;
    /** One part's edits as a matrix in the model's coordinates; `center`: of its box in the original. `null`: not moved. */
    shiftOf(edits: ModelEdits, center: readonly number[]): number[] | null;
    /**
     * What a move, turn or scale made on screen is recorded as, per part; parts that cannot move alone are left out.
     * `pivot`: the point a turn or scale goes around, where the parts' centre is on screen; without it those two throw. `inside`: the turn is about the axes of what each part hangs in, not the model's.
     */
    dragged(table: ModelTable, parts: readonly string[], drag: { move?: number[]; rotate?: number[]; scale?: number; pivot?: readonly number[]; inside?: boolean; above?: Record<string, number[]> }): Record<string, ModelEdits>;
    /** Numbers rounded to what the file can hold, and without what equals the original. `size` ({@link sizeOf} of `model`) sets the step of `move`; without it `move` is not rounded. */
    tidy<D extends PartData | ModelData>(data: D, size?: number): D;
    /** The model's diagonal. */
    sizeOf(model: ModelData): number;
    /** Why this material cannot be recoloured, in words; `null` when it can. */
    fixedOf(look: ModelLook | undefined): string | null;
  };
  /** The outermost points of a part, fed mesh by mesh as the original stands (`extent.mjs`). */
  extent: { outliner(): { add(position: ArrayLike<number>, indices?: ArrayLike<number> | null, to?: readonly number[] | null): void; points(): number[] | null } };
  /** Why what a panel works out for a part is not taken (`panel.mjs`), as the plugin says it when it is adopted: new or gone parts, anything but the edits. `null`: no such part. */
  panel: { panelRefused(path: string, before: unknown, after: unknown): string | undefined };
  /** The assistant's ready words (`useful.mjs`): which kind of thing these parts are, and whether a word does anything to them as they are. `documents`: the table with the person's edits. */
  ask: { kindOf(parts: readonly string[]): string; useful(word: string, parts: readonly string[], documents: ModelTable): boolean };
  /** Hiding and looking only at some parts (`shown.mjs`), the same rules the picture drawn for the assistant follows. */
  shown: {
    ALL: ModelShown;
    /** How many parts the two lists can hold together. */
    MOST: number;
    /** Reads `hidden` and `solo` off a place or a stored view; numbers said of another file (`src`) count for nothing. */
    readShown(from: { src?: string; hidden?: readonly string[]; solo?: readonly string[] } | null | undefined, table: ModelTable): ModelShown;
    writeShown(shown: ModelShown): { hidden?: string[]; solo?: string[] };
    seenIn(table: ModelTable, shown: ModelShown): (part: string) => boolean;
    stateOf(table: ModelTable, shown: ModelShown, part: string): 'on' | 'off' | 'some';
    /** Whether a place is in view. With a point: the mesh it lands on, of the part `on`. Without: anything of the part, all the way down. */
    showsIn(table: ModelTable, shown: ModelShown): (place: { part: string; point?: readonly number[] }, on?: string) => boolean;
    /** `null` when it would not fit in {@link MOST}: nothing is hidden then. */
    hide(table: ModelTable, shown: ModelShown, parts: readonly string[]): ModelShown | null;
    /** The parts and everything under them; `'model'` (meshes of no part) shows only once nothing is looked at alone. */
    show(table: ModelTable, shown: ModelShown, parts: readonly string[]): ModelShown;
    only(parts: readonly string[]): ModelShown | null;
    /** Guessed matches carry over too. `lost`: how many were let back in view because no part matched them, or they were merged into another one. */
    carryShown(shown: ModelShown, found: ModelMatch, table: ModelTable): { shown: ModelShown; lost: number };
    /** What to have hidden when looking at a place; `now` serves a place that did not record a view. */
    shownAt(table: ModelTable, location: ModelPlace & { turn?: unknown }, now: ModelShown, on?: string): ModelShown;
  };
  /** Two versions' tables against each other (`compare.mjs`), as the assistant's compare says it. */
  compare(before: ModelTable, after: ModelTable): {
    added: { part: string; name?: string }[];
    unsure: { part: string; name?: string }[];
    /** `moved`: it stands elsewhere on what it belongs to; `by`: how far its centre went. One that only moved has no `fields`. */
    changed: { part: string; to?: string; name?: string; fields?: string[]; moved?: true; by?: number[]; times?: number; turned?: number; guessed?: boolean }[];
    model?: string[];
    clips?: { clip?: string; was?: string; fields?: string[]; added?: boolean; unsure?: boolean }[];
    original?: string;
    /** The two versions were recognized by different rules: these facets were not compared, `note` says so. Never "unchanged". */
    unchecked?: ('finish' | 'box' | 'moved')[];
    note?: string;
  };
  /** One step of a place across a replaced file (`formats/three-d-places.mjs`): the same call the plugin makes for stored comments. */
  places: {
    follow<P extends ModelPlace>(location: P, change: { path: 'model'; before: ModelData; after: ModelData; documents: { before: ModelTable; after: ModelTable } }): { location: P };
  };
  /** What a file takes once opened (`size.mjs`), and the page's limits. */
  size: {
    PAGE_MOST: { phone: { bytes: number; side: number; decoded: number; vertices: number }; desktop: { decoded: number; vertices: number } };
    unpackedSize(json: unknown, bin: unknown): { vertices: number; bytes: number };
    overPage(size: { vertices: number; bytes: number }, device: 'phone' | 'desktop'): boolean;
  };
  view: {
    FOV: number;
    LIGHT: { dir: readonly number[]; color: readonly number[]; sky: readonly number[]; ground: readonly number[] };
    OPEN: { yaw: number; pitch: number };
    /** Points left free at the sides when everything is fitted in. */
    MARGIN: number;
    /** How far to look for something in the way of a point `far` from the eye; `big` is the model's radius. */
    reach(far: number, big: number): number;
    VIEWS: readonly { words: readonly string[]; yaw: number; pitch: number }[];
    directionOf(yaw: number, pitch: number): number[];
    /** The centre and radius of the box around these runs of x y z. */
    extent(arrays: readonly ArrayLike<number>[]): { center: number[]; radius: number };
    /** What to aim at and how far off to stand so that all the points are in a `w`×`h` picture with `insets` left free, seen from `yaw`, `pitch`. */
    fit(arrays: readonly ArrayLike<number>[], how: { yaw: number; pitch: number; w: number; h: number; insets: ModelInsets; big: number }): ModelTurn;
    /** Close on one part: a step back from where it just fits. */
    closer(turn: ModelTurn, big: number): ModelTurn;
    /** Where the near and far planes cut. */
    planes(dist: number, big: number): [near: number, far: number];
    clipKey(clips: ModelData['clips'], index: number): string;
    clipIndex(clips: ModelData['clips'], key: string): number;
    /** What the animation called `key` before the file was replaced is called now; '' when it cannot be told. `match`: `matchParts` of the two tables, if already at hand. */
    clipNow(before: ModelTable | undefined, after: ModelTable, key: string, match?: ModelMatch): string;
    /** Whether the `src` a place records is that of this file; one without `src` counts as this one. */
    sameSource(location: { src?: string }, model: Pick<ModelData, 'src'>): boolean;
    /** The moment the page is stopped at, as comments, focus and addresses record it; empty when there is no such clip. */
    thisMoment(clips: ModelData['clips'], index: number, time: number): { clip?: string; time?: number };
    /** Which moment a recorded one is in this version of the file, and whether it had to change; `null` when none was recorded. */
    momentAt(model: Pick<ModelData, 'src' | 'clips'>, place: { src?: string; clip?: string; time?: number }): { index: number; clip?: string; time: number; changed: 'gone' | 'short' | null } | null;
    momentNote(changed: 'gone' | 'short'): string;
    writePoint(point: readonly number[]): string;
    readPoint(inner: string): [number, number, number] | null;
  };
}

/**
 * What a person does to a model: by document path (`model`, `parts/<node number>`), item by item — `move.0`…`move.2`, `rotate`, `scale`,
 * `paint.<k>.color` `.rough` `.metal` `.plain`. Only the items named change; `null` puts one back as the original file has it.
 */
export type ModelAction = { do: 'put'; set: Record<string, Record<string, unknown>> } | { do: 'undo' | 'redo' };
/** What {@link PartsCapability.act} came to. */
export interface ModelReceipt {
  version: number;
  /** Which step this became, as {@link PartsCapability.steps} names it; none when nothing changed. */
  step?: string;
  /** `of`: the step that was turned back; none when there was nothing to. */
  /** `name`: what the part was called, when the file was replaced and `layer` is its number in the file before. */
  undone?: { done: boolean; of?: string; say: string | null; skipped: { layer: string; item: string | null; by: string | null; why: string; touched?: string[]; name?: string }[] };
}

/** `L`: three and its loaders, as the editor describes them; the host only fetches and hands them over. */
export interface PartsCapability<L = unknown> {
  /** Whether the parts have been read. */
  ready(): boolean;
  /** The same object while nothing changed. As the model is now: what was changed is already in it. */
  table(): ModelTable;
  /** The documents as stored: what was recognised with what was changed beside it. The same object while nothing changed. */
  docs(): ModelTable;
  /** What was changed, by document path; only the parts that were. */
  edits(): ReadonlyMap<string, ModelEdits>;
  /** Which version the table in hand is; `null` when that cannot be told. */
  version(): number | null;
  /** The table, the version, the steps or whether it can be changed did; a file replaced from outside is told here too. `said`: words for the person (a step was refused). `agent`: the paths an agent just changed. */
  onChange(listener: (event: { said?: string; agent?: string[] }) => void): () => void;
  /** Why it can only be looked at; `null`: it can be changed. */
  readOnly(): { message: string } | null;
  /** Shows at once, in the order asked, and writes the file. `done` is `null` when it was not done, `why` the sentence for that. */
  act(action: ModelAction): Promise<{ done: ModelReceipt | null; why?: string }>;
  undo(): Promise<{ done: ModelReceipt | null; why?: string }>;
  redo(): Promise<{ done: ModelReceipt | null; why?: string }>;
  /** What undo and redo would take on next, in words; `null`: nothing. */
  steps(): { undo: { id?: string; say: string } | null; redo: { id?: string; say: string } | null };
  /** Resolves once everything asked for has been answered and written; `false` when that cannot be had (waited too long, closed). */
  settled(): Promise<boolean>;
  /** Nothing asked for is still on its way. */
  caughtUp(): boolean;
  /** What a panel says here. */
  words: Readonly<Record<string, string>>;
  /** What a panel made from another original says. */
  replaced: string;
  /** The original file's bytes. `progress` reports as they come, with `total` 0 when the size is unknown. Fails with a sentence for the person. */
  matter(src: string, options: { signal: AbortSignal; progress(got: number, total: number): void }): Promise<ArrayBuffer>;
  /** three 0.188.0 and the loaders: fetched the first time they are asked for, the same ones after that. */
  libs(): Promise<L>;
  code: ModelCode;
}

/* -------------------------------------------------------------------------- */
/* Music (Coda Artifacts)                                                     */
/* -------------------------------------------------------------------------- */

/** From, up to and not including. In the piece's own unit: beats or seconds, six decimals at most. */
export type MusicSpan = readonly [number, number];
export type MusicTempo = readonly (readonly [at: number, bpm: number, shape: 'hold' | 'line'])[];

/** The `timeline` document. */
export interface MusicTimeline {
  src: string;
  unit: 'b' | 's';
  length: number;
  tempo: MusicTempo;
  /** `[from when, beats, of what note]`. */
  meter: readonly (readonly [number, number, number])[];
  media: Record<string, { in: string; [more: string]: unknown }>;
  order: readonly string[];
  lacks?: readonly string[];
}
export interface MusicClip {
  key: string;
  at: MusicSpan;
  /** Which recording; none for notes, `unread:…` for one that could not be read. */
  media?: string;
  in: number;
  out: number;
  loop?: MusicSpan;
  stretch?: number;
  level?: number;
  name?: string;
  lacks?: readonly string[];
}
/** A `tracks/<key>` document. */
export interface MusicTrack { name: string; kind: string; up: string | null; level: number; muted?: true; /** What was changed; not there: as the original has it. */ gain?: number; mute?: boolean; lacks?: readonly string[]; clips: readonly MusicClip[] }

/** A stretch of one clip where it is now: `was` is where the original has it, `pass` which time round its loop. */
export interface MusicPiece { clip: string; pass?: number; was: MusicSpan; now: MusicSpan }
/** The arrangement as it is now: the original with what was changed (`lib/timeline`). Never written to. */
export interface MusicPlan {
  readonly src: string;
  readonly length: number;
  readonly tempo: MusicTempo;
  readonly lanes: ReadonlyMap<string, readonly MusicPiece[]>;
  /** The original's stretches, where they are now; and back. */
  toNow(spans: readonly MusicSpan[]): MusicSpan[];
  toThen(span: MusicSpan): MusicSpan[];
}
/** One place as comments keep it: on the original, never on the screen. */
export type MusicPlace = { src: string } & JsonRecord;
/** What is pointed at, in numbers the picture need not know: `rows` from top to bottom, `x` and `y` one number or `[from, to]`. */
export interface MusicAsk {
  view: { from: number; scale: number; rows: readonly { track: string; top: number; bottom: number }[] };
  hit: { x?: number | [number, number]; y?: number | [number, number] };
}
/** Where a place is now; without a track it is on all of them. */
export interface MusicTarget { track?: string; clip?: string; now: MusicSpan }
/** How this window was listening. */
export interface MusicHearing { at?: number; loop?: MusicSpan | null; solo?: readonly string[] }

/** One place where two versions differ. Without `tracks` it is time itself, on all of them. `was`, `now`: where, in either version; `null` where it is not. */
export interface MusicSpot {
  kind: 'gone' | 'more' | 'moved';
  tracks?: readonly string[];
  was: MusicSpan | null;
  now: MusicSpan | null;
  /** Of `gone`: what its time became in the new version. Gone too: the seam, where it starts and ends at once. */
  left?: readonly MusicSpan[];
}
/** How loud a track was and whether it was muted: `times` is as times what the original has. */
export interface MusicLevel { times: number; mute: boolean }
/** What the versions differ in. `levels`: tracks as loud, or as silent, as they were not; `what` says which of the two, told from the gain itself
 *  (`times` is rounded: equal does not mean unchanged). `unsure`: the original was replaced and not all of it is accounted for. */
export interface MusicCompared { spots: readonly MusicSpot[]; levels: readonly { track: string; was: MusicLevel; now: MusicLevel; what: readonly ('gain' | 'mute')[] }[]; unsure: boolean }

/** The timeline's own functions, which the host hands over: the same ones the module uses. */
export interface MusicCode {
  /** The smallest step there is, and the one place numbers are rounded to it. */
  TICK: number;
  q(value: number): number;
  clockOf(unit: 'b' | 's', tempo: MusicTempo): { seconds(at: number): number; beats(at: number): number; from: { seconds(value: number): number; beats(value: number): number }; axis(seconds: number): number };
  index(documents: ReadonlyMap<string, unknown>): { unit: 'b' | 's'; tempo: MusicTempo; clips: readonly (MusicClip & { track: string })[] };
  materialOf(t: { unit: 'b' | 's'; tempo: MusicTempo }, clip: MusicClip): { media(at: number, pass?: number): number };
  /** Beats, bars and seconds on the arrangement `plan`, and how a stretch of it is said (`music-editor/src/grid.ts`, `Grid`): the agent is told by the same. */
  grid(timeline: unknown, plan: MusicPlan): unknown;
  /** How loud each track is now, 0 when it is not heard. */
  levels(documents: ReadonlyMap<string, unknown>, solo?: readonly string[]): ReadonlyMap<string, number>;
  /** How loud a track was set, as times what the original has: 1 is as it was. */
  timesOf(track: MusicTrack): number;
  resolve(view: MusicAsk['view'], hit: MusicAsk['hit'], plan: MusicPlan): MusicPlace[];
  /** What to go by on the original `src`: what was said at first, or (`as`) what it became when the original was replaced; neither: `null`. */
  under(place: MusicPlace, src: string): MusicPlace | null;
  /** Equal for two places that are the same one on the original `src`; how they were heard and what they were called do not count. The module compares by it too. */
  placeKey(place: MusicPlace, src: string): string;
  /** How long a place may be, as JSON, for the module to keep it in a comment. */
  most: number;
  reveal(place: MusicPlace, plan: MusicPlan, hearing?: JsonRecord): { targets: MusicTarget[]; view?: MusicHearing; reason?: string };
  hearing(plan: MusicPlan, state: MusicHearing): JsonRecord;
  /** The same place after the original was replaced: what the module does to comments, for words still being written. */
  follow(place: MusicPlace, before: ReadonlyMap<string, unknown>, after: ReadonlyMap<string, unknown>): MusicPlace;
  /** From one version's documents to another's. The agent is told by the same, and where the playhead lands goes by it. */
  compared(was: ReadonlyMap<string, unknown>, now: ReadonlyMap<string, unknown>): MusicCompared;
  asked: MusicAsked;
  /** One recording taken as the whole piece: heard and talked about, never changed. */
  single(documents: ReadonlyMap<string, unknown>): boolean;
  /** The assistant's ready words (`useful.mjs`), on one arrangement and the waves that have come so far. Kept while neither changes: what was worked out is not worked out again. */
  asksOn(now: { documents: ReadonlyMap<string, unknown>; plan: MusicPlan; /** How loud each hundredth of a second of a recording is, 0 to 1; `null`: not come yet. */ tops(media: string): Float32Array | null; dead(media: string): boolean }): MusicAsks;
  /** What a panel compares, takes back and goes on from, one by one: a track's volume and mute, what a step moves and where to. */
  dialItems: MusicItems;
}
/** `places`: what is being talked about, as comments keep it; none: all of it. */
export interface MusicAsks {
  /** Which kind of thing they are, in the words' own table. */
  kindOf(places: readonly MusicPlace[]): string;
  /** What is around them: the tracks they are on, or `{ whole: true }`; `null`: nothing. */
  outer(places: readonly MusicPlace[]): MusicPlace | { whole: true } | null;
  /** Whether a word does anything to them as they are. */
  useful(word: string, places: readonly MusicPlace[]): boolean;
}
/** One document of the project, cut into the places a panel goes by; what a change from one value to another comes to on top of a third. */
export interface MusicItems {
  itemsOf(path: string, data: unknown): Map<string, unknown>;
  putItem(path: string, data: unknown, item: string, value: unknown): unknown;
  onto(path: string, item: string, step: { from: unknown; to: unknown; now: unknown }, whole: Readonly<Record<'from' | 'to' | 'now', Readonly<Record<string, unknown>>>> & { readonly picked: boolean }): unknown;
  nameOf(path: string, data: unknown): string;
}
/** A proposal's list of steps made into documents: the module's own rules, the same when it is looked at and when it is adopted. */
export interface MusicAsked {
  /** The versions its addresses go by. */
  versions(proposal: Proposal): readonly number[];
  /** `at`: the documents of the version an address names, the same map each time; `undefined`: it is gone. */
  settle(given: { at(version: number): ReadonlyMap<string, unknown> | undefined }): ProposalSettle;
}
/** What is laid over the music as it is, to be looked at and heard. */
export interface MusicLaid {
  changes: Readonly<Record<string, JsonRecord | null>>;
  /** What it is called: another name is another arrangement to hear, the same name is the same one being adjusted. */
  which: string;
  /** What is said when the moment being heard is not in it, after the bars it was in. */
  gone: string;
}

/** How the host and the editor's own transport meet (`music-editor/src/transport.ts`); the host never looks inside. */
export type MusicPlayer = (options: never) => unknown;
/** What this window hears. Nothing of it is in the file. */
export interface MusicState {
  at: number;
  playing: boolean;
  /** Started, and still waiting for the first sound. */
  waiting: boolean;
  /** What is not heard, and the sentence for why. */
  gaps: readonly { track: string; span: MusicSpan; say: string }[];
  /** An old version being heard; `null`: the one that is now. */
  version: number | null;
  loop: MusicSpan | null;
  solo: readonly string[];
}
/** What a person does, on the arrangement as it is now. Without `tracks` it is time itself: what is after closes up, or makes room. */
export type MusicStep =
  | { do: 'cut'; time: MusicSpan; tracks?: readonly string[] }
  | { do: 'move'; time: MusicSpan; tracks?: readonly string[]; to: number }
  | { do: 'level'; tracks: readonly string[]; set: { times?: number; mute?: boolean | null } };
/** An undo or a redo. Not `turned`: `why`, and `at` is where the step in the way is now. */
export interface MusicTurned { turned: boolean; say?: string | null; why?: string; also?: readonly string[]; at?: readonly MusicTarget[] }
export interface TracksCapability {
  ready(): boolean;
  /** The same object while nothing changed. Of an old version: `null` until fetched, like {@link plan}. */
  documents(): ReadonlyMap<string, unknown>;
  documents(version: number | undefined): ReadonlyMap<string, unknown> | null;
  version(): number | null;
  /** The arrangement of a version, the one that is now when none is given. `null`: not fetched yet, `onChange` tells. */
  plan(version?: number): MusicPlan | null;
  /** Once, when the editor mounts: how to make a transport. */
  player(make: MusicPlayer): void;
  /** The music as it is, with what is laid over it. */
  laid(): { documents: ReadonlyMap<string, unknown>; plan: MusicPlan };
  /**
   * Nothing is sent. `later`: still being adjusted, what is heard changes after a pause. `on`: playing was not started by the
   * person at this moment, so where the moment is gone it goes on from the seam instead of stopping.
   */
  lay(next: MusicLaid | null, later?: boolean, on?: boolean): void;
  /** All documents of a version, the same map each time; `undefined`: it is gone. Rejected: not to be had just now. */
  past(version: number): Promise<ReadonlyMap<string, unknown> | undefined>;
  /** Every step is in (`false`: it will not be), and whether nothing is on its way. */
  settled(): Promise<boolean>;
  caughtUp(): boolean;
  /** What the panels say, in this format's words. */
  words: Readonly<Record<string, unknown>>;
  /** `old`: an old version is being looked at, so the one that is now is heard without what is laid over it. */
  hear(version: number | null, old?: boolean): void;
  play(at?: number): void;
  pause(): void;
  seek(at: number): void;
  loop(span: MusicSpan | null): void;
  solo(tracks: readonly string[]): void;
  state(): MusicState;
  /** The shape of a recording: `pairs` are lowest and highest, sixteen bits, `perSecond` of them. `version` is the one being looked at; `null` or absent is the current one. */
  peaks(media: string, version?: number | null): Promise<{ perSecond: number; seconds: number; pairs: Int16Array } | { problem: string; say: string }>;
  readOnly(): { message: string } | null;
  /** May this be done? `{ why }` no, `null`: it would change nothing; else yes, `covers` the clips it lands on. The module's own rule; nothing is sent. */
  can(ask: MusicStep): { why?: string; covers?: readonly { track: string; clip: string }[] } | null;
  /** One step: the arrangement is the new one at once, then it is sent. Refused: it goes back, `why`. `also`: to be said once. */
  act(ask: MusicStep): Promise<{ done: object | null; why?: string; also?: readonly string[] } | null>;
  /** A fader still held: heard in this window only. `null`: let go. */
  trying(next: { tracks: readonly string[]; times: number } | null): void;
  steps(): { undo: { say?: string } | null; redo: { say?: string } | null };
  undo(): Promise<MusicTurned>;
  redo(): Promise<MusicTurned>;
  onChange(listener: (event: { said?: string; agent?: readonly string[] }) => void): () => void;
  code: MusicCode;
}

/* -------------------------------------------------------------------------- */
/* The map                                                                    */
/* -------------------------------------------------------------------------- */

/** Every capability by name. */
export interface CapabilityMap {
  artifact: ArtifactCapability;
  assets: AssetsCapability;
  user: UserCapability;
  agent: AgentCapability;
  room: RoomCapability;
  downloads: DownloadsCapability;
  db: DbCapability;
  comments: CommentsCapability;
  history: HistoryCapability;
  /** Coda Artifacts: the agent's adjustable proposals. */
  proposals: ProposalsCapability;
  /** Coda Artifacts: which session the page sends to. */
  recipients: RecipientsCapability;
  /** Coda Artifacts: the artifact's one text. */
  text: TextCapability;
  /** Coda Artifacts: the values of a parameter file. */
  params: ParamsCapability;
  /** Coda Artifacts: the running picture they drive. */
  live: LiveCapability;
  /** Coda Artifacts: a picture's layers. */
  layers: LayersCapability;
  /** Coda Artifacts: a 3D model's parts. */
  parts: PartsCapability;
  /** Coda Artifacts: a piece of music: its tracks, how they are arranged now, and hearing them. */
  tracks: TracksCapability;
  /** Coda Artifacts: the artifact is a web page. */
  page: PageCapability;
  /** Coda Artifacts: the arithmetic of pointing at words, where the artifact is not one text (a board's elements). */
  words: TextTools;
  /** Coda Artifacts: links that leave what is on show. */
  links: LinksCapability;
  /** Coda Artifacts: what the person looks at, and what the agent points at. */
  focus: FocusCapability;
  /** Coda Artifacts: how other files look, for cards that show what is in them. */
  faces: FacesCapability;
  doc: DocCapability;
  mcp: McpCapability;
  sheet: SheetCapability;
  /**
   * Asks the person's model (since 1.5.0; `null` on an older host, for a guest, or where the host serves no models).
   * The page-facing `sample` function, `json` and `limits` on it, plus `state()` (see `sample.ts`).
   */
  sample: SampleCapability;
}

export type CapabilityName = keyof CapabilityMap;

/** The object installed at `window.openartifacts`. */
export interface OpenArtifactsRuntime {
  /** Contract version, see {@link CONTRACT_VERSION}. */
  readonly version: string;
  /**
   * Resolves the namespace of a capability, or `null` when this view may not
   * use it. Results are memoized and frozen.
   */
  use<K extends CapabilityName>(name: K): Promise<CapabilityMap[K] | null>;
}

declare global {
  interface Window {
    openartifacts?: OpenArtifactsRuntime;
  }
}
