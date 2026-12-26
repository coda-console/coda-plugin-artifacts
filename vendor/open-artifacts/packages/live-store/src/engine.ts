// 已修改（Coda Artifacts）：快照加 parked，列出搁置、不再重试的文档（撤销后随之消失），供宿主显示。没确认的改动经传输层可选的 unsent 交给宿主留底。加 caughtUp：手里的文档是不是已经含着听说过的全部改动（重连后重读期间不是）。写入的回答、重新载入的结果套上之前，先记下还没记的本地改动。一处改动里只有合在一起才有意义的几个字段一起写（编解码器可选的 together）。元数据里的先后（一整份的字段，编解码器的 order）不拿旧的一整份盖上去：别人换过就在现在的先后上重排，重读期间先不发，不写也一样的不写。一批没收到回答（结果不明）时不拆回待发：按原样再交（传输层认得是同一批），直到有明确答复；它等着再交时不发新的批，之后的改动排在它后面。传输层说确定没写进去的（notWritten）不算结果不明，照常拆回待发。将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
/**
 * The live sync engine: keeps a value in step with a document store (a
 * board: one document per element plus a few board records; a dashboard:
 * its datasets, page files and settings).
 *
 * Model, per document path:
 * - `server`: the last value the store reported (by listing, a change event,
 *   or our own acknowledged write);
 * - `acked`: (stores without an order) our writes acknowledged in the last
 *   few seconds, re-applied over `server` so a late event about an older
 *   write does not flash old data;
 * - `inflight`: the change being written;
 * - `pending`: the change waiting to be written (debounced, merged).
 *
 * What the viewer sees is `server ⊕ acked ⊕ inflight ⊕ pending`. Changes are
 * JSON merge patches computed against the document as it was before them, so
 * two people editing different fields of one element both win; the same
 * field: the last write wins.
 *
 * Order: events arrive in the store's order, but a listing or a write's
 * answer may arrive before or after events about older or newer changes.
 * When the store keeps an order ({@link SyncOrder}), each of them carries a
 * whole document at a `seq`, and each document keeps the newest it has seen
 * (`floor`): anything at or below it is old news. Without an order,
 * acknowledged writes are re-applied over events for
 * {@link ACKNOWLEDGED_WRITE_GRACE_MS} instead. A new epoch (the store
 * restarted) or a reconnected event stream (changes may have gone unheard)
 * reads every document again in the background.
 *
 * Local edits are applied at once ({@link LiveStore.commit}), split into
 * documents on the next tick, and written after {@link LIVE_EDIT_DEBOUNCE_MS}
 * of quiet (at most {@link LIVE_EDIT_MAX_WAIT_MS} after the first edit). Failed
 * writes are retried with backoff; a document the store refuses (too large,
 * invalid) is parked and the rest keep syncing. Losing write access stops
 * syncing and keeps the edits on screen.
 *
 * Saved copy: with a {@link LiveCache}, the engine keeps the documents the
 * store confirmed on the device. When the store does not answer within
 * {@link LIVE_SNAPSHOT_TIMEOUT_MS}, or loading fails for a reason other than
 * access, the saved copy is shown (`cached`): people can keep editing, and
 * their edits wait until the store answers, then sync over what it holds.
 *
 * The engine is framework-agnostic: {@link LiveStore.getSnapshot} and
 * {@link LiveStore.subscribe} fit React's `useSyncExternalStore` or a Zustand
 * store.
 */

import {
  applyJsonMergePatch,
  canonicalValuesEqual,
  countMergePatchTombstones,
  createJsonMergePatch,
  escapedJsonByteLength,
  isPlainRecord,
  removeNullMergePatchFields,
} from './json.ts';
import {
  SYSTEM_TIMERS,
  collectionOfPath,
  isAccessError,
  syncErrorCode,
  syncErrorMessage,
  type SyncChangeEvent,
  type SyncDocument,
  type SyncErrorCode,
  type SyncListing,
  type SyncOrder,
  type SyncReceipt,
  type SyncTimers,
  type SyncTransport,
  type SyncUnsent,
  type SyncWrite,
  type TimerHandle,
} from './transport.ts';

/* -------------------------------------------------------------------------- */
/* Tuning                                                                     */
/* -------------------------------------------------------------------------- */

/** Quiet time after the last edit of a document before it is written. */
export const LIVE_EDIT_DEBOUNCE_MS = 350;
/** Longest a document waits after its first unsent edit. */
export const LIVE_EDIT_MAX_WAIT_MS = 1500;
/** After this long loading, the saved copy shows (when there is one), else the status says it is still loading. */
export const LIVE_SNAPSHOT_TIMEOUT_MS = 10_000;
/** After this long loading, the load counts as failed and is retried. */
export const LIVE_EXTENDED_LOAD_TIMEOUT_MS = 35_000;
/** Delays between load retries; the last one repeats. */
export const LIVE_RECONNECT_BACKOFF_MS: readonly number[] = [2000, 4000, 8000, 15_000, 30_000, 60_000];
/** How long an acknowledged write is re-applied over store events. */
export const ACKNOWLEDGED_WRITE_GRACE_MS = 5000;
/** A write that has not settled after this long is retried. */
export const STUCK_WRITE_TIMEOUT_MS = 60_000;
/** A patch deleting more fields than this is sent as a whole document instead. */
export const MAX_MERGE_PATCH_TOMBSTONES = 64;
/** The first retry after a failed write waits a random time in this range. */
export const INITIAL_WRITE_RETRY_JITTER_MS: readonly [number, number] = [300, 800];
/** Later retries: `min(MAX, BASE · 2^(failures − 2))`. */
export const WRITE_RETRY_BASE_MS = 2000;
export const WRITE_RETRY_MAX_MS = 30_000;
/** Retries when the store says it is overloaded: `min(MAX, BASE · 2^(failures − 1))`. */
export const BACKPRESSURE_RETRY_BASE_MS = 1000;
export const BACKPRESSURE_RETRY_MAX_MS = 8000;
/** Overload lasting this long shows as an error. */
export const BACKPRESSURE_ERROR_AFTER_MS = 30_000;
/** Shortest timer the engine sets. */
export const MIN_SYNC_TIMER_DELAY_MS = 16;
/** Acknowledged writes kept per document, at most. */
export const MAX_UNCOALESCED_ACKNOWLEDGED_WRITES = 8;
/** Write calls in flight at once, at most. */
export const MAX_CONCURRENT_LIVE_WRITES = 25;
/** Documents per write call, at most (the store allows 500). */
export const MAX_WRITES_PER_BATCH = 100;
/** Approximate bytes per write call, at most (one larger document still goes alone). */
export const MAX_BATCH_BYTES = 1_048_576;
/** Quiet time before the saved copy is updated after the store's documents change. */
export const LIVE_CACHE_WRITE_DELAY_MS = 2000;

/* -------------------------------------------------------------------------- */
/* Public types                                                               */
/* -------------------------------------------------------------------------- */

/** One document's data. */
export type DocumentValue = Record<string, unknown>;
/** Documents by path. */
export type DocumentMap = ReadonlyMap<string, DocumentValue>;

/**
 * How a value maps to documents. `C` is what composing learns that the next
 * split needs (the board's order slots of missing elements).
 */
export interface LiveCodec<T, C = unknown> {
  /** Collections the value lives in, in write order (elements before `board`). */
  readonly collections: readonly string[];
  /** The document that lists the order; written after its collection's documents. */
  readonly metaPath: string;
  /**
   * Documents may hold `null` values. A change that sets one is written
   * whole (`set`), since a merge patch's `null` removes the field.
   */
  readonly keepsNulls?: boolean;
  /** Splits a value into documents; `previous` lends identity and records the value does not carry. Returns a new map. */
  decompose(value: T, previous: DocumentMap | undefined, carry: C | undefined): Map<string, DocumentValue>;
  /** Builds the value from documents (the map is the engine's: copy what the value keeps). */
  compose(documents: DocumentMap): { value: T; carry?: C };
  /** Documents always written whole. */
  replaceOnly(path: string): boolean;
  /** Why a document may not be written (too large…), or `undefined`. */
  refuse(path: string, value: unknown, totalBytes: number): string | undefined;
  /**
   * The patch written for a change of one document from `base` to `target`:
   * `patch` (what differs) with any fields that only mean something together,
   * so that what others did to one of them meanwhile does not leave half of
   * each.
   */
  together?(base: DocumentValue, target: DocumentValue, patch: DocumentValue): DocumentValue;
  /** Keeps unchanged parts of `previous` in `next` (identity); returns `previous` when equal. */
  share?(previous: T, next: T): T;
  /**
   * The field of the meta document that lists the order. It is one whole
   * value, so writing it from an old copy takes back what others did to it
   * since. With this an edit of it is what it did to the list: it is made
   * again on the list as it is now, and waits while the documents are read
   * again.
   */
  readonly order?: {
    readonly field: string;
    /** The edit `base` → `mine` made on `theirs`. */
    rebase(base: unknown, mine: unknown, theirs: unknown): unknown;
    /** Whether `mine` is what composes from the list `stored` anyway, so there is nothing to write. */
    implied(stored: unknown, mine: unknown): boolean;
  };
}

/**
 * Whether the first snapshot has arrived: `loading`, `cached` (the store
 * has not answered; the saved copy is shown and loading goes on), `live`
 * or `failed`.
 */
export type LiveLoadState = 'loading' | 'cached' | 'live' | 'failed';

/**
 * The sync status: `loading`, `cached` (showing the saved copy while the
 * store is out of reach), `ready` (all synced), `dirty` (edits waiting),
 * `saving` (writes in flight), `offline` (the store is unreachable;
 * retrying), `error` (load failed, access lost or a document parked) or
 * `readonly`.
 */
export type LiveStatus = 'loading' | 'cached' | 'ready' | 'dirty' | 'saving' | 'offline' | 'error' | 'readonly';

/** The last failure. */
export interface LiveSyncError {
  code: SyncErrorCode | 'refused';
  message: string;
  path?: string;
}

/**
 * A document whose local change is parked: the store or the codec refused it,
 * so it is not retried (until it changes again, or {@link LiveStore.retry}).
 * Undoing the change (nothing left to write) takes it off the list.
 */
export interface LiveParked {
  path: string;
  message: string;
  /** Refused by the codec (shortening it helps) rather than by the store. */
  refused: boolean;
}

/** A one-time message for a toast (a new `id` means a new notice). */
export interface LiveNotice {
  id: number;
  message: string;
}

/** Everything the UI reads. The object is replaced only when something changed. */
export interface LiveSnapshot<T> {
  readonly value: T;
  readonly loadState: LiveLoadState;
  readonly status: LiveStatus;
  /** Status text in English (the UI may localize from `status` and the counts). */
  readonly message: string;
  /** A second line for the status (what to do). */
  readonly hint?: string;
  /** Clicking the status may help ({@link LiveStore.retry}). */
  readonly retryable: boolean;
  readonly readOnly: boolean;
  /** Documents with unsent or in-flight changes. */
  readonly pending: number;
  /** Write calls in flight. */
  readonly flights: number;
  /** Why a document the codec refused cannot be stored (while it stays unsent). */
  readonly refusal?: string;
  /** Documents whose unsent change is parked (refused, not retried), in path order. */
  readonly parked: readonly LiveParked[];
  readonly notice?: LiveNotice;
  readonly lastSyncedAt?: number;
  readonly lastError?: LiveSyncError;
}

/** What a change notification says. */
export interface LiveChange<T> {
  /** The value changed because of someone else's edit (or a reload). */
  readonly remote: boolean;
  /** The value changed (otherwise only the status did). */
  readonly valueChanged: boolean;
  /** The value before the change. */
  readonly previous: T;
}

/**
 * The saved copy on this device: the documents the store last confirmed.
 * Both calls are synchronous and may fail quietly (storage full or off).
 */
export interface LiveCache {
  /** The saved documents, or `undefined` when there is no saved copy. */
  read(): SyncDocument[] | undefined;
  /** Replaces the saved copy. */
  write(documents: SyncDocument[]): void;
}

/** Options of {@link createLiveStore}. */
export interface LiveStoreOptions<T, C = unknown> {
  transport: SyncTransport;
  /** Keeps a saved copy to show when the store is out of reach. */
  cache?: LiveCache;
  codec: LiveCodec<T, C>;
  /** The value shown until the first snapshot arrives. */
  initial: T;
  /** Viewers never write. */
  readOnly?: boolean;
  timers?: SyncTimers;
  /** Formats the "synced at" time of the ready message. */
  formatTime?: (epochMs: number) => string;
}

/** A live, synced value. */
export interface LiveStore<T> {
  /** The current snapshot (same object until something changes). */
  getSnapshot(): LiveSnapshot<T>;
  /** The current value. */
  value(): T;
  /** Listens to changes; returns an unsubscribe function. */
  subscribe(listener: (change: LiveChange<T>) => void): () => void;
  /** Applies a local edit; `false` when editing is not possible (loading, read-only, stopped). */
  commit(next: T): boolean;
  /** True when {@link LiveStore.commit} would be accepted. */
  canEdit(): boolean;
  /** Writes everything now; resolves when nothing more can be sent. */
  flush(): Promise<void>;
  /**
   * Resolves once the local changes of these documents are stored (or were
   * dropped because someone deleted the document); rejects with a
   * {@link LiveWriteError} when one is refused, writing stops (access lost,
   * read-only) or the store is disposed.
   */
  whenWritten(paths: readonly string[]): Promise<void>;
  /**
   * Writes a batch at once, outside the debounce (a write guarded by
   * `ifMatch`, say), after the local changes of its documents are stored.
   * On success the documents show the result; a failure is not retried and
   * rejects with the store's error.
   */
  writeNow(writes: readonly SyncWrite[]): Promise<void>;
  /** Retries a failed load, parked documents and backed-off writes now. */
  retry(): void;
  /** Switches viewer mode. */
  setReadOnly(readOnly: boolean): void;
  /** Bytes of every document, as the store counts them. */
  documentBytes(): number;
  /**
   * Whether the value holds everything the store has told of: not while its
   * documents are being read (again), when changes heard meanwhile wait.
   */
  caughtUp(): boolean;
  /** Stops syncing (call {@link LiveStore.flush} first to send pending edits). */
  dispose(): void;
}

/** Why {@link LiveStore.whenWritten} rejected. */
export class LiveWriteError extends Error {
  readonly code: SyncErrorCode | 'refused' | 'readonly' | 'disposed';
  readonly path: string | undefined;

  constructor(code: LiveWriteError['code'], message: string, path?: string) {
    super(message);
    this.name = 'LiveWriteError';
    this.code = code;
    this.path = path;
  }
}

/* -------------------------------------------------------------------------- */
/* Messages                                                                   */
/* -------------------------------------------------------------------------- */

/** Status and notice texts. */
export const LIVE_MESSAGES = {
  loading: '正在载入最新内容…',
  loadingSlow: '仍在载入最新内容…',
  loadFailed: '无法载入最新内容，点按重试。',
  cached: '正在显示已保存的副本，正在重新连接…',
  cachedEdits: '正在显示已保存的副本。重新联网后将同步你的改动。',
  cachedReadOnly: '正在显示已保存的副本，正在重新连接…',
  readOnly: '只读模式，改动会实时显示。',
  accessEnded: '此视图的实时同步已结束。请重新载入以继续。',
  parkedSuffix: '其他改动会继续同步。',
  refusedHint: '请精简此项内容以恢复同步。',
  retryHint: '点按重试。',
  unreachableNow: '无法连接存储服务，正在重试。你的改动仍保留在当前页面。',
  unreachableLater: '无法连接存储服务，稍后会重试。点按可立即重试。你的改动仍保留在当前页面。',
  busy: '存储服务繁忙。你的改动仍保留在当前页面，服务恢复后会自动同步。',
  saving: '正在同步…',
  syncedHint: '编辑时会自动同步。多人修改同一处时，以最后一次改动为准。',
  itemGone: '你正在编辑的元素已被他人删除。',
  cannotStore: (why: string): string => `无法保存此项改动（${why}）。`,
  waiting: (count: number): string => `有 ${count} 项改动等待同步。`,
  syncedAt: (time: string): string => `所有改动已同步 · ${time}`,
  synced: '已同步。',
} as const;

/* -------------------------------------------------------------------------- */
/* Internal model                                                             */
/* -------------------------------------------------------------------------- */

/** A change to one document. */
type Change = { kind: 'delete' } | { kind: 'patch'; patch: DocumentValue; replace: boolean; /** The order it was made on (when it changes the order). */ from?: { order: unknown } };

const DELETE: Change = { kind: 'delete' };

/** An acknowledged write, re-applied for a while (stores without an order). */
interface Acked {
  change: Change;
  at: number;
}

interface Parked {
  message: string;
  /** Refused by the codec (shortening it helps) rather than by the store. */
  refused: boolean;
}

interface Entry {
  path: string;
  server: DocumentValue | undefined;
  /** The store reported this document deleted. */
  removedSeen: boolean;
  /** The `seq` `server` is as of (an event, a listing or a write's answer); -1 when unknown. */
  floor: number;
  inflight: Change | undefined;
  pending: Change | undefined;
  acked: Acked[];
  firstAt: number;
  lastAt: number;
  failures: number;
  notBefore: number;
  seq: number;
  parked: Parked | undefined;
  /** Write this document alone (a batch containing it was rejected). */
  solo: boolean;
  goneNoticed: boolean;
}

interface WriteWaiter {
  paths: readonly string[];
  resolve: () => void;
  reject: (error: LiveWriteError) => void;
}

interface Flight {
  entries: Entry[];
  writes: SyncWrite[];
  settled: boolean;
  timer: TimerHandle | undefined;
  /** An earlier send of these writes got no answer (the store may have them), so they are sent again as they are. */
  again: boolean;
  /** When to send them again. */
  notBefore: number;
}

/**
 * Applies a change to a document; a patch on a document someone deleted
 * stays deleted. With `keepsNulls` a whole document keeps its `null` values.
 */
function applyDocumentChange(doc: DocumentValue | undefined, change: Change, removed: boolean, keepsNulls = false): DocumentValue | undefined {
  if (change.kind === 'delete') return undefined;
  if (change.replace) return keepsNulls ? change.patch : removeNullMergePatchFields(change.patch);
  if (doc === undefined) return removed ? undefined : removeNullMergePatchFields(change.patch);
  return applyJsonMergePatch(doc, change.patch);
}

/** True when a merge patch would remove a field that `target` holds as `null`. */
function patchDropsNull(patch: Record<string, unknown>, target: Record<string, unknown>): boolean {
  for (const key of Object.keys(patch)) {
    const value = patch[key];
    if (value === null && Object.hasOwn(target, key)) return true;
    const held = target[key];
    if (isPlainRecord(value) && isPlainRecord(held) && patchDropsNull(value, held)) return true;
  }
  return false;
}

/** The change that turns `base` into `target`. */
function documentChangeBetween(base: DocumentValue | undefined, target: DocumentValue | undefined, replace: boolean, keepsNulls = false): Change | undefined {
  if (target === undefined) return base === undefined ? undefined : DELETE;
  if (base === undefined || replace) return { kind: 'patch', patch: target, replace: true };
  const patch = createJsonMergePatch(base, target);
  if (patch === null) return undefined;
  if (keepsNulls && patchDropsNull(patch, target)) return { kind: 'patch', patch: target, replace: true };
  return { kind: 'patch', patch: patch as DocumentValue, replace: false };
}

/**
 * Drops the parts of a patch that recurse into an object field the store now
 * holds as a non-object: merging them would build a half object.
 */
export function dropShapeConflicts(patch: Record<string, unknown>, server: Record<string, unknown> | undefined): Record<string, unknown> {
  if (server === undefined) return patch;
  let result: Record<string, unknown> | undefined;
  for (const key of Object.keys(patch)) {
    const value = patch[key];
    if (!isPlainRecord(value)) continue;
    const current = server[key];
    let next: Record<string, unknown> | undefined;
    if (current !== undefined && !isPlainRecord(current)) next = undefined;
    else if (isPlainRecord(current)) next = dropShapeConflicts(value, current);
    else continue;
    if (next === value) continue;
    result ??= { ...patch };
    if (next === undefined) delete result[key];
    else result[key] = next;
  }
  return result ?? patch;
}

function defaultFormatTime(epochMs: number): string {
  return new Date(epochMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/* -------------------------------------------------------------------------- */
/* Engine                                                                     */
/* -------------------------------------------------------------------------- */

/** Creates a live store; loading starts at once. */
export function createLiveStore<T, C = unknown>(options: LiveStoreOptions<T, C>): LiveStore<T> {
  const { transport, codec } = options;
  const keepsNulls = codec.keepsNulls === true;
  const { order } = codec;
  const applyChange = (doc: DocumentValue | undefined, change: Change, removed: boolean): DocumentValue | undefined => {
    const next = applyDocumentChange(doc, change, removed, keepsNulls);
    if (order === undefined || doc === undefined || next === undefined || change.kind === 'delete' || change.from === undefined) return next;
    const theirs = doc[order.field];
    if (canonicalValuesEqual(theirs, change.from.order)) return next;
    return { ...next, [order.field]: order.rebase(change.from.order, change.patch[order.field], theirs) };
  };
  const changeBetween = (base: DocumentValue | undefined, target: DocumentValue | undefined, replace: boolean): Change | undefined =>
    documentChangeBetween(base, target, replace, keepsNulls);
  /** {@link changeBetween} with the fields the codec writes together. */
  const wholeChange = (base: DocumentValue | undefined, target: DocumentValue | undefined, replace: boolean): Change | undefined => {
    const change = changeBetween(base, target, replace);
    if (codec.together === undefined || change?.kind !== 'patch' || change.replace) return change;
    return { ...change, patch: codec.together(base!, target!, change.patch) };
  };
  /** {@link wholeChange} for the document at `path`: an edit of the order knows the list it was made on. */
  const editBetween = (path: string, base: DocumentValue | undefined, target: DocumentValue | undefined, replace: boolean): Change | undefined => {
    if (order === undefined || path !== codec.metaPath || base === undefined || target === undefined || replace) return wholeChange(base, target, replace);
    const implied = order.implied(base[order.field], target[order.field]);
    const change = changeBetween(base, implied ? { ...target, [order.field]: base[order.field] } : target, replace);
    return change?.kind === 'patch' && !change.replace && order.field in change.patch ? { ...change, from: { order: base[order.field] } } : change;
  };
  const timers = options.timers ?? SYSTEM_TIMERS;
  const formatTime = options.formatTime ?? defaultFormatTime;
  const collections = new Set(codec.collections);
  const collectionRank = new Map(codec.collections.map((name, index) => [name, index]));

  const entries = new Map<string, Entry>();
  const listeners = new Set<(change: LiveChange<T>) => void>();
  let local = new Map<string, DocumentValue>();
  const bytes = new Map<string, number>();
  let totalBytes = 0;
  let carry: C | undefined;

  let value = options.initial;
  let unmaterialized = false;
  let materializeTimer: TimerHandle | undefined;

  let loadState: LiveLoadState = 'loading';
  let loadAttempt = 0;
  let loadFailures = 0;
  let loadSlow = false;
  let loadTimer: TimerHandle | undefined;
  let slowTimer: TimerHandle | undefined;
  let retryLoadTimer: TimerHandle | undefined;
  let buffered: SyncChangeEvent[] | undefined = [];
  let cacheTimer: TimerHandle | undefined;

  let readOnly = options.readOnly === true;
  let stopped = false;
  let disposed = false;
  let seqCounter = 0;
  let flights = new Set<Flight>();
  /** Batches no answer came for, waiting to be sent again; their entries stay in flight. */
  let doubtful: Flight[] = [];
  let syncTimer: TimerHandle | undefined;
  let syncTimerAt = Infinity;
  let urgent = false;
  let backpressureSince: number | undefined;
  let lastSyncedAt: number | undefined;
  let lastError: LiveSyncError | undefined;
  let notice: LiveNotice | undefined;
  let noticeCounter = 0;
  let flushWaiters: (() => void)[] = [];
  let writeWaiters: WriteWaiter[] = [];
  /** What {@link tellUnsent} last told, by reference. */
  let toldUnsent: readonly unknown[] = [];
  /** Documents a {@link LiveStore.writeNow} batch is writing: the engine holds their changes meanwhile. */
  const guarded = new Map<string, number>();
  let directWrites = 0;

  /** The store's order (see the file header): its epoch, the newest event `seq` heard, each collection's listing `seq`. */
  let orderEpoch: string | undefined;
  let lastEventSeq = 0;
  const listedAt = new Map<string, number>();
  /** False once `listing` failed where `list` answered (see {@link listCollection}). */
  let listingWorks = true;
  /** Reading every document again while live: running, wanted again after it, retries. */
  let relistRunning = false;
  let relistWanted = false;
  let relistAttempt = 0;
  let relistFailures = 0;
  let relistTimer: TimerHandle | undefined;
  /** The last parked list shown, kept while it is unchanged so the snapshot compares by reference. */
  let shownParked: readonly LiveParked[] = [];
  let snapshot: LiveSnapshot<T> = buildSnapshot();

  /* ---------------------------------------------------------------- entries */

  function entryFor(path: string): Entry {
    let entry = entries.get(path);
    if (entry === undefined) {
      entry = {
        path,
        server: undefined,
        removedSeen: false,
        // A document the listing did not hold is absent as of the listing.
        floor: listedAt.get(collectionOfPath(path)) ?? -1,
        inflight: undefined,
        pending: undefined,
        acked: [],
        firstAt: 0,
        lastAt: 0,
        failures: 0,
        notBefore: 0,
        seq: 0,
        parked: undefined,
        solo: false,
        goneNoticed: false,
      };
      entries.set(path, entry);
    }
    return entry;
  }

  /** Forgets entries that hold nothing. */
  function sweep(entry: Entry): void {
    // A floor something older may still arrive under (an event, or a listing being read) keeps the entry.
    const floorNeeded = entry.floor > Math.max(lastEventSeq, listedAt.get(collectionOfPath(entry.path)) ?? 0) || (entry.floor >= 0 && listing());
    if (entry.server === undefined && !entry.removedSeen && !floorNeeded && entry.inflight === undefined && entry.pending === undefined && entry.acked.length === 0) {
      entries.delete(entry.path);
    }
  }

  /** The document before `pending` (or with it). */
  function viewOf(entry: Entry, withPending: boolean): DocumentValue | undefined {
    let doc = entry.server;
    for (const acked of entry.acked) doc = applyChange(doc, acked.change, entry.removedSeen);
    if (entry.inflight !== undefined) doc = applyChange(doc, entry.inflight, entry.removedSeen);
    if (withPending && entry.pending !== undefined) doc = applyChange(doc, entry.pending, entry.removedSeen);
    return doc;
  }

  function setBytes(path: string, doc: DocumentValue | undefined): void {
    totalBytes -= bytes.get(path) ?? 0;
    if (doc === undefined) bytes.delete(path);
    else {
      const size = escapedJsonByteLength(doc);
      bytes.set(path, size);
      totalBytes += size;
    }
  }

  function setPending(entry: Entry, change: Change | undefined, now: number): void {
    if (change === undefined) {
      entry.pending = undefined;
      entry.firstAt = 0;
      if (entry.parked?.refused === true) entry.parked = undefined;
      return;
    }
    if (entry.pending === undefined) {
      entry.firstAt = now;
      entry.seq = ++seqCounter;
    }
    entry.pending = change;
    entry.lastAt = now;
  }

  function showNotice(message: string): void {
    notice = { id: ++noticeCounter, message };
  }

  /** The doc was deleted by someone else while we had edits for it. */
  function itemGone(entry: Entry): void {
    entry.pending = undefined;
    entry.firstAt = 0;
    entry.parked = undefined;
    if (!entry.goneNoticed) {
      entry.goneNoticed = true;
      showNotice(LIVE_MESSAGES.itemGone);
    }
  }

  /* ------------------------------------------------------------ local edits */

  function canEdit(): boolean {
    return (loadState === 'live' || loadState === 'cached') && !readOnly && !stopped && !disposed;
  }

  function commit(next: T): boolean {
    if (!canEdit()) return false;
    if (next === value) return true;
    const previous = value;
    value = next;
    unmaterialized = true;
    if (materializeTimer === undefined) materializeTimer = timers.setTimeout(materialize, MIN_SYNC_TIMER_DELAY_MS);
    emit({ remote: false, valueChanged: true, previous });
    return true;
  }

  /** Splits the current value into documents and stages what changed. */
  function materialize(): void {
    if (materializeTimer !== undefined) {
      timers.clearTimeout(materializeTimer);
      materializeTimer = undefined;
    }
    if (!unmaterialized) return;
    unmaterialized = false;
    const now = timers.now();
    const next = codec.decompose(value, local, carry);
    const touched: string[] = [];
    for (const [path, doc] of next) {
      const previous = local.get(path);
      if (previous === doc) continue;
      if (previous !== undefined && canonicalValuesEqual(previous, doc)) {
        next.set(path, previous);
        continue;
      }
      stage(path, doc, now);
      touched.push(path);
    }
    for (const path of local.keys()) {
      if (next.has(path)) continue;
      stage(path, undefined, now);
      touched.push(path);
    }
    local = next;
    if (touched.length > 0) schedule();
    emitStatus();
  }

  /** Stages the local value of one document. */
  function stage(path: string, doc: DocumentValue | undefined, now: number): void {
    const entry = entryFor(path);
    const base = viewOf(entry, false);
    let change: Change | undefined;
    if (doc === undefined) change = base === undefined ? undefined : DELETE;
    else if (base === undefined || codec.replaceOnly(path)) change = canonicalValuesEqual(base, doc) ? undefined : { kind: 'patch', patch: doc, replace: true };
    else change = editBetween(path, base, doc, false);
    setPending(entry, change, now);
    const previousBytes = bytes.get(path) ?? 0;
    setBytes(path, doc);
    if (doc === undefined || change === undefined) {
      if (entry.parked?.refused === true) entry.parked = undefined;
    } else {
      const size = bytes.get(path) ?? 0;
      const reason = codec.refuse(path, doc, size > previousBytes ? totalBytes : 0);
      if (reason !== undefined) {
        entry.parked = { message: reason, refused: true };
        lastError = { code: 'refused', message: reason, path };
      } else if (entry.parked !== undefined) {
        entry.parked = undefined;
        entry.failures = 0;
      }
    }
    sweep(entry);
  }

  /* ----------------------------------------------------------- remote edits */

  function onRemote(event: SyncChangeEvent): void {
    if (disposed) return;
    if (buffered !== undefined) {
      buffered.push(event);
      return;
    }
    applyRemote(event);
  }

  function applyRemote(event: SyncChangeEvent): void {
    materialize();
    const touched = takeEvent(event);
    if (touched.length > 0) refresh(touched, true);
    schedule();
  }

  /** Applies one event to the entries; returns the paths it changed. */
  function takeEvent(event: SyncChangeEvent): string[] {
    const known = orderEpoch;
    const seq = orderSeq(event);
    // (A new epoch already reads everything again.)
    const restarted = known !== undefined && known !== orderEpoch;
    if (event.resync === true && !restarted && missedBefore(seq)) resyncSoon();
    const touched: string[] = [];
    for (const [path, data] of Object.entries(event.changes)) {
      if (!collections.has(collectionOfPath(path))) continue;
      const entry = entryFor(path);
      if (seq !== undefined && !advance(entry, seq)) {
        sweep(entry);
        continue;
      }
      takeDocument(entry, data);
      touched.push(path);
    }
    if (seq !== undefined && seq > lastEventSeq) lastEventSeq = seq;
    return touched;
  }

  /** Takes the store's copy of one document (`null`: deleted by someone else). */
  function takeDocument(entry: Entry, data: DocumentValue | null): void {
    if (data === null) {
      entry.server = undefined;
      entry.removedSeen = true;
      const pending = entry.pending;
      if (pending !== undefined && pending.kind === 'patch' && !pending.replace && entry.inflight === undefined) itemGone(entry);
      return;
    }
    entry.server = data;
    entry.removedSeen = false;
    entry.goneNoticed = false;
    const pending = entry.pending;
    if (pending !== undefined && pending.kind === 'patch' && !pending.replace) {
      const patch = dropShapeConflicts(pending.patch, viewOf(entry, false));
      if (patch !== pending.patch) setPending(entry, Object.keys(patch).length === 0 ? undefined : { ...pending, patch }, entry.lastAt);
    }
  }

  /* ----------------------------------------------------------------- order */

  /**
   * Moves a document's floor to `seq`; `false` when it already shows that
   * change or a newer one (old news). The copy taken at `seq` holds every
   * acknowledged write before it.
   */
  function advance(entry: Entry, seq: number): boolean {
    if (seq <= entry.floor) return false;
    entry.floor = seq;
    entry.acked = [];
    return true;
  }

  /** The `seq` of an event, listing or write answer, when the store keeps an order (adopting its epoch). */
  function orderSeq(order: Partial<SyncOrder> | void): number | undefined {
    if (order === undefined || typeof order.epoch !== 'string' || typeof order.seq !== 'number') return undefined;
    if (order.epoch !== orderEpoch) {
      const restarted = orderEpoch !== undefined;
      orderEpoch = order.epoch;
      if (restarted) {
        // The store restarted: its old order means nothing now, and changes may have gone unheard.
        lastEventSeq = 0;
        listedAt.clear();
        for (const entry of entries.values()) entry.floor = -1;
        resyncSoon();
      }
    }
    return order.seq;
  }

  /**
   * Whether a stream that started at `seq` may have missed changes this store
   * keeps: neither the events heard nor every collection's listing reach it.
   */
  function missedBefore(seq: number | undefined): boolean {
    if (seq === undefined) return true;
    if (seq <= lastEventSeq) return false;
    return codec.collections.some((collection) => (listedAt.get(collection) ?? -1) < seq);
  }

  /** True while a listing is being read (an entry's floor must outlive it). */
  function listing(): boolean {
    return relistRunning || awaitingStore();
  }

  /**
   * Reads one collection, with the store's order when it keeps one. A Shell
   * older than `listing` (left open while the daemon was upgraded) refuses it
   * as `invalid` or `not_granted`: the collection is asked again as `list`,
   * and once `list` answers, the engine keeps to `list`.
   */
  function listCollection(collection: string): Promise<SyncListing> {
    const list = (): Promise<SyncListing> => transport.list(collection).then((documents) => ({ documents }));
    if (transport.listing === undefined || !listingWorks) return list();
    return transport.listing(collection).catch((listingError: unknown) => {
      const code = syncErrorCode(listingError);
      if (code !== 'invalid' && code !== 'not_granted') throw listingError;
      return list().then(
        (listed) => {
          listingWorks = false;
          return listed;
        },
        () => Promise.reject(listingError),
      );
    });
  }

  /**
   * Takes one collection's listing; returns the paths it changed. Documents
   * it lacks were deleted (as of the listing, when it has an order).
   */
  function takeListing(collection: string, result: SyncListing): string[] {
    const seq = orderSeq(result);
    const touched: string[] = [];
    const seen = new Set<string>();
    for (const document of result.documents) {
      if (collectionOfPath(document.path) !== collection) continue;
      seen.add(document.path);
      const entry = entryFor(document.path);
      if (seq !== undefined && !advance(entry, seq)) continue;
      takeDocument(entry, document.data);
      touched.push(document.path);
    }
    for (const entry of [...entries.values()]) {
      if (seen.has(entry.path) || collectionOfPath(entry.path) !== collection) continue;
      if (seq !== undefined && !advance(entry, seq)) continue;
      if (entry.server === undefined) continue;
      // Edited on the saved copy (or while offline), deleted in the store meanwhile: the edit goes.
      takeDocument(entry, null);
      touched.push(entry.path);
    }
    if (seq !== undefined && seq > (listedAt.get(collection) ?? -1)) listedAt.set(collection, seq);
    return touched;
  }

  /** Every collection's listing. */
  function listAll(): Promise<SyncListing[]> {
    return Promise.all(codec.collections.map((collection) => listCollection(collection)));
  }

  /**
   * Reads every document again while live (the event stream reconnected or
   * the store restarted): editing and writing go on, and what changed shows
   * as a remote edit. Retries quietly when the store does not answer.
   */
  function resyncSoon(): void {
    // While loading, the load reads everything (a resync heard meanwhile is replayed after it).
    if (disposed || loadState !== 'live') return;
    if (relistRunning) {
      relistWanted = true;
      return;
    }
    if (relistTimer !== undefined) {
      timers.clearTimeout(relistTimer);
      relistTimer = undefined;
    }
    relistWanted = false;
    relistRunning = true;
    const attempt = ++relistAttempt;
    buffered = [];
    listAll().then(
      (listings) => {
        if (attempt !== relistAttempt || disposed) return;
        relistFailures = 0;
        materialize();
        // Still running meanwhile: a resync this asks for (a new epoch, a stream that restarted) runs after it.
        const touched = new Set<string>();
        listings.forEach((result, index) => {
          for (const path of takeListing(codec.collections[index]!, result)) touched.add(path);
        });
        for (const path of replayBuffered()) touched.add(path);
        relistRunning = false;
        if (touched.size > 0) refresh([...touched], true);
        for (const entry of [...entries.values()]) sweep(entry);
        schedule();
        emitStatus();
        if (relistWanted) resyncSoon();
      },
      (error: unknown) => {
        if (attempt !== relistAttempt || disposed) return;
        materialize();
        const touched = replayBuffered();
        relistRunning = false;
        relistWanted = false;
        if (!isAccessError(syncErrorCode(error))) {
          const delay = LIVE_RECONNECT_BACKOFF_MS[Math.min(relistFailures, LIVE_RECONNECT_BACKOFF_MS.length - 1)] ?? 60_000;
          relistFailures += 1;
          relistTimer = timers.setTimeout(() => {
            relistTimer = undefined;
            resyncSoon();
          }, delay);
        }
        if (touched.length > 0) refresh(touched, true);
        schedule();
        // (What waits for the next try is not waited for.)
        emitStatus();
      },
    );
  }

  /** Applies the events heard while a listing was read; returns the paths they changed. */
  function replayBuffered(): string[] {
    const events = buffered ?? [];
    buffered = undefined;
    const touched: string[] = [];
    for (const event of events) touched.push(...takeEvent(event));
    return touched;
  }

  function stopRelist(): void {
    relistAttempt += 1;
    relistRunning = false;
    relistWanted = false;
    if (relistTimer !== undefined) timers.clearTimeout(relistTimer);
    relistTimer = undefined;
  }

  /** Recomputes the local documents of some paths and recomposes the value. */
  function refresh(paths: readonly string[], remote: boolean): void {
    let changed = false;
    for (const path of paths) {
      const entry = entries.get(path);
      const doc = entry === undefined ? undefined : viewOf(entry, true);
      const previous = local.get(path);
      if (doc === undefined) {
        if (previous === undefined) continue;
        local.delete(path);
      } else {
        if (previous !== undefined && (previous === doc || canonicalValuesEqual(previous, doc))) continue;
        local.set(path, doc);
      }
      setBytes(path, doc);
      changed = true;
      if (entry !== undefined) sweep(entry);
    }
    if (!changed) {
      emitStatus();
      return;
    }
    recompose(remote);
  }

  function recompose(remote: boolean): void {
    const previous = value;
    const composed = codec.compose(local);
    carry = composed.carry;
    value = codec.share !== undefined ? codec.share(previous, composed.value) : composed.value;
    emit({ remote, valueChanged: value !== previous, previous });
  }

  /* ------------------------------------------------------------------ load */

  const unsubscribe = transport.onChange(onRemote);

  /** Whether a load is still waiting for the store (with or without the saved copy shown). */
  function awaitingStore(): boolean {
    return loadState === 'loading' || loadState === 'cached';
  }

  function load(): void {
    if (disposed) return;
    stopRelist();
    const attempt = ++loadAttempt;
    // The saved copy stays up (and editable) while loading again.
    if (loadState !== 'cached') loadState = 'loading';
    loadSlow = false;
    buffered = [];
    clearLoadTimers();
    slowTimer = timers.setTimeout(() => {
      if (attempt !== loadAttempt || !awaitingStore()) return;
      loadSlow = true;
      if (!showSavedCopy()) emitStatus();
    }, LIVE_SNAPSHOT_TIMEOUT_MS);
    loadTimer = timers.setTimeout(() => {
      if (attempt !== loadAttempt || !awaitingStore()) return;
      loadFailed(attempt, { code: 'unavailable', message: '请求超时' });
    }, LIVE_EXTENDED_LOAD_TIMEOUT_MS);
    emitStatus();
    listAll().then(
      (listings) => {
        if (attempt !== loadAttempt || disposed) return;
        clearLoadTimers();
        // The saved copy may have been edited since the last tick.
        materialize();
        listings.forEach((result, index) => takeListing(codec.collections[index]!, result));
        loadState = 'live';
        loadFailures = 0;
        lastError = undefined;
        // Events heard while loading: in order, the ones the listing already holds are old news.
        replayBuffered();
        local = new Map();
        bytes.clear();
        totalBytes = 0;
        for (const entry of entries.values()) {
          const doc = viewOf(entry, true);
          if (doc === undefined) continue;
          local.set(entry.path, doc);
          setBytes(entry.path, doc);
        }
        recompose(true);
        schedule();
        saveCopySoon();
      },
      (error: unknown) => {
        if (attempt !== loadAttempt || disposed) return;
        loadFailed(attempt, { code: syncErrorCode(error), message: syncErrorMessage(error) });
      },
    );
  }

  function loadFailed(attempt: number, error: LiveSyncError): void {
    if (attempt !== loadAttempt) return;
    loadAttempt += 1;
    clearLoadTimers();
    buffered = [];
    lastError = error;
    const code = error.code;
    const retrying = code !== 'refused' && !isAccessError(code);
    // Out of reach (not refused): show the saved copy, if there is one, while retrying.
    if (!retrying || !showSavedCopy()) loadState = 'failed';
    if (retrying) {
      const delay = LIVE_RECONNECT_BACKOFF_MS[Math.min(loadFailures, LIVE_RECONNECT_BACKOFF_MS.length - 1)] ?? 60_000;
      loadFailures += 1;
      retryLoadTimer = timers.setTimeout(() => {
        retryLoadTimer = undefined;
        if (loadState === 'failed' || loadState === 'cached') load();
      }, delay);
    }
    emitStatus();
  }

  /**
   * Shows the saved copy while the store is out of reach. `true` when it is
   * shown (now or already); `false` without one.
   */
  function showSavedCopy(): boolean {
    if (loadState === 'cached') return true;
    if (loadState === 'live' || disposed) return false;
    const saved = readSavedCopy();
    if (saved === undefined) return false;
    loadState = 'cached';
    for (const document of saved) {
      if (!collections.has(collectionOfPath(document.path))) continue;
      const entry = entryFor(document.path);
      entry.server = document.data;
      entry.removedSeen = false;
    }
    local = new Map();
    bytes.clear();
    totalBytes = 0;
    for (const entry of entries.values()) {
      const doc = viewOf(entry, true);
      if (doc === undefined) continue;
      local.set(entry.path, doc);
      setBytes(entry.path, doc);
    }
    recompose(true);
    return true;
  }

  function readSavedCopy(): SyncDocument[] | undefined {
    try {
      return options.cache?.read();
    } catch {
      return undefined;
    }
  }

  /** The store's documents with our acknowledged writes: what the saved copy holds. */
  function confirmedDocuments(): SyncDocument[] {
    const documents: SyncDocument[] = [];
    for (const entry of entries.values()) {
      let doc = entry.server;
      for (const acked of entry.acked) doc = applyChange(doc, acked.change, entry.removedSeen);
      if (doc !== undefined) documents.push({ path: entry.path, data: doc as Record<string, unknown> });
    }
    return documents;
  }

  /** Updates the saved copy after {@link LIVE_CACHE_WRITE_DELAY_MS} (live only). */
  function saveCopySoon(): void {
    if (options.cache === undefined || loadState !== 'live' || disposed || cacheTimer !== undefined) return;
    cacheTimer = timers.setTimeout(() => {
      cacheTimer = undefined;
      saveCopyNow();
    }, LIVE_CACHE_WRITE_DELAY_MS);
  }

  function saveCopyNow(): void {
    if (options.cache === undefined || loadState !== 'live') return;
    try {
      options.cache.write(confirmedDocuments());
    } catch {
      // A full or disabled storage only loses the saved copy.
    }
  }

  function clearLoadTimers(): void {
    for (const handle of [loadTimer, slowTimer, retryLoadTimer]) if (handle !== undefined) timers.clearTimeout(handle);
    loadTimer = slowTimer = retryLoadTimer = undefined;
  }

  /* ---------------------------------------------------------------- writes */

  function sendable(entry: Entry): boolean {
    return entry.pending !== undefined && entry.inflight === undefined && entry.parked === undefined && !guarded.has(entry.path) && !heldBack(entry);
  }

  /** An edit of the order waits until the list it goes on is known (see {@link LiveCodec.order}). */
  function heldBack(entry: Entry): boolean {
    return entry.pending?.kind === 'patch' && entry.pending.from !== undefined && !caughtUp();
  }

  /** Whether the documents held are the store's as far as this page was told. */
  function caughtUp(): boolean {
    return !disposed && loadState === 'live' && !relistRunning && !relistWanted && relistTimer === undefined;
  }

  function dueAt(entry: Entry): number {
    const debounced = urgent ? 0 : Math.min(entry.lastAt + LIVE_EDIT_DEBOUNCE_MS, entry.firstAt + LIVE_EDIT_MAX_WAIT_MS);
    return Math.max(debounced, entry.notBefore);
  }

  function writing(): boolean {
    return loadState === 'live' && !readOnly && !stopped && !disposed;
  }

  /** Sets the one sync timer for the soonest due work. */
  function schedule(): void {
    if (disposed) return;
    let soonest = Infinity;
    if (writing()) {
      // (While a batch in doubt waits to be tried again nothing new goes; with no room, the next answer pumps again.)
      if (doubtful.length === 0) for (const entry of entries.values()) if (sendable(entry)) soonest = Math.min(soonest, dueAt(entry));
      if (flights.size < MAX_CONCURRENT_LIVE_WRITES) for (const flight of doubtful) soonest = Math.min(soonest, flight.notBefore);
    }
    for (const entry of entries.values()) {
      const oldest = entry.acked[0];
      if (oldest !== undefined) soonest = Math.min(soonest, oldest.at + ACKNOWLEDGED_WRITE_GRACE_MS);
    }
    if (soonest === Infinity) {
      if (syncTimer !== undefined) timers.clearTimeout(syncTimer);
      syncTimer = undefined;
      syncTimerAt = Infinity;
      return;
    }
    const now = timers.now();
    const at = Math.max(soonest, now + (urgent ? 0 : MIN_SYNC_TIMER_DELAY_MS));
    if (syncTimer !== undefined && syncTimerAt <= at) return;
    if (syncTimer !== undefined) timers.clearTimeout(syncTimer);
    syncTimerAt = at;
    syncTimer = timers.setTimeout(() => {
      syncTimer = undefined;
      syncTimerAt = Infinity;
      pump();
    }, at - now);
  }

  /** Drops acknowledged writes past their grace period. */
  function pruneAcked(now: number): void {
    const touched: string[] = [];
    for (const entry of entries.values()) {
      const before = entry.acked.length;
      if (before === 0) continue;
      entry.acked = entry.acked.filter((acked) => now - acked.at < ACKNOWLEDGED_WRITE_GRACE_MS).slice(-MAX_UNCOALESCED_ACKNOWLEDGED_WRITES);
      if (entry.acked.length !== before) touched.push(entry.path);
    }
    if (touched.length > 0) refresh(touched, true);
  }

  /** Sends what is due. */
  function pump(): void {
    if (disposed) return;
    materialize();
    const now = timers.now();
    pruneAcked(now);
    if (writing()) {
      // Oldest first. New batches only once none waits: behind one being tried they queue in the transport, which
      // hands them back unsent (`held`) if that one does not get through.
      while (flights.size < MAX_CONCURRENT_LIVE_WRITES && doubtful[0] !== undefined && doubtful[0].notBefore <= now) dispatch(doubtful.shift()!);
      const ready = doubtful.length > 0 ? [] : [...entries.values()].filter((entry) => sendable(entry) && dueAt(entry) <= now);
      ready.sort(compareEntries);
      while (ready.length > 0 && flights.size < MAX_CONCURRENT_LIVE_WRITES) {
        const batch: Entry[] = [];
        let batchBytes = 0;
        while (ready.length > 0 && batch.length < MAX_WRITES_PER_BATCH) {
          const entry = ready[0]!;
          const size = bytes.get(entry.path) ?? 256;
          if (entry.solo && batch.length > 0) break;
          if (batch.length > 0 && batchBytes + size > MAX_BATCH_BYTES) break;
          ready.shift();
          batch.push(entry);
          batchBytes += size;
          if (entry.solo) break;
        }
        send(batch);
      }
    }
    schedule();
    emitStatus();
  }

  /** Write order: changes before deletes, collections in order (deletes reversed), meta last, then age. */
  function compareEntries(a: Entry, b: Entry): number {
    const rank = (entry: Entry): number => {
      const deleting = entry.pending?.kind === 'delete';
      const collection = collectionRank.get(collectionOfPath(entry.path)) ?? codec.collections.length;
      const ordered = deleting ? codec.collections.length - collection : collection;
      return (deleting ? 1000 : 0) + ordered + (entry.path === codec.metaPath ? 0.5 : 0);
    };
    return rank(a) - rank(b) || a.seq - b.seq;
  }

  function send(batch: Entry[]): void {
    const writes: SyncWrite[] = [];
    const sent: Entry[] = [];
    for (const entry of batch) {
      let change = entry.pending;
      if (change?.kind === 'patch' && change.from !== undefined) {
        // On the order as it is now.
        const base = viewOf(entry, false);
        if (base !== undefined) change = editBetween(entry.path, base, applyChange(base, change, entry.removedSeen), false);
        if (change === undefined) setPending(entry, undefined, 0);
      }
      if (change === undefined) continue;
      let write: SyncWrite;
      let inflight: Change = change;
      if (change.kind === 'delete') write = { op: 'delete', path: entry.path };
      else if (change.replace) write = { op: 'set', path: entry.path, data: keepsNulls ? change.patch : removeNullMergePatchFields(change.patch) };
      else {
        const base = viewOf(entry, false);
        if (base === undefined || (entry.server === undefined && entry.removedSeen)) {
          itemGone(entry);
          refresh([entry.path], true);
          continue;
        }
        if (countMergePatchTombstones(change.patch) > MAX_MERGE_PATCH_TOMBSTONES) {
          const data = applyJsonMergePatch(base, change.patch);
          write = { op: 'set', path: entry.path, data };
          inflight = { kind: 'patch', patch: data, replace: true };
        } else write = { op: 'update', path: entry.path, patch: change.patch };
      }
      entry.inflight = inflight;
      entry.pending = undefined;
      entry.firstAt = 0;
      writes.push(write);
      sent.push(entry);
    }
    if (writes.length === 0) return;
    dispatch({ entries: sent, writes, settled: false, timer: undefined, again: false, notBefore: 0 });
  }

  /** Hands one batch to the transport. */
  function dispatch(flight: Flight): void {
    flights.add(flight);
    flight.timer = timers.setTimeout(() => settle(flight, { code: 'unavailable', error: new Error('写入超时') }), STUCK_WRITE_TIMEOUT_MS);
    let request: Promise<SyncReceipt | void>;
    try {
      request = transport.write(flight.writes, flight.again);
    } catch (error) {
      request = Promise.reject(error);
    }
    request.then(
      (receipt) => settle(flight, undefined, receipt),
      (error: unknown) => settle(flight, { code: syncErrorCode(error), error }),
    );
  }

  /** Puts an in-flight change back in front of the pending one. */
  function restorePending(entry: Entry, now: number): void {
    const inflight = entry.inflight;
    entry.inflight = undefined;
    if (inflight === undefined) return;
    if (entry.pending === undefined) {
      entry.pending = inflight;
      entry.firstAt = now;
      entry.lastAt = now;
      entry.seq = ++seqCounter;
      return;
    }
    const base = viewOf(entry, false);
    const target = applyChange(applyChange(base, inflight, entry.removedSeen), entry.pending, entry.removedSeen);
    const replace = (inflight.kind === 'patch' && inflight.replace) || (entry.pending.kind === 'patch' && entry.pending.replace) || inflight.kind === 'delete';
    entry.pending = editBetween(entry.path, base, target, replace);
    if (entry.pending === undefined) entry.firstAt = 0;
  }

  /** The `seq` of a write's answer that names its documents, when the store keeps an order. */
  function receiptSeq(receipt: SyncReceipt | void): number | undefined {
    if (receipt === undefined || !isPlainRecord(receipt.documents)) return undefined;
    return orderSeq(receipt);
  }

  /** Takes a written document as the store answered it (unless something newer is known). */
  function takeStored(entry: Entry, write: SyncWrite, receipt: SyncReceipt, seq: number, now: number): void {
    const stored = receipt.documents[entry.path];
    if (stored === undefined || !advance(entry, seq)) return;
    if (write.op === 'update' && entry.server === undefined && entry.removedSeen) {
      // Deleted before the update landed: the store now holds a stub; remove it.
      itemGone(entry);
      setPending(entry, DELETE, now);
      entry.notBefore = 0;
    }
    entry.server = stored ?? undefined;
    entry.removedSeen = false;
  }

  function settle(flight: Flight, failure: { code: SyncErrorCode; error: unknown } | undefined, receipt?: SyncReceipt | void): void {
    if (flight.settled) return;
    flight.settled = true;
    if (flight.timer !== undefined) timers.clearTimeout(flight.timer);
    // The answer recomposes the value: an edit made since the last tick is staged first (while its base is still in flight), or it would be lost.
    if (!disposed) materialize();
    flights.delete(flight);
    if (disposed) return;
    const now = timers.now();
    if (failure === undefined) {
      backpressureSince = undefined;
      lastSyncedAt = now;
      if (lastError !== undefined && lastError.code !== 'refused') lastError = undefined;
      const seq = receiptSeq(receipt);
      flight.writes.forEach((write, index) => {
        const entry = flight.entries[index]!;
        const change = entry.inflight;
        entry.inflight = undefined;
        entry.failures = 0;
        entry.solo = false;
        if (change === undefined) return;
        if (seq !== undefined) {
          takeStored(entry, write, receipt as SyncReceipt, seq, now);
          return;
        }
        if (write.op === 'delete') {
          entry.server = undefined;
          entry.removedSeen = false;
        } else if (write.op === 'set') {
          entry.server = write.data;
          entry.removedSeen = false;
        } else if (entry.server === undefined && entry.removedSeen) {
          // Deleted while the update flew: the store may now hold a stub; remove it.
          itemGone(entry);
          setPending(entry, DELETE, now);
          entry.notBefore = 0;
        } else entry.server = applyJsonMergePatch(entry.server, write.patch);
        entry.acked.push({ change, at: now });
        if (entry.acked.length > MAX_UNCOALESCED_ACKNOWLEDGED_WRITES) entry.acked.shift();
      });
      if (seq !== undefined) for (const entry of flight.entries) sweep(entry);
      refresh(
        flight.entries.map((entry) => entry.path),
        false,
      );
    } else handleFailure(flight, failure.code, failure.error, now);
    if (urgent && flushIdle()) urgent = false;
    pump();
    resolveFlushWaiters();
  }

  function handleFailure(flight: Flight, code: SyncErrorCode, error: unknown, now: number): void {
    const why = syncErrorMessage(error);
    lastError = { code, message: why, path: flight.entries.length === 1 ? flight.entries[0]!.path : undefined };
    if (isAccessError(code)) {
      for (const entry of flight.entries) restorePending(entry, now);
      stopped = true;
      return;
    }
    if (code === 'invalid' || code === 'not_found') {
      if (flight.entries.length > 1) {
        for (const entry of flight.entries) {
          restorePending(entry, now);
          entry.solo = true;
          entry.notBefore = 0;
          entry.firstAt = entry.lastAt = 0;
        }
        return;
      }
      const entry = flight.entries[0]!;
      const write = flight.writes[0]!;
      if (write.op === 'update' && (code === 'not_found' || (entry.server === undefined && entry.removedSeen))) {
        entry.inflight = undefined;
        itemGone(entry);
        refresh([entry.path], true);
        return;
      }
      restorePending(entry, now);
      entry.parked = { message: LIVE_MESSAGES.cannotStore(why), refused: false };
      return;
    }
    // Never sent (an earlier batch did not get through): back to waiting, behind that one.
    if (!flight.again && (error as { held?: unknown } | null)?.held === true) {
      for (const entry of flight.entries) {
        restorePending(entry, now);
        entry.notBefore = 0;
      }
      return;
    }
    const busy = code === 'resource_exhausted';
    if (busy) backpressureSince ??= now;
    // The transport says the store does not have this batch (no request went out, or it was turned away on the way):
    // nothing is in doubt, so it goes back to waiting, where it cancels and merges like any other change and holds
    // nothing else up. (A batch already in doubt stays so, whatever this attempt did.)
    const notWritten = !flight.again && (error as { notWritten?: unknown } | null)?.notWritten === true;
    // `unavailable`: no answer came, so the store may have the batch. Merged back and sent anew it would
    // write again over what others changed since; the same batch again is one the store can recognize.
    // Once in doubt, only an answer about the writes themselves ends it (being busy is not one).
    if ((code === 'unavailable' && !notWritten) || (flight.again && busy)) {
      let notBefore = now;
      for (const entry of flight.entries) {
        entry.failures += 1;
        notBefore = Math.max(notBefore, now + retryDelay(entry.failures, busy));
      }
      doubtful.push({ entries: flight.entries, writes: flight.writes, settled: false, timer: undefined, again: true, notBefore });
      return;
    }
    for (const entry of flight.entries) {
      restorePending(entry, now);
      entry.failures += 1;
      entry.notBefore = now + retryDelay(entry.failures, busy);
    }
  }

  function retryDelay(failures: number, busy: boolean): number {
    if (busy) return Math.min(BACKPRESSURE_RETRY_MAX_MS, BACKPRESSURE_RETRY_BASE_MS * 2 ** (failures - 1));
    if (failures === 1) return INITIAL_WRITE_RETRY_JITTER_MS[0] + timers.random() * (INITIAL_WRITE_RETRY_JITTER_MS[1] - INITIAL_WRITE_RETRY_JITTER_MS[0]);
    return Math.min(WRITE_RETRY_MAX_MS, WRITE_RETRY_BASE_MS * 2 ** Math.max(0, failures - 2));
  }

  /* ---------------------------------------------------------- unsent changes */

  /** A change as a write (the way {@link send} would send it). */
  function writeOf(path: string, change: Change): SyncWrite {
    if (change.kind === 'delete') return { op: 'delete', path };
    if (change.replace) return { op: 'set', path, data: keepsNulls ? change.patch : removeNullMergePatchFields(change.patch) };
    return { op: 'update', path, patch: change.patch };
  }

  /** Tells the store what it has not confirmed ({@link SyncTransport.unsent}), when that changed. */
  function tellUnsent(): void {
    if (transport.unsent === undefined || disposed) return;
    const waiting = [...entries.values()].filter((entry) => entry.pending !== undefined || entry.inflight !== undefined);
    if (waiting.length === 0 && toldUnsent.length === 0) return;
    const held = waiting.sort((a, b) => a.lastAt - b.lastAt || a.seq - b.seq).flatMap((entry) => [entry, entry.server, entry.inflight, entry.pending]);
    if (held.length === toldUnsent.length && held.every((one, index) => one === toldUnsent[index])) return;
    toldUnsent = held;
    const list: SyncUnsent[] = [];
    for (const entry of waiting) {
      if (entry.inflight !== undefined) {
        let base = entry.server;
        for (const acked of entry.acked) base = applyChange(base, acked.change, entry.removedSeen);
        list.push({ write: writeOf(entry.path, entry.inflight), base, sent: true });
      }
      let change = entry.pending;
      const base = viewOf(entry, false);
      if (change?.kind === 'patch' && change.from !== undefined && base !== undefined) change = editBetween(entry.path, base, applyChange(base, change, entry.removedSeen), false);
      if (change !== undefined) list.push({ write: writeOf(entry.path, change), base, sent: false });
    }
    transport.unsent(list);
  }

  /* ----------------------------------------------------------------- flush */

  function flushIdle(): boolean {
    if (flights.size > 0 || directWrites > 0) return false;
    if (!writing()) return true;
    const now = timers.now();
    // What is behind a batch in doubt waits with it.
    if (doubtful.length > 0) return doubtful[0]!.notBefore > now;
    for (const entry of entries.values()) if ((sendable(entry) || ((relistRunning || relistWanted) && heldBack(entry))) && entry.failures === 0 && entry.notBefore <= now) return false;
    return !unmaterialized;
  }

  function resolveFlushWaiters(): void {
    if (flushWaiters.length === 0 || !flushIdle()) return;
    urgent = false;
    const waiters = flushWaiters;
    flushWaiters = [];
    for (const resolve of waiters) resolve();
  }

  function flush(): Promise<void> {
    materialize();
    // Something new waits behind a batch in doubt (the person is still here, or the page is going; the network may
    // be back): try that batch now, what waits goes right behind it.
    if (doubtful.length > 0 && [...entries.values()].some(sendable)) doubtful[0]!.notBefore = 0;
    if (flushIdle()) return Promise.resolve();
    urgent = true;
    for (const entry of entries.values()) if (sendable(entry)) entry.notBefore = 0;
    for (const flight of doubtful) flight.notBefore = 0;
    const done = new Promise<void>((resolve) => flushWaiters.push(resolve));
    pump();
    resolveFlushWaiters();
    return done;
  }

  function retry(): void {
    if (disposed) return;
    if (loadState === 'failed' || loadState === 'cached') {
      loadFailures = 0;
      load();
      return;
    }
    for (const entry of entries.values()) {
      if (entry.parked !== undefined && !entry.parked.refused) entry.parked = undefined;
      entry.notBefore = 0;
    }
    for (const flight of doubtful) flight.notBefore = 0;
    pump();
  }

  /* ------------------------------------------------------ write promises */

  /** `true` when stored, a {@link LiveWriteError} when it never will be, `undefined` while waiting. */
  function writeOutcome(paths: readonly string[]): true | LiveWriteError | undefined {
    if (disposed) return new LiveWriteError('disposed', '文档已关闭。');
    if (stopped) return new LiveWriteError(lastError?.code ?? 'not_writer', LIVE_MESSAGES.accessEnded);
    if (readOnly) return new LiveWriteError('readonly', LIVE_MESSAGES.readOnly);
    let waiting = false;
    for (const path of paths) {
      const entry = entries.get(path);
      if (entry === undefined || (entry.pending === undefined && entry.inflight === undefined)) continue;
      if (entry.parked !== undefined && entry.inflight === undefined) {
        return new LiveWriteError(entry.parked.refused ? 'refused' : (lastError?.code ?? 'invalid'), entry.parked.message, path);
      }
      waiting = true;
    }
    return waiting || unmaterialized ? undefined : true;
  }

  function settleWriteWaiters(): void {
    if (writeWaiters.length === 0) return;
    const waiting: WriteWaiter[] = [];
    for (const waiter of writeWaiters) {
      const outcome = writeOutcome(waiter.paths);
      if (outcome === undefined) waiting.push(waiter);
      else if (outcome === true) waiter.resolve();
      else waiter.reject(outcome);
    }
    writeWaiters = waiting;
  }

  function whenWritten(paths: readonly string[]): Promise<void> {
    materialize();
    const outcome = writeOutcome(paths);
    if (outcome === true) return Promise.resolve();
    if (outcome !== undefined) return Promise.reject(outcome);
    return new Promise<void>((resolve, reject) => writeWaiters.push({ paths: [...paths], resolve, reject }));
  }

  async function writeNow(writes: readonly SyncWrite[]): Promise<void> {
    if (writes.length === 0) return;
    const paths = writes.map((write) => write.path);
    if (!canEdit()) {
      const outcome = writeOutcome(paths);
      throw outcome instanceof LiveWriteError ? outcome : new LiveWriteError('unavailable', LIVE_MESSAGES.loading);
    }
    for (const path of paths) {
      const entry = entries.get(path);
      if (entry !== undefined && sendable(entry)) entry.notBefore = 0;
    }
    for (const flight of doubtful) if (flight.entries.some((entry) => paths.includes(entry.path))) flight.notBefore = 0;
    urgent = true;
    pump();
    await whenWritten(paths);
    if (loadState !== 'live') throw new LiveWriteError('unavailable', LIVE_MESSAGES.unreachableLater);
    for (const path of paths) guarded.set(path, (guarded.get(path) ?? 0) + 1);
    directWrites += 1;
    emitStatus();
    let timer: TimerHandle | undefined;
    let receipt: SyncReceipt | void;
    try {
      receipt = await new Promise<SyncReceipt | void>((resolve, reject) => {
        timer = timers.setTimeout(() => reject(Object.assign(new Error('写入超时'), { code: 'unavailable' })), STUCK_WRITE_TIMEOUT_MS);
        let request: Promise<SyncReceipt | void>;
        try {
          request = transport.write([...writes]);
        } catch (error) {
          request = Promise.reject(error);
        }
        request.then(resolve, reject);
      });
    } catch (error) {
      const code = syncErrorCode(error);
      if (!disposed) {
        lastError = { code, message: syncErrorMessage(error), ...(paths.length === 1 ? { path: paths[0] } : {}) };
        if (isAccessError(code)) stopped = true;
      }
      throw new LiveWriteError(code, syncErrorMessage(error), paths.length === 1 ? paths[0] : undefined);
    } finally {
      if (timer !== undefined) timers.clearTimeout(timer);
      directWrites -= 1;
      for (const path of paths) {
        const count = (guarded.get(path) ?? 1) - 1;
        if (count <= 0) guarded.delete(path);
        else guarded.set(path, count);
      }
      if (!disposed) {
        if (urgent && flushIdle()) urgent = false;
        pump();
        resolveFlushWaiters();
      }
    }
    if (disposed) return;
    const now = timers.now();
    materialize();
    lastSyncedAt = now;
    if (lastError !== undefined && lastError.code !== 'refused') lastError = undefined;
    const seq = receiptSeq(receipt);
    if (seq !== undefined) {
      const stored = (receipt as SyncReceipt).documents;
      for (const path of new Set(paths)) {
        const entry = entryFor(path);
        const data = stored[path];
        if (data === undefined || !advance(entry, seq)) continue;
        entry.server = data ?? undefined;
        entry.removedSeen = false;
      }
      refresh(paths, false);
      schedule();
      return;
    }
    for (const write of writes) {
      const entry = entryFor(write.path);
      let change: Change;
      if (write.op === 'delete') {
        entry.server = undefined;
        change = DELETE;
      } else if (write.op === 'set') {
        entry.server = write.data;
        change = { kind: 'patch', patch: write.data, replace: true };
      } else {
        entry.server = applyJsonMergePatch(entry.server, write.patch);
        change = { kind: 'patch', patch: write.patch, replace: false };
      }
      entry.removedSeen = false;
      entry.acked.push({ change, at: now });
      if (entry.acked.length > MAX_UNCOALESCED_ACKNOWLEDGED_WRITES) entry.acked.shift();
    }
    refresh(paths, false);
    schedule();
  }

  /* --------------------------------------------------------------- status */

  function pendingCount(): number {
    let count = 0;
    for (const entry of entries.values()) if (entry.pending !== undefined || entry.inflight !== undefined) count += 1;
    return count + (unmaterialized ? 1 : 0);
  }

  /** The parked documents, as {@link LiveSnapshot.parked} lists them (same rule as the status: parked with a change waiting). */
  function parkedList(): LiveParked[] {
    const list: LiveParked[] = [];
    for (const entry of entries.values()) {
      if (entry.parked !== undefined && entry.pending !== undefined) list.push({ path: entry.path, message: entry.parked.message, refused: entry.parked.refused });
    }
    return list.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  function buildSnapshot(): LiveSnapshot<T> {
    const pending = pendingCount();
    let refusal: string | undefined;
    for (const entry of entries.values()) if (entry.parked?.refused === true && entry.pending !== undefined) refusal ??= entry.parked.message;
    const parkedNow = parkedList();
    if (!sameParked(shownParked, parkedNow)) shownParked = parkedNow;
    const base = {
      value,
      loadState,
      readOnly: readOnly || stopped,
      pending,
      parked: shownParked,
      flights: flights.size + directWrites,
      ...(refusal !== undefined ? { refusal } : {}),
      ...(notice !== undefined ? { notice } : {}),
      ...(lastSyncedAt !== undefined ? { lastSyncedAt } : {}),
      ...(lastError !== undefined ? { lastError } : {}),
    };
    if (loadState === 'loading') return { ...base, status: 'loading', message: loadSlow ? LIVE_MESSAGES.loadingSlow : LIVE_MESSAGES.loading, retryable: false };
    if (loadState === 'failed') return { ...base, status: 'error', message: LIVE_MESSAGES.loadFailed, retryable: lastError === undefined || !isAccessError(lastError.code as SyncErrorCode) };
    if (loadState === 'cached') {
      const message = readOnly || stopped ? LIVE_MESSAGES.cachedReadOnly : pending > 0 ? LIVE_MESSAGES.cachedEdits : LIVE_MESSAGES.cached;
      return { ...base, status: readOnly || stopped ? 'readonly' : 'cached', message, retryable: true };
    }
    if (stopped) return { ...base, status: 'error', message: LIVE_MESSAGES.accessEnded, retryable: false };
    if (readOnly) return { ...base, status: 'readonly', message: LIVE_MESSAGES.readOnly, retryable: false };
    let parked: Parked | undefined;
    let failing = false;
    for (const entry of entries.values()) {
      if (entry.parked !== undefined && entry.pending !== undefined) parked ??= entry.parked;
      if (entry.failures > 0 && (entry.pending !== undefined || entry.inflight !== undefined)) failing = true;
    }
    if (parked !== undefined) {
      return {
        ...base,
        status: 'error',
        message: `${parked.message} ${LIVE_MESSAGES.parkedSuffix}`,
        hint: parked.refused ? LIVE_MESSAGES.refusedHint : LIVE_MESSAGES.retryHint,
        retryable: !parked.refused,
      };
    }
    if (backpressureSince !== undefined && failing) {
      const long = timers.now() - backpressureSince >= BACKPRESSURE_ERROR_AFTER_MS;
      return { ...base, status: long ? 'error' : 'offline', message: LIVE_MESSAGES.busy, retryable: true };
    }
    if (failing) return { ...base, status: 'offline', message: base.flights > 0 ? LIVE_MESSAGES.unreachableNow : LIVE_MESSAGES.unreachableLater, retryable: true };
    if (base.flights > 0) return { ...base, status: 'saving', message: LIVE_MESSAGES.saving, retryable: false };
    if (pending > 0) return { ...base, status: 'dirty', message: LIVE_MESSAGES.waiting(pending), retryable: false };
    return {
      ...base,
      status: 'ready',
      message: lastSyncedAt !== undefined ? LIVE_MESSAGES.syncedAt(formatTime(lastSyncedAt)) : LIVE_MESSAGES.synced,
      hint: LIVE_MESSAGES.syncedHint,
      retryable: false,
    };
  }

  function sameParked(a: readonly LiveParked[], b: readonly LiveParked[]): boolean {
    return a.length === b.length && a.every((one, i) => one.path === b[i]!.path && one.message === b[i]!.message && one.refused === b[i]!.refused);
  }

  function sameSnapshot(a: LiveSnapshot<T>, b: LiveSnapshot<T>): boolean {
    return (
      a.parked === b.parked &&
      a.value === b.value &&
      a.loadState === b.loadState &&
      a.status === b.status &&
      a.message === b.message &&
      a.hint === b.hint &&
      a.retryable === b.retryable &&
      a.readOnly === b.readOnly &&
      a.pending === b.pending &&
      a.flights === b.flights &&
      a.refusal === b.refusal &&
      a.notice === b.notice &&
      a.lastSyncedAt === b.lastSyncedAt &&
      a.lastError === b.lastError
    );
  }

  function emit(change: LiveChange<T>): void {
    saveCopySoon();
    tellUnsent();
    settleWriteWaiters();
    // What was waiting may have gone without being sent: undone, removed, or the same as someone else's by now.
    resolveFlushWaiters();
    const next = buildSnapshot();
    if (!change.valueChanged && sameSnapshot(snapshot, next)) return;
    snapshot = next;
    for (const listener of [...listeners]) listener(change);
  }

  function emitStatus(): void {
    emit({ remote: false, valueChanged: false, previous: value });
  }

  /* ------------------------------------------------------------------ API */

  load();

  return {
    getSnapshot: () => snapshot,
    value: () => value,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    commit,
    canEdit,
    flush,
    whenWritten,
    writeNow,
    retry,
    setReadOnly(next) {
      if (readOnly === next) return;
      readOnly = next;
      if (!readOnly) schedule();
      emitStatus();
    },
    documentBytes: () => {
      materialize();
      return totalBytes;
    },
    caughtUp,
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      clearLoadTimers();
      stopRelist();
      if (cacheTimer !== undefined) {
        timers.clearTimeout(cacheTimer);
        cacheTimer = undefined;
        saveCopyNow();
      }
      for (const handle of [syncTimer, materializeTimer]) if (handle !== undefined) timers.clearTimeout(handle);
      for (const flight of flights) if (flight.timer !== undefined) timers.clearTimeout(flight.timer);
      flights = new Set();
      doubtful = [];
      listeners.clear();
      const waiters = flushWaiters;
      flushWaiters = [];
      for (const resolve of waiters) resolve();
      settleWriteWaiters();
    },
  };
}
