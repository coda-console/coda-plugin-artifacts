// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
// 走带：照一张谱把一块一块的声音排进 Web Audio。
//
// 谱（Sheet）：每一行从第几帧到第几帧放哪段录音的哪里。剪、挪、切版本对它都是换一张谱；它不认识改动，也不认识文件。
// - 时间一律是整数帧，换成秒只在交给 Web Audio 的那一下，免得越加越偏。
// - 2 秒一块，缓 20 秒；要用得早的先取，一次最多取几块，不再用得着的不取了。
// - 起步等齐各行头半秒要用的块，最多 3 秒，谁也不抢跑。起步提前量和「算晚了」的门槛是两个数：同一个数时，起步就各少几毫秒。
// - 块没赶上，只有那一行少那一截，别的照放，并且报出来；后面的仍对着时间放。
// - 叫停的源不立刻摘线：摘了线的永远走不到「放完」，它那块声音就一直占着内存。放完时自己摘。
// - 换过去的那一下接不上的（就在播放头这儿改的、放着放着停下的），那一行的音量先滑到零、换完再滑回来：不然波形当中断开，爆一声。
//   接得上的、本来就是谱上一道剪口的不滑，逐采样照谱。
// - 换谱只重排从某一刻起不一样了的那几行，别的行一个源都不碰；先把眼下要用的块取到手再一起换。

/** 一截：现在的第 start 帧到第 end 帧（不含），放录音 media 从第 from 帧起的那些。 */
export interface Piece { start: number; end: number; media: string; from: number }
/** 一行里不叠，照先后。同一条轨可以有几行，音量按轨给。 */
export interface Row { key: string; track: string; pieces: readonly Piece[] }
export interface Sheet { length: number; lanes: readonly Row[] }
/** 没放出来的一截，照现在的帧。late 是晚到了，failed 是取不到。 */
export interface Gap { track: string; start: number; end: number; why: 'late' | 'failed' }

export interface Options {
  /** 走带的采样率。 */
  rate: number;
  /** 录音从第 from 帧起的 frames 帧，每个声道一串；录音没那么长就给得短。取不到就抛，过一会儿再来要。 */
  load(media: string, from: number, frames: number, signal: AbortSignal): Promise<Float32Array<ArrayBuffer>[]>;
  /** 放、停、等、缺口有变。位置一直在走，不为它叫；自己停下来的带着为什么。 */
  changed?(event: { ended?: true; refused?: true }): void;
  /** 下面几样测试换掉。 */
  context?(rate: number): AudioContext;
  hush?(): Hush;
  timing?: Timing;
}
/** rest：走开了先停住，回来还是它接着放。 */
export interface Hush { start(): void; rest(): void; stop(): void }
export interface Timing { now(): number; every(ms: number, run: () => void): () => void; after(ms: number, run: () => void): () => void }

const CHUNK_S = 2;
const AHEAD_S = 20;
/** 缓着的总共最多这么多字节，轨多了就少缓几秒；再少也有 AHEAD_LEAST_S：页面藏着时定时器两秒才走一次。 */
const AHEAD_BYTES = 96 * 1024 * 1024;
const AHEAD_LEAST_S = 6;
const LEAD_S = 0.05;
const LATE_S = 0.015;
const HEAD_S = 0.5;
const SWAP_S = 2;
const WAIT_MS = 3000;
const TICK_MS = 100;
const AT_ONCE = 8;
const RETRY_MS = [250, 500, 1000, 2000, 4000];
const RAMP_S = 0.01;
/** 接不上的地方，先滑到零、再滑回来，各这么久。 */
const DIP_S = 0.005;
/** 停了这么久才让声音设备歇着：叫停的源要等它再走几步才放得掉。 */
const REST_MS = 1000;

interface Slice { c: number; end: number; media: string; from: number }
interface Source { node: AudioBufferSourceNode; c: number; end: number; media: string; from: number }
interface Voice {
  row: Row;
  gain: GainNode | null;
  /** 排进去、还没放完的。 */
  live: Set<Source>;
  /** 算出来了、声音还没到手的，时间是声音时钟的帧。 */
  pending: Slice[];
  /** 算到声音时钟的哪一帧、谱上的哪一帧。 */
  c: number;
  p: number;
  /** 等着换谱：从声音时钟的哪一帧起和原来的不一样了。 */
  swap: number | null;
}
interface Chunk { buffer: AudioBuffer | null; stop: AbortController | null; tries: number; again: number }

const DEFAULT_TIMING: Timing = {
  now: () => performance.now(),
  every: (ms, run) => { const timer = setInterval(run, ms); return () => clearInterval(timer); },
  after: (ms, run) => { const timer = setTimeout(run, ms); return () => clearTimeout(timer); },
};

/** iPhone 拨了静音，单用 Web Audio 是没声的；同时放着一条 `<audio>` 就响。垫一条循环的无声，停了就收掉。Mac 上它会被拒，当没事。
 * 走开时只停住、不丢：回来那一下不是人点的，只有人点过的那一个还放得起来。 */
export function silentAudio(): Hush {
  const frames = 4000, bytes = new Uint8Array(44 + frames), view = new DataView(bytes.buffer);
  const text = (at: number, word: string) => { for (let i = 0; i < word.length; i += 1) bytes[at + i] = word.charCodeAt(i); };
  text(0, 'RIFF'); view.setUint32(4, 36 + frames, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true); view.setUint32(28, 8000, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true); text(36, 'data'); view.setUint32(40, frames, true);
  bytes.fill(128, 44); // 8 位的 WAV，128 是零
  const address = `data:audio/wav;base64,${btoa(String.fromCharCode(...bytes))}`;
  let one: HTMLAudioElement | null = null;
  return {
    start() {
      if (!one) {
        one = new Audio(address);
        one.loop = true;
      }
      if (one.paused) void one.play().catch(() => {});
    },
    rest: () => one?.pause(),
    stop() {
      one?.pause();
      one?.removeAttribute('src');
      one = null;
    },
  };
}

/** 两行谱各从 `a`、`b` 起往后看，过了多少帧开始不一样；一直一样回 Infinity。 */
export function apart(one: readonly Piece[], a: number, two: readonly Piece[], b: number): number {
  const ahead = (pieces: readonly Piece[], at: number) => pieces.filter(({ end }) => end > at).map(({ start, end, media, from }) => ({ start: Math.max(0, start - at), end: end - at, media, off: from - start + at }));
  const [left, right] = [ahead(one, a), ahead(two, b)];
  for (let n = 0; ; n += 1) {
    const [x, y] = [left[n], right[n]];
    if (!x && !y) return Infinity;
    if (!x || !y) return (x ?? y)!.start;
    if (x.start !== y.start) return Math.min(x.start, y.start);
    if (x.media !== y.media || x.off !== y.off) return x.start;
    if (x.end !== y.end) return Math.min(x.end, y.end);
  }
}

export function createTransport({ rate, load, changed = () => {}, context = (sampleRate) => new AudioContext({ sampleRate }), hush = silentAudio, timing = DEFAULT_TIMING }: Options) {
  const F = (seconds: number) => Math.round(seconds * rate);
  const [CHUNK, LEAD, LATE, HEAD, SWAP] = [CHUNK_S, LEAD_S, LATE_S, HEAD_S, SWAP_S].map(F) as [number, number, number, number, number];
  let sheet: Sheet = { length: 0, lanes: [] };
  let voices = new Map<string, Voice>();
  let levels: ReadonlyMap<string, number> = new Map();
  let loop: [number, number] | null = null;
  let parked = 0; // 没在放时停在哪一帧
  let playing = false; // 人要它放着
  let away = false;
  let anchor: { c: number; p: number } | null = null; // 声音时钟的第 c 帧放谱上的第 p 帧；起步还在等的没有
  let until = 0; // 起步、换谱最多等到什么时候
  let gaps: Gap[] = [];
  let ctx: AudioContext | null = null;
  let quiet: Hush | null = null;
  const chunks = new Map<string, Chunk>();
  let wanted: string[] = []; // 要取的，用得早的在前
  let [ticking, resting]: [(() => void) | null, (() => void) | null] = [null, null];
  let closed = false;

  const clock = () => Math.round(ctx!.currentTime * rate);
  /** 谱上 `p` 往后走 `n` 帧是哪一帧。循环只管从圈里、圈前头走过来的。 */
  const ahead = (p: number, n: number) => (loop && p < loop[1] && p + n >= loop[1] ? loop[0] + ((p + n - loop[0]) % (loop[1] - loop[0])) : p + n);
  /** 声音时钟走到 `c` 时在谱上哪一帧。WebKit 的钟在同一段代码里也往前走：要拿这两个数对起来的，钟只看一眼，传进来。 */
  const at = (c?: number) => {
    if (!anchor) return parked;
    return Math.min(sheet.length, ahead(anchor.p, Math.max(0, (c ?? clock()) - anchor.c)));
  };

  /** 从谱上 `p` 起的下一截：{ n 多长, slice 有声的 }。不跨片段边、块边、循环口；到头了回 null。 */
  function step(row: Row, p: number): { n: number; media?: string; from?: number } | null {
    const stop = loop && p < loop[1] ? loop[1] : sheet.length;
    if (p >= stop) return null;
    const piece = row.pieces.find(({ end }) => end > p);
    if (!piece || piece.start >= stop) return { n: stop - p };
    if (piece.start > p) return { n: piece.start - p };
    const from = piece.from + p - piece.start;
    return { n: Math.min(piece.end, stop, p + CHUNK - (from % CHUNK)) - p, media: piece.media, from };
  }
  /** 一行从声音时钟 `c`、谱上 `p` 起，走到 `c` 满 `to` 为止。 */
  function walk(row: Row, c: number, p: number, to: number) {
    const slices: Slice[] = [];
    while (c < to) {
      const next = step(row, p);
      if (!next) { c = Infinity; break; }
      if (next.media !== undefined) slices.push({ c, end: c + next.n, media: next.media, from: next.from! });
      c += next.n;
      p = ahead(p, next.n);
    }
    return { slices, c, p };
  }

  // ---- 取 ----

  const keyOf = ({ media, from }: Slice) => `${Math.floor(from / CHUNK)} ${media}`;
  const ready = (slices: Slice[]) => slices.every((one) => chunks.get(keyOf(one))?.buffer);
  function fetchNext() {
    let busy = [...chunks.values()].filter(({ stop }) => stop).length;
    for (const key of wanted) {
      if (busy >= AT_ONCE) return;
      const one = chunks.get(key) ?? { buffer: null, stop: null, tries: 0, again: 0 };
      if (one.buffer || one.stop || timing.now() < one.again) continue;
      chunks.set(key, one);
      busy += 1;
      const stop = one.stop = new AbortController(), cut = key.indexOf(' ');
      void load(key.slice(cut + 1), Number(key.slice(0, cut)) * CHUNK, CHUNK, stop.signal).then((channels) => {
        if (stop.signal.aborted) return;
        const frames = channels[0]?.length ?? 0;
        // 录音到这儿已经完了：一帧的静音顶着，当它到手了。
        const buffer = ctx!.createBuffer(Math.max(1, channels.length), Math.max(1, frames), rate);
        channels.forEach((data, n) => { if (frames > 0) buffer.copyToChannel(data, n); });
        Object.assign(one, { buffer, stop: null });
      }, () => {
        if (stop.signal.aborted) return;
        Object.assign(one, { stop: null, again: timing.now() + RETRY_MS[Math.min(one.tries, RETRY_MS.length - 1)]!, tries: one.tries + 1 });
      }).then(() => { if (!stop.signal.aborted) tick(); });
    }
  }
  /** 只留 `keys` 里的：别的丢掉，正在取的不取了。 */
  function keep(keys: Set<string>) {
    for (const [key, { stop }] of chunks) {
      if (keys.has(key)) continue;
      stop?.abort();
      chunks.delete(key);
    }
  }

  // ---- 排 ----

  function lost(voice: Voice, from: number, to: number, why: Gap['why']) {
    if (to <= from || !anchor) return;
    const start = ahead(anchor.p, from - anchor.c), end = start + to - from, { track } = voice.row;
    const same = gaps.find((one) => one.track === track && one.why === why && one.start <= end && start <= one.end);
    if (same && same.start <= start && end <= same.end) return; // 循环里又轮到它
    if (same) Object.assign(same, { start: Math.min(same.start, start), end: Math.max(same.end, end) });
    else gaps.push({ track, start, end, why });
    changed({});
  }
  function place(voice: Voice, slice: Slice, buffer: AudioBuffer) {
    const soonest = clock() + LATE;
    let { c, from } = slice;
    if (c < soonest) { // 到手晚了：前面那一截就是少了，后面的还对着时间放
      const skip = Math.min(soonest, slice.end) - c;
      lost(voice, c, c + skip, 'late');
      c += skip;
      from += skip;
      if (c >= slice.end) return;
    }
    const offset = from % CHUNK, length = Math.min(slice.end - c, buffer.length - offset);
    if (length <= 0) return; // 录音没这么长
    const node = ctx!.createBufferSource(), source = { node, c, end: c + length, media: slice.media, from };
    node.buffer = buffer;
    node.connect(voice.gain!);
    node.onended = () => {
      voice.live.delete(source);
      node.disconnect();
    };
    node.start(c / rate, offset / rate, length / rate);
    voice.live.add(source);
  }
  /** 从声音时钟 `c` 起都不响了；不给就是现在、全部。 */
  function silence(voice: Voice, c = -Infinity) {
    for (const source of voice.live) {
      if (source.c >= c) source.node.stop();
      else if (source.end > c) source.node.stop(c / rate);
      else continue;
      source.end = Math.min(source.end, c);
    }
    voice.pending = voice.pending.filter((one) => one.c < c).map((one) => (one.end > c ? { ...one, end: c } : one));
  }

  function tick() {
    if (!playing || closed || !ctx) return;
    const now = clock();
    if (!anchor) {
      // 起步：各行头半秒要用的都到手，或者等满了，才定起点。
      const heads = [...voices.values()].flatMap(({ row }) => walk(row, 0, parked, HEAD).slices);
      if (ctx.state === 'running' && (ready(heads) || timing.now() >= until)) {
        anchor = { c: now + LEAD, p: parked };
        for (const voice of voices.values()) Object.assign(voice, { c: anchor.c, p: anchor.p, pending: [], swap: null });
        changed({});
      } else {
        if (timing.now() >= until && ctx.state !== 'running' && !away) return refuse();
        const next = [...voices.values()].flatMap(({ row }) => walk(row, 0, parked, CHUNK * 2).slices).sort((a, b) => a.c - b.c);
        wanted = [...new Set([...heads, ...next].map(keyOf))];
        keep(new Set(wanted));
        return fetchNext();
      }
    }
    if (at(now) >= sheet.length) return stop({ ended: true });
    const sounding = [...voices.values()], swapping = sounding.filter(({ swap }) => swap !== null);
    let first: Slice[] = [];
    if (swapping.length > 0) {
      const cut = now + LEAD, from = (voice: Voice) => Math.max(voice.swap!, cut);
      const { c: zero, p: start } = anchor;
      first = swapping.flatMap((voice) => walk(voice.row, from(voice), ahead(start, from(voice) - zero), from(voice) + SWAP).slices);
      if (ready(first) || timing.now() >= until) {
        for (const voice of swapping) {
          const c = from(voice);
          if (c > voice.swap! && broken(voice, c, ahead(anchor.p, c - anchor.c))) dip(voice, c);
          silence(voice, c);
          Object.assign(voice, { c, p: ahead(anchor.p, c - anchor.c), swap: null });
        }
      }
    }
    const reach = now + F(Math.max(AHEAD_LEAST_S, Math.min(AHEAD_S, AHEAD_BYTES / (Math.max(1, voices.size) * rate * 8))));
    for (const voice of sounding) {
      if (voice.swap !== null) continue;
      const more = walk(voice.row, voice.c, voice.p, reach);
      voice.pending.push(...more.slices);
      Object.assign(voice, { c: more.c, p: more.p });
    }
    for (const voice of sounding) voice.pending = voice.pending.filter((slice) => {
      const chunk = chunks.get(keyOf(slice));
      if (chunk?.buffer) place(voice, slice, chunk.buffer);
      else if (slice.end <= now + LATE) lost(voice, slice.c, slice.end, chunk && chunk.tries > 0 ? 'failed' : 'late');
      else return true;
      return false;
    });
    wanted = [...new Set([...first, ...sounding.flatMap(({ pending }) => pending).sort((a, b) => a.c - b.c)].map(keyOf))];
    // 正放着的、排好了的也留着：剪一刀、循环回来还要用。
    const near = sounding.flatMap(({ row }) => walk(row, 0, ahead(anchor!.p, Math.max(0, now - anchor!.c)), reach - now).slices);
    keep(new Set([...wanted, ...near.map(keyOf)]));
    fetchNext();
  }

  // ---- 放、停 ----

  /** 声音设备该走还是该歇，照现在要不要放、人在不在。 */
  function power() {
    if (!ctx || closed) return;
    resting?.();
    resting = null;
    if (playing && !away) {
      quiet!.start();
      if (ctx.state !== 'running') void ctx.resume().then(tick, () => {});
      return;
    }
    if (playing) quiet!.rest();
    else quiet!.stop();
    if (away) void ctx.suspend().catch(() => {});
    else resting = timing.after(REST_MS, () => void ctx?.suspend().catch(() => {}));
  }
  function begin() {
    for (const voice of voices.values()) {
      silence(voice);
      voice.swap = null;
      if (voice.gain) ramp(voice); // 停的时候滑到零了
    }
    anchor = null;
    gaps = [];
    until = timing.now() + WAIT_MS;
    ticking ??= timing.every(TICK_MS, tick);
    power();
    changed({});
    tick();
  }
  function stop(event: { ended?: true; refused?: true } = {}) {
    if (!playing) return;
    parked = at();
    playing = false;
    anchor = null;
    ticking?.();
    ticking = null;
    const c = ctx ? clock() + F(DIP_S) : 0;
    for (const voice of voices.values()) {
      if (voice.live.size > 0 && !away) fade(voice, c);
      else silence(voice);
      voice.pending = [];
      voice.swap = null;
    }
    wanted = [];
    keep(new Set([...voices.values()].flatMap(({ row }) => walk(row, 0, parked, CHUNK).slices).map(keyOf)));
    power();
    changed(event);
  }
  const refuse = () => stop({ refused: true });

  function ramp({ gain, row }: Voice) {
    const { gain: param } = gain!, now = ctx!.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(levels.get(row.track) ?? 1, now + RAMP_S);
  }
  /** 声音时钟第 `c` 帧换成谱上第 `p` 帧，和正放着的接不接得上。 */
  function broken(voice: Voice, c: number, p: number): boolean {
    const old = [...voice.live].find((one) => one.c <= c && one.end > c), next = walk(voice.row, c, p, c + 1).slices[0];
    return old?.media !== next?.media || (old !== undefined && old.from + c - old.c !== next!.from);
  }
  /** 到声音时钟第 `c` 帧滑到零，就停在那儿。再放时 `begin` 把音量放回来。 */
  function fade(voice: Voice, c: number) {
    const { gain: param } = voice.gain!, now = ctx!.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(0, c / rate);
    silence(voice, c);
  }
  /** 在声音时钟第 `c` 帧滑到零，再滑回来。 */
  function dip({ gain, row }: Voice, c: number) {
    const { gain: param } = gain!, level = levels.get(row.track) ?? 1, at = c / rate;
    param.cancelScheduledValues(at - DIP_S);
    param.setValueAtTime(level, at - DIP_S);
    param.linearRampToValueAtTime(0, at);
    param.linearRampToValueAtTime(level, at + DIP_S);
  }
  function wire(voice: Voice) {
    if (!ctx || voice.gain) return;
    voice.gain = ctx.createGain();
    voice.gain.gain.value = levels.get(voice.row.track) ?? 1;
    voice.gain.connect(ctx.destination);
  }

  const clamp = (frame: number) => Math.max(0, Math.min(sheet.length, Math.round(frame)));
  return {
    rate,
    /** 放；给了 `frame` 就从那里，放到头了再点从头来。要在人点的那一下里叫。 */
    play(frame?: number) {
      if (closed || sheet.length === 0 || (playing && frame === undefined)) return;
      parked = frame === undefined ? at() : clamp(frame);
      if (parked >= sheet.length) parked = loop ? loop[0] : 0;
      playing = true;
      if (!ctx) {
        ctx = context(rate);
        ctx.onstatechange = () => { // 系统停住（来电话）、放开，在这里听到：人还要它放着，就自己接上
          if (playing && !away) power();
          changed({});
          tick();
        };
        quiet = hush();
        for (const voice of voices.values()) wire(voice);
      }
      begin();
    },
    pause: () => stop(),
    /** 挪到谱上第 `frame` 帧；放着的接着放。 */
    seek(frame: number) {
      parked = clamp(frame);
      if (!playing) return changed({});
      if (parked >= sheet.length) {
        anchor = null;
        return stop({ ended: true });
      }
      begin();
    },
    /** 循环这一段；null 不循环。放着的从下一刻起照新的走，声音不断。 */
    loop(span: readonly [number, number] | null) {
      const next = span && clamp(span[0]) < clamp(span[1]) ? [clamp(span[0]), clamp(span[1])] as [number, number] : null;
      if (next?.[0] === loop?.[0] && next?.[1] === loop?.[1]) return;
      const c = anchor ? clock() : 0, p = at(c);
      loop = next;
      if (anchor) {
        anchor = { c: Math.max(anchor.c, c), p };
        for (const voice of voices.values()) voice.swap = anchor.c;
        until = timing.now() + WAIT_MS;
      }
      changed({});
      tick();
    },
    /**
     * 换一张谱。`moved(原来的帧)` 回新谱上的哪一帧，没有对应的回 { at: 最近的, lost: true }：放着的就停在那里。
     */
    set(next: Sheet, moved: (frame: number) => { at: number; lost?: boolean } = (frame) => ({ at: frame })) {
      const seen = anchor ? clock() : 0, from = at(seen), { at: where, lost: gone } = moved(from), to = Math.round(where), old = voices, circle = loop;
      const now = anchor ? Math.max(anchor.c, seen) : 0;
      if (playing && (gone || to >= next.length)) stop();
      sheet = next;
      parked = clamp(to);
      if (loop) { // 谱短了，圈跟着短；要换成哪一段由换谱的人再给
        const cut: [number, number] = [clamp(loop[0]), clamp(loop[1])];
        if (cut[1] !== loop[1]) loop = cut[0] < cut[1] ? cut : null;
      }
      voices = new Map();
      const rows = new Map(next.lanes.map((row) => [row.key, row]));
      for (const key of new Set([...old.keys(), ...rows.keys()])) {
        const had = old.get(key), track = (rows.get(key) ?? had!.row).track, row = rows.get(key) ?? { key, track, pieces: [] };
        if (!rows.has(key) && (!anchor || had!.live.size === 0)) { // 这一行没了，也没在响
          had!.gain?.disconnect();
          continue;
        }
        const voice: Voice = had ?? { row: { key, track, pieces: [] }, gain: null, live: new Set(), pending: [], c: Infinity, p: 0, swap: null };
        voices.set(key, voice);
        wire(voice);
        const whole = apart(voice.row.pieces, 0, row.pieces, 0) === Infinity;
        if (!whole || from !== to) gaps = gaps.filter((gap) => gap.track !== track);
        if (anchor) {
          // 循环着的，圈里哪儿都会再轮到：不是一模一样就从眼下起重排。
          const same = circle ? (whole && from === to && loop === circle ? Infinity : 0) : apart(voice.row.pieces, from, row.pieces, to);
          const since = voice.swap === null || same === Infinity ? now + same : now;
          if (since < voice.c) voice.swap = since;
          voice.p += to - from;
        }
        voice.row = row;
      }
      if (anchor) {
        anchor = { c: now, p: to };
        until = timing.now() + WAIT_MS;
      }
      changed({});
      tick();
    },
    /** 每条轨多响（静音是 0）。只改增益，10 毫秒滑过去。 */
    levels(next: ReadonlyMap<string, number>) {
      const before = levels;
      levels = next;
      if (ctx) for (const voice of voices.values()) if ((before.get(voice.row.track) ?? 1) !== (next.get(voice.row.track) ?? 1)) ramp(voice);
    },
    /** 人走开了：声音停在原处；回来接着放。 */
    away(gone: boolean) {
      if (away === gone) return;
      away = gone;
      if (!anchor) until = timing.now() + WAIT_MS;
      power();
      changed({});
    },
    state: () => ({ at: at(), playing, waiting: playing && !away && (anchor === null || ctx?.state !== 'running'), gaps: gaps.map((one) => ({ ...one })) }),
    close() {
      stop();
      closed = true;
      resting?.();
      keep(new Set());
      quiet?.stop();
      void ctx?.close().catch(() => {});
      ctx = null;
    },
  };
}
export type Transport = ReturnType<typeof createTransport>;
