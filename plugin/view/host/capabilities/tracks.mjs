// tracks 能力（OA 契约之外，我们加的）：一份音乐的文档、现在的编排、走带。
// - 文档、改动、撤销是公用的一半（acts.mjs）；这一版还不能改，交什么都回那一句。
// - 走带是编辑器那边的（vendor/…/music-editor/src/transport.ts），宿主引不到，由编辑器挂上时交过来（player）。它只认谱：剪、挪、切版本、换了录音，在这里都变成换一张谱。
// - 听的是哪一版（hear）、独听、循环、放到哪都只是这个窗口的事，不进文件。
// - 录音请模块转好（POST …/made），再按块取（GET …/matter/<编号>?at=&size=）；那一份随时会被清掉，取不到就重要一次。听的是旧版就带上版本号，模块照那一版找。
// - 放不出来的都报在 state().gaps：音符轨、拉伸过的、录音丢了或换了的一直在；没赶上、没取到的是这一遍放出来的。旧版的录音没了就是没了，不拿现在的顶。
import { followHearing, revealed } from '../../../lib/formats/music-places.mjs';
import { index } from '../../../lib/music/documents.mjs';
import { levelsOf, rateOf, sheetOf } from '../../../lib/music/sheet.mjs';
import { hearing } from '../../../lib/timeline/places.mjs';
import { project } from '../../../lib/timeline/plan.mjs';
import { createLink } from '../link.mjs';
import { asBytes, call, exchange } from '../service.mjs';
import { connectActs } from './acts.mjs';

const TIMELINE = 'timeline';
/** 一回最多请模块转几段：一份工程几十条轨，一起转会把机器占满。 */
const MAKING = 2;
const MAKE_MS = 200_000;
const PIECE_MS = 15_000;
const READ_MS = 30_000;
/** 留着最近几版的文档。 */
const KEEP = 6;
const READ_ONLY = '这一版还不能改音乐，只能听、指着说';
const LATE = '这一段没赶上，少放了一截';
const FAILED = '这一段的声音没取到';

const WORDS = Object.freeze({
  swapped: '音乐在外面换过，之前的步撤不了了', stopped: '这份音乐已经停止同步，这一步没做', already: '别处已经改成这样了，这一步没有可撤的',
  log: '音乐', unfinished: (names) => `${names.join('、')}没做完，页面就关了`,
});
const random = () => Math.random().toString(36).slice(2, 8).padEnd(4, '0');

/** 这一页露着没有：编辑器认的那一处（shown.mjs 在 `<html>` 上记着，变了发一声）。 */
const pageShown = ({ document } = window) => {
  const now = () => !document.documentElement.hasAttribute('data-ca-away');
  return {
    now,
    onChange(run) {
      const heard = () => run(now());
      window.addEventListener('openartifacts:away', heard);
      return () => window.removeEventListener('openartifacts:away', heard);
    },
  };
};

/** 16 位小端、几个声道交错的字节 → 每个声道一串。 */
export function channelsOf(bytes, channels) {
  const frames = Math.floor(bytes.length / (2 * channels)), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Array.from({ length: channels }, (_, c) => {
    const out = new Float32Array(frames);
    for (let n = 0, at = c * 2; n < frames; n += 1, at += channels * 2) out[n] = view.getInt16(at, true) / 32_768;
    return out;
  });
}

/**
 * 一段声音是 { media 哪段录音, rate 照什么采样率, version 去哪一版找（现在的是 null） }。是不是同一段只看前两样，做好的各版共用；
 * 放不了的连版本一起认：旧版的原件清掉了，现在这份里的同一段录音还好好的。
 */
const soundKey = ({ media, rate }) => `${media} ${rate}`;
const placeKey = (sound) => `${soundKey(sound)} ${sound.version ?? ''}`;

/** 录音：每段只请模块转一次，几段排着队。`ask`、`bytes`：要 JSON、要字节。 */
function recordings({ id, ask, bytes, signal }) {
  const made = new Map(), queue = []; // soundKey → 做好的；placeKey → 在问的、放不了的
  let making = 0;
  const next = () => {
    if (making >= MAKING || queue.length === 0) return;
    making += 1;
    void queue.shift()().finally(() => { making -= 1; next(); });
  };
  /** { key, size, from, rate, channels, frames, peaks } 或 { problem, say }。连不上、模块出错的抛，下次再要。 */
  function of(sound) {
    const { media, rate, version } = sound, key = soundKey(sound), place = placeKey(sound), had = made.get(key) ?? made.get(place);
    if (had) return had;
    const body = { do: 'sound', media, ...(version === null ? {} : { version }) };
    const one = new Promise((done, fail) => queue.push(() => ask(`files/files/${id}/made`, body, { signal, limit: MAKE_MS }).then(done, fail))).then((info) => {
      if (info.problem) return info;
      // 外面刚换过、页面还没听说：模块照新的那份答了。不拿来放，等一会儿再要。
      if (info.rate !== rate) throw new Error(`要的是 ${rate}，给的是 ${info.rate}`);
      made.set(key, one);
      made.delete(place);
      return info;
    });
    made.set(place, one);
    one.catch(() => made.get(place) === one && made.delete(place));
    next();
    return one;
  }
  /** 其中一段字节；做好的那份被清掉了就重要一次。 */
  async function read(sound, pick, stop) {
    for (let again = false; ; again = true) {
      const asked = of(sound), info = await asked;
      if (info.problem) throw Object.assign(new Error(info.say), { info });
      const { key, at, size } = pick(info);
      if (size <= 0) return { info, bytes: new Uint8Array(0) };
      try {
        return { info, bytes: await bytes(`files/files/${id}/matter/${key}?at=${at}&size=${size}`, { signal: stop, limit: PIECE_MS }) };
      } catch (error) {
        if (error.code !== 'not_found' || again) throw error;
        if (made.get(soundKey(sound)) === asked) made.delete(soundKey(sound));
      }
    }
  }
  /** 放不了的那一句不算数了，下回重问。 */
  return { of, read, forget: (sound) => made.delete(placeKey(sound)) };
}

/**
 * `shown`：这一页露着没有；`history(版本)` → { documents }；别的同 parts.mjs。测试换掉它们。
 * 回答 { capability, take(event), close(), stack, again() }。
 */
export function connectTracks({
  id, session, link = createLink(), report, shown = pageShown(), unsent, page = `m-${random()}`, timing, call: request = call,
  bytes = (path, options) => exchange(path, undefined, { ...options, read: asBytes }),
  history = (version, options) => request(`files/files/${id}/history/${version}`, undefined, options),
}) {
  const listeners = new Set(), halt = new AbortController(), { signal } = halt;
  const tell = (event = {}) => { for (const listener of [...listeners]) listener(event); };
  const acts = connectActs({
    id, session, link, page, report, unsent, timing, ask: request, ahead: () => null,
    kind: 'music', stackKey: `ca-music-stack:${JSON.stringify([session, id])}`, words: WORDS,
    baseOf: (docs) => docs.get(TIMELINE)?.src, leftOf: (steps) => ({ count: steps.length, words: [] }),
    refusal: () => capability.readOnly(),
  });

  // ---- 哪一版 ----

  const past = new Map(); // 版本 → 文档；在取的是 null
  let wanted = null; // 要听的那一版，null 是现在
  const planned = new WeakMap(); // 一份文档 → { t, plan }
  function look(docs) {
    let one = planned.get(docs);
    if (!one) {
      const t = index(docs);
      planned.set(docs, one = { t, plan: project(t, [...docs].filter(([path]) => path.startsWith('edits/')).map(([, edit]) => edit)) });
    }
    return one;
  }
  /** 那一版的文档；手上没有就去取，取到了再说一声。 */
  function docsOf(version) {
    if (version === undefined || version === null || version === acts.version()) return acts.docs().has(TIMELINE) ? acts.docs() : null;
    if (past.has(version)) return past.get(version);
    past.set(version, null);
    for (const old of past.keys()) if (past.size > KEEP && old !== version && old !== wanted) past.delete(old);
    const { era } = link;
    history(version, { signal, limit: READ_MS }).then(({ documents }) => {
      if (era.aborted) return past.delete(version);
      past.set(version, new Map(Object.entries(documents)));
      if (version === wanted) refresh();
      tell();
    }, () => {
      past.delete(version);
      if (version === wanted) wanted = null;
      if (!signal.aborted) tell({ said: '那一版没取到，再点一次试试' });
    });
    return null;
  }
  const off = link.on?.((what) => what === 'turn' && past.clear());

  // ---- 谱 ----

  const sounds = recordings({ id, ask: request, bytes, signal });
  const broken = new Map(); // placeKey → 放不了的 { sound, say }
  let create = null, transport = null, now = null; // now：在听的 { docs, t, plan, sheet, version }
  let solo = [], loop = null, parked = 0;

  const whyOf = (docs, rate, version) => {
    const unread = new Map([...docs].flatMap(([, { clips = [] }]) => clips.filter(({ media }) => media?.startsWith('unread:')).map(({ media, lacks }) => [media, lacks?.at(-1) ?? '录音不见了'])));
    return ({ media }) => unread.get(media) ?? broken.get(placeKey({ media, rate, version }))?.say ?? null;
  };
  /** 编排、录音有变，或者换了一版听：重排一张谱交给走带。没变就什么都不做。 */
  function refresh(force = false) {
    const docs = docsOf(wanted);
    if (!docs || signal.aborted) return;
    if (now?.docs !== docs || force) {
      const { t, plan } = look(docs), rate = rateOf(docs.get(TIMELINE).media), before = now;
      const sheet = sheetOf(t, plan, rate, whyOf(docs, rate, wanted)), akin = before && before.t.src === t.src && before.sheet.rate === rate;
      now = { docs, t, plan, sheet, version: wanted };
      if (before) {
        const at = transport ? before.sheet.timeAt(transport.state().at) : parked;
        // 循环的那一段跟着内容走；没了就不循环。换了原件，照批注跟的那一份凭据走，说不准的也不循环。
        const followed = (what) => revealed({ whole: true }, plan, followHearing(hearing(before.plan, what), { before: before.docs.get(TIMELINE), after: docs.get(TIMELINE), documents: { before: before.docs, after: docs } })).view ?? {};
        const spans = !loop ? [] : akin ? plan.toNow(before.plan.toThen(loop)) : [followed({ loop }).loop ?? []].filter((one) => one.length > 0), was = loop?.map(before.sheet.frameAt);
        loop = spans.length > 0 ? [spans[0][0], spans.at(-1)[1]] : null;
        const moved = (frame) => {
          if (frame >= before.sheet.length) return { at: sheet.length };
          if (akin) return sheet.now(before.sheet.then(frame));
          const there = followed({ at }).at;
          return there === undefined ? { at: sheet.frameAt(at), lost: true } : { at: sheet.frameAt(there) };
        };
        if (transport && before.sheet.rate === rate) {
          if (loop?.map(sheet.frameAt).join() !== was?.join()) transport.loop(null);
          transport.set(sheet, moved);
        } else if (transport) { // 采样率换了：走带是照它开的，重开一个，停在这儿
          transport.close();
          transport = null;
          parked = at;
        } else parked = sheet.timeAt(moved(before.sheet.frameAt(at)).at);
      } else if (transport) transport.set(sheet);
    }
    if (!transport && create) {
      transport = create({ rate: now.sheet.rate, load, changed: (event) => tell(event.refused ? { said: '这台机器现在出不了声，再点一次试试' } : {}) });
      transport.away(!shown.now());
      transport.set(now.sheet);
      transport.seek(now.sheet.frameAt(parked));
    }
    transport?.loop(loop && loop.map(now.sheet.frameAt));
    transport?.levels(levelsOf(docs, solo));
  }
  function fail(sound, say) {
    const key = placeKey(sound);
    if (broken.get(key)?.say === say) return;
    broken.set(key, { sound, say });
    refresh(true);
    tell();
  }
  /** 走带要一块：录音从第 `from` 帧起的 `frames` 帧。 */
  async function load(media, from, frames, stop) {
    const sound = { media, rate: now.sheet.rate, version: now.version };
    const got = await sounds.read(sound, (info) => (
      { key: info.key, at: info.from + from * info.channels * 2, size: Math.min(frames, info.frames - from) * info.channels * 2 }
    ), stop).catch((error) => {
      if (error.info && !signal.aborted) fail(sound, error.info.say);
      throw error;
    });
    return channelsOf(got.bytes, got.info.channels);
  }
  /** 在听的这一版里丢了的、换过的也许回来了：点播放时重问一遍，好了就补上。 */
  function retry() {
    for (const [key, { sound }] of broken) {
      if (sound.version !== now.version || sound.rate !== now.sheet.rate) continue;
      sounds.forget(sound);
      sounds.of(sound).then((info) => {
        if (info.problem) return fail(sound, info.say);
        broken.delete(key);
        refresh(true);
        tell();
      }, () => {});
    }
  }

  let seen = null;
  acts.onChange((event) => {
    const next = [acts.docs(), acts.version(), capability.readOnly()?.message];
    if (Object.keys(event).length === 0 && seen?.every((one, i) => one === next[i])) return;
    seen = next;
    refresh();
    tell(event);
  });
  const stopLooking = shown.onChange((on) => transport?.away(!on));

  const capability = {
    ready: () => acts.docs().has(TIMELINE),
    /** 那一版的文档；不给就是现在的。和 `plan` 同一份、同一个规矩：旧版没取到回 null，取到了叫 onChange。 */
    documents: (version) => (version === undefined ? acts.docs() : docsOf(version)),
    version: acts.version,
    /** 那一版的编排；不给就是现在的。旧版头一回问还没取到，回 null，取到了叫 onChange。 */
    plan(version) {
      const docs = docsOf(version);
      return docs && look(docs).plan;
    },
    /** 编辑器挂上时把走带的做法（transport.ts 的 createTransport）交过来，一次。在这之前点播放没有声。 */
    player(make) {
      create = make;
      refresh();
    },
    /** 听哪一版；null 是现在的。播放头落在同一处内容上，放着的接着放；那处没了就停。 */
    hear(version) {
      wanted = version === acts.version() ? null : version;
      refresh();
      tell();
    },
    play(at) {
      if (!transport) return;
      retry();
      transport.play(at === undefined ? undefined : now.sheet.frameAt(at));
    },
    pause: () => transport?.pause(),
    seek(at) {
      parked = at;
      if (transport) transport.seek(now.sheet.frameAt(at));
      else tell();
    },
    loop(span) {
      loop = span && [...span];
      transport?.loop(loop && loop.map(now.sheet.frameAt));
      tell();
    },
    solo(tracks) {
      solo = [...tracks];
      if (now) transport?.levels(levelsOf(now.docs, solo));
      tell();
    },
    /** `version`、`loop`、`solo` 是这个窗口现在的样子；`gaps` 照先后，同一处同一句只一条。 */
    state() {
      const { at = 0, playing = false, waiting = false, gaps = [] } = transport?.state() ?? {}, sheet = now?.sheet;
      const still = (sheet?.lacks ?? []).map(({ track, span, say }) => ({ track, span, say }));
      const passing = gaps.map(({ track, start, end, why }) => ({ track, span: [sheet.timeAt(start), sheet.timeAt(end)], say: why === 'late' ? LATE : FAILED }));
      return { at: transport ? sheet.timeAt(at) : parked, playing, waiting, gaps: [...still, ...passing], version: now?.version ?? null, loop, solo };
    },
    /** 第 `version` 版（不给、null 是现在的）里一段录音的波形：{ perSecond, pairs（Int16Array，一对最低、最高） }，或 { problem, say }。 */
    async peaks(media, version = null) {
      const docs = docsOf(version);
      if (!docs) throw new Error('那一版还没取到');
      const sound = { media, rate: rateOf(docs.get(TIMELINE).media), version: version === acts.version() ? null : version };
      try {
        const { info, bytes: shape } = await sounds.read(sound, (one) => ({ key: one.peaks, at: 0, size: Math.ceil((one.frames * 100) / one.rate) * 4 }), signal);
        const view = new DataView(shape.buffer, shape.byteOffset, shape.byteLength);
        return { perSecond: 100, seconds: info.frames / info.rate, pairs: Int16Array.from({ length: shape.length / 2 }, (_, i) => view.getInt16(i * 2, true)) };
      } catch (error) {
        if (!error.info) throw error;
        fail(sound, error.info.say);
        return { problem: error.info.problem, say: error.info.say };
      }
    },
    readOnly: () => ({ message: acts.problem()?.code === 'read_only' ? acts.problem().message : READ_ONLY }),
    act: acts.act,
    undo: acts.undo,
    redo: acts.redo,
    steps: acts.steps,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  return {
    capability,
    take: acts.take,
    stack: acts.stack,
    again: acts.again,
    close() {
      acts.stop();
      halt.abort();
      stopLooking();
      off?.();
      transport?.close();
      listeners.clear();
    },
  };
}
