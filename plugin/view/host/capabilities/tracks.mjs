// tracks 能力（OA 契约之外，我们加的）：一份音乐的文档、现在的编排、走带。
// - 文档、改动、撤销是公用的一半（acts.mjs）。收不收只问 lib/music/edit.mjs 的 act，和模块是同一个：动手以前问（ask）、做了还没回来时先画出来（ahead）都是它。
//   写不写得进文件只有模块答得出（put.mjs 的 refusal 要看原件）：写不进的，画出来的退回去，说模块那一句。
// - 走带是编辑器那边的（vendor/…/music-editor/src/transport.ts），宿主引不到，由编辑器挂上时交过来（player）。它只认谱：剪、挪、切版本、换了录音，在这里都变成换一张谱（arrange，只有这一处）。
// - 现在上面能再盖一层（lay，方案看效果用）：画的（laid）、听的都照盖好的，不交、不进撤销；documents、plan 回的一直是真的现在。看旧版时不盖。
//   画的当场换；只是同一个方案拨了拨，听的等停一停再换，拖着时走带不跟着动。
// - 听的是哪一版（hear）、独听、循环、放到哪都只是这个窗口的事，不进文件。
// - 录音请模块转好（POST …/made），再按块取（GET …/matter/<编号>?at=&size=）；那一份随时会被清掉，取不到就重要一次。听的是旧版就带上版本号，模块照那一版找。
// - 放不出来的都报在 state().gaps：音符轨、拉伸过的、录音丢了或换了的一直在；没赶上、没取到的是这一遍放出来的。旧版的录音没了就是没了，不拿现在的顶。
import { followHearing, revealed } from '../../../lib/formats/music-places.mjs';
import { BufferError } from '../../../lib/errors.mjs';
import { crossing, versionOf } from '../../../lib/music/compare.mjs';
import { act, gainAt, isSingle, LISTEN_ONLY } from '../../../lib/music/edit.mjs';
import { stepsSaid } from '../../../lib/music/say.mjs';
import { levelsOf, rateOf, sheetOf } from '../../../lib/music/sheet.mjs';
import { hearing } from '../../../lib/timeline/places.mjs';
import { record } from '../../../lib/timeline/record.mjs';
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
/** 拨着同一个方案时，停这么久才换听的。 */
const REST_MS = 300;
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

/** 交出去、还没从事件流回来的一步会变成什么样；做不了的回 null，等模块说。每来一个事件都要重算，照的那几份没变就用上回的。 */
function guessing() {
  const known = new WeakMap(); // 动作 → { from: 照哪几份算的, next }
  return (action, docs) => {
    if (action.do === 'undo' || action.do === 'redo') return null;
    const had = known.get(action);
    if (had && had.from.size === docs.size && [...docs].every(([path, data]) => had.from.get(path) === data)) return had.next;
    let next = null;
    try {
      next = Object.fromEntries(act(action, docs));
    } catch (error) {
      if (!(error instanceof BufferError)) throw error;
    }
    known.set(action, { from: new Map(docs), next });
    return next;
  };
}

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
 * `rest(毫秒, 做什么)`：停一停再做，回答怎么取消；测试换掉它。
 * 回答 { capability, take(event), close(), stack, again() }。
 */
export function connectTracks({
  id, session, link = createLink(), report, shown = pageShown(), unsent, page = `m-${random()}`, timing, call: request = call,
  bytes = (path, options) => exchange(path, undefined, { ...options, read: asBytes }),
  history = (version, options) => request(`files/files/${id}/history/${version}`, undefined, options),
  rest = (ms, run) => { const timer = setTimeout(run, ms); return () => clearTimeout(timer); },
}) {
  const listeners = new Set(), halt = new AbortController(), { signal } = halt;
  const tell = (event = {}) => { for (const listener of [...listeners]) listener(event); };
  const acts = connectActs({
    id, session, link, page, report, unsent, timing, ask: request, ahead: guessing(),
    kind: 'music', stackKey: `ca-music-stack:${JSON.stringify([session, id])}`, words: WORDS,
    baseOf: (docs) => docs.get(TIMELINE)?.src, leftOf: (steps) => ({ count: steps.length, words: [] }),
    refusal: () => capability.readOnly(),
  });

  // ---- 哪一版 ----

  const past = new Map(); // 版本 → 文档；在取的是 null
  let wanted = null; // 要听的那一版，null 是现在
  const planned = new WeakMap(); // 一份文档 → { docs, t, plan }
  function look(docs) {
    let one = planned.get(docs);
    if (!one) planned.set(docs, one = versionOf(docs));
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
  const whole = new Map(); // 版本 → 那一版的全部文档（问着的也算）：方案照它认地址，同一版始终同一份，不跟着上面那几份一起丢
  const off = link.on?.((what) => {
    if (what !== 'turn') return;
    past.clear();
    whole.clear();
  });

  // ---- 盖在现在上的 ----

  let over = null; // 画着的 { changes, which, gone }
  let loud = null; // 听着的那一层：拨着的时候比画着的慢一步
  let waiting = () => {}; // 取消等着换的那一下
  let onward = false; // 正换着的这一下：那一刻没有了也接着放
  let aside = false; // 在看旧版：不盖
  const laidOut = new WeakMap(); // 一层 → { docs, out }：盖在同一份上就是同一份
  /** 现在这份盖上 `layer`。 */
  function laidWith(layer) {
    const docs = acts.docs();
    if (!layer || aside || !docs.has(TIMELINE)) return docs;
    let one = laidOut.get(layer);
    if (one?.docs !== docs) {
      const out = new Map(docs);
      for (const [path, data] of Object.entries(layer.changes)) data === null ? out.delete(path) : out.set(path, data);
      laidOut.set(layer, one = { docs, out });
    }
    return one.out;
  }
  /** 听的换成画着的。 */
  function catchUp() {
    waiting();
    waiting = () => {};
    if (loud === over) return;
    loud = over;
    refresh();
  }
  let ahead = null; // 画着的比听着的快一步时，听着的一刻在画着的上面是哪儿
  function seenAt(at) {
    if (loud === over || aside || wanted !== null || !now) return at;
    const docs = laidWith(over);
    if (ahead?.from !== now || ahead.docs !== docs) ahead = { from: now, docs, cross: crossing(now, { docs, ...look(docs) }, '') };
    return ahead.cross(at).at;
  }

  // ---- 谱 ----

  const sounds = recordings({ id, ask: request, bytes, signal });
  const broken = new Map(); // placeKey → 放不了的 { sound, say }
  /** 听着 `which` 这一份时，录音去哪一版找：旧版是那个数字，现在的、叫别的名字的都是现在这份（null）。 */
  const foundIn = (which) => (typeof which === 'number' ? which : null);
  let create = null, transport = null, now = null; // now：在听的 { docs, t, plan, sheet, which, version }
  let solo = [], loop = null, parked = 0;
  let trial = null; // 音量拨着、还没松手：{ tracks, times }，只有这个窗口听见
  const loudness = () => {
    const mine = trial?.tracks.flatMap((key) => (now.docs.has(`tracks/${key}`) ? [[`tracks/${key}`, { ...now.docs.get(`tracks/${key}`), gain: gainAt(now.docs.get(`tracks/${key}`), trial.times) }]] : [])) ?? [];
    return levelsOf(mine.length > 0 ? new Map([...now.docs, ...mine]) : now.docs, solo);
  };

  const whyOf = (docs, rate, version) => {
    const unread = new Map([...docs].flatMap(([, { clips = [] }]) => clips.filter(({ media }) => media?.startsWith('unread:')).map(({ media, lacks }) => [media, lacks?.at(-1) ?? '录音不见了'])));
    return ({ media }) => unread.get(media) ?? broken.get(placeKey({ media, rate, version }))?.say ?? null;
  };
  /** 编排、录音有变，或者换了一版听。那一版还没取到就先照旧。 */
  const refresh = (force) => arrange(chosen(), force);
  /** 该听哪一份，只在这里定：编排、录音每变一回都照它再来一遍，别处不直接叫 arrange。 */
  const chosen = () => {
    if (wanted !== null) return { docs: docsOf(wanted), which: wanted, gone: '这一版里没有' };
    return loud && !aside && docsOf(null) ? { docs: laidWith(loud), which: loud.which, gone: loud.gone } : { docs: docsOf(null), which: null, gone: '现在剪掉了' };
  };
  /**
   * 听 `docs` 这一份编排：重排一张谱交给走带。没变就什么都不做。从一份编排换到另一份只有这一处。
   * `which` 是这一份叫什么（null 是现在的，数字是那一版，一串字是盖着的那个方案）。还是原来那个名字，就是在它上面改了一步：正放着的那截没了，从合上的地方接着放。
   * 换了名字就是换一份听：落在哪只问 crossing，有对应的停在原处接着放，没有的停住、说一句；`gone` 是那一句里没有了怎么说。
   */
  function arrange({ docs, which, gone }, force = false) {
    if (!docs || signal.aborted) return;
    let lost = null;
    if (now?.docs !== docs || force) {
      const { t, plan } = look(docs), rate = rateOf(docs.get(TIMELINE).media), version = foundIn(which), before = now;
      const sheet = sheetOf(t, plan, rate, whyOf(docs, rate, version)), akin = before && before.t.src === t.src && before.sheet.rate === rate;
      now = { docs, t, plan, sheet, which, version };
      if (before) {
        const at = transport ? before.sheet.timeAt(transport.state().at) : parked, { playing = false } = transport?.state() ?? {};
        const cross = before.which === which ? null : crossing(before, now, gone);
        /** 换一份听：原来的一刻落在哪。没有对应的，放着就停下；停下了、挪了地方的都说一声。 */
        const landed = (from) => {
          const there = cross(from);
          if (onward) return { at: there.at };
          if (there.lost && (playing || there.at !== from)) lost = there.lost;
          return there;
        };
        // 循环的那一段跟着内容走；没了就不循环。换了原件，照批注跟的那一份凭据走，说不准的也不循环。
        const followed = (what) => revealed({ whole: true }, plan, followHearing(hearing(before.plan, what), { before: before.docs.get(TIMELINE), after: docs.get(TIMELINE), documents: { before: before.docs, after: docs } })).view ?? {};
        const spans = !loop ? [] : akin ? plan.toNow(before.plan.toThen(loop)) : [followed({ loop }).loop ?? []].filter((one) => one.length > 0), was = loop?.map(before.sheet.frameAt);
        loop = spans.length > 0 ? [spans[0][0], spans.at(-1)[1]] : null;
        const moved = (frame) => {
          if (frame >= before.sheet.length) return { at: sheet.length };
          if (cross) {
            const there = landed(before.sheet.timeAt(frame));
            return { ...there, at: sheet.frameAt(there.at) };
          }
          // 同一份上改了一步：正放着的那一截没了，就从合上的地方接着放。
          if (akin) return { at: sheet.now(before.sheet.then(frame)).at };
          const there = followed({ at }).at;
          return there === undefined ? { at: sheet.frameAt(at), lost: true } : { at: sheet.frameAt(there) };
        };
        if (transport && before.sheet.rate === rate) {
          if (loop?.map(sheet.frameAt).join() !== was?.join()) transport.loop(null);
          transport.set(sheet, moved);
        } else if (transport) { // 采样率换了：走带是照它开的，重开一个，停在这儿
          transport.close();
          transport = null;
          parked = cross ? landed(at).at : at;
          if (cross && playing) lost ??= '这一版的采样率不一样，先停住了，再点一次接着放';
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
    transport?.levels(loudness());
    if (lost) tell({ said: lost });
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
    const next = [acts.docs(), acts.version(), JSON.stringify(acts.steps()), capability.readOnly()?.message];
    if (Object.keys(event).length === 0 && seen?.every((one, i) => one === next[i])) return;
    seen = next;
    refresh();
    tell(event);
  });
  const stopLooking = shown.onChange((on) => transport?.away(!on));

  // ---- 动手 ----

  const editsOf = (docs) => [...docs].flatMap(([path, one]) => (path.startsWith('edits/') ? [one] : []));
  let made = 0;
  /**
   * 在现在的样子上做 `ask` 会怎样：{ action, covers } 是要交的那一份和它盖住哪几个片段，{ why } 是不收，null 是原地不动。什么都不交。
   * `ask`：{ do: 'cut' | 'move', time, tracks?, to? }（同 record.mjs 的 record），或 { do: 'level', tracks, set: { times?, mute? } }。
   */
  function weigh(ask) {
    const message = capability.readOnly()?.message;
    if (message) return { why: message };
    const docs = acts.docs();
    try {
      let action = ask, covers = [];
      if (ask.do !== 'level') {
        // 盖着方案时圈的、拖的是画着的那几拍：照它换成原件上的。
        const edit = record(look(laidWith(over)).plan, ask, `${page}-${made + 1}`, editsOf(docs));
        if (!edit) return null;
        action = { do: 'edit', edit: { src: edit.src, id: edit.id, op: edit.op } };
        if (ask.do === 'move') covers = [...new Map(edit.hid.map(({ part: { track, clip } }) => [`${track} ${clip}`, { track, clip }])).values()];
      }
      const next = act(action, docs);
      return [...next].every(([path, data]) => JSON.stringify(data) === JSON.stringify(docs.get(path))) ? null : { action, covers };
    } catch (error) {
      if (!(error instanceof BufferError)) throw error;
      return { why: error.message };
    }
  }
  /** 撤、重做：没撤成的说是哪一步占着、它现在在哪。 */
  async function back(turn) {
    const { done, why } = await turn();
    const { done: turned, say, skipped = [] } = done?.undone ?? {};
    if (!done?.undone) return { turned: Boolean(done), why, also: done?.also };
    const stuck = skipped.find((one) => one.why), docs = acts.docs();
    if (turned || !stuck) return { turned, say, also: done.also };
    const holder = stuck.holder && stepsSaid(docs).find(({ path }) => path === stuck.holder)?.say, { plan } = look(docs);
    return {
      turned, say, why: `${stuck.why}${holder ? `。占着的那一步：${holder}` : ''}`,
      at: (stuck.held ?? []).flatMap(({ track, at }) => plan.toNow([at]).map((span) => ({ track, now: span }))),
    };
  }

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
    /** 画在眼前的现在这一份：盖着的也算上。 */
    laid() {
      const documents = laidWith(over);
      return { documents, plan: look(documents).plan };
    },
    /**
     * 盖一层在现在上：{ changes（路径 → 文档，null 是没有）, which（叫什么，不一样就是换了一个方案）, gone（听着的那一刻里头没有了怎么说） }，null 是不盖。什么都不交。
     * `on`：在放的那一刻不是人挑的（点了方案才替人起的）：那一刻没有了就从接口接着放，不停、不说。
     * `later`：还拨着，叫的还是那个名字就先只换画的，听的停一停再换。
     */
    lay(next, later = false, on = false) {
      over = next;
      onward = on;
      if (later && loud && next?.which === loud.which) {
        waiting();
        waiting = rest(REST_MS, catchUp);
      } else catchUp();
      onward = false;
      tell();
    },
    /** 第几版的全部文档，给方案认地址用。同一版始终同一份；确实没有了回 undefined，这会儿没取到的抛。 */
    past(version) {
      let one = whole.get(version);
      if (!one) {
        whole.set(version, one = history(version, { signal, limit: READ_MS }).then(({ documents }) => new Map(Object.entries(documents)), (error) => {
          if (['not_found', 'bad_file', 'invalid'].includes(error.code)) return undefined;
          if (whole.get(version) === one) whole.delete(version);
          throw error;
        }));
      }
      return one;
    },
    // 没有在路上的就是了：眼下不能写的，acts 的 settled 一律答 false，为什么不能写由模块说。
    settled: async () => acts.caughtUp() || acts.settled(),
    caughtUp: acts.caughtUp,
    /** 听哪一版；null 是现在的。`old`：在看旧版，这时的现在不算盖着的。播放头落在同一处内容上，放着的接着放；那处没有了就停住，说一句。 */
    hear(version, old = false) {
      wanted = version === acts.version() ? null : version;
      aside = old;
      refresh();
      tell();
    },
    play(at) {
      if (!transport) return;
      catchUp();
      retry();
      transport.play(at === undefined ? undefined : now.sheet.frameAt(at));
    },
    pause: () => transport?.pause(),
    seek(at) {
      catchUp();
      parked = at;
      if (transport) transport.seek(now.sheet.frameAt(at));
      else tell();
    },
    loop(span) {
      catchUp();
      loop = span && [...span];
      transport?.loop(loop && loop.map(now.sheet.frameAt));
      tell();
    },
    solo(tracks) {
      solo = [...tracks];
      if (now) transport?.levels(loudness());
      tell();
    },
    /** `version`、`loop`、`solo` 是这个窗口现在的样子；`gaps` 照先后，同一处同一句只一条。 */
    state() {
      const { at = 0, playing = false, waiting = false, gaps = [] } = transport?.state() ?? {}, sheet = now?.sheet;
      const still = (sheet?.lacks ?? []).map(({ track, span, say }) => ({ track, span, say }));
      const passing = gaps.map(({ track, start, end, why }) => ({ track, span: [sheet.timeAt(start), sheet.timeAt(end)], say: why === 'late' ? LATE : FAILED }));
      return { at: seenAt(transport ? sheet.timeAt(at) : parked), playing, waiting, gaps: [...still, ...passing], version: now?.version ?? null, loop: loop && loop.map(seenAt), solo };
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
    /** 现在为什么不能改；能改是 null。 */
    readOnly: () => (acts.problem()?.code === 'read_only' ? { message: acts.problem().message } : isSingle(acts.docs()) ? { message: LISTEN_ONLY } : null),
    /** 做得了吗：做得了是 { covers? }，不收是 { why }，原地不动是 null。 */
    can(ask) {
      const got = weigh(ask);
      return got && (got.why ? { why: got.why } : got.covers.length > 0 ? { covers: got.covers } : {});
    },
    /** 做一步：画面当场就是做完的样子，再交。回答 { done, why?, also? }；原地不动的什么都不交，回 null。 */
    async act(ask) {
      const got = weigh(ask);
      if (!got) return null;
      if (got.why) return { done: null, why: got.why };
      made += 1;
      const { done, why } = await acts.act(got.action);
      return { done, ...(why ? { why } : {}), ...(done?.also ? { also: done.also } : {}) };
    },
    /** 拨着还没松手的音量：{ tracks, times }，times 是原来的几倍，只有这个窗口听见；null 是放下。 */
    trying(next) {
      trial = next;
      if (now) transport?.levels(loudness());
    },
    undo: () => back(acts.undo),
    redo: () => back(acts.redo),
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
      waiting();
      halt.abort();
      stopLooking();
      off?.();
      transport?.close();
      listeners.clear();
    },
  };
}
