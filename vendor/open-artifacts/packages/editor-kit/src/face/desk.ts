// 已修改（Coda Artifacts）：新增文件。各张文件卡要的样子从这里取：同一份只取一次，旧了重取，晚到的不要。见 vendor/open-artifacts/CHANGES.md。
/**
 * 一块板用一个。卡片说要看哪一份的哪一处（{@link Desk.see}），有了、换了就告诉它；卡片走了就松手。
 *
 * - 同一份、同一处几张卡合用一次请求，最后一张走了才掐；整块板同时最多 SAME_TIME 个请求，多的排队。
 * - 每一份带一个号。旧了、没人看了，号就往上走，路上的回答回来时号对不上，扔掉。
 * - 宿主说旧了：当场告诉看着的（`old`），核对过了才又算数。有人看着的过 STALE_MS 重取，其间再说不往后推；没人看的只记着，回来看时再取，不先给旧的。`null` 是全部（刚连上，漏听了什么说不准），马上带着手上的 `rev` 核对。
 * - 新的取到以前，手上的一直留着（卡片画着的不撤，核对时也用得上）。没人看的最近 KEPT 份也留着。
 * - 眼下取不到的（目录还没好、模块在关、断线）隔 RETRY_MS 再要；这里没人答这个的（404）等下次连上再要。
 *
 * 交像素的格式（图片）同一份也只分一格：按看着的几张里最大的那张要。手上的不够清楚了（画面放大了、卡拉大了），停稳 {@link SHARPEN_MS} 再换一张大的，不往小换；
 * 手上的留着画到新的画好。不碰页面，所以能单测。
 */
import type { Face, FaceAsk, FacesCapability } from '@openartifactsai/runtime';
import type { StartClock } from '../frame/start.ts';

export const SAME_TIME = 6;
export const KEPT = 30;
export const STALE_MS = 300;
export const SHARPEN_MS = 300;
export const RETRY_MS: readonly number[] = [1000, 3000, 10_000];

/** 取到了的一份。 */
export type Held = Extract<Face, { kind: 'drawn' | 'pixels' }>;
/** 哪一份的哪一处。 */
export type Place = Pick<FaceAsk, 'path' | 'at'>;
/** 眼下多大、深浅。 */
export type Size = Pick<FaceAsk, 'width' | 'height' | 'dark'>;

/** 一张卡现在该是什么：`face` 手上的样子；`problem` 看不到里面，为什么；`lost` 没有算数的样子，这里也没人答。都没有就是还在等。 */
export interface Seen {
  face: Held | null;
  problem: { code: string; message: string } | null;
  lost: boolean;
  /** 手上的说是旧了，还没核对：画着的留着，还没画的别画。 */
  old: boolean;
}

export interface Desk {
  /** 要看 `place`；`size` 每次去取时现问。手上有没旧的当场就告诉。回答松手的函数，之后不再告诉它。 */
  see(place: Place, size: () => Size, tell: (seen: Seen) => void): () => void;
  /** 看着 `place` 的要得大了没有：交像素的那一份不够清楚了就过一会儿换一张。 */
  sharper(place: Place): void;
  /** 交来的地址取不到图：不带手上的那一版再要一次。 */
  again(place: Place): void;
  /** 现在有几个请求在路上、几个在排队、留着几份、几张卡看着（测试核对）。 */
  count(): { asking: number; waiting: number; kept: number; watched: number };
  close(): void;
}

interface Eye {
  size: () => Size;
  tell: (seen: Seen) => void;
}
interface Entry extends Omit<Seen, 'old'> {
  place: Place;
  /** 手上的是不是最新的。 */
  fresh: boolean;
  turn: number;
  tries: number;
  eyes: Set<Eye>;
  /** 上一次要的长边。 */
  asked: number;
  /** 下一次不带手上的那一版。 */
  blind: boolean;
  /** 掐掉路上的那一次。 */
  stop: (() => void) | null;
  timer: { for: 'stale' | 'retry' | 'size'; id: unknown } | null;
}

const keyOf = ({ path, at }: Place): string => JSON.stringify([path, at ?? null]);
const nth = (list: readonly number[], n: number): number => list[Math.min(n, list.length - 1)]!;
const long = ({ width, height }: Size): number => Math.max(width, height);
/** 看着的几张里要得最大的那张要多大。 */
const biggest = ({ eyes }: Entry): Size => [...eyes].map((eye) => eye.size()).reduce((most, size) => (long(size) > long(most) ? size : most));

export function createDesk({ host, clock }: { host: Pick<FacesCapability, 'ask' | 'onStale'>; clock: StartClock }): Desk {
  const entries = new Map<string, Entry>(); // 没人看的里面，越靠前走得越早
  let line: Entry[] = [];
  let busy = 0;
  let closed = false;

  const seen = ({ face, problem, lost, fresh }: Entry): Seen => ({ face, problem, lost, old: !fresh });
  const tell = (entry: Entry): void => {
    for (const eye of [...entry.eyes]) if (entry.eyes.has(eye)) eye.tell(seen(entry));
  };
  const rest = (entry: Entry): void => {
    if (entry.timer) clock.clearTimeout(entry.timer.id);
    entry.timer = null;
  };
  const wait = (entry: Entry, what: 'stale' | 'retry' | 'size', ms: number): void => {
    rest(entry);
    const id = clock.setTimeout(() => {
      entry.timer = null;
      need(entry);
    }, ms);
    entry.timer = { for: what, id };
  };
  /** 路上的、排着的都不要了。 */
  const drop = (entry: Entry): void => {
    entry.turn += 1;
    line = line.filter((one) => one !== entry);
    entry.stop?.();
  };
  const need = (entry: Entry): void => {
    if (closed || entry.stop || line.includes(entry)) return;
    line.push(entry);
    pump();
  };
  const pump = (): void => {
    while (!closed && busy < SAME_TIME && line.length > 0) void go(line.shift()!);
  };
  /** 在等着重取、在路上、在排队的不用另排：去取的时候现问多大，回来再看一眼。 */
  const sharpen = (entry: Entry): void => {
    if (closed || entry.face?.kind !== 'pixels' || !entry.fresh || entry.eyes.size === 0 || entry.stop || line.includes(entry)) return;
    if (entry.timer && entry.timer.for !== 'size') return;
    const want = long(biggest(entry));
    if (want <= entry.asked) return rest(entry);
    wait(entry, 'size', SHARPEN_MS);
  };

  async function go(entry: Entry): Promise<void> {
    const turn = entry.turn;
    const controller = new AbortController();
    busy += 1;
    // 掐掉了就不占位置：对面答不答是它的事。
    const stop = (): void => {
      if (entry.stop !== stop) return;
      entry.stop = null;
      busy -= 1;
      controller.abort();
      pump();
    };
    entry.stop = stop;
    const size = biggest(entry);
    entry.asked = long(size);
    const have = entry.blind ? undefined : entry.face?.rev;
    let face: Face | null = null;
    let code: string | undefined;
    try {
      face = await host.ask({ ...entry.place, ...size, ...(have === undefined ? {} : { have }), signal: controller.signal });
      // 手上没有却说没变：当没答，再要一次。
      if (face.kind === 'same' && face.rev !== entry.face?.rev) code = 'unavailable';
    } catch (error) {
      code = (error as { code?: string }).code ?? 'unavailable';
      if (entry.turn === turn && code === 'invalid') console.warn(`取不到文件的样子：${(error as Error).message}`);
    }
    if (entry.turn !== turn) return;
    stop();
    if (code !== undefined) {
      if (code !== 'not_found' && code !== 'invalid') return wait(entry, 'retry', nth(RETRY_MS, entry.tries++));
      entry.lost = true;
      return tell(entry);
    }
    Object.assign(entry, { fresh: true, tries: 0, lost: false, blind: false });
    if (face!.kind === 'same') {
      const { run, url } = face!;
      entry.face = { ...entry.face!, ...(run ? { run } : {}), ...(url ? { url } : {}) } as Held;
    } else if (face!.kind === 'none') Object.assign(entry, { face: null, problem: face!.problem });
    else Object.assign(entry, { face, problem: null });
    tell(entry);
    sharpen(entry);
  }

  const off = host.onStale((paths) => {
    for (const entry of [...entries.values()]) {
      if (paths !== null && !paths.includes(entry.place.path)) continue;
      drop(entry);
      Object.assign(entry, { fresh: false, tries: 0 });
      tell(entry);
      if (entry.eyes.size === 0) continue;
      if (paths === null) {
        rest(entry);
        need(entry);
      } else if (entry.timer?.for !== 'stale') wait(entry, 'stale', STALE_MS);
    }
  });

  return {
    see(place, size, told) {
      const key = keyOf(place);
      let entry = entries.get(key);
      if (!entry) {
        entry = { place, face: null, problem: null, lost: false, fresh: false, turn: 0, tries: 0, eyes: new Set(), asked: 0, blind: false, stop: null, timer: null };
        entries.set(key, entry);
      }
      const mine = entry;
      const eye: Eye = { size, tell: told };
      const first = mine.eyes.size === 0;
      mine.eyes.add(eye);
      if (first) mine.lost = false;
      if (mine.fresh || mine.lost) told(seen(mine));
      if (first && !mine.fresh) need(mine);
      else sharpen(mine);
      return () => {
        if (!mine.eyes.delete(eye) || mine.eyes.size > 0 || closed) return;
        drop(mine);
        rest(mine);
        mine.tries = 0;
        entries.delete(key);
        if (!mine.face && !mine.problem) return;
        entries.set(key, mine);
        const idle = [...entries].filter(([, one]) => one.eyes.size === 0);
        for (const [old] of idle.slice(0, Math.max(0, idle.length - KEPT))) entries.delete(old);
      };
    },
    sharper(place) {
      const entry = entries.get(keyOf(place));
      if (entry) sharpen(entry);
    },
    again(place) {
      const entry = entries.get(keyOf(place));
      if (!entry || entry.eyes.size === 0) return;
      entry.blind = true;
      rest(entry);
      need(entry);
    },
    count: () => ({ asking: busy, waiting: line.length, kept: entries.size, watched: [...entries.values()].reduce((sum, { eyes }) => sum + eyes.size, 0) }),
    close() {
      closed = true;
      off();
      line = [];
      for (const entry of entries.values()) {
        drop(entry);
        rest(entry);
        entry.eyes.clear();
      }
      entries.clear();
    },
  };
}
